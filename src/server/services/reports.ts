import { DateTime } from "luxon";
import { db } from "../db";

export type DayMetrics = { scans: number; saved: number; tasksCreated: number; tasksDone: number; messagesSent: number; messagesDelivered: number; messagesFailed: number; messagesReceived: number; syncFailed: number };

async function countDay(orgId: string, from: Date, to: Date): Promise<DayMetrics> {
  const at = { gte: from, lt: to };
  const o = { organisationId: orgId };
  const [scans, saved, tasksCreated, tasksDone, out, messagesReceived, syncFailed] = await Promise.all([
    db.cardScan.count({ where: { ...o, createdAt: at } }),
    db.contact.count({ where: { ...o, createdAt: at } }),
    db.task.count({ where: { ...o, createdAt: at } }),
    db.task.count({ where: { ...o, completedAt: at } }),
    db.outboundMessage.groupBy({ by: ["status"], where: { ...o, createdAt: at }, _count: true }),
    db.inboundMessage.count({ where: { ...o, sentAt: at } }),
    db.syncJob.count({ where: { ...o, status: "FAILED", updatedAt: at } }),
  ]);
  const n = (...s: string[]) => out.filter((r) => s.includes(r.status)).reduce((a, r) => a + r._count, 0);
  return { scans, saved, tasksCreated, tasksDone, messagesSent: n("SENT", "DELIVERED", "READ"), messagesDelivered: n("DELIVERED", "READ"), messagesFailed: n("FAILED", "UNKNOWN"), messagesReceived, syncFailed };
}

/** Days that ended more than two days ago are stored, since late delivery receipts have settled by then. */
export async function dailyMetrics(orgId: string, zone: string, days: number): Promise<{ day: string; m: DayMetrics }[]> {
  const today = DateTime.now().setZone(zone).startOf("day");
  const first = today.minus({ days: days - 1 });
  const stored = await db.reportDay.findMany({ where: { organisationId: orgId, day: { gte: new Date(first.toISODate()! + "T00:00:00Z") } } });
  const byDay = new Map(stored.map((s) => [s.day.toISOString().slice(0, 10), s.metrics as DayMetrics]));
  const list = Array.from({ length: days }, (_, i) => first.plus({ days: i }));
  return Promise.all(list.map(async (d) => {
    const day = d.toISODate()!;
    return { day, m: byDay.get(day) ?? (await countDay(orgId, d.toJSDate(), d.plus({ days: 1 }).toJSDate())) };
  }));
}

/** Nightly job: stores settled days so long date ranges stay fast. */
export async function aggregateReports() {
  for (const o of await db.organisation.findMany({ select: { id: true, timezone: true, createdAt: true } })) {
    const today = DateTime.now().setZone(o.timezone).startOf("day");
    for (let back = 3; back <= 33; back++) {
      const d = today.minus({ days: back });
      if (d.plus({ days: 1 }).toJSDate() < o.createdAt) break;
      const key = { organisationId: o.id, day: new Date(d.toISODate()! + "T00:00:00Z") };
      if (await db.reportDay.findUnique({ where: { organisationId_day: key } })) continue;
      await db.reportDay.create({ data: { ...key, metrics: await countDay(o.id, d.toJSDate(), d.plus({ days: 1 }).toJSDate()) } });
    }
  }
}

/** How each person is doing, plus the usual time to a first reply in the inbox. */
export async function teamReport(orgId: string, since: Date) {
  const open = { organisationId: orgId, status: { in: ["OPEN" as const, "IN_PROGRESS" as const] } };
  const [members, contacts, openTasks, overdue, done, replies] = await Promise.all([
    db.membership.findMany({ where: { organisationId: orgId, status: "ACTIVE" }, include: { user: { select: { id: true, name: true } } } }),
    db.contact.groupBy({ by: ["ownerId"], where: { organisationId: orgId, archivedAt: null }, _count: true }),
    db.task.groupBy({ by: ["ownerId"], where: open, _count: true }),
    db.task.groupBy({ by: ["ownerId"], where: { ...open, dueAt: { lt: new Date() } }, _count: true }),
    db.task.groupBy({ by: ["completedById"], where: { organisationId: orgId, status: "DONE", completedAt: { gte: since } }, _count: true }),
    // For each customer message that opened a turn, the minutes until someone answered.
    db.$queryRaw<{ userId: string; minutes: number; replies: bigint }[]>`
      SELECT r."sentById" AS "userId", percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r."createdAt" - f.first_at) / 60)::float AS minutes, count(*) AS replies
      FROM (
        SELECT i."conversationId", min(i."sentAt") AS first_at, n.id AS reply_id
        FROM "InboundMessage" i
        JOIN "WhatsAppConversation" c ON c.id = i."conversationId" AND c."isAssistant" = false
        JOIN LATERAL (SELECT o.id FROM "OutboundMessage" o WHERE o."conversationId" = i."conversationId" AND o."createdAt" > i."sentAt" AND o."sentById" IS NOT NULL AND o."automationId" IS NULL ORDER BY o."createdAt" LIMIT 1) n ON true
        WHERE i."organisationId" = ${orgId} AND i."sentAt" >= ${since}
        GROUP BY i."conversationId", n.id
      ) f JOIN "OutboundMessage" r ON r.id = f.reply_id GROUP BY r."sentById"`,
  ]);
  const get = (rows: { _count: number }[], key: string, id: string) => (rows as unknown as Record<string, unknown>[]).find((r) => r[key] === id)?._count as number | undefined;
  return members.map(({ user, role }) => {
    const r = replies.find((x) => x.userId === user.id);
    return { id: user.id, name: user.name, role, contacts: get(contacts, "ownerId", user.id) ?? 0, open: get(openTasks, "ownerId", user.id) ?? 0, overdue: get(overdue, "ownerId", user.id) ?? 0, done: get(done, "completedById", user.id) ?? 0, replyMinutes: r ? Math.round(r.minutes) : null, replies: r ? Number(r.replies) : 0 };
  });
}
