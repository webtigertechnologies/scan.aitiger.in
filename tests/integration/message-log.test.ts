import { Queue } from "bullmq";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { signUp, until } from "../support/client";

const pg = new Client({ connectionString: process.env.DATABASE_URL });
const redis = new URL(process.env.REDIS_URL!);
const maintenance = new Queue("maintenance", { connection: { host: redis.hostname, port: Number(redis.port || 6379), db: Number(redis.pathname.slice(1) || 0) } });
beforeAll(() => pg.connect());
afterAll(async () => { await maintenance.close(); await pg.end(); });

it("clears the message log after 7 days, but not customers' conversations or report totals", async () => {
  const p = await signUp("Log Co");
  const org = (await pg.query('SELECT m."organisationId" AS id FROM "Membership" m JOIN "User" u ON u.id = m."userId" WHERE u.phone = $1', [`+91${p.phone}`])).rows[0].id as string;
  await pg.query(`UPDATE "Organisation" SET "createdAt" = now() - interval '20 days' WHERE id = $1`, [org]);
  for (const [chat, assistant] of [["log-team", true], ["log-customer", false]] as const) {
    await pg.query('INSERT INTO "WhatsAppConversation" (id, "organisationId", "sharedKey", "profileName", "isAssistant", "updatedAt") VALUES ($1, $2, $1, $1, $3, now())', [chat, org, assistant]);
    for (const days of [6, 8]) await pg.query(`INSERT INTO "OutboundMessage" (id, "organisationId", "conversationId", "idempotencyKey", kind, text, payload, status, "createdAt") VALUES ($1, $2, $3, $1, 'text', $1, '{}', 'READ', now() - make_interval(days => $4))`, [`${chat}-${days}d`, org, chat, days]);
  }

  const { html } = await p.page("/templates?tab=log");
  expect(html).toContain("This log is cleared automatically.");
  for (const id of ["log-team-6d", "log-customer-6d"]) expect(html).toContain(id);
  for (const id of ["log-team-8d", "log-customer-8d"]) expect(html).not.toContain(id);

  const left = async () => (await pg.query('SELECT id FROM "OutboundMessage" WHERE "organisationId" = $1 ORDER BY id', [org])).rows.map((r) => r.id as string);
  expect(await left()).toHaveLength(4);
  await maintenance.add("retention", {}, { attempts: 1 });
  await until("the old record to go", async () => !(await left()).includes("log-team-8d"));
  expect(await left()).toEqual(["log-customer-6d", "log-customer-8d", "log-team-6d"]);

  const sentThen = await pg.query(`SELECT sum((metrics->>'messagesSent')::int)::int AS n FROM "ReportDay" WHERE "organisationId" = $1`, [org]);
  expect(sentThen.rows[0].n).toBe(4);
});
