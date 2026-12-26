import { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { redis, publishMatchEvent } from "../services/redis.js";
import { moderateChatMessage } from "../services/moderation.js";

const chatSchema = z.object({
  text: z.string().trim().min(1, "Message cannot be empty").max(500, "Message too long"),
});

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10_000;

async function isRateLimited(userId: string, matchId: string): Promise<boolean> {
  const key = `rl:chat:${matchId}:${userId}`;
  const windowStart = Date.now() - RATE_LIMIT_WINDOW_MS;

  const pipeline = redis.pipeline();
  pipeline.zremrangebyscore(key, 0, windowStart);
  pipeline.zcard(key);
  const results = await pipeline.exec();
  const currentCount = Number(results?.[1]?.[1] ?? 0);

  return currentCount >= RATE_LIMIT_MAX;
}

async function recordChatMessage(userId: string, matchId: string): Promise<void> {
  const key = `rl:chat:${matchId}:${userId}`;
  const now = Date.now();
  const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

  await redis
    .multi()
    .zadd(key, now, member)
    .pexpire(key, RATE_LIMIT_WINDOW_MS)
    .exec();
}

export async function chatRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>("/api/matches/:id/chat", async (request, reply) => {
    const { id: matchId } = request.params;
    const matchCheck = await pool.query(`SELECT id FROM matches WHERE id = $1`, [matchId]);
    if (matchCheck.rowCount === 0) {
      return reply.code(404).send({ error: "Match not found" });
    }

    const { rows } = await pool.query(
      `SELECT c.id, c.match_id, c.user_id, u.name AS user_name, c.text, c.created_at
       FROM chat_messages c
       JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1
       ORDER BY c.created_at DESC
       LIMIT 50`,
      [matchId]
    );

    return { messages: rows.reverse() };
  });

  app.post<{ Params: { id: string } }>(
    "/api/matches/:id/chat",
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = chatSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid chat message", details: parsed.error.flatten() });
      }

      const { id: matchId } = request.params;
      const { text } = parsed.data;
      const user = request.user!;

      const matchCheck = await pool.query(`SELECT id FROM matches WHERE id = $1`, [matchId]);
      if (matchCheck.rowCount === 0) {
        return reply.code(404).send({ error: "Match not found" });
      }

      // 1. Check sliding-window rate limit before calling LLM
      if (await isRateLimited(user.id, matchId)) {
        return reply.code(429).send({ error: "Rate limit exceeded: max 5 messages per 10 seconds" });
      }

      // 2. AI Moderation (blocks abuse with HTTP 422 without consuming a valid chat slot)
      const moderation = await moderateChatMessage(text);
      if (!moderation.allowed) {
        return reply.code(422).send({
          error: "Message blocked by moderation",
          reason: moderation.reason,
        });
      }

      // 3. Record rate-limit slot, persist & broadcast
      await recordChatMessage(user.id, matchId);

      const { rows } = await pool.query(
        `INSERT INTO chat_messages (match_id, user_id, text)
         VALUES ($1, $2, $3)
         RETURNING id, match_id, user_id, text, created_at`,
        [matchId, user.id, text]
      );

      const message = {
        ...rows[0],
        user_name: user.name,
      };

      await publishMatchEvent(matchId, {
        type: "chat",
        ...message,
      });

      return reply.code(201).send({ message });
    }
  );
}
