import { randomUUID } from "node:crypto";
import { loginName } from "@/lib/mobile";
import { audit } from "../audit";
import type { Admin } from "../auth/session";
import { emailConfigured } from "../adapters/email";
import { db, type Prisma, type Tx } from "../db";
import { badRequest, conflict, notConfigured, notFound } from "../errors";
import { queue, QUEUES, type QueueName } from "../queues";
import { requestReset } from "./accounts";
import { usageSummary } from "./usage";

/*
 * What a server administrator can see and do across workspaces. These functions
 * return names, counts and connection states. They never read contacts, notes,
 * messages, files or stored credentials, and must stay that way.
 */

const month = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));

export const record = (a: Admin, action: string, on: { orgId?: string; id?: string; label: string }, detail?: Prisma.InputJsonValue, tx: Tx = db) =>
  tx.platformLog.create({ data: { actorId: a.userId, ip: a.ip, action, organisationId: on.orgId, targetId: on.id, label: on.label, detail } });

// ───────── Overview ─────────

export async function overview() {
  const week = new Date(Date.now() - 7 * 86400_000);
  const [workspaces, suspended, deleting, people, joined, usage, connections] = await Promise.all([
    db.organisation.count(),
    db.organisation.count({ where: { suspendedAt: { not: null } } }),
    db.organisation.count({ where: { deletionRequestedAt: { not: null } } }),
    db.user.count({ where: { deletedAt: null } }),
    db.organisation.count({ where: { createdAt: { gt: week } } }),
    db.usageRecord.groupBy({ by: ["metric"], where: { period: month() }, _sum: { quantity: true } }),
    db.whatsAppConnection.groupBy({ by: ["status"], _count: true }),
  ]);
  const used = (m: string) => usage.find((u) => u.metric === m)?._sum.quantity ?? 0;
  return { workspaces, suspended, deleting, people, joined, scans: used("scans"), messages: used("messages"), whatsapp: Object.fromEntries(connections.map((c) => [c.status, c._count])) as Record<string, number> };
}

/** Counts only. Job contents belong to the workspaces. */
export async function queueHealth(): Promise<{ name: QueueName; waiting: number; failed: number }[] | null> {
  const read = Promise.all(QUEUES.map(async (name) => {
    const n = await queue(name).getJobCounts("waiting", "active", "prioritized", "failed");
    return { name, waiting: (n.waiting ?? 0) + (n.active ?? 0) + (n.prioritized ?? 0), failed: n.failed ?? 0 };
  }));
  return Promise.race([read, new Promise<null>((r) => setTimeout(r, 2000, null))]).catch(() => null);
}

// ───────── Workspaces ─────────

export type WorkspaceFilter = { q?: string; status?: string; plan?: string };
export async function listWorkspaces(f: WorkspaceFilter, p: { page: number; pageSize: number }) {
  const q = f.q?.trim();
  const where: Prisma.OrganisationWhereInput = {
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { memberships: { some: { status: "ACTIVE", user: { OR: [{ email: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }] } } } }] } : {}),
    ...(f.status === "suspended" ? { suspendedAt: { not: null } } : f.status === "deleting" ? { deletionRequestedAt: { not: null } } : f.status === "active" ? { suspendedAt: null, deletionRequestedAt: null } : {}),
    ...(f.plan === "none" ? { subscription: null } : f.plan ? { subscription: { planId: f.plan } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.organisation.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (p.page - 1) * p.pageSize,
      take: p.pageSize,
      select: {
        id: true, name: true, createdAt: true, suspendedAt: true, deletionRequestedAt: true,
        subscription: { select: { plan: { select: { name: true } } } },
        memberships: { where: { role: "OWNER", status: "ACTIVE" }, orderBy: { createdAt: "asc" }, take: 1, select: { user: { select: { name: true, email: true, phone: true } } } },
        _count: { select: { memberships: { where: { status: "ACTIVE" } } } },
      },
    }),
    db.organisation.count({ where }),
  ]);
  const ids = { in: rows.map((r) => r.id) };
  const [usage, seen] = await Promise.all([
    db.usageRecord.findMany({ where: { organisationId: ids, period: month() } }),
    db.activityEvent.groupBy({ by: ["organisationId"], where: { organisationId: ids }, _max: { createdAt: true } }),
  ]);
  const used = (id: string, m: string) => usage.find((u) => u.organisationId === id && u.metric === m)?.quantity ?? 0;
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id, name: r.name, createdAt: r.createdAt, status: statusOf(r), owner: r.memberships[0]?.user ?? null, members: r._count.memberships,
      plan: r.subscription?.plan.name ?? null, scans: used(r.id, "scans"), messages: used(r.id, "messages"), lastActivity: seen.find((s) => s.organisationId === r.id)?._max.createdAt ?? null,
    })),
  };
}
const statusOf = (o: { suspendedAt: Date | null; deletionRequestedAt: Date | null }) => (o.suspendedAt ? "SUSPENDED" : o.deletionRequestedAt ? "DELETING" : "ACTIVE");

export async function getWorkspace(id: string) {
  const o = await db.organisation.findUnique({
    where: { id },
    select: {
      id: true, name: true, kind: true, timezone: true, createdAt: true, suspendedAt: true, suspendedReason: true, deletionRequestedAt: true,
      subscription: { select: { planId: true } },
      memberships: { orderBy: [{ status: "asc" }, { createdAt: "asc" }], select: { id: true, role: true, status: true, userId: true, user: { select: { name: true, email: true, phone: true, deletedAt: true } } } },
      waConnections: { orderBy: { createdAt: "desc" }, select: { id: true, status: true, statusReason: true, lastWebhookAt: true } },
      integrations: { select: { id: true, provider: true, status: true, lastSyncAt: true } },
      _count: { select: { contacts: true, tasks: true, scans: true, conversations: true } },
    },
  });
  if (!o) throw notFound("Workspace");
  const [usage, log, files] = await Promise.all([
    usageSummary(id),
    listLog({ orgId: id }, { page: 1, pageSize: 10 }),
    db.attachment.aggregate({ where: { organisationId: id }, _sum: { size: true } }),
  ]);
  return { ...o, status: statusOf(o), usage, log: log.rows, storedBytes: files._sum.size ?? 0 };
}

const nameOf = async (id: string) => {
  const o = await db.organisation.findUnique({ where: { id }, select: { name: true } });
  if (!o) throw notFound("Workspace");
  return o.name;
};

/** Locks everyone out and stops sending. Nothing is deleted, and the workspace's own log says that it happened. */
export async function suspend(a: Admin, id: string, reason: string) {
  const label = await nameOf(id);
  if (await db.membership.findFirst({ where: { organisationId: id, status: "ACTIVE", user: { isPlatformAdmin: true } } })) throw conflict("A server administrator belongs to this workspace, so it cannot be suspended.");
  await db.$transaction(async (tx) => {
    const r = await tx.organisation.updateMany({ where: { id, suspendedAt: null }, data: { suspendedAt: new Date(), suspendedReason: reason } });
    if (!r.count) throw conflict("This workspace is already suspended.");
    // Released weeks later, these would surprise the people they were written to.
    const cancelled = await tx.outboundMessage.updateMany({ where: { organisationId: id, status: "QUEUED" }, data: { status: "FAILED", errorCode: "workspace_suspended", errorMessage: "The workspace was suspended before this was sent." } });
    await tx.emailMessage.updateMany({ where: { organisationId: id, status: "QUEUED" }, data: { status: "FAILED", error: "The workspace was suspended before this was sent." } });
    await record(a, "workspace.suspended", { orgId: id, label }, { reason, cancelledMessages: cancelled.count }, tx);
    await audit({ orgId: id, userId: null }, "workspace.suspended", undefined, { reason }, tx);
  });
}

export async function reactivate(a: Admin, id: string) {
  const label = await nameOf(id);
  await db.$transaction(async (tx) => {
    const r = await tx.organisation.updateMany({ where: { id, suspendedAt: { not: null } }, data: { suspendedAt: null, suspendedReason: null } });
    if (!r.count) throw conflict("This workspace is not suspended.");
    await record(a, "workspace.reactivated", { orgId: id, label }, undefined, tx);
    await audit({ orgId: id, userId: null }, "workspace.reactivated", undefined, undefined, tx);
  });
}

export async function setPlan(a: Admin, id: string, planId: string | null) {
  const label = await nameOf(id);
  const plan = planId ? await db.plan.findUnique({ where: { id: planId } }) : null;
  if (planId && !plan) throw notFound("Plan");
  await db.$transaction(async (tx) => {
    const old = await tx.subscription.findUnique({ where: { organisationId: id }, include: { plan: true } });
    if (plan) await tx.subscription.upsert({ where: { organisationId: id }, create: { organisationId: id, planId: plan.id }, update: { planId: plan.id } });
    else await tx.subscription.deleteMany({ where: { organisationId: id } });
    const detail = { from: old?.plan.name ?? null, to: plan?.name ?? null };
    await record(a, "workspace.plan_changed", { orgId: id, label }, detail, tx);
    await audit({ orgId: id, userId: null }, "workspace.plan_changed", undefined, detail, tx);
  });
}

// ───────── People ─────────

export async function listPeople(q: string | undefined, p: { page: number; pageSize: number }) {
  const s = q?.trim();
  const where: Prisma.UserWhereInput = { deletedAt: null, ...(s ? { OR: [{ email: { contains: s, mode: "insensitive" } }, { name: { contains: s, mode: "insensitive" } }, ...(s.replace(/\D/g, "").length > 3 ? [{ phone: { contains: s.replace(/\D/g, "") } }] : [])] } : {}) };
  const [rows, total] = await Promise.all([
    db.user.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (p.page - 1) * p.pageSize, take: p.pageSize,
      select: {
        id: true, name: true, email: true, phone: true, createdAt: true, isPlatformAdmin: true,
        memberships: { where: { status: "ACTIVE" }, orderBy: { createdAt: "asc" }, select: { role: true, organisation: { select: { id: true, name: true } } } },
        sessions: { where: { expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, select: { lastSeenAt: true } },
      },
    }),
    db.user.count({ where }),
  ]);
  return { total, rows: rows.map(({ sessions, ...u }) => ({ ...u, sessions: sessions.length, lastSeen: sessions[0]?.lastSeenAt ?? null })) };
}

const person = async (id: string) => {
  const u = await db.user.findFirst({ where: { id, deletedAt: null }, select: { id: true, email: true, phone: true } });
  if (!u) throw notFound("Person");
  return u;
};
export async function signOutPerson(a: Admin, id: string) {
  const u = await person(id);
  const r = await db.session.deleteMany({ where: { userId: id } });
  await record(a, "person.signed_out", { id, label: loginName(u) }, { sessions: r.count });
}
/** The link goes only to the person. Showing it here would let an administrator open their account. */
export async function sendReset(a: Admin, id: string) {
  if (!emailConfigured()) throw notConfigured("Email is not set up on this server, so the link cannot be sent. Add the SMTP settings first.");
  const u = await person(id);
  if (!u.email) throw badRequest("This person signs in with a mobile number and has no password.");
  await requestReset(u.email);
  await record(a, "person.reset_sent", { id, label: u.email });
}

// ───────── Plans ─────────

export const listPlans = () => db.plan.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { subscriptions: true } } } });
export type PlanInput = { name: string; maxMembers: number | null; maxScans: number | null; maxMessages: number | null; isDefault: boolean };

export async function savePlan(a: Admin, id: string | null, data: PlanInput) {
  return db.$transaction(async (tx) => {
    // One default at a time, also when two administrators save together.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('plan-default'))`;
    if (id && !(await tx.plan.findUnique({ where: { id } }))) throw notFound("Plan");
    if (await tx.plan.findFirst({ where: { name: { equals: data.name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) } })) throw conflict("Another plan has this name.");
    if (data.isDefault) await tx.plan.updateMany({ data: { isDefault: false } });
    const plan = id ? await tx.plan.update({ where: { id }, data }) : await tx.plan.create({ data: { ...data, id: randomUUID() } });
    await record(a, id ? "plan.updated" : "plan.created", { id: plan.id, label: plan.name }, data, tx);
    return { id: plan.id };
  });
}
export async function deletePlan(a: Admin, id: string) {
  const plan = await db.plan.findUnique({ where: { id }, include: { _count: { select: { subscriptions: true } } } });
  if (!plan) throw notFound("Plan");
  if (plan._count.subscriptions) throw badRequest("Move its workspaces to another plan first.");
  await db.$transaction(async (tx) => {
    await tx.plan.delete({ where: { id } });
    await record(a, "plan.deleted", { id, label: plan.name }, undefined, tx);
  });
}

// ───────── Log ─────────

export async function listLog(f: { orgId?: string }, p: { page: number; pageSize: number }) {
  const where = f.orgId ? { organisationId: f.orgId } : {};
  const [rows, total] = await Promise.all([db.platformLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (p.page - 1) * p.pageSize, take: p.pageSize }), db.platformLog.count({ where })]);
  const actors = await db.user.findMany({ where: { id: { in: rows.flatMap((r) => r.actorId ?? []) } }, select: { id: true, name: true } });
  return { total, rows: rows.map((r) => ({ ...r, actor: r.actorId ? (actors.find((u) => u.id === r.actorId)?.name ?? "Someone") : "Server command" })) };
}
