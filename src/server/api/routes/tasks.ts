import { z } from "zod";
import { fromLocalInput, parseReminder, dayStart } from "@/lib/when";
import { db } from "../../db";
import { badRequest } from "../../errors";
import { createTask, getTask, requestStatus, taskWhere, updateTask } from "../../services/tasks";
import { contactIn } from "../../services/whatsapp/assistant";
import { api, pageOf, paging } from "../router";

/** Times come from date inputs as wall-clock text and are read in the person's own zone. */
const local = z.preprocess((v) => (v === "" ? null : v), z.string().max(40).nullish());
const id = z.preprocess((v) => (v === "" ? null : v), z.string().nullish());
const fields = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(300),
  contactId: id,
  ownerId: id,
  dueAt: local,
  remindAt: local,
  priority: z.enum(["LOW", "NORMAL", "HIGH"]).optional(),
});
const toDate = (v: string | null | undefined, zone: string) => {
  if (v == null) return v;
  const d = /Z$|[+-]\d\d:\d\d$/.test(v) ? new Date(v) : fromLocalInput(v, zone);
  if (!d || Number.isNaN(d.getTime())) throw badRequest("That date is not valid.");
  return d;
};

const filters = z.object({ status: z.enum(["open", "done", "all"]).default("open"), owner: z.string().optional(), due: z.enum(["overdue", "today", "week"]).optional(), q: z.string().max(200).optional(), contactId: z.string().optional() });
api.get("tasks", { query: filters.extend(paging.shape) }, async ({ ctx, query }) => {
  const z = ctx.user.timezone;
  const where = taskWhere(ctx.orgId, query, { start: dayStart(z), end: dayStart(z, 1), week: dayStart(z, 7) });
  const [rows, total] = await Promise.all([db.task.findMany({ where, orderBy: { dueAt: { sort: "asc", nulls: "last" } }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }), db.task.count({ where })]);
  return pageOf(rows, total, query);
});
api.post("tasks", { body: fields }, ({ ctx, body }) => createTask(ctx, { ...body, dueAt: toDate(body.dueAt, ctx.user.timezone), remindAt: body.remindAt === undefined ? undefined : toDate(body.remindAt, ctx.user.timezone) }));
/** Reads a sentence and returns what it means. Nothing is saved until the person confirms. */
api.post("tasks/parse", { limit: 60, body: z.object({ text: z.string().trim().min(1, "Write what to be reminded about.").max(500) }) }, async ({ ctx, body }) => {
  const r = parseReminder(body.text, ctx.user.timezone);
  const contactId = await contactIn(ctx.orgId, r.title);
  const contact = contactId ? await db.contact.findUnique({ where: { id: contactId }, select: { id: true, name: true } }) : null;
  return { title: r.title, dueAt: r.dueAt, unclear: r.unclear, options: r.options, contact };
});
api.get("tasks/:id", {}, async ({ ctx, params }) => {
  await getTask(ctx.orgId, params.id!);
  return db.task.findUnique({ where: { id: params.id }, include: { history: { orderBy: { createdAt: "desc" } }, reminders: true } });
});
api.patch("tasks/:id", { body: fields.partial().extend({ status: z.enum(["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"]).optional() }) }, ({ ctx, params, body }) => {
  const { dueAt, remindAt, ...rest } = body;
  return updateTask(ctx, params.id!, { ...rest, ...(dueAt !== undefined ? { dueAt: toDate(dueAt, ctx.user.timezone) } : {}), ...(remindAt !== undefined ? { remindAt: toDate(remindAt, ctx.user.timezone) } : {}) });
});
api.post("tasks/:id/request-status", { role: "MANAGER" }, ({ ctx, params }) => requestStatus(ctx, params.id!));
