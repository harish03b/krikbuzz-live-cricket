import { pool } from "../db/pool.js";
import { publishMatchEvent } from "./redis.js";
import { BallRecord } from "./scorecard.js";
import { onBallSimulated } from "./simulator.js";

export type RunsBucket = "0-5" | "6-10" | "11+";

const BUCKET_INDEX: Record<RunsBucket, number> = {
  "0-5": 0,
  "6-10": 1,
  "11+": 2,
};

export function bucketForRuns(runs: number): RunsBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function calculatePredictionPoints(predicted: RunsBucket, actual: RunsBucket): number {
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actual]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export async function getLeaderboard(matchId: string) {
  const { rows } = await pool.query(
    `SELECT u.id AS user_id,
            u.name,
            COALESCE(SUM(p.points_awarded), 0)::int AS points,
            COUNT(p.id)::int AS total_predictions,
            COUNT(CASE WHEN p.points_awarded = 10 THEN 1 END)::int AS exact_hits
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, exact_hits DESC, u.name ASC
     LIMIT 50`,
    [matchId]
  );
  return rows;
}

export async function scoreCompletedOver(ball: BallRecord) {
  const client = await pool.connect();
  let actualRuns = 0;
  let actualBucket: RunsBucket = "0-5";
  let scoredCount = 0;

  try {
    await client.query("BEGIN");

    const runsRes = await client.query<{ total_runs: string }>(
      `SELECT COALESCE(SUM(runs_off_bat + extras_runs), 0) AS total_runs
       FROM balls
       WHERE match_id = $1 AND cycle_id = $2 AND innings = $3 AND over_num = $4`,
      [ball.match_id, ball.cycle_id, ball.innings, ball.over_num]
    );

    actualRuns = Number(runsRes.rows[0]?.total_runs ?? 0);
    actualBucket = bucketForRuns(actualRuns);

    const predsRes = await client.query<{ id: string; bucket: RunsBucket }>(
      `SELECT id, bucket
       FROM predictions
       WHERE match_id = $1 AND cycle_id = $2 AND innings = $3 AND over_num = $4 AND points_awarded IS NULL
       FOR UPDATE`,
      [ball.match_id, ball.cycle_id, ball.innings, ball.over_num]
    );

    for (const pred of predsRes.rows) {
      const pts = calculatePredictionPoints(pred.bucket, actualBucket);
      await client.query(
        `UPDATE predictions SET points_awarded = $1 WHERE id = $2`,
        [pts, pred.id]
      );
      scoredCount += 1;
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  const leaderboard = await getLeaderboard(ball.match_id);
  await publishMatchEvent(ball.match_id, {
    type: "leaderboard_update",
    match_id: ball.match_id,
    innings: ball.innings,
    over: ball.over_num,
    actual_runs: actualRuns,
    actual_bucket: actualBucket,
    scored_count: scoredCount,
    leaderboard,
  });
}

export function registerPredictionScoringHook() {
  onBallSimulated(async (ball, overCompleted, inningsCompleted) => {
    if (overCompleted || inningsCompleted) {
      await scoreCompletedOver(ball);
    }
  });
}
