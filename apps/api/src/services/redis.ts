import { Redis } from "ioredis";
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
dotenv.config();

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";

export const redis = new Redis(redisUrl);
export const redisSub = new Redis(redisUrl);

export function matchChannel(matchId: string): string {
  return `match:${matchId}`;
}

export async function publishMatchEvent(matchId: string, payload: Record<string, unknown>) {
  await redis.publish(matchChannel(matchId), JSON.stringify(payload));
}
