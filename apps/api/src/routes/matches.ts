import { FastifyInstance } from "fastify";
import { pool } from "../db/pool.js";
import { requireAdmin } from "../middleware/auth.js";
import { simulateOneBall } from "../services/simulator.js";
import { BallRecord, computeScorecard } from "../services/scorecard.js";

export async function matchRoutes(app: FastifyInstance) {
  app.get("/api/matches", async () => {
    const { rows } = await pool.query(
      `SELECT id, team_a, team_b, status, current_innings, current_over, current_seq, cycle_id
       FROM matches
       ORDER BY created_at ASC`
    );
    return { matches: rows };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>(
    "/api/matches/:id/balls",
    async (request, reply) => {
      const { id } = request.params;
      const since = Number.parseInt(request.query.since ?? "0", 10);
      const safeSince = Number.isNaN(since) || since < 0 ? 0 : since;

      const matchCheck = await pool.query(`SELECT id FROM matches WHERE id = $1`, [id]);
      if (matchCheck.rowCount === 0) {
        return reply.code(404).send({ error: "Match not found" });
      }

      const { rows } = await pool.query(
        `SELECT seq, match_id, cycle_id, innings, over_num, ball_in_over,
                batsman, bowler, runs_off_bat, extras_runs, extra_type,
                is_legal, is_wicket, wicket_type, commentary, created_at
         FROM balls
         WHERE match_id = $1 AND seq > $2
         ORDER BY seq ASC`,
        [id, safeSince]
      );

      return { balls: rows };
    }
  );

  app.get<{ Params: { id: string } }>("/api/matches/:id/scorecard", async (request, reply) => {
    const { id } = request.params;
    const matchRes = await pool.query(`SELECT id, team_a, team_b, cycle_id FROM matches WHERE id = $1`, [id]);
    if (matchRes.rowCount === 0) {
      return reply.code(404).send({ error: "Match not found" });
    }

    const match = matchRes.rows[0];
    const { rows } = await pool.query<BallRecord>(
      `SELECT seq, match_id, cycle_id, innings, over_num, ball_in_over,
              batsman, bowler, runs_off_bat, extras_runs, extra_type,
              is_legal, is_wicket, wicket_type, commentary, created_at
       FROM balls
       WHERE match_id = $1 AND cycle_id = $2
       ORDER BY seq ASC`,
      [id, match.cycle_id]
    );

    return {
      match,
      scorecard: computeScorecard(rows, match.cycle_id),
    };
  });

  // Required contract: POST /api/matches/:id/simulate (admin only)
  app.post<{ Params: { id: string } }>(
    "/api/matches/:id/simulate",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const result = await simulateOneBall(request.params.id);
      if (!result) {
        return reply.code(404).send({ error: "Match not found" });
      }
      return reply.code(201).send(result);
    }
  );
}
