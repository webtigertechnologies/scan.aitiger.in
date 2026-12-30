import { z } from "zod";
import type { Mapping } from "@/lib/templates";
import { VARIABLES, type VarName } from "@/lib/variables";
import { activity, audit } from "../../audit";
import { hashToken, safeEqual, sixDigits, verifyMetaSignature } from "../../crypto";
import { db, type Prisma } from "../../db";
import { webhookSecrets, webhookToken } from "../../apps";
import { redis } from "../../redis";
import { AppError, badRequest, notFound } from "../../errors";
import { log } from "../../logger";
import { assertMember } from "../../services/accounts";
import { getContact } from "../../services/contacts";
import { activate, checkHealth, connectManually, disconnect, findNumbers, finishOnboarding, ownApp, ownWebhook, recordOnboardingExit, startOnboarding } from "../../services/whatsapp/connection";
import { receiveWebhook } from "../../services/whatsapp/inbound";
import { conversationFor, getConversation, prepareTemplate, retryMessage, sendMedia, sendTemplate, sendText } from "../../services/whatsapp/outbound";
import { submitTemplate, syncTemplates, templateInput } from "../../services/whatsapp/templates";
import { api, open, pageOf, paging } from "../router";

// ───────── Meta's webhook ─────────

open.get("webhooks/meta", {}, async ({ req }) => {
  const q = new URL(req.url).searchParams;
  const token = await webhookToken();
  if (q.get("hub.mode") !== "subscribe" || !safeEqual(q.get("hub.verify_token") ?? "", token)) throw new AppError(403, "forbidden", "Verification failed.");
  await redis().set("webhook:confirmed", Date.now()).catch(() => undefined);
  return new Response(q.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
});
open.post("webhooks/meta", { external: true, rawBody: true }, async ({ req }) => {
  const secrets = await webhookSecrets();
  if (!secrets.length) throw new AppError(503, "not_configured", "Meta is not set up on this server.");
  if (Number(req.headers.get("content-length") ?? 0) > 5_000_000) throw new AppError(413, "too_large", "Too large.");
  // The signature covers the exact bytes received, so check it before any parsing.
  const raw = Buffer.from(await req.arrayBuffer());
  if (!secrets.some((s) => verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), s))) {
    await redis().set("webhook:refused", Date.now(), "EX", 7 * 86_400).catch(() => undefined);
    log.warn({ bytes: raw.length }, "webhook with a bad signature was refused");
    throw new AppError(401, "bad_signature", "Signature check failed.");
  }
  await receiveWebhook(raw);
});

/** The address for customers who connect with their own Meta app. Their app secret signs what arrives here. */
open.get("webhooks/meta/:org", {}, async ({ req, params }) => {
  const q = new URL(req.url).searchParams;
  if (q.get("hub.mode") !== "subscribe" || !safeEqual(q.get("hub.verify_token") ?? "", ownWebhook(params.org!).token)) throw new AppError(403, "forbidden", "Verification failed.");
  await redis().set(`webhook:confirmed:${params.org}`, Date.now()).catch(() => undefined);
  return new Response(q.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
});
open.post("webhooks/meta/:org", { external: true, rawBody: true }, async ({ req, params }) => {
  const orgId = params.org!;
  const conns = await db.whatsAppConnection.findMany({ where: { organisationId: orgId, appSecretEnc: { not: null }, status: { not: "DISCONNECTED" } } });
  if (!conns.length) throw new AppError(404, "not_found", "Not found.");
  if (Number(req.headers.get("content-length") ?? 0) > 5_000_000) throw new AppError(413, "too_large", "Too large.");
  const raw = Buffer.from(await req.arrayBuffer());
  const app = conns.map((c) => ownApp(c)!).find((x) => verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), x.secret));
  if (!app) {
    log.warn({ bytes: raw.length, orgId }, "webhook with a bad signature was refused");
    throw new AppError(401, "bad_signature", "Signature check failed.");
  }
  // The company's own app may be entered by hand too. Its events then count as always, card photos included.
  await receiveWebhook(raw, (await webhookSecrets()).includes(app.secret) ? null : { orgId, appId: app.id });
});

// ───────── Connection ─────────

const digits = z.string().regex(/^\d{5,30}$/);
api.post("whatsapp/onboarding", { role: "ADMIN", limit: 10 }, ({ ctx }) => startOnboarding(ctx));
api.post("whatsapp/onboarding/exit", { role: "ADMIN", body: z.object({ state: z.string().max(200), step: z.string().max(200).optional(), error: z.string().max(1000).optional() }) }, ({ ctx, body }) => recordOnboardingExit(ctx, body));
api.post("whatsapp/onboarding/finish", { role: "ADMIN", limit: 10, body: z.object({ state: z.string().max(200), code: z.string().min(1).max(4000), wabaId: digits, phoneNumberId: digits.optional(), businessId: digits.optional() }) }, async ({ ctx, body }) => {
  const c = await finishOnboarding(ctx, body);
  return { id: c.id, status: c.status, statusReason: c.statusReason };
});
const id = (what: string) => z.string().trim().regex(/^\d{5,30}$/, `The ${what} is a long number.`);
const secret = (what: string) => z.string().trim().min(1, `Enter the ${what}.`).max(2000).regex(/^\S+$/, `The ${what} has no spaces.`);
const pin = z.preprocess((v) => v || undefined, z.string().regex(/^\d{6}$/, "The PIN has six digits.").optional());
const manual = z.object({ appId: id("app ID"), appSecret: secret("app secret"), wabaId: id("WhatsApp Business Account ID"), token: secret("access token") });
api.post("whatsapp/manual/numbers", { role: "ADMIN", limit: 10, body: manual }, ({ body }) => findNumbers(body));
api.post("whatsapp/manual", { role: "ADMIN", limit: 10, body: manual.extend({ phoneNumberId: id("phone number ID"), pin }) }, async ({ ctx, body }) => {
  const c = await connectManually(ctx, body);
  return { id: c.id, status: c.status, statusReason: c.statusReason };
});
api.post("whatsapp/connections/:id/activate", { role: "ADMIN", body: z.object({ pin }) }, async ({ ctx, params, body }) => {
  const c = await activate(ctx, params.id!, body.pin);
  return { status: c.status, statusReason: c.statusReason };
});
api.post("whatsapp/connections/:id/check", { role: "MANAGER", limit: 20 }, async ({ ctx, params }) => {
  const c = await checkHealth(ctx.orgId, params.id!);
  return { status: c.status, statusReason: c.statusReason };
});
api.post("whatsapp/connections/:id/disconnect", { role: "ADMIN", body: z.object({ deleteHistory: z.boolean().default(false) }) }, ({ ctx, params, body }) => disconnect(ctx, params.id!, body.deleteHistory));
api.post("whatsapp/numbers/:id/default", { role: "ADMIN" }, async ({ ctx, params }) => {
  const a = await db.whatsAppAsset.findFirst({ where: { id: params.id, organisationId: ctx.orgId, connection: { status: { not: "DISCONNECTED" } } } });
  if (!a) throw notFound("Number");
  await db.$transaction([db.whatsAppAsset.updateMany({ where: { organisationId: ctx.orgId }, data: { isDefault: false } }), db.whatsAppAsset.update({ where: { id: a.id }, data: { isDefault: true } })]);
  await audit(ctx, "whatsapp.default_number", { type: "whatsapp_number", id: a.id });
});

/** A one-time code the teammate sends from their own phone, which proves the number is theirs. */
api.post("whatsapp/link", { limit: 5 }, async ({ ctx }) => {
  const code = sixDigits();
  const data = { codeHash: hashToken(`link:${ctx.orgId}:${code}`), codeExpiresAt: new Date(Date.now() + 10 * 60_000) };
  await db.memberPhoneLink.upsert({ where: { organisationId_userId: { organisationId: ctx.orgId, userId: ctx.userId } }, create: { organisationId: ctx.orgId, userId: ctx.userId, ...data }, update: data });
  return { code };
});
api.del("whatsapp/link", {}, async ({ ctx }) => {
  const l = await db.memberPhoneLink.findUnique({ where: { organisationId_userId: { organisationId: ctx.orgId, userId: ctx.userId } } });
  if (!l) return;
  await db.memberPhoneLink.delete({ where: { id: l.id } });
  await db.whatsAppConversation.updateMany({ where: { organisationId: ctx.orgId, assetId: { not: null }, OR: [{ waId: l.waId ?? "-" }, { bsuid: l.bsuid ?? "-" }] }, data: { isAssistant: false } });
});

// ───────── Templates ─────────

const slotValue = z.union([z.object({ var: z.enum(Object.keys(VARIABLES) as [VarName]) }), z.object({ text: z.string().max(1000) }), z.object({ attachmentId: z.string() })]);
const mapping = z.record(z.string().max(100), slotValue).default({}).transform((m) => m as Mapping);

api.get("whatsapp/templates", {}, async ({ ctx }) => ({ data: await db.messageTemplate.findMany({ where: { organisationId: ctx.orgId, status: { not: "DELETED" } }, orderBy: [{ name: "asc" }, { language: "asc" }] }) }));
api.post("whatsapp/templates/refresh", { limit: 10, body: z.object({ connectionId: z.string() }) }, async ({ ctx, body }) => ({ count: await syncTemplates(ctx.orgId, body.connectionId) }));
api.post("whatsapp/templates", { role: "MANAGER", limit: 20, body: templateInput }, async ({ ctx, body }) => {
  const t = await submitTemplate(ctx, body);
  return { id: t.id, status: t.status };
});
api.post("whatsapp/templates/:id/preview", { role: "VIEWER", body: z.object({ mapping, contactId: z.string().optional() }) }, async ({ ctx, params, body }) => {
  const p = await prepareTemplate(ctx.orgId, params.id!, body.mapping, body.contactId ?? null, ctx.user.name);
  return { preview: p.preview, missing: p.missing.map((s) => s.label), unsupported: p.unsupported };
});
/** Sends a template to the person's own linked WhatsApp, to see how it looks on a phone. */
api.post("whatsapp/templates/:id/test", { role: "MANAGER", limit: 10, body: z.object({ mapping, key: z.string().min(8).max(100) }) }, async ({ ctx, params, body }) => {
  const link = await db.memberPhoneLink.findFirst({ where: { organisationId: ctx.orgId, userId: ctx.userId, verifiedAt: { not: null } } });
  const c = link && (await db.whatsAppConversation.findFirst({ where: { organisationId: ctx.orgId, assetId: { not: null }, isAssistant: true, OR: [{ waId: link.waId ?? "-" }, { bsuid: link.bsuid ?? "-" }] }, orderBy: { lastInboundAt: "desc" } }));
  if (!c) throw badRequest("Link your own WhatsApp in Settings first. Tests go only to your own number.");
  const m = await sendTemplate(ctx, { conversationId: c.id, templateId: params.id!, mapping: body.mapping, idempotencyKey: `test:${body.key}`, senderName: ctx.user.name });
  return { id: m.id };
});

// ───────── Inbox ─────────

const filters = z.object({ view: z.enum(["all", "mine", "unassigned", "resolved"]).default("all"), q: z.string().trim().max(200).optional(), label: z.string().max(40).optional(), unread: z.enum(["1"]).optional() });
export function inboxWhere(orgId: string, userId: string, f: z.infer<typeof filters>): Prisma.WhatsAppConversationWhereInput {
  const like = { contains: f.q ?? "", mode: "insensitive" as const };
  return {
    organisationId: orgId,
    isAssistant: false,
    resolvedAt: f.view === "resolved" ? { not: null } : null,
    ...(f.view === "mine" ? { assigneeId: userId } : f.view === "unassigned" ? { assigneeId: null } : {}),
    ...(f.unread ? { unreadCount: { gt: 0 } } : {}),
    ...(f.label ? { labels: { has: f.label } } : {}),
    ...(f.q ? { OR: [{ profileName: like }, { username: like }, { waId: { contains: f.q.replace(/\D/g, "") || "-" } }, { contact: { name: like } }, { contact: { company: like } }, { inbound: { some: { text: like } } }, { outbound: { some: { text: like } } }] } : {}),
  };
}
export const inboxFilters = filters;

api.get("conversations", { query: filters.extend(paging.shape) }, async ({ ctx, query }) => {
  const where = inboxWhere(ctx.orgId, ctx.userId, query);
  const [rows, total] = await Promise.all([db.whatsAppConversation.findMany({ where, include: { contact: { select: { id: true, name: true } } }, orderBy: { lastMessageAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }), db.whatsAppConversation.count({ where })]);
  return pageOf(rows, total, query);
});
api.post("conversations", { body: z.object({ contactId: z.string(), assetId: z.string().optional() }) }, async ({ ctx, body }) => ({ id: (await conversationFor(ctx.orgId, body.contactId, body.assetId)).id }));

api.patch("conversations/:id", { body: z.object({ assigneeId: z.string().nullable(), resolved: z.boolean(), labels: z.array(z.string().trim().min(1).max(40)).max(10), contactId: z.string().nullable(), read: z.boolean() }).partial() }, async ({ ctx, params, body }) => {
  const c = await getConversation(ctx.orgId, params.id!);
  const say = (summary: string) => activity(ctx, { type: "conversation", summary, conversationId: c.id });
  if (body.assigneeId !== undefined && body.assigneeId !== c.assigneeId) {
    const who = body.assigneeId ? await assertMember(ctx, body.assigneeId) : null;
    await say(who ? `Assigned to ${who.name}` : "Unassigned");
    await audit(ctx, "conversation.assign", { type: "conversation", id: c.id }, { from: c.assigneeId, to: body.assigneeId });
    if (who && who.id !== ctx.userId) await db.notification.create({ data: { organisationId: ctx.orgId, userId: who.id, title: "A conversation was assigned to you", href: `/inbox?c=${c.id}` } });
  }
  if (body.contactId) await getContact(ctx.orgId, body.contactId);
  if (body.contactId !== undefined) await say(body.contactId ? "Linked to a contact" : "Unlinked from the contact");
  if (body.resolved !== undefined && body.resolved !== Boolean(c.resolvedAt)) await say(body.resolved ? "Resolved" : "Reopened");
  await db.whatsAppConversation.update({
    where: { id: c.id },
    data: {
      ...(body.assigneeId !== undefined ? { assigneeId: body.assigneeId } : {}),
      ...(body.contactId !== undefined ? { contactId: body.contactId } : {}),
      ...(body.labels ? { labels: [...new Set(body.labels)] } : {}),
      ...(body.resolved !== undefined ? { resolvedAt: body.resolved ? new Date() : null } : {}),
      ...(body.read !== undefined ? { unreadCount: body.read ? 0 : 1 } : {}),
    },
  });
});
api.post("conversations/:id/notes", { body: z.object({ body: z.string().trim().min(1, "Write a note.").max(5000) }) }, async ({ ctx, params, body }) => {
  await getConversation(ctx.orgId, params.id!);
  await db.conversationNote.create({ data: { organisationId: ctx.orgId, conversationId: params.id!, authorId: ctx.userId, body: body.body } });
});

/** `key` is made once per composed message in the browser, so a double click sends one message. */
const key = z.string().min(8).max(100);
api.post("conversations/:id/messages", { limit: 60, body: z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), key, text: z.string().trim().min(1, "Write a message.").max(4096) }),
  z.object({ type: z.literal("media"), key, attachmentId: z.string(), caption: z.string().trim().max(1024).default("") }),
  z.object({ type: z.literal("template"), key, templateId: z.string(), mapping }),
]) }, async ({ ctx, params, body }) => {
  const id = params.id!;
  const k = `ui:${ctx.userId}:${body.key}`;
  const m = body.type === "text" ? await sendText(ctx, id, body.text, k) : body.type === "media" ? await sendMedia(ctx, id, body.attachmentId, body.caption, k) : await sendTemplate(ctx, { conversationId: id, templateId: body.templateId, mapping: body.mapping, idempotencyKey: k, senderName: ctx.user.name });
  return { id: m.id, status: m.status };
});
api.post("messages/:id/retry", { body: z.object({ confirm: z.boolean().default(false) }) }, async ({ ctx, params, body }) => {
  await retryMessage(ctx, params.id!, body.confirm);
});

// ───────── Opt-outs and automations ─────────

api.post("whatsapp/suppressions", { role: "MANAGER", body: z.object({ phone: z.string().transform((v) => v.replace(/\D/g, "")).pipe(z.string().min(8, "Enter the full number with its country code.").max(15)) }) }, async ({ ctx, body }) => {
  await db.suppressionRecord.create({ data: { organisationId: ctx.orgId, address: body.phone, reason: `Added by ${ctx.user.name}` } });
  await audit(ctx, "whatsapp.opt_out_added", undefined, { phone: body.phone.slice(-4) });
});
api.del("whatsapp/suppressions/:id", { role: "ADMIN" }, async ({ ctx, params }) => {
  const r = await db.suppressionRecord.deleteMany({ where: { id: params.id, organisationId: ctx.orgId } });
  if (!r.count) throw notFound("Opt-out");
  await audit(ctx, "whatsapp.opt_out_removed", { type: "suppression", id: params.id });
});

const automation = z.object({ name: z.string().trim().min(1, "Enter a name.").max(100), templateId: z.string().min(1, "Choose a template."), assetId: z.string().min(1, "Choose a number."), recipient: z.enum(["CONTACT", "MEMBER"]), mapping });
api.post("whatsapp/automations", { role: "MANAGER", body: automation }, async ({ ctx, body }) => {
  const asset = await db.whatsAppAsset.findFirst({ where: { id: body.assetId, organisationId: ctx.orgId } });
  const p = await prepareTemplate(ctx.orgId, body.templateId, body.mapping, null, ctx.user.name);
  if (!asset || p.template.connectionId !== asset.connectionId) throw badRequest("Choose a template and a number from the same WhatsApp Business Account.");
  if (p.unsupported) throw badRequest(p.unsupported);
  const unset = p.slots.filter((s) => !body.mapping[s.key]);
  if (unset.length) throw badRequest(`Fill in: ${unset.map((s) => s.label).join(", ")}.`);
  const r = await db.automation.create({ data: { organisationId: ctx.orgId, createdById: ctx.userId, ...body, mapping: body.mapping as Prisma.InputJsonValue } });
  await audit(ctx, "automation.created", { type: "automation", id: r.id });
  return { id: r.id };
});
api.patch("whatsapp/automations/:id", { role: "MANAGER", body: z.object({ enabled: z.boolean() }) }, async ({ ctx, params, body }) => {
  const r = await db.automation.findFirst({ where: { id: params.id, organisationId: ctx.orgId } });
  if (!r) throw notFound("Automation");
  if (body.enabled) {
    const t = await db.messageTemplate.findFirst({ where: { id: r.templateId, organisationId: ctx.orgId } });
    if (t?.status !== "APPROVED") throw badRequest("Meta has not approved this template yet.");
  }
  await db.automation.update({ where: { id: r.id }, data: { enabled: body.enabled } });
  await audit(ctx, body.enabled ? "automation.enabled" : "automation.disabled", { type: "automation", id: r.id });
});
api.del("whatsapp/automations/:id", { role: "MANAGER" }, async ({ ctx, params }) => {
  const r = await db.automation.deleteMany({ where: { id: params.id, organisationId: ctx.orgId } });
  if (!r.count) throw notFound("Automation");
  await audit(ctx, "automation.deleted", { type: "automation", id: params.id });
});
