import { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { getLeaderboard } from "../services/predictions.js";

const predictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1).max(50),
  bucket: z.enum(["0-5", "6-10", "11+"]),
});

export async function predictionRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string } }>(
    "/api/matches/:id/predictions",
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = predictionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid prediction payload", details: parsed.error.flatten() });
      }

      const { id: matchId } = request.params;
      const { innings, over, bucket } = parsed.data;
      const userId = request.user!.id;

      const matchRes = await pool.query(
        `SELECT id, cycle_id, current_innings FROM matches WHERE id = $1`,
        [matchId]
      );
      if (matchRes.rowCount === 0) {
        return reply.code(404).send({ error: "Match not found" });
      }

      const { cycle_id: cycleId } = matchRes.rows[0];

      // Lock check: if ANY ball has already been bowled in this over (or a later over/innings), reject
      const startedCheck = await pool.query(
        `SELECT 1 FROM balls
         WHERE match_id = $1 AND cycle_id = $2
           AND (innings > $3 OR (innings = $3 AND over_num >= $4))
         LIMIT 1`,
        [matchId, cycleId, innings, over]
      );

      if ((startedCheck.rowCount ?? 0) > 0) {
        return reply.code(409).send({ error: "Predictions are locked once the over has started" });
      }

      try {
        const { rows } = await pool.query(
          `INSERT INTO predictions (match_id, cycle_id, user_id, innings, over_num, bucket)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, match_id, cycle_id, user_id, innings, over_num AS over, bucket, points_awarded, created_at`,
          [matchId, cycleId, userId, innings, over, bucket]
        );
        return reply.code(201).send({ prediction: rows[0] });
      } catch (err: any) {
        if (err?.code === "23505") {
          return reply.code(409).send({ error: "You have already predicted this over" });
        }
        throw err;
      }
    }
  );

  app.get<{ Params: { id: string } }>("/api/matches/:id/leaderboard", async (request, reply) => {
    const { id: matchId } = request.params;
    const matchCheck = await pool.query(`SELECT id FROM matches WHERE id = $1`, [matchId]);
    if (matchCheck.rowCount === 0) {
      return reply.code(404).send({ error: "Match not found" });
    }

    const leaderboard = await getLeaderboard(matchId);
    return { leaderboard };
  });

  app.get<{ Params: { id: string } }>(
    "/api/matches/:id/predictions/me",
    { preHandler: requireAuth },
    async (request) => {
      const { id: matchId } = request.params;
      const { rows } = await pool.query(
        `SELECT id, innings, over_num AS over, bucket, points_awarded, created_at
         FROM predictions
         WHERE match_id = $1 AND user_id = $2
         ORDER BY created_at DESC
         LIMIT 20`,
        [matchId, request.user!.id]
      );
      return { predictions: rows };
    }
  );
}
