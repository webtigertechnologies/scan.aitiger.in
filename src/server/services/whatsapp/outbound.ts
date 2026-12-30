import { isSuspended } from "../../suspended";
import type { OutboundStatus } from "@/generated/prisma/enums";
import { previewTemplate, previewText, resolveValues, sendComponents, templateSlots, unsupportedReason, type Mapping, type TemplateComponent } from "@/lib/templates";
import { graph, MetaError } from "../../adapters/meta/graph";
import { activity, audit, type Actor } from "../../audit";
import { db, Prisma } from "../../db";
import { AppError, badRequest, conflict, notFound, PermanentError } from "../../errors";
import { enqueue } from "../../queues";
import { withinLimit } from "../../redis";
import { contactVars, getContact, mobileIn } from "../contacts";
import { getFile, readFileData } from "../files";
import { meter } from "../usage";
import { cardNumber } from "../../apps";
import { noteTokenFailure, proofFor, tokenOf } from "./connection";
import { noteCardNumber, proofOf } from "./shared";

export const WINDOW_MS = 24 * 3600_000;
export const windowOpen = (lastInboundAt: Date | null) => Boolean(lastInboundAt && Date.now() - lastInboundAt.getTime() < WINDOW_MS);

const convoInclude = { asset: { include: { connection: true } } } satisfies Prisma.WhatsAppConversationInclude;
type Convo = Prisma.WhatsAppConversationGetPayload<{ include: typeof convoInclude }>;

/** The number a thread runs on and the access to it: the workspace's own, or the company's card number. */
export async function lineOf(c: Pick<Convo, "asset">) {
  if (c.asset) {
    const { connection, phoneNumberId } = c.asset;
    return { phone: phoneNumberId, wabaId: connection.wabaId, token: tokenOf(connection), proof: proofFor(connection), failed: (e: unknown) => noteTokenFailure(connection.id, e) };
  }
  const n = await cardNumber();
  if (!n) throw new AppError(409, "not_connected", "The WhatsApp number for cards is not connected.");
  return { phone: n.phoneNumberId, wabaId: n.wabaId, token: n.token, proof: await proofOf(n), failed: async (e: unknown) => { if (e instanceof MetaError && e.tokenInvalid) await noteCardNumber("Meta no longer accepts the access token. Enter a new one."); } };
}

export async function getConversation(orgId: string, id: string): Promise<Convo> {
  const c = await db.whatsAppConversation.findFirst({ where: { id, organisationId: orgId }, include: convoInclude });
  if (!c) throw notFound("Conversation");
  return c;
}

export async function defaultAsset(orgId: string, assetId?: string) {
  const a = await db.whatsAppAsset.findFirst({
    where: { organisationId: orgId, registeredAt: { not: null }, connection: { status: "CONNECTED" }, ...(assetId ? { id: assetId } : {}) },
    orderBy: { isDefault: "desc" },
  });
  if (!a) throw new AppError(409, "not_connected", "WhatsApp is not connected. Connect your number in Integrations first.");
  return a;
}

/** Finds or opens the thread between one of our numbers and a contact. */
export async function conversationFor(orgId: string, contactId: string, assetId?: string) {
  const contact = await getContact(orgId, contactId);
  const asset = await defaultAsset(orgId, assetId);
  // A thread that nobody ever answered may belong to a number that was corrected since, so the mobile number wins over it.
  const mobile = mobileIn(contact.methods);
  const known = await db.whatsAppConversation.findFirst({ where: { contactId, assetId: asset.id, ...(mobile ? { OR: [{ lastInboundAt: { not: null } }, { waId: mobile.normalized.slice(1) }] } : {}) }, orderBy: { lastMessageAt: "desc" } });
  if (known) return known;
  const phone = contact.methods.find((m) => m.kind === "PHONE" && m.normalized.startsWith("+"));
  if (!phone) throw badRequest("This contact has no mobile number. Add one first.");
  const waId = phone.normalized.slice(1);
  const existing = await db.whatsAppConversation.findUnique({ where: { assetId_waId: { assetId: asset.id, waId } } });
  if (existing) return existing.contactId ? existing : db.whatsAppConversation.update({ where: { id: existing.id }, data: { contactId } });
  return db.whatsAppConversation.create({ data: { organisationId: orgId, assetId: asset.id, contactId, waId, profileName: contact.name } });
}

const addresses = (c: { waId: string | null; bsuid: string | null }) => [c.waId, c.bsuid].filter((x): x is string => Boolean(x));
export const isSuppressed = async (orgId: string, c: { waId: string | null; bsuid: string | null }) => Boolean(await db.suppressionRecord.findFirst({ where: { organisationId: orgId, channel: "WHATSAPP", address: { in: addresses(c) } } }));
export async function hasOptIn(contactId: string | null) {
  if (!contactId) return false;
  const last = await db.consentRecord.findFirst({ where: { contactId, channel: "WHATSAPP" }, orderBy: { createdAt: "desc" } });
  return last?.granted === true;
}

/** Business-initiated messages need opt-in, and nobody who opted out gets one. A reply to someone who just wrote does not. */
async function assertMayMessage(orgId: string, c: Convo, isTemplate: boolean) {
  await lineOf(c); // refuses when the number is not connected
  if (!c.asset && isTemplate) throw conflict("Templates are sent from your own WhatsApp Business number, not from the shared card number.");
  if (c.asset?.connection.status === "RESTRICTED" && isTemplate) throw conflict(`Meta has restricted this account. ${c.asset.connection.statusReason ?? ""}`.trim());
  if (c.asset && (c.asset.connection.status === "ACTION_NEEDED" || c.asset.connection.status === "PENDING" || !c.asset.registeredAt)) throw conflict(`WhatsApp needs attention before you can send. ${c.asset.connection.statusReason ?? ""}`.trim());
  if (isTemplate) {
    if (await isSuppressed(orgId, c)) throw conflict("This person opted out of WhatsApp messages.");
    if (!windowOpen(c.lastInboundAt) && !c.isAssistant && !(await hasOptIn(c.contactId))) throw conflict("Record this contact's WhatsApp opt-in before sending a template.");
  } else if (!windowOpen(c.lastInboundAt)) {
    throw new AppError(409, "template_required", "More than 24 hours have passed since this person last wrote. WhatsApp only allows an approved template now.");
  }
}

type NewMessage = { conversationId: string; idempotencyKey: string; kind: string; text: string; payload: Prisma.InputJsonValue; templateId?: string; attachmentId?: string; automationId?: string };

async function queueMessage(a: Actor, m: NewMessage) {
  const key = { organisationId_idempotencyKey: { organisationId: a.orgId, idempotencyKey: m.idempotencyKey } };
  const old = await db.outboundMessage.findUnique({ where: key });
  if (old) return old;
  // The company pays for its own card number, so answers there do not use up a customer's plan.
  if (await db.whatsAppConversation.count({ where: { id: m.conversationId, sharedKey: null } })) await meter(a.orgId, "messages");
  let row;
  try {
    row = await db.outboundMessage.create({ data: { ...m, organisationId: a.orgId, sentById: a.userId } });
  } catch (e) {
    // Two identical requests arrived together. The first one wins.
    if ((e as { code?: string }).code === "P2002") return db.outboundMessage.findUniqueOrThrow({ where: key });
    throw e;
  }
  const c = await db.whatsAppConversation.update({ where: { id: m.conversationId }, data: { lastMessageAt: new Date(), lastPreview: m.text.slice(0, 140) } });
  if (!c.isAssistant) {
    if (c.contactId) await activity(a, { type: "message", summary: m.kind === "template" ? `WhatsApp template: ${m.text.slice(0, 120)}` : `WhatsApp message: ${m.text.slice(0, 120)}`, contactId: c.contactId, conversationId: c.id });
    await audit(a, "whatsapp.message", { type: "conversation", id: c.id }, { kind: m.kind, message: row.id, automationId: m.automationId });
  }
  await enqueue("whatsapp", "send", { orgId: a.orgId, id: row.id });
  return row;
}

export async function sendText(a: Actor, conversationId: string, text: string, idempotencyKey: string) {
  await assertMayMessage(a.orgId, await getConversation(a.orgId, conversationId), false);
  return queueMessage(a, { conversationId, idempotencyKey, kind: "text", text, payload: { type: "text", text: { body: text, preview_url: false } } });
}

/** Up to three reply buttons. Used by the assistant. */
export async function sendButtons(a: Actor, conversationId: string, text: string, buttons: { id: string; title: string }[], idempotencyKey: string) {
  await assertMayMessage(a.orgId, await getConversation(a.orgId, conversationId), false);
  return queueMessage(a, {
    conversationId,
    idempotencyKey,
    kind: "interactive",
    text,
    payload: { type: "interactive", interactive: { type: "button", body: { text: text.slice(0, 1024) }, action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) } } },
  });
}

type CardDetails = { name: string; company?: string | null; title?: string | null; website?: string | null; mobile?: string | null; phones: string[]; emails: string[]; address?: { line?: string | null; city?: string | null; region?: string | null; country?: string | null } | null };

/**
 * WhatsApp's own contact card. Its "Save contact" button puts the person in the
 * phone's address book. Meta shows that button only when a number carries a
 * `wa_id`, so the main number gets one: the mobile number, or else the first
 * number with a country code.
 */
export function contactCard(c: CardDetails) {
  const words = c.name.trim().split(/\s+/);
  const last = words.length > 1 ? words.pop() : undefined;
  const numbers = [...(c.mobile ? [{ phone: c.mobile, type: "Mobile" }] : []), ...c.phones.map((phone) => ({ phone, type: "Work" }))];
  const main = numbers.find((n) => n.phone.startsWith("+"));
  if (!main) return null;
  const a = c.address;
  return {
    name: { formatted_name: c.name, first_name: words.join(" "), ...(last ? { last_name: last } : {}) },
    phones: numbers.map((n) => (n === main ? { ...n, wa_id: n.phone.slice(1) } : n)),
    ...(c.emails.length ? { emails: c.emails.map((email) => ({ email, type: "Work" })) } : {}),
    ...(c.company || c.title ? { org: { ...(c.company ? { company: c.company } : {}), ...(c.title ? { title: c.title } : {}) } } : {}),
    ...(c.website ? { urls: [{ url: c.website, type: "Work" }] } : {}),
    ...(a && (a.line || a.city || a.region || a.country) ? { addresses: [{ ...(a.line ? { street: a.line } : {}), ...(a.city ? { city: a.city } : {}), ...(a.region ? { state: a.region } : {}), ...(a.country ? { country: a.country } : {}), type: "Work" }] } : {}),
  };
}

export async function sendContactCard(a: Actor, conversationId: string, card: NonNullable<ReturnType<typeof contactCard>>, idempotencyKey: string) {
  await assertMayMessage(a.orgId, await getConversation(a.orgId, conversationId), false);
  return queueMessage(a, { conversationId, idempotencyKey, kind: "contacts", text: `Contact card: ${card.name.formatted_name}`, payload: { type: "contacts", contacts: [card] } });
}

const MEDIA_KINDS: Record<string, "image" | "document" | "audio" | "video"> = { "image/jpeg": "image", "image/png": "image", "video/mp4": "video", "audio/ogg": "audio", "audio/mpeg": "audio", "audio/aac": "audio", "audio/amr": "audio", "audio/mp4": "audio" };
const mediaKind = (mime: string) => MEDIA_KINDS[mime] ?? (mime.startsWith("application/") ? "document" : null);

export async function sendMedia(a: Actor, conversationId: string, attachmentId: string, caption: string, idempotencyKey: string) {
  await assertMayMessage(a.orgId, await getConversation(a.orgId, conversationId), false);
  const f = await getFile(a.orgId, attachmentId);
  const type = mediaKind(f.mimeType);
  if (!type) throw badRequest("WhatsApp does not accept this file type. Send a JPG, PNG, PDF, Office file, audio or MP4.");
  if (type === "image" && f.size > 5 * 1024 * 1024) throw badRequest("WhatsApp images can be up to 5 MB.");
  if ((type === "audio" || type === "video") && f.size > 16 * 1024 * 1024) throw badRequest("WhatsApp audio and video can be up to 16 MB.");
  // The media id is filled in by the worker after the upload.
  return queueMessage(a, { conversationId, idempotencyKey, kind: type, text: caption || f.fileName, attachmentId, payload: { type, [type]: { ...(caption && type !== "audio" ? { caption } : {}), ...(type === "document" ? { filename: f.fileName } : {}) } } });
}

export async function prepareTemplate(orgId: string, templateId: string, mapping: Mapping, contactId: string | null, senderName: string) {
  const t = await db.messageTemplate.findFirst({ where: { id: templateId, organisationId: orgId } });
  if (!t) throw notFound("Template");
  const components = t.components as unknown as TemplateComponent[];
  const slots = templateSlots(components);
  const contact = contactId ? await getContact(orgId, contactId) : null;
  const { values, missing } = resolveValues(slots, mapping, contact ? contactVars(contact, senderName) : { "sender.name": senderName });
  return { template: t, components, slots, values, missing, preview: previewTemplate(components, values), unsupported: unsupportedReason({ components, category: t.category }) };
}

export async function sendTemplate(a: Actor, i: { conversationId: string; templateId: string; mapping: Mapping; idempotencyKey: string; senderName: string; automationId?: string }) {
  const c = await getConversation(a.orgId, i.conversationId);
  await assertMayMessage(a.orgId, c, true);
  const p = await prepareTemplate(a.orgId, i.templateId, i.mapping, c.contactId, i.senderName);
  if (p.template.connectionId !== c.asset?.connectionId) throw badRequest("This template belongs to a different WhatsApp Business Account than the sending number.");
  if (p.template.status !== "APPROVED") throw conflict(`Meta reports this template as ${p.template.status.toLowerCase()}. Only approved templates can be sent.`);
  if (p.unsupported) throw badRequest(p.unsupported);
  if (p.missing.length) throw badRequest(`Fill in: ${p.missing.map((s) => s.label).join(", ")}.`);
  const mediaId = p.values["header:media"];
  if (mediaId) await getFile(a.orgId, mediaId);
  return queueMessage(a, {
    conversationId: c.id,
    idempotencyKey: i.idempotencyKey,
    kind: "template",
    text: previewText(p.preview),
    templateId: p.template.id,
    attachmentId: mediaId,
    automationId: i.automationId,
    payload: {
      type: "template",
      template: {
        name: p.template.name,
        language: { code: p.template.language },
        // A placeholder id stands in until the worker uploads the header file.
        components: sendComponents(p.slots, p.values, p.template.parameterFormat === "NAMED", mediaId ? { id: "PENDING_UPLOAD" } : null) as Prisma.InputJsonValue[],
      },
    },
  });
}

/** Worker side. Exactly one worker can move a message from QUEUED to SENDING. */
export async function deliver(id: string, lastAttempt: boolean) {
  const claimed = await db.outboundMessage.updateMany({ where: { id, status: "QUEUED" }, data: { status: "SENDING", attempts: { increment: 1 }, errorCode: null, errorMessage: null } });
  if (!claimed.count) return;
  const m = await db.outboundMessage.findUniqueOrThrow({ where: { id } });
  const finish = (status: OutboundStatus, code?: string | null, message?: string) => db.outboundMessage.updateMany({ where: { id, status: "SENDING" }, data: { status, errorCode: code, errorMessage: message?.slice(0, 1000) } });
  if (await isSuspended(m.organisationId)) {
    await finish("FAILED", "workspace_suspended", "The workspace was suspended before this was sent.");
    return;
  }
  const c = await getConversation(m.organisationId, m.conversationId);
  try {
    // Conditions can change while a message waits, so check them again.
    await assertMayMessage(m.organisationId, c, m.kind === "template");
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    await finish("FAILED", e.code, e.message);
    return;
  }
  const { token, phone, wabaId, proof, failed } = await lineOf(c);
  let sending = false;
  try {
    // Meta allows about one message every six seconds to the same person, with short bursts.
    if (!(await withinLimit(`wa:${phone}`, 60, 1)) || !(await withinLimit(`wa:${phone}:${c.id}`, 15, 60))) throw new MetaError("Waiting for the WhatsApp rate limit.", 130429, null, null, true);
    const payload = structuredClone(m.payload) as Record<string, unknown>;
    if (m.attachmentId) {
      const f = await getFile(m.organisationId, m.attachmentId);
      const up = await graph.uploadMedia(phone, token, { data: await readFileData(f), mime: f.mimeType, name: f.fileName }, proof);
      if (m.kind === "template") {
        const header = (payload.template as { components: { type: string; parameters: Record<string, { id?: string; filename?: string }>[] }[] }).components.find((x) => x.type === "header");
        for (const p of header?.parameters ?? []) for (const k of ["image", "video", "document"]) if (p[k]) p[k] = { id: up.id, ...(k === "document" ? { filename: f.fileName } : {}) };
      } else payload[m.kind] = { ...(payload[m.kind] as object), id: up.id };
    }
    sending = true;
    const r = await graph.send(phone, token, {
      recipient_type: "individual",
      ...(c.waId ? { to: c.waId } : { recipient: c.bsuid }),
      messaging_account_id: wabaId,
      // Comes back on every status webhook, so an uncertain send can still be matched.
      biz_opaque_callback_data: m.id,
      ...payload,
    }, proof);
    const providerId = r.messages[0]!.id;
    await db.outboundMessage.update({ where: { id }, data: { providerId, sentAt: new Date() } });
    // A status webhook may already have moved this on, so only SENDING becomes SENT.
    await finish("SENT");
  } catch (e) {
    await failed(e);
    if (e instanceof MetaError) {
      const code = e.code ? String(e.code) : null;
      if (sending && e.uncertain) {
        await finish("UNKNOWN", code, "Meta did not confirm this message. It may have been delivered, so it was not sent again.");
        return;
      }
      if (e.transient && !lastAttempt) {
        await finish("QUEUED", code, e.message);
        throw e;
      }
      await finish("FAILED", code, e.message);
      throw new PermanentError(e.message);
    }
    await finish(sending ? "UNKNOWN" : "FAILED", null, sending ? "The result was not recorded. It may have been delivered." : (e as Error).message);
    throw new PermanentError((e as Error).message);
  }
}

export async function retryMessage(a: Actor, id: string, confirmUnknown: boolean) {
  const m = await db.outboundMessage.findFirst({ where: { id, organisationId: a.orgId } });
  if (!m) throw notFound("Message");
  if (m.status === "UNKNOWN" && !confirmUnknown) throw conflict("This message may already have been delivered. Confirm that you want to send it again.", { needsConfirm: true });
  await assertMayMessage(a.orgId, await getConversation(a.orgId, m.conversationId), m.kind === "template");
  const r = await db.outboundMessage.updateMany({ where: { id, status: { in: ["FAILED", "UNKNOWN"] }, providerId: null }, data: { status: "QUEUED", errorCode: null, errorMessage: null } });
  if (!r.count) {
    // Meta accepted it once and then failed it, so a new message is the only way to try again.
    if (m.status !== "FAILED") throw badRequest("Only failed messages can be sent again.");
    return queueMessage(a, { conversationId: m.conversationId, idempotencyKey: `retry:${m.id}`, kind: m.kind, text: m.text ?? "", payload: m.payload as Prisma.InputJsonValue, templateId: m.templateId ?? undefined, attachmentId: m.attachmentId ?? undefined });
  }
  await enqueue("whatsapp", "send", { orgId: a.orgId, id });
}

const RANK: Record<string, number> = { QUEUED: 0, SENDING: 0, UNKNOWN: 0, SENT: 1, DELIVERED: 2, READ: 3 };
type StatusEvent = { id: string; status: string; timestamp?: string; recipient_id?: string; recipient_user_id?: string; biz_opaque_callback_data?: string; errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[] };

/** Without a `line` the report is about the company's card number. */
export async function applyStatus(line: { orgId: string; assetId: string } | null, s: StatusEvent) {
  const m = await db.outboundMessage.findFirst({
    where: { ...(line ? { organisationId: line.orgId, conversation: { assetId: line.assetId } } : { conversation: { sharedKey: { not: null } } }), OR: [{ providerId: s.id }, ...(s.biz_opaque_callback_data ? [{ id: s.biz_opaque_callback_data, providerId: null }] : [])] },
  });
  if (!m) return;
  const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
  const next = s.status.toUpperCase();
  const base = { providerId: s.id };
  if (next === "FAILED") {
    const e = s.errors?.[0];
    await db.outboundMessage.updateMany({ where: { id: m.id, status: { notIn: ["DELIVERED", "READ"] } }, data: { ...base, status: "FAILED", errorCode: e?.code ? String(e.code) : null, errorMessage: (e?.error_data?.details ?? e?.message ?? e?.title ?? "Meta reported a failure.").slice(0, 1000) } });
  } else if (next in RANK && RANK[next]! > 0) {
    // Webhooks can arrive out of order. A later state is never replaced by an earlier one.
    const below = Object.keys(RANK).filter((k) => RANK[k]! < RANK[next]!) as OutboundStatus[];
    await db.outboundMessage.updateMany({ where: { id: m.id, status: { in: below } }, data: { ...base, status: next as OutboundStatus, errorCode: null, errorMessage: null } });
    await db.outboundMessage.updateMany({ where: { id: m.id }, data: next === "SENT" ? { sentAt: at } : next === "DELIVERED" ? { deliveredAt: at } : { readAt: at } });
  }
  if (s.recipient_user_id) await db.whatsAppConversation.updateMany({ where: { id: m.conversationId, bsuid: null }, data: { bsuid: s.recipient_user_id } }).catch(() => undefined);
}
