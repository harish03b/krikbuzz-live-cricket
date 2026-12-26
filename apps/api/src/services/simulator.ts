import { pool } from "../db/pool.js";
import { publishMatchEvent } from "./redis.js";
import { BallRecord, computeScorecard } from "./scorecard.js";

const INDIA_BATTERS = [
  "Rohit Sharma", "Virat Kohli", "Shubman Gill", "Suryakumar Yadav",
  "Rishabh Pant", "Hardik Pandya", "Ravindra Jadeja", "Axar Patel",
  "Kuldeep Yadav", "Jasprit Bumrah", "Mohammed Siraj",
];

const AUS_BATTERS = [
  "Travis Head", "Mitchell Marsh", "Steve Smith", "Glenn Maxwell",
  "Marcus Stoinis", "Josh Inglis", "Tim David", "Pat Cummins",
  "Mitchell Starc", "Adam Zampa", "Josh Hazlewood",
];

const INDIA_BOWLERS = ["Jasprit Bumrah", "Mohammed Siraj", "Hardik Pandya", "Kuldeep Yadav", "Axar Patel"];
const AUS_BOWLERS = ["Mitchell Starc", "Pat Cummins", "Josh Hazlewood", "Adam Zampa", "Glenn Maxwell"];
const WICKET_TYPES = ["caught", "bowled", "lbw", "run out", "stumped"];

const MAX_OVERS_PER_INNINGS = 5;
const MAX_WICKETS = 10;

type PostBallHook = (ball: BallRecord, overCompleted: boolean, inningsCompleted: boolean) => Promise<void>;
const postBallHooks: PostBallHook[] = [];

export function onBallSimulated(hook: PostBallHook) {
  postBallHooks.push(hook);
}

function generateDeliveryOutcome() {
  const roll = Math.random();
  if (roll < 0.06) {
    return { runs_off_bat: 0, extras_runs: 1, extra_type: "wide" as const, is_legal: false, is_wicket: false, wicket_type: null };
  }
  if (roll < 0.09) {
    const batRuns = Math.random() < 0.4 ? 1 : 0;
    return { runs_off_bat: batRuns, extras_runs: 1, extra_type: "noball" as const, is_legal: false, is_wicket: false, wicket_type: null };
  }
  if (roll < 0.16) {
    const wicket_type = WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
    return { runs_off_bat: 0, extras_runs: 0, extra_type: "none" as const, is_legal: true, is_wicket: true, wicket_type };
  }
  if (roll < 0.42) {
    return { runs_off_bat: 0, extras_runs: 0, extra_type: "none" as const, is_legal: true, is_wicket: false, wicket_type: null };
  }
  if (roll < 0.70) {
    return { runs_off_bat: 1, extras_runs: 0, extra_type: "none" as const, is_legal: true, is_wicket: false, wicket_type: null };
  }
  if (roll < 0.80) {
    return { runs_off_bat: 2, extras_runs: 0, extra_type: "none" as const, is_legal: true, is_wicket: false, wicket_type: null };
  }
  if (roll < 0.92) {
    return { runs_off_bat: 4, extras_runs: 0, extra_type: "none" as const, is_legal: true, is_wicket: false, wicket_type: null };
  }
  return { runs_off_bat: 6, extras_runs: 0, extra_type: "none" as const, is_legal: true, is_wicket: false, wicket_type: null };
}

export async function simulateOneBall(matchId: string) {
  const client = await pool.connect();
  let insertedBall: BallRecord;
  let overCompleted = false;
  let inningsCompleted = false;
  let cycleBalls: BallRecord[] = [];

  try {
    await client.query("BEGIN");

    const matchRes = await client.query(
      `SELECT id, current_innings, current_over, current_seq, cycle_id
       FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );

    if (matchRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return null;
    }

    const match = matchRes.rows[0];
    let cycleId: number = match.cycle_id;
    let innings: number = match.current_innings;
    const nextSeq: number = match.current_seq + 1;

    const existingRes = await client.query<BallRecord>(
      `SELECT seq, match_id, cycle_id, innings, over_num, ball_in_over,
              batsman, bowler, runs_off_bat, extras_runs, extra_type,
              is_legal, is_wicket, wicket_type, commentary, created_at
       FROM balls
       WHERE match_id = $1 AND cycle_id = $2
       ORDER BY seq ASC`,
      [matchId, cycleId]
    );

    const innBalls = existingRes.rows.filter((b) => b.innings === innings);
    let legalBallsInInnings = innBalls.filter((b) => b.is_legal).length;
    let wicketsInInnings = innBalls.filter((b) => b.is_wicket).length;

    if (legalBallsInInnings >= MAX_OVERS_PER_INNINGS * 6 || wicketsInInnings >= MAX_WICKETS) {
      if (innings === 1) {
        innings = 2;
        legalBallsInInnings = 0;
        wicketsInInnings = 0;
      } else {
        cycleId += 1;
        innings = 1;
        legalBallsInInnings = 0;
        wicketsInInnings = 0;
      }
    }

    const overNum = Math.floor(legalBallsInInnings / 6) + 1;
    const outcome = generateDeliveryOutcome();
    const ballInOver = outcome.is_legal ? (legalBallsInInnings % 6) + 1 : (legalBallsInInnings % 6);

    const battingOrder = innings === 1 ? INDIA_BATTERS : AUS_BATTERS;
    const bowlingOrder = innings === 1 ? AUS_BOWLERS : INDIA_BOWLERS;

    const strikerIdx = Math.min(wicketsInInnings + (legalBallsInInnings % 2), battingOrder.length - 1);
    const batsman = battingOrder[strikerIdx];
    const bowler = bowlingOrder[(overNum - 1) % bowlingOrder.length];

    const insertRes = await client.query<BallRecord>(
      `INSERT INTO balls (
         match_id, cycle_id, seq, innings, over_num, ball_in_over,
         batsman, bowler, runs_off_bat, extras_runs, extra_type,
         is_legal, is_wicket, wicket_type
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING seq, match_id, cycle_id, innings, over_num, ball_in_over,
                 batsman, bowler, runs_off_bat, extras_runs, extra_type,
                 is_legal, is_wicket, wicket_type, commentary, created_at`,
      [
        matchId, cycleId, nextSeq, innings, overNum, ballInOver,
        batsman, bowler, outcome.runs_off_bat, outcome.extras_runs, outcome.extra_type,
        outcome.is_legal, outcome.is_wicket, outcome.wicket_type,
      ]
    );

    insertedBall = insertRes.rows[0];

    const newLegalBalls = legalBallsInInnings + (outcome.is_legal ? 1 : 0);
    const newWickets = wicketsInInnings + (outcome.is_wicket ? 1 : 0);

    overCompleted = outcome.is_legal && newLegalBalls % 6 === 0;
    inningsCompleted = newLegalBalls >= MAX_OVERS_PER_INNINGS * 6 || newWickets >= MAX_WICKETS;

    await client.query(
      `UPDATE matches
       SET current_seq = $1, current_innings = $2, current_over = $3, cycle_id = $4
       WHERE id = $5`,
      [nextSeq, innings, overNum, cycleId, matchId]
    );

    await client.query("COMMIT");

    cycleBalls = cycleId === match.cycle_id ? [...existingRes.rows, insertedBall] : [insertedBall];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  const scorecard = computeScorecard(cycleBalls, insertedBall.cycle_id);

  await publishMatchEvent(matchId, {
    type: "ball",
    ...insertedBall,
    scorecard,
  });

  for (const hook of postBallHooks) {
    hook(insertedBall, overCompleted, inningsCompleted).catch((err) => {
      console.error("Post-ball hook error:", err);
    });
  }

  return { ball: insertedBall, scorecard };
}

let simulatorTimer: NodeJS.Timeout | null = null;

export function startDemoSimulator(intervalMs = 3000) {
  if (process.env.ENABLE_SIMULATOR === "false") {
    console.log("⏸️ Demo simulator disabled on this instance (ENABLE_SIMULATOR=false)");
    return;
  }
  if (simulatorTimer) return;

  console.log(`🏏 Starting always-live demo simulator (1 ball every ${intervalMs}ms)`);
  simulatorTimer = setInterval(() => {
    simulateOneBall("demo").catch((err) => {
      console.error("Simulator tick failed:", err);
    });
  }, intervalMs);
}
