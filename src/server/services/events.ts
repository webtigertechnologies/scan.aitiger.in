import { mobileIn } from "./contacts";
import { db } from "../db";
import { enqueue } from "../queues";

/**
 * Fans a change out to connected services and signed webhooks. Rows are written
 * first, so a queue outage delays the work and the worker's sweep finds it.
 */
export async function contactChanged(orgId: string, contactId: string, event: "contact.created" | "contact.updated") {
  await queueSync(orgId, "contact", contactId, ["google_sheets", "google_contacts", "hubspot", "zoho_crm", "salesforce"]);
  const c = await db.contact.findFirst({ where: { id: contactId, organisationId: orgId }, include: { methods: true, addresses: true, tags: { include: { tag: true } } } });
  if (!c) return;
  await queueWebhooks(orgId, event, {
    id: c.id,
    name: c.name,
    company: c.company,
    title: c.title,
    website: c.website,
    mobile: mobileIn(c.methods)?.normalized ?? null,
    phones: c.methods.filter((m) => m.kind === "PHONE").map((m) => m.normalized),
    emails: c.methods.filter((m) => m.kind === "EMAIL").map((m) => m.normalized),
    city: c.addresses[0]?.city ?? null,
    event: c.event,
    leadStatus: c.leadStatus,
    ownerId: c.ownerId,
    tags: c.tags.map((t) => t.tag.name),
    source: c.source,
    updatedAt: c.updatedAt.toISOString(),
  });
}

export async function taskChanged(orgId: string, taskId: string, event: "task.created" | "task.updated" | "task.completed") {
  await queueSync(orgId, "task", taskId, ["google_calendar"]);
  const t = await db.task.findFirst({ where: { id: taskId, organisationId: orgId } });
  if (t) await queueWebhooks(orgId, event, { id: t.id, title: t.title, contactId: t.contactId, ownerId: t.ownerId, dueAt: t.dueAt?.toISOString() ?? null, status: t.status, priority: t.priority });
}

export async function queueSync(orgId: string, entityType: "contact" | "task", entityId: string, providers: string[]) {
  const conns = await db.integrationConnection.findMany({ where: { organisationId: orgId, provider: { in: providers }, status: "CONNECTED" } });
  for (const c of conns) {
    // One waiting job per record is enough: it reads the latest values when it runs.
    const waiting = await db.syncJob.findFirst({ where: { connectionId: c.id, entityType, entityId, status: "PENDING" } });
    const job = waiting ?? (await db.syncJob.create({ data: { organisationId: orgId, connectionId: c.id, entityType, entityId } }));
    if (!waiting) await enqueue("sync", "sync", { orgId, id: job.id });
  }
}

async function queueWebhooks(orgId: string, event: string, data: object) {
  const endpoints = await db.webhookEndpoint.findMany({ where: { organisationId: orgId, enabled: true, events: { has: event } } });
  for (const e of endpoints) {
    const d = await db.webhookDelivery.create({ data: { organisationId: orgId, endpointId: e.id, event, payload: { event, occurredAt: new Date().toISOString(), data } } });
    await enqueue("webhook-out", "deliver", { orgId, id: d.id });
  }
}
