import { z } from "zod";
import { authUrl, isGoogleProvider, PROVIDERS } from "../../adapters/google";
import { audit } from "../../audit";
import { encrypt, randomToken, readState } from "../../crypto";
import { db } from "../../db";
import { env } from "../../env";
import { hasRole } from "../../auth/roles";
import { AppError, badRequest, forbidden, notFound } from "../../errors";
import { finishGmail } from "../../services/mailbox";
import { configureSheet, connectCrm, connection, disconnectProvider, finishGoogle, oauthState, resolveCalendarConflict, resolveConflict, retrySync, syncAll } from "../../services/integrations";
import { checkUrl } from "../../services/webhooks-out";
import { enqueue } from "../../queues";
import { api } from "../router";

const GOOGLE_PAGE: Record<string, string> = { google_sheets: "/settings/sheets", google_contacts: "/settings/google-contacts", google_calendar: "/settings/calendar" };
api.post("integrations/google/:provider/connect", { role: "ADMIN" }, async ({ ctx, params }) => {
  if (!isGoogleProvider(params.provider!)) throw notFound("Integration");
  return { url: await authUrl(PROVIDERS[params.provider].scope, oauthState(ctx, params.provider)) };
});
/** One address for every Google sign-in, so that only one has to be registered at Google. */
api.get("integrations/google/callback", { role: "MEMBER" }, async ({ ctx, req }) => {
  const q = new URL(req.url).searchParams;
  const s = readState(q.get("state") ?? "");
  const gmail = s?.kind === "gmail";
  if (!gmail && !hasRole(ctx.role, "ADMIN")) throw forbidden();
  const page = gmail ? "/settings/email" : (GOOGLE_PAGE[s?.provider ?? ""] ?? "/settings");
  const back = (k: string, v: string) => Response.redirect(`${env().APP_URL}${page}?${k}=${encodeURIComponent(v)}`, 303);
  if (q.get("error")) return back("error", q.get("error") === "access_denied" ? "Google access was not allowed." : "Google reported a problem. Try again.");
  try {
    if (gmail) {
      await finishGmail(ctx, q.get("code") ?? "", q.get("state") ?? "");
      return back("connected", "1");
    }
    return back("connected", await finishGoogle(ctx, q.get("code") ?? "", q.get("state") ?? ""));
  } catch (e) {
    if (e instanceof AppError) return back("error", e.message);
    if ((e as Error).name === "GoogleError") return back("error", `Google: ${(e as Error).message}`);
    throw e;
  }
});
api.post("integrations/google/:provider/disconnect", { role: "ADMIN" }, ({ ctx, params }) => disconnectProvider(ctx, params.provider!));
api.post("integrations/crm/:provider/connect", { role: "ADMIN", limit: 10, body: z.record(z.string().max(40), z.string().trim().max(2000)) }, ({ ctx, params, body }) => connectCrm(ctx, params.provider!, body));
api.post("integrations/crm/:provider/disconnect", { role: "ADMIN" }, async ({ ctx, params }) => void (await disconnectProvider(ctx, (await connection(ctx.orgId, params.provider!)).provider)));
api.post("integrations/crm/:provider/sync", { role: "MANAGER", limit: 5 }, async ({ ctx, params }) => ({ queued: await syncAll(ctx, params.provider!) }));
api.post("integrations/google/:provider/sync", { role: "MANAGER", limit: 5 }, async ({ ctx, params }) => ({ queued: await syncAll(ctx, params.provider!) }));
api.post("integrations/sheets/config", { role: "ADMIN", body: z.object({ sheet: z.string().trim().max(500).optional(), tab: z.string().trim().max(100).optional(), columns: z.array(z.string()).max(20).optional() }) }, ({ ctx, body }) => configureSheet(ctx, { ...body, sheet: body.sheet || undefined, tab: body.tab || undefined }));
api.post("integrations/conflicts/:id", { role: "MANAGER", body: z.object({ keep: z.enum(["ours", "theirs"]) }) }, async ({ ctx, params, body }) => {
  const l = await db.externalLink.findFirst({ where: { id: params.id, organisationId: ctx.orgId } });
  if (!l) throw notFound("Conflict");
  await (l.taskId ? resolveCalendarConflict : resolveConflict)(ctx, l.id, body.keep);
});
api.post("integrations/sync-jobs/:id/retry", { role: "MANAGER" }, ({ ctx, params }) => retrySync(ctx.orgId, params.id!));

export const WEBHOOK_EVENTS = ["contact.created", "contact.updated", "task.created", "task.updated", "task.completed"] as const;
api.post("webhook-endpoints", { role: "ADMIN", body: z.object({ url: z.string().trim().max(1000), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, "Choose at least one event.") }) }, async ({ ctx, body }) => {
  checkUrl(body.url);
  if ((await db.webhookEndpoint.count({ where: { organisationId: ctx.orgId } })) >= 10) throw badRequest("You can have up to 10 endpoints.");
  const secret = `whsec_${randomToken()}`;
  const e = await db.webhookEndpoint.create({ data: { organisationId: ctx.orgId, url: body.url, events: body.events, secretEnc: encrypt(secret, `webhook:${ctx.orgId}`) } });
  await audit(ctx, "webhook.created", { type: "webhook", id: e.id }, { host: new URL(body.url).host });
  return { id: e.id, secret };
});
api.patch("webhook-endpoints/:id", { role: "ADMIN", body: z.object({ enabled: z.boolean() }) }, async ({ ctx, params, body }) => {
  const r = await db.webhookEndpoint.updateMany({ where: { id: params.id, organisationId: ctx.orgId }, data: body });
  if (!r.count) throw notFound("Endpoint");
  await audit(ctx, body.enabled ? "webhook.enabled" : "webhook.disabled", { type: "webhook", id: params.id });
});
api.del("webhook-endpoints/:id", { role: "ADMIN" }, async ({ ctx, params }) => {
  const r = await db.webhookEndpoint.deleteMany({ where: { id: params.id, organisationId: ctx.orgId } });
  if (!r.count) throw notFound("Endpoint");
  await audit(ctx, "webhook.deleted", { type: "webhook", id: params.id });
});
api.post("webhook-deliveries/:id/retry", { role: "ADMIN" }, async ({ ctx, params }) => {
  const r = await db.webhookDelivery.updateMany({ where: { id: params.id, organisationId: ctx.orgId, status: "FAILED" }, data: { status: "PENDING", error: null } });
  if (!r.count) throw badRequest("Only failed deliveries can be sent again.");
  await enqueue("webhook-out", "deliver", { orgId: ctx.orgId, id: params.id });
});

const template = z.object({ name: z.string().trim().min(1, "Enter a name.").max(100), subject: z.string().trim().min(1, "Write a subject.").max(200), body: z.string().trim().min(1, "Write a message.").max(20_000) });
api.post("email-templates", { role: "MANAGER", body: template }, async ({ ctx, body }) => ({ id: (await db.emailTemplate.create({ data: { ...body, organisationId: ctx.orgId } })).id }));
api.del("email-templates/:id", { role: "MANAGER" }, async ({ ctx, params }) => {
  if (!(await db.emailTemplate.deleteMany({ where: { id: params.id, organisationId: ctx.orgId } })).count) throw notFound("Email template");
});
