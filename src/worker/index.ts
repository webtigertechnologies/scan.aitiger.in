import { UnrecoverableError, Worker, type Job } from "bullmq";
import { createServer } from "node:http";
import { db } from "../server/db";
import { env } from "../server/env";
import { PermanentError } from "../server/errors";
import { log } from "../server/logger";
import { queue, redisConnection, type JobData, type QueueName } from "../server/queues";
import { deliverEmail } from "../server/services/email";
import { isSuspended } from "../server/suspended";
import { runSync } from "../server/services/integrations";
import { buildExport, retention, sweep } from "../server/services/maintenance";
import { meetingJob } from "../server/services/meetings";
import { geocodePending } from "../server/services/nearby";
import { escalateOverdue, runDueReminders } from "../server/services/reminders";
import { aggregateReports } from "../server/services/reports";
import { processScan } from "../server/services/scans";
import { deliverWebhook } from "../server/services/webhooks-out";
import { announceScan, runAssistant } from "../server/services/whatsapp/assistant";
import { runCardAutomations } from "../server/services/whatsapp/automation";
import { fetchMedia, processWebhook } from "../server/services/whatsapp/inbound";
import { deliver } from "../server/services/whatsapp/outbound";
import { syncTemplates } from "../server/services/whatsapp/templates";

env(); // Stop here with a clear message if the settings are wrong.

type Handler = (data: JobData & { id: string }, last: boolean) => Promise<unknown>;
const handlers: Record<QueueName, { concurrency: number; jobs: Record<string, Handler> }> = {
  scan: {
    concurrency: 2,
    jobs: {
      extract: async ({ id }, last) => {
        const done = await processScan(id, last);
        if (done) await announceScan(done.id);
      },
    },
  },
  whatsapp: {
    concurrency: 10,
    jobs: {
      send: ({ id }, last) => deliver(id, last),
      media: ({ id }, last) => fetchMedia(id, last),
      assistant: ({ id }) => runAssistant(id),
      templates: ({ orgId, id }) => syncTemplates(orgId!, id),
      automation: ({ orgId, id, savedBy }) => runCardAutomations(orgId!, id, (savedBy as string | null) ?? null),
    },
  },
  "webhook-in": { concurrency: 5, jobs: { process: ({ id }) => processWebhook(id) } },
  sync: { concurrency: 3, jobs: { sync: ({ id }, last) => runSync(id, last) } },
  email: { concurrency: 3, jobs: { send: ({ id }) => deliverEmail(id) } },
  "webhook-out": { concurrency: 5, jobs: { deliver: ({ id }, last) => deliverWebhook(id, last) } },
  maintenance: {
    concurrency: 2,
    jobs: {
      sweep,
      retention,
      reports: aggregateReports,
      reminders: () => runDueReminders(),
      escalate: escalateOverdue,
      geocode: () => geocodePending(),
      export: ({ id }) => buildExport(id),
      transcribe: ({ id }) => meetingJob("transcribe", id),
      summarise: ({ id }) => meetingJob("summarise", id),
    },
  },
};

/** Runs even for a suspended workspace. Meta deletes media after a while, `send` marks its message as not sent, and a meeting would stay stuck. */
const ALWAYS = new Set(["whatsapp/media", "whatsapp/send", "maintenance/transcribe", "maintenance/summarise"]);

const workers = (Object.keys(handlers) as QueueName[]).map((name) => {
  const { concurrency, jobs } = handlers[name];
  const w = new Worker(
    name,
    async (job: Job) => {
      const run = jobs[job.name];
      if (!run) throw new UnrecoverableError(`No handler for ${name}/${job.name}`);
      const started = Date.now();
      try {
        if (job.data.orgId && !ALWAYS.has(`${name}/${job.name}`) && (await isSuspended(job.data.orgId))) {
          log.info({ queue: name, job: job.name, id: job.data.id }, "job held: workspace is suspended");
          return;
        }
        await run(job.data, job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
        if (name !== "maintenance") log.info({ queue: name, job: job.name, id: job.data.id, ms: Date.now() - started }, "job done");
      } catch (e) {
        throw e instanceof PermanentError ? new UnrecoverableError(e.message) : e;
      }
    },
    { connection: { ...redisConnection(), maxRetriesPerRequest: null }, concurrency, lockDuration: 120_000 },
  );
  w.on("failed", (job, err) => log.error({ err, queue: name, job: job?.name, id: job?.data.id, attempt: job?.attemptsMade }, "job failed"));
  w.on("error", (err) => log.warn({ err, queue: name }, "worker error"));
  return w;
});

const every = (name: string, repeat: { every: number } | { pattern: string }) => queue("maintenance").upsertJobScheduler(name, repeat, { name, opts: { attempts: 1, removeOnComplete: 10, removeOnFail: 50 } });

async function start() {
  await db.$queryRaw`SELECT 1`;
  const q = queue("maintenance");
  await q.waitUntilReady();
  await Promise.all([
    every("reminders", { every: 15_000 }),
    every("sweep", { every: 60_000 }),
    every("escalate", { every: 10 * 60_000 }),
    every("geocode", { every: 5 * 60_000 }),
    every("retention", { pattern: "30 21 * * *" }),
    every("reports", { pattern: "0 22 * * *" }),
  ]);
  log.info({ queues: Object.keys(handlers) }, "worker started");
}

const health = createServer(async (_req, res) => {
  const ok = workers.every((w) => w.isRunning()) && (await db.$queryRaw`SELECT 1`.then(() => true, () => false));
  res.writeHead(ok ? 200 : 503).end(ok ? "ok" : "unavailable");
}).listen(Number(process.env.WORKER_HEALTH_PORT ?? 3001));

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "worker stopping; finishing current jobs");
  health.close();
  await Promise.all(workers.map((w) => w.close()));
  await db.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));

start().catch((err) => {
  log.fatal({ err }, "worker could not start");
  process.exit(1);
});
