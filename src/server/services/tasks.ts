import type { Task } from "@/generated/prisma/client";
import type { TaskPriority, TaskStatus } from "@/generated/prisma/enums";
import { activity, audit, type Actor } from "../audit";
import type { Ctx } from "../auth/session";
import { db, type Prisma, type Tx } from "../db";
import { badRequest, notFound } from "../errors";
import { assertMember } from "./accounts";
import { taskChanged } from "./events";

const checkContact = async (orgId: string, id: string) => {
  if (!(await db.contact.findFirst({ where: { id, organisationId: orgId }, select: { id: true } }))) throw notFound("Contact");
};

async function setReminder(tx: Tx, t: Task, remindAt: Date | null) {
  await tx.reminder.updateMany({ where: { taskId: t.id, status: "PENDING" }, data: { status: "CANCELLED" } });
  if (!remindAt || !t.ownerId || t.status === "DONE" || t.status === "CANCELLED") return;
  const key = { taskId: t.id, userId: t.ownerId, remindAt };
  // The unique key means the same reminder can never exist twice, whatever triggers this.
  await tx.reminder.upsert({ where: { taskId_userId_remindAt: key }, create: { ...key, organisationId: t.organisationId }, update: { status: "PENDING", result: undefined, sentAt: null } });
}

export type TaskInput = { title: string; contactId?: string | null; ownerId?: string | null; dueAt?: Date | null; remindAt?: Date | null; priority?: TaskPriority; dedupeKey?: string };

export async function createTask(a: Actor, i: TaskInput): Promise<Task> {
  if (i.contactId) await checkContact(a.orgId, i.contactId);
  const ownerId = i.ownerId ?? a.userId;
  if (ownerId) await assertMember(a, ownerId);
  if (i.dedupeKey) {
    const old = await db.task.findUnique({ where: { organisationId_dedupeKey: { organisationId: a.orgId, dedupeKey: i.dedupeKey } } });
    if (old) return old;
  }
  const task = await db.$transaction(async (tx) => {
    const t = await tx.task.create({
      data: {
        organisationId: a.orgId,
        title: i.title,
        contactId: i.contactId,
        ownerId,
        dueAt: i.dueAt,
        priority: i.priority,
        createdById: a.userId,
        dedupeKey: i.dedupeKey,
        history: { create: { actorId: a.userId, change: "Created" } },
      },
    });
    await setReminder(tx, t, i.remindAt === undefined ? (i.dueAt ?? null) : i.remindAt);
    if (i.contactId) await activity(a, { type: "task", summary: `Follow-up added: ${i.title}`, contactId: i.contactId }, tx);
    await notifyOwner(tx, a, t);
    return t;
  });
  await taskChanged(a.orgId, task.id, "task.created");
  return task;
}

async function notifyOwner(tx: Tx, a: Actor, t: Task) {
  if (t.ownerId && t.ownerId !== a.userId) {
    await tx.notification.create({ data: { organisationId: a.orgId, userId: t.ownerId, title: `New task for you: ${t.title}`, href: `/tasks?task=${t.id}` } });
    await audit(a, "task.assign", { type: "task", id: t.id }, { ownerId: t.ownerId }, tx);
  }
}

export async function getTask(orgId: string, id: string) {
  const t = await db.task.findFirst({ where: { id, organisationId: orgId } });
  if (!t) throw notFound("Task");
  return t;
}

export async function updateTask(a: Actor, id: string, p: Partial<Omit<TaskInput, "dedupeKey">> & { status?: TaskStatus }) {
  const before = await getTask(a.orgId, id);
  if (p.contactId) await checkContact(a.orgId, p.contactId);
  if (p.ownerId) await assertMember(a, p.ownerId);
  const changes: string[] = [];
  if (p.title && p.title !== before.title) changes.push(`Renamed to "${p.title}"`);
  if (p.dueAt !== undefined && p.dueAt?.getTime() !== before.dueAt?.getTime()) changes.push("Due date changed");
  if (p.ownerId !== undefined && p.ownerId !== before.ownerId) changes.push("Owner changed");
  if (p.priority && p.priority !== before.priority) changes.push(`Priority set to ${p.priority.toLowerCase()}`);
  if (p.status && p.status !== before.status) changes.push({ OPEN: "Reopened", IN_PROGRESS: "Started", DONE: "Completed", CANCELLED: "Cancelled" }[p.status]);
  if (p.contactId !== undefined && p.contactId !== before.contactId) changes.push("Contact changed");
  if (!changes.length && p.remindAt === undefined) return before;
  const { remindAt, ...fields } = p;
  const task = await db.$transaction(async (tx) => {
    const t = await tx.task.update({
      where: { id },
      data: {
        ...fields,
        ...(p.status ? { completedAt: p.status === "DONE" ? (before.completedAt ?? new Date()) : null, completedById: p.status === "DONE" ? a.userId : null } : {}),
        ...(p.dueAt !== undefined ? { escalatedAt: null } : {}),
      },
    });
    await tx.taskHistory.createMany({ data: changes.map((change) => ({ taskId: id, actorId: a.userId, change })) });
    if (remindAt !== undefined || p.dueAt !== undefined || p.ownerId !== undefined || p.status) {
      const pending = await tx.reminder.findFirst({ where: { taskId: id, status: "PENDING" } });
      const next = remindAt !== undefined ? remindAt : p.dueAt !== undefined ? p.dueAt : (pending?.remindAt ?? (t.status === "OPEN" ? t.dueAt : null));
      await setReminder(tx, t, next && next > new Date() ? next : null);
    }
    if (p.ownerId && p.ownerId !== before.ownerId) await notifyOwner(tx, a, t);
    if (p.status && p.status !== before.status && t.contactId) await activity(a, { type: "task", summary: `Follow-up ${p.status === "DONE" ? "completed" : p.status.toLowerCase().replace("_", " ")}: ${t.title}`, contactId: t.contactId }, tx);
    return t;
  });
  await taskChanged(a.orgId, id, p.status === "DONE" && before.status !== "DONE" ? "task.completed" : "task.updated");
  return task;
}

export async function requestStatus(ctx: Ctx, id: string) {
  const t = await getTask(ctx.orgId, id);
  if (!t.ownerId || t.ownerId === ctx.userId) throw badRequest("Assign the task to a teammate first.");
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("This task is already closed.");
  await db.task.update({ where: { id }, data: { statusRequestedAt: new Date(), history: { create: { actorId: ctx.userId, change: "Status requested" } } } });
  await db.notification.create({ data: { organisationId: ctx.orgId, userId: t.ownerId, title: `${ctx.user.name} asked for an update on "${t.title}"`, href: `/tasks?task=${id}` } });
}

export type TaskFilters = { status?: "open" | "done" | "all"; owner?: string; due?: "overdue" | "today" | "week"; q?: string; contactId?: string };
export function taskWhere(orgId: string, f: TaskFilters, day: { start: Date; end: Date; week: Date }): Prisma.TaskWhereInput {
  const open = { in: ["OPEN", "IN_PROGRESS"] as TaskStatus[] };
  return {
    organisationId: orgId,
    ...(f.status === "all" ? {} : { status: f.status === "done" ? "DONE" : open }),
    ...(f.owner ? { ownerId: f.owner } : {}),
    ...(f.contactId ? { contactId: f.contactId } : {}),
    ...(f.q ? { title: { contains: f.q, mode: "insensitive" } } : {}),
    ...(f.due === "overdue" ? { dueAt: { lt: new Date() } } : f.due === "today" ? { dueAt: { gte: day.start, lt: day.end } } : f.due === "week" ? { dueAt: { gte: day.start, lt: day.week } } : {}),
  };
}
