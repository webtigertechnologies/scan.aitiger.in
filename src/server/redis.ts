import { Redis } from "ioredis";
import { env } from "./env";
import { log } from "./logger";

const g = globalThis as unknown as { __redis?: Redis };

export function redis(): Redis {
  if (!g.__redis) {
    // Web requests should fail fast rather than hang when Redis is away.
    g.__redis = new Redis(env().REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: true, connectTimeout: 3000 });
    g.__redis.on("error", (err) => log.warn({ err }, "redis error"));
  }
  return g.__redis;
}

/** Fixed-window counter. Returns true while the caller is within the limit. */
export async function withinLimit(key: string, limit: number, windowSec: number): Promise<boolean> {
  const k = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const res = await redis().multi().incr(k).expire(k, windowSec + 5).exec();
  return Number(res?.[0]?.[1] ?? 0) <= limit;
}
