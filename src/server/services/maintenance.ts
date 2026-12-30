import { audit, type Actor } from "../audit";
import { db } from "../db";
import { conflict, notFound } from "../errors";
import { log } from "../logger";
import { enqueue, queue, QUEUES, type QueueName } from "../queues";
import { storage } from "../adapters/storage";
import { unusedCardMedia } from "./cards";
import { removeFiles } from "./files";
import { aggregateReports } from "./reports";
import { logStart } from "./whatsapp/view";

const ago = (min: number) => new Date(Date.now() - min * 60_000);

/**
 * Finds rows whose job never reached Redis or whose worker died, and queues them
 * again. Claiming a row is atomic, so an extra job does no harm.
 */
export async function sweep() {
  const old = ago(2);
  // A message caught mid-send may have gone out, so a person decides about it.
  await db.outboundMessage.updateMany({ where: { status: "SENDING", createdAt: { lt: ago(10) }, providerId: null }, data: { status: "UNKNOWN", errorMessage: "The server restarted while sending. It may have been delivered." } });
  await db.emailMessage.updateMany({ where: { status: "SENDING", createdAt: { lt: ago(15) } }, data: { status: "FAILED", error: "The server restarted while sending. It may have been delivered." } });
  await db.syncJob.updateMany({ where: { status: "RUNNING", updatedAt: { lt: ago(10) } }, data: { status: "PENDING" } });
  await db.webhookDelivery.updateMany({ where: { status: "SENDING", updatedAt: { lt: ago(5) } }, data: { status: "PENDING" } });
  const take = 200;
  // Work of a suspended workspace waits. Left in, it would fill these batches and hold up everyone else.
  const live = { organisation: { suspendedAt: null } } as const;
  const id = { id: true } as const;
  const own = { id: true, organisationId: true } as const;
  const sets: [QueueName, string, { id: string; organisationId?: string | null }[]][] = [
    ["webhook-in", "process", await db.webhookEvent.findMany({ where: { status: "PENDING", receivedAt: { lt: old } }, select: id, take, orderBy: { receivedAt: "asc" } })],
    ["whatsapp", "send", await db.outboundMessage.findMany({ where: { status: "QUEUED", createdAt: { lt: old } }, select: own, take })],
    ["whatsapp", "media", await db.inboundMessage.findMany({ where: { mediaStatus: "PENDING", createdAt: { lt: old } }, select: own, take })],
    ["scan", "extract", await db.cardScan.findMany({ where: { ...live, OR: [{ status: "QUEUED", updatedAt: { lt: old } }, { status: "PROCESSING", updatedAt: { lt: ago(5) } }] }, select: own, take })],
    ["sync", "sync", await db.syncJob.findMany({ where: { ...live, status: "PENDING", updatedAt: { lt: old } }, select: own, take })],
    ["email", "send", await db.emailMessage.findMany({ where: { status: "QUEUED", createdAt: { lt: old }, OR: [{ organisationId: null }, live] }, select: own, take })],
    ["webhook-out", "deliver", await db.webhookDelivery.findMany({ where: { status: "PENDING", updatedAt: { lt: old }, endpoint: live }, select: own, take })],
    ["maintenance", "export", await db.exportJob.findMany({ where: { ...live, status: "QUEUED", createdAt: { lt: old } }, select: own, take })],
  ];
  const assistant = await db.inboundMessage.findMany({ where: { ...live, handledAt: null, createdAt: { lt: old } }, distinct: ["conversationId"], select: { conversationId: true, organisationId: true }, take });
  sets.push(["whatsapp", "assistant", assistant.map((a) => ({ id: a.conversationId, organisationId: a.organisationId }))]);
  // The job id limits each row to one waiting job at a time.
  for (const [q, job, rows] of sets) for (const r of rows) await enqueue(q, job, { orgId: r.organisationId ?? undefined, id: r.id }, { jobId: `sweep-${job}-${r.id}`, removeOnComplete: true, removeOnFail: true });
}

/** Applies each workspace's retention choices, then clears out expired technical records. */
export async function retention() {
  for (const o of await db.organisation.findMany({ select: { id: true, messageRetentionDays: true, mediaRetentionDays: true, deletionRequestedAt: true } })) {
    if (o.deletionRequestedAt && o.deletionRequestedAt < ago(7 * 1440)) {
      await purgeOrganisation(o.id);
      continue;
    }
    if (o.messageRetentionDays) {
      const before = ago(o.messageRetentionDays * 1440);
      const msgs = await db.inboundMessage.findMany({ where: { organisationId: o.id, sentAt: { lt: before }, attachmentId: { not: null } }, select: { attachmentId: true } });
      await removeFiles(await db.attachment.findMany({ where: { organisationId: o.id, kind: "whatsapp", contactId: null, id: { in: msgs.map((m) => m.attachmentId!) } } }));
      await db.inboundMessage.deleteMany({ where: { organisationId: o.id, sentAt: { lt: before } } });
      await db.outboundMessage.deleteMany({ where: { organisationId: o.id, createdAt: { lt: before } } });
      await db.whatsAppConversation.deleteMany({ where: { organisationId: o.id, lastMessageAt: { lt: before }, inbound: { none: {} }, outbound: { none: {} } } });
    }
    if (o.mediaRetentionDays) {
      await removeFiles(await db.attachment.findMany({ where: { organisationId: o.id, kind: { in: ["card", "whatsapp"] }, createdAt: { lt: ago(o.mediaRetentionDays * 1440) } }, take: 5000 }));
    }
  }
  await clearMessageLog();
  const meetings = await db.meeting.findMany({ where: { deleteAfter: { lt: new Date() } } });
  for (const m of meetings) {
    if (m.recordingId) await removeFiles(await db.attachment.findMany({ where: { id: m.recordingId, organisationId: m.organisationId } }));
    await db.meeting.delete({ where: { id: m.id } });
  }
  await removeFiles(await unusedCardMedia(ago(1440)));
  for (const e of await db.exportJob.findMany({ where: { expiresAt: { lt: new Date() }, attachmentId: { not: null } } })) {
    await removeFiles(await db.attachment.findMany({ where: { id: e.attachmentId! } }));
    await db.exportJob.update({ where: { id: e.id }, data: { attachmentId: null, status: "EXPIRED" } });
  }
  await db.webhookEvent.deleteMany({ where: { status: "DONE", receivedAt: { lt: ago(7 * 1440) } } });
  await db.webhookEvent.deleteMany({ where: { receivedAt: { lt: ago(30 * 1440) } } });
  await db.webhookDelivery.deleteMany({ where: { createdAt: { lt: ago(30 * 1440) } } });
  await db.syncJob.deleteMany({ where: { status: { in: ["DONE", "CANCELLED"] }, updatedAt: { lt: ago(14 * 1440) } } });
  await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await db.passwordResetToken.deleteMany({ where: { expiresAt: { lt: ago(1440) } } });
  await db.loginCode.deleteMany({ where: { expiresAt: { lt: ago(1440) } } });
  await db.whatsAppOnboarding.deleteMany({ where: { createdAt: { lt: ago(30 * 1440) } } });
  await db.assistantState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

/**
 * Deletes sent messages that only the message log shows: the ones in assistant
 * chats. Messages in a customer's conversation stay, because the inbox shows
 * them. They only leave the log, which lists nothing older than `logStart`.
 */
async function clearMessageLog() {
  // Reports count these rows, so the totals of settled days are stored first.
  await aggregateReports();
  const { count } = await db.outboundMessage.deleteMany({ where: { createdAt: { lt: logStart() }, conversation: { isAssistant: true } } });
  if (count) log.info({ count }, "old message log records deleted");
}

async function purgeOrganisation(id: string) {
  // Tell Meta and Google to forget us before the credentials are gone.
  const { disconnect } = await import("./whatsapp/connection");
  const { disconnectProvider } = await import("./integrations");
  const a = { orgId: id, userId: null };
  for (const c of await db.whatsAppConnection.findMany({ where: { organisationId: id, status: { not: "DISCONNECTED" } } })) await disconnect(a, c.id, false).catch((err) => log.warn({ err }, "disconnect during purge"));
  for (const c of await db.integrationConnection.findMany({ where: { organisationId: id, status: { not: "DISCONNECTED" } } })) await disconnectProvider(a, c.provider).catch((err) => log.warn({ err }, "disconnect during purge"));
  const s = await storage();
  for (const f of await db.attachment.findMany({ where: { organisationId: id }, select: { storageKey: true } })) await s.remove(f.storageKey);
  await db.organisation.delete({ where: { id } });
  log.info({ orgId: id }, "workspace permanently deleted");
}

/** Everything the workspace holds, as one JSON file. Credentials are left out. */
export async function buildExport(id: string) {
  const claimed = await db.exportJob.updateMany({ where: { id, status: { in: ["QUEUED", "FAILED"] } }, data: { status: "RUNNING" } });
  if (!claimed.count) return;
  const job = await db.exportJob.findUniqueOrThrow({ where: { id } });
  const w = { where: { organisationId: job.organisationId } };
  try {
    const data = {
      exportedAt: new Date().toISOString(),
      organisation: await db.organisation.findUnique({ where: { id: job.organisationId } }),
      members: await db.membership.findMany({ ...w, include: { user: { select: { name: true, email: true, phone: true, timezone: true, locale: true } } } }),
      contacts: await db.contact.findMany({ ...w, include: { methods: true, addresses: true, tags: { include: { tag: true } }, notes: true, consents: true, assignments: true } }),
      scans: await db.cardScan.findMany(w),
      tasks: await db.task.findMany({ ...w, include: { history: true, reminders: true } }),
      conversations: await db.whatsAppConversation.findMany({ ...w, include: { inbound: true, outbound: true, notes: true } }),
      templates: await db.messageTemplate.findMany(w),
      suppressions: await db.suppressionRecord.findMany(w),
      emails: await db.emailMessage.findMany({ where: { organisationId: job.organisationId, purpose: "contact" } }),
      meetings: await db.meeting.findMany({ ...w, include: { transcript: true, summary: true, actions: true } }),
      digitalCards: await db.digitalProfile.findMany({ ...w, include: { domain: { select: { host: true, verifiedHost: true, createdAt: true } }, stats: true, inquiries: true } }),
      mailboxes: await db.mailbox.findMany({ ...w, omit: { secretEnc: true } }),
      supportMessages: await db.supportMessage.findMany(w),
      attachments: await db.attachment.findMany({ ...w, select: { id: true, fileName: true, mimeType: true, size: true, contactId: true, createdAt: true } }),
      activity: await db.activityEvent.findMany(w),
      auditLog: await db.auditLog.findMany(w),
    };
    const body = Buffer.from(JSON.stringify(data, null, 1));
    const storageKey = `${job.organisationId}/export-${job.id}.json`;
    await (await storage()).put(storageKey, body, "application/json");
    const { sha256 } = await import("../crypto");
    const f = await db.attachment.create({ data: { organisationId: job.organisationId, storageKey, fileName: `workspace-export-${new Date().toISOString().slice(0, 10)}.json`, mimeType: "application/json", size: body.length, sha256: sha256(body), kind: "export", uploadedById: job.requestedById } });
    await db.exportJob.update({ where: { id }, data: { status: "READY", attachmentId: f.id, expiresAt: new Date(Date.now() + 7 * 86400_000), error: null } });
    await db.notification.create({ data: { organisationId: job.organisationId, userId: job.requestedById, title: "Your workspace export is ready", href: "/settings/privacy" } });
  } catch (e) {
    await db.exportJob.update({ where: { id }, data: { status: "FAILED", error: (e as Error).message.slice(0, 300) } });
    throw e;
  }
}

// ───────── Failed jobs, for administrators ─────────

const LABEL: Record<string, string> = { extract: "Read a card", send: "Send a message", media: "Download an attachment", assistant: "Answer a teammate", automation: "Run an automation", templates: "Refresh templates", sync: "Sync a contact or follow-up", deliver: "Call a webhook", export: "Build an export", transcribe: "Transcribe a meeting", summarise: "Summarise a meeting" };

export async function jobOverview(orgId: string) {
  const waiting: Record<string, number> = {};
  const failed: { queue: QueueName; id: string; label: string; error: string; attempts: number; at: string }[] = [];
  for (const name of QUEUES) {
    const q = queue(name);
    const [w, f] = await Promise.all([q.getJobs(["waiting", "active", "delayed", "prioritized"], 0, 500), q.getFailed(0, 500)]);
    const mine = (j: { data?: { orgId?: string } } | undefined) => j?.data?.orgId === orgId;
    waiting[name] = w.filter(mine).length;
    for (const j of f.filter(mine)) failed.push({ queue: name, id: j.id!, label: name === "email" ? "Send an email" : (LABEL[j.name] ?? j.name), error: (j.failedReason ?? "Unknown error").slice(0, 300), attempts: j.attemptsMade, at: new Date(j.finishedOn ?? j.timestamp).toISOString() });
  }
  return { waiting, failed: failed.sort((a, b) => b.at.localeCompare(a.at)) };
}

export async function retryJob(a: Actor, queueName: QueueName, jobId: string) {
  const job = await queue(queueName).getJob(jobId);
  // Another workspace's job looks exactly like one that does not exist.
  if (!job || job.data.orgId !== a.orgId) throw notFound("Job");
  if (!(await job.isFailed())) throw conflict("Only failed jobs can be retried.");
  if (queueName === "whatsapp" && job.name === "send") {
    const { retryMessage } = await import("./whatsapp/outbound");
    await retryMessage(a, job.data.id, false);
    await job.remove();
  } else {
    // Rows marked as failed for good have to be reopened, or the job would find nothing to do.
    const row = { where: { id: job.data.id as string } };
    if (job.name === "extract") await db.cardScan.updateMany({ where: { ...row.where, status: "FAILED" }, data: { status: "QUEUED" } });
    if (job.name === "media") await db.inboundMessage.updateMany({ where: { ...row.where, mediaStatus: "FAILED" }, data: { mediaStatus: "PENDING" } });
    if (queueName === "email") await db.emailMessage.updateMany({ where: { ...row.where, status: "BOUNCED" }, data: { status: "FAILED" } });
    if (queueName === "sync") await db.syncJob.updateMany({ where: { ...row.where, status: "FAILED" }, data: { status: "PENDING" } });
    await job.retry("failed", { resetAttemptsMade: true });
  }
  await audit(a, "job.retry", { type: "job", id: jobId }, { queue: queueName, job: job.name });
}
