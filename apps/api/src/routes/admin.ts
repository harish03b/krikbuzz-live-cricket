import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { publishMatchEvent } from "../services/redis.js";
import { BallRecord, computeScorecard } from "../services/scorecard.js";
import { scoreCompletedOver } from "../services/predictions.js";
import { generateBallCommentary, generateInningsSummary } from "../services/ai.js";

const MAX_OVERS_PER_INNINGS = 5;
const MAX_WICKETS = 10;

async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user || request.user.role !== "admin") {
    return reply.code(403).send({ error: "Admin role required" });
  }
}

const createMatchSchema = z.object({
  id: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, "Match ID must be lowercase letters, numbers, or hyphens")
    .optional(),
  team_a: z.string().trim().min(2).max(50),
  team_b: z.string().trim().min(2).max(50),
});

const scoreBallSchema = z.object({
  batsman: z.string().trim().min(2).max(60),
  bowler: z.string().trim().min(2).max(60),
  runs_off_bat: z.coerce.number().int().min(0).max(6).default(0),
  extras_runs: z.coerce.number().int().min(0).max(5).default(0),
  extra_type: z.enum(["none", "wide", "noball", "bye", "legbye"]).default("none"),
  is_wicket: z.boolean().default(false),
  wicket_type: z.enum(["caught", "bowled", "lbw", "run out", "stumped"]).nullable().optional(),
});

export async function adminRoutes(app: FastifyInstance) {
  const adminGuard = { preHandler: [requireAuth, requireAdmin] };

  app.get("/api/matches/live", async () => {
    const { rows } = await pool.query(
      `SELECT id, team_a, team_b, status, current_innings, current_over, current_seq, cycle_id
       FROM matches
       ORDER BY (id = 'demo') DESC, id ASC`
    );
    return { matches: rows };
  });

  app.get("/api/admin/matches", adminGuard, async () => {
    const { rows } = await pool.query(
      `SELECT id, team_a, team_b, status, current_innings, current_over, current_seq, cycle_id
       FROM matches
       ORDER BY (id = 'demo') DESC, id ASC`
    );
    return { matches: rows };
  });

  app.post("/api/admin/matches", adminGuard, async (request, reply) => {
    const parsed = createMatchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid match payload", details: parsed.error.flatten() });
    }

    const { team_a, team_b } = parsed.data;
    const slug =
      parsed.data.id ||
      `${team_a.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-vs-${team_b
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString().slice(-4)}`;

    try {
      const { rows } = await pool.query(
        `INSERT INTO matches (id, team_a, team_b, status, current_innings, current_over, current_seq, cycle_id)
         VALUES ($1, $2, $3, 'live', 1, 0, 0, 1)
         RETURNING id, team_a, team_b, status, current_innings, current_over, current_seq, cycle_id`,
        [slug, team_a, team_b]
      );
      return reply.code(201).send({ match: rows[0] });
    } catch (err: any) {
      if (err?.code === "23505") {
        return reply.code(409).send({ error: "A match with that ID already exists" });
      }
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>("/api/admin/matches/:id/balls", adminGuard, async (request, reply) => {
    const parsed = scoreBallSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid ball payload", details: parsed.error.flatten() });
    }

    const matchId = request.params.id;
    const data = parsed.data;
    const isLegal = data.extra_type !== "wide" && data.extra_type !== "noball";
    const wicketType = data.is_wicket ? data.wicket_type || "caught" : null;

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
        return reply.code(404).send({ error: "Match not found" });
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
      const ballInOver = isLegal ? (legalBallsInInnings % 6) + 1 : legalBallsInInnings % 6;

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
          matchId,
          cycleId,
          nextSeq,
          innings,
          overNum,
          ballInOver,
          data.batsman,
          data.bowler,
          data.runs_off_bat,
          data.extras_runs,
          data.extra_type,
          isLegal,
          data.is_wicket,
          wicketType,
        ]
      );

      insertedBall = insertRes.rows[0];

      const newLegalBalls = legalBallsInInnings + (isLegal ? 1 : 0);
      const newWickets = wicketsInInnings + (data.is_wicket ? 1 : 0);

      overCompleted = isLegal && newLegalBalls % 6 === 0;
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

    // Fire-and-forget async AI commentary & over/innings hooks
    void generateBallCommentary(insertedBall).catch((err) => console.error("Admin ball commentary error:", err));
    if (overCompleted || inningsCompleted) {
      void scoreCompletedOver(insertedBall).catch((err) => console.error("Admin prediction scoring error:", err));
    }
    if (inningsCompleted) {
      void generateInningsSummary(insertedBall).catch((err) => console.error("Admin innings summary error:", err));
    }

    return reply.code(201).send({ ball: insertedBall, scorecard });
  });
}
