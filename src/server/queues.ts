import { Queue, type JobsOptions } from "bullmq";
import { env } from "./env";
import { log } from "./logger";

export const QUEUES = ["scan", "whatsapp", "webhook-in", "sync", "email", "webhook-out", "maintenance"] as const;
export type QueueName = (typeof QUEUES)[number];

/** Every tenant job carries its organisation, which the retry screen checks. */
export type JobData = { orgId?: string; id?: string; [k: string]: unknown };

const g = globalThis as unknown as { __queues?: Map<QueueName, Queue> };

export function redisConnection() {
  const u = new URL(env().REDIS_URL);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    ...(u.protocol === "rediss:" ? { tls: {} } : {}),
  };
}

export function queue(name: QueueName): Queue {
  const map = (g.__queues ??= new Map());
  let q = map.get(name);
  if (!q) {
    q = new Queue(name, {
      connection: { ...redisConnection(), maxRetriesPerRequest: 1, enableOfflineQueue: false },
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 3000 },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 14 * 86400 },
      },
    });
    q.on("error", (err: Error) => log.warn({ err, queue: name }, "queue error"));
    map.set(name, q);
  }
  return q;
}

/**
 * Rows are written to Postgres before this runs, and the worker sweeps rows that
 * never reached Redis. So a Redis outage delays work instead of losing it.
 */
export async function enqueue(name: QueueName, job: string, data: JobData, opts?: JobsOptions): Promise<boolean> {
  try {
    const q = queue(name);
    await q.waitUntilReady();
    await q.add(job, data, opts);
    return true;
  } catch (err) {
    log.error({ err, queue: name, job, id: data.id }, "could not enqueue; the sweep will pick it up");
    return false;
  }
}
