import { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { answerMatchQuestion } from "../services/ai.js";

const askSchema = z.object({
  question: z.string().trim().min(2, "Question is too short").max(300, "Question is too long"),
});

export async function aiRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string } }>("/api/matches/:id/ask", async (request, reply) => {
    const parsed = askSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid question", details: parsed.error.flatten() });
    }

    const result = await answerMatchQuestion(request.params.id, parsed.data.question);
    if (!result) {
      return reply.code(404).send({ error: "Match not found" });
    }

    return result;
  });

  app.get<{ Params: { id: string } }>("/api/matches/:id/summaries", async (request, reply) => {
    const { id: matchId } = request.params;
    const matchCheck = await pool.query(`SELECT id FROM matches WHERE id = $1`, [matchId]);
    if (matchCheck.rowCount === 0) {
      return reply.code(404).send({ error: "Match not found" });
    }

    const { rows } = await pool.query(
      `SELECT id, match_id, cycle_id, innings, summary, created_at
       FROM innings_summaries
       WHERE match_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [matchId]
    );

    return { summaries: rows };
  });
}
