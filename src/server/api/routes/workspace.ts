import { z } from "zod";
import { MODULES } from "@/lib/modules";
import { validZone } from "@/lib/when";
import { audit } from "../../audit";
import { db, Prisma } from "../../db";
import { badRequest, conflict } from "../../errors";
import { enqueue, QUEUES, type QueueName } from "../../queues";
import { jobOverview, retryJob } from "../../services/maintenance";
import { prepareTemplate } from "../../services/whatsapp/outbound";
import type { Mapping } from "@/lib/templates";
import { api } from "../router";

const days = z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().int().min(7, "Keep at least 7 days.").max(3650).nullable());
api.patch("workspace", { role: "ADMIN", body: z.object({ name: z.string().trim().min(1).max(100), timezone: z.string().refine(validZone, "Unknown time zone."), defaultCountry: z.string().regex(/^[A-Z]{2}$/, "Use a two-letter country code."), billingEmail: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() || null : v), z.email("Enter a full email address, or leave it empty.").max(254).nullable()), messageRetentionDays: days, mediaRetentionDays: days, bulkScanEnabled: z.boolean(), escalateOverdueHours: z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().int().min(1).max(720).nullable()), mapConsent: z.boolean() }).partial() }, async ({ ctx, body }) => {
  const { mapConsent, ...data } = body;
  await db.organisation.update({ where: { id: ctx.orgId }, data: { ...data, ...(mapConsent !== undefined ? { mapConsentAt: mapConsent ? new Date() : null } : {}) } });
  if (mapConsent === false) await db.contact.updateMany({ where: { organisationId: ctx.orgId }, data: { latitude: null, longitude: null, geocodedAt: null } });
  await audit(ctx, "workspace.updated", undefined, { fields: Object.keys(body) });
});
api.patch("workspace/modules", { role: "ADMIN", body: z.object({ module: z.enum(Object.keys(MODULES) as [keyof typeof MODULES]), enabled: z.boolean() }) }, async ({ ctx, body }) => {
  await db.organisation.update({ where: { id: ctx.orgId }, data: { features: { ...ctx.org.features, [body.module]: body.enabled } } });
  await audit(ctx, "workspace.module", undefined, body);
});
api.put("workspace/reminder-template", { role: "ADMIN", body: z.object({ templateId: z.string().nullable(), mapping: z.record(z.string(), z.object({ text: z.string().max(200) })).default({}) }) }, async ({ ctx, body }) => {
  if (body.templateId) {
    const p = await prepareTemplate(ctx.orgId, body.templateId, body.mapping as Mapping, null, ctx.user.name);
    if (p.template.status !== "APPROVED") throw badRequest("Meta has not approved this template yet.");
    if (p.unsupported) throw badRequest(p.unsupported);
    if (p.missing.length) throw badRequest(`Fill in: ${p.missing.map((s) => s.label).join(", ")}.`);
  }
  await db.organisation.update({ where: { id: ctx.orgId }, data: { reminderTemplateId: body.templateId, reminderTemplateMap: body.templateId ? body.mapping : Prisma.DbNull } });
  await audit(ctx, "workspace.reminder_template", { type: "template", id: body.templateId ?? undefined });
});

api.post("workspace/export", { role: "ADMIN", limit: 3 }, async ({ ctx }) => {
  if (await db.exportJob.findFirst({ where: { organisationId: ctx.orgId, status: { in: ["QUEUED", "RUNNING"] } } })) throw conflict("An export is already being prepared.");
  const j = await db.exportJob.create({ data: { organisationId: ctx.orgId, requestedById: ctx.userId } });
  await audit(ctx, "workspace.export", { type: "export", id: j.id });
  await enqueue("maintenance", "export", { orgId: ctx.orgId, id: j.id });
});
api.post("workspace/delete", { role: "OWNER", body: z.object({ confirm: z.string() }) }, async ({ ctx, body }) => {
  if (body.confirm !== ctx.org.name) throw badRequest("Type the workspace name exactly to confirm.");
  await db.organisation.update({ where: { id: ctx.orgId }, data: { deletionRequestedAt: new Date() } });
  await audit(ctx, "workspace.deletion_requested");
});
api.post("workspace/delete/cancel", { role: "OWNER" }, async ({ ctx }) => {
  await db.organisation.update({ where: { id: ctx.orgId }, data: { deletionRequestedAt: null } });
  await audit(ctx, "workspace.deletion_cancelled");
});

api.get("jobs", { role: "ADMIN" }, ({ ctx }) => jobOverview(ctx.orgId));
api.post("jobs/:queue/:id/retry", { role: "ADMIN" }, async ({ ctx, params }) => {
  if (!QUEUES.includes(params.queue as QueueName)) throw badRequest("Unknown queue.");
  await retryJob(ctx, params.queue as QueueName, params.id!);
});
