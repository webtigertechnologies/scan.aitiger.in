import type { Mapping } from "@/lib/templates";
import { formatWhen } from "@/lib/when";
import { emailConfigured } from "../adapters/email";
import { db, type Prisma } from "../db";
import { env } from "../env";
import { AppError } from "../errors";
import { sendSystemEmail } from "./email";
import { sendButtons, sendTemplate, windowOpen } from "./whatsapp/outbound";

/** Claims due reminders in one statement, so two workers never deliver the same one. */
export async function runDueReminders(limit = 100) {
  const due = await db.$queryRaw<{ id: string }[]>`
    UPDATE "Reminder" SET status = 'PROCESSING', "claimedAt" = now()
    WHERE id IN (
      SELECT id FROM "Reminder"
      WHERE ((status = 'PENDING' AND "remindAt" <= now()) OR (status = 'PROCESSING' AND "claimedAt" < now() - interval '10 minutes'))
        AND "organisationId" NOT IN (SELECT id FROM "Organisation" WHERE "suspendedAt" IS NOT NULL)
      ORDER BY "remindAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED
    ) RETURNING id`;
  for (const r of due) await deliverReminder(r.id);
  return due.length;
}

async function deliverReminder(id: string) {
  const r = await db.reminder.findUniqueOrThrow({ where: { id }, include: { task: { include: { contact: { select: { name: true } } } } } });
  const member = await db.membership.findUnique({ where: { organisationId_userId: { organisationId: r.organisationId, userId: r.userId } }, include: { user: true, organisation: true } });
  if (member?.status !== "ACTIVE" || ["DONE", "CANCELLED"].includes(r.task.status)) {
    await db.reminder.update({ where: { id }, data: { status: "CANCELLED" } });
    return;
  }
  const u = member.user;
  const result: Record<string, string> = {};
  const when = r.task.dueAt ? formatWhen(r.task.dueAt, u.timezone, u.locale) : null;
  const text = `⏰ ${r.task.title}${r.task.contact ? ` (${r.task.contact.name})` : ""}${when ? `\nDue ${when}` : ""}`;
  // Each channel has its own key, so a repeated run cannot deliver twice.
  await db.notification.createMany({ data: [{ organisationId: r.organisationId, userId: u.id, title: r.task.title, body: when ? `Due ${when}` : null, href: `/tasks?task=${r.taskId}`, dedupeKey: `reminder:${id}` }], skipDuplicates: true });
  result.inApp = "Delivered";
  if (u.notifyWhatsApp) result.whatsapp = await viaWhatsApp(r.organisationId, u, id, r.taskId, text, member.organisation, { title: r.task.title, when: when ?? "" });
  if (u.notifyEmail) {
    if (!emailConfigured()) result.email = "Email is not set up";
    else if (!u.email) result.email = "No email address on this account";
    else if (await db.emailMessage.findFirst({ where: { purpose: `reminder:${id}` } })) result.email = "Queued";
    else {
      await sendSystemEmail(u.email, `Reminder: ${r.task.title}`, `${text}\n\n${env().APP_URL}/tasks?task=${r.taskId}`, `reminder:${id}`, r.organisationId);
      result.email = "Queued";
    }
  }
  await db.reminder.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), result } });
}

type Org = Prisma.OrganisationGetPayload<object>;
async function viaWhatsApp(orgId: string, u: { id: string; name: string }, reminderId: string, taskId: string, text: string, org: Org, v: { title: string; when: string }) {
  const link = await db.memberPhoneLink.findFirst({ where: { organisationId: orgId, userId: u.id, verifiedAt: { not: null } } });
  if (!link) return "WhatsApp is not linked";
  const c = await db.whatsAppConversation.findFirst({ where: { organisationId: orgId, isAssistant: true, OR: [{ waId: link.waId ?? "-" }, { bsuid: link.bsuid ?? "-" }] }, orderBy: { lastInboundAt: "desc" } });
  if (!c) return "WhatsApp is not linked";
  const actor = { orgId, userId: null };
  const key = `reminder:${reminderId}`;
  try {
    if (windowOpen(c.lastInboundAt)) await sendButtons(actor, c.id, text, [{ id: `done:${taskId}`, title: "Mark done" }], key);
    else if (org.reminderTemplateId) {
      const fill = (t: string) => t.replace("{task}", v.title).replace("{when}", v.when);
      const mapping = Object.fromEntries(Object.entries((org.reminderTemplateMap ?? {}) as Mapping).map(([k, s]) => [k, "text" in s ? { text: fill(s.text) } : s]));
      await sendTemplate(actor, { conversationId: c.id, templateId: org.reminderTemplateId, mapping, idempotencyKey: key, senderName: u.name });
    } else return "Not sent: more than 24 hours since you last wrote, and no reminder template is chosen";
    return "Queued";
  } catch (e) {
    if (e instanceof AppError) return `Not sent: ${e.message}`;
    throw e;
  }
}

/** Tells managers about tasks that stay overdue, where a workspace has turned this on. */
export async function escalateOverdue() {
  const orgs = await db.organisation.findMany({ where: { escalateOverdueHours: { not: null }, suspendedAt: null }, select: { id: true, escalateOverdueHours: true } });
  for (const o of orgs) {
    const late = await db.task.findMany({ where: { organisationId: o.id, status: { in: ["OPEN", "IN_PROGRESS"] }, escalatedAt: null, dueAt: { lt: new Date(Date.now() - o.escalateOverdueHours! * 3600_000) } }, take: 200 });
    if (!late.length) continue;
    const managers = await db.membership.findMany({ where: { organisationId: o.id, status: "ACTIVE", role: { in: ["OWNER", "ADMIN", "MANAGER"] } }, select: { userId: true } });
    for (const t of late) {
      await db.notification.createMany({ data: managers.filter((m) => m.userId !== t.ownerId).map((m) => ({ organisationId: o.id, userId: m.userId, title: `Overdue: ${t.title}`, href: `/tasks?task=${t.id}`, dedupeKey: `escalate:${t.id}:${t.dueAt!.getTime()}:${m.userId}` })), skipDuplicates: true });
      await db.task.update({ where: { id: t.id }, data: { escalatedAt: new Date(), history: { create: { change: "Escalated: still overdue" } } } });
    }
  }
}
