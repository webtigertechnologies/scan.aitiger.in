import type { WhatsAppConnection, WhatsAppConversation } from "@/generated/prisma/client";
import { graph, MetaError } from "../../adapters/meta/graph";
import { activity } from "../../audit";
import { hashToken, sha256 } from "../../crypto";
import { db, type Prisma } from "../../db";
import { PermanentError } from "../../errors";
import { log } from "../../logger";
import { enqueue } from "../../queues";
import { redis, withinLimit } from "../../redis";
import { saveFile } from "../files";
import { cardNumber, webhookSecrets } from "../../apps";
import { ownApp } from "./connection";
import { applyStatus, lineOf, sendText } from "./outbound";
import { routeSender, sharedThread } from "./shared";

/* The payload types list only what is read. Meta adds fields over time, and unknown ones are ignored. */
type WaMedia = { id: string; mime_type?: string; caption?: string; filename?: string; voice?: boolean };
type WaMessage = {
  id: string;
  type: string;
  timestamp: string;
  from?: string;
  from_user_id?: string;
  text?: { body: string };
  image?: WaMedia;
  document?: WaMedia;
  audio?: WaMedia;
  video?: WaMedia;
  sticker?: WaMedia;
  button?: { text?: string; payload?: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  reaction?: { message_id: string; emoji?: string };
  location?: { name?: string; address?: string; latitude: number; longitude: number };
  contacts?: { name?: { formatted_name?: string } }[];
  system?: { type?: string; body?: string; wa_id?: string; user_id?: string; previous_user_id?: string };
  errors?: { title?: string; message?: string }[];
};
type WaContact = { wa_id?: string; user_id?: string; profile?: { name?: string; username?: string } };
type Value = {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: WaContact[];
  messages?: WaMessage[];
  /** Written on the phone, in the WhatsApp Business app, with a number that runs in both. */
  message_echoes?: (WaMessage & { to?: string })[];
  statuses?: Parameters<typeof applyStatus>[1][];
  event?: string;
  waba_info?: { waba_id?: string };
  message_template_id?: string | number;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string;
  new_quality_score?: string;
  new_category?: string;
  display_phone_number?: string;
  current_limit?: string;
  restriction_info?: { restriction_type?: string }[];
  disconnection_info?: { reason?: string };
  ban_info?: { waba_ban_state?: string };
};
type Body = { object?: string; entry?: { id: string; changes?: { field: string; value: Value }[] }[] };

/** The customer's app that signed an event. Null is the company's own app. */
export type Signer = { orgId: string; appId: string } | null;

/** Stores the event and returns fast. The same bytes delivered twice create one row. */
export async function receiveWebhook(raw: Buffer, by: Signer = null) {
  const payload = JSON.parse(raw.toString("utf8")) as Body;
  if (payload.object !== "whatsapp_business_account") return;
  // Per signer, so nobody can use up another customer's event by sending the same bytes first.
  const bodyHash = by ? sha256(`${by.orgId}:${by.appId}:${sha256(raw)}`) : sha256(raw);
  const made = await db.webhookEvent.createMany({ data: [{ bodyHash, organisationId: by?.orgId, appId: by?.appId, payload: payload as Prisma.InputJsonValue }], skipDuplicates: true });
  if (!made.count) return;
  const row = await db.webhookEvent.findUniqueOrThrow({ where: { bodyHash }, select: { id: true } });
  await enqueue("webhook-in", "process", { id: row.id });
}

/** Worker side. Every step below can run twice without a second effect. */
export async function processWebhook(id: string) {
  const ev = await db.webhookEvent.findUnique({ where: { id } });
  if (!ev || ev.status === "DONE") return;
  const by = ev.organisationId && ev.appId ? { orgId: ev.organisationId, appId: ev.appId } : null;
  try {
    for (const entry of (ev.payload as Body).entry ?? []) {
      for (const change of entry.changes ?? []) await applyChange(entry.id, change.field, change.value, by);
    }
    await db.webhookEvent.update({ where: { id }, data: { status: "DONE", processedAt: new Date(), error: null, attempts: { increment: 1 } } });
  } catch (e) {
    await db.webhookEvent.update({ where: { id }, data: { status: "FAILED", error: (e as Error).message.slice(0, 500), attempts: { increment: 1 } } });
    throw e;
  }
}

/**
 * A customer knows the secret of their own app and can sign anything with it. So
 * such an event counts only for connections of that app in that workspace, and
 * an event of the company's app only for connections made through it.
 */
async function mayChange(c: WhatsAppConnection, by: Signer) {
  if (by) return c.organisationId === by.orgId && c.appId === by.appId;
  const own = ownApp(c);
  return !own || (await webhookSecrets()).includes(own.secret);
}

async function applyChange(entryId: string, field: string, v: Value, by: Signer) {
  if (field === "messages" || field === "smb_message_echoes") {
    const shared = !by && v.metadata?.phone_number_id ? await cardNumber() : null;
    if (shared && shared.phoneNumberId === v.metadata?.phone_number_id) {
      for (const s of v.statuses ?? []) await applyStatus(null, s);
      for (const m of v.messages ?? []) await receiveCard(shared, m, v.contacts ?? []);
      return;
    }
    const asset = v.metadata?.phone_number_id ? await db.whatsAppAsset.findUnique({ where: { phoneNumberId: v.metadata.phone_number_id }, include: { connection: true } }) : null;
    if (!asset || asset.connection.status === "DISCONNECTED" || !(await mayChange(asset.connection, by))) return log.info({ field }, "webhook for a number that is not connected");
    await db.whatsAppConnection.update({ where: { id: asset.connectionId }, data: { lastWebhookAt: new Date() } });
    for (const s of v.statuses ?? []) await applyStatus({ orgId: asset.organisationId, assetId: asset.id }, s);
    for (const m of v.messages ?? []) await ingest(asset, m, v.contacts ?? []);
    for (const m of v.message_echoes ?? []) await recordEcho(asset, m);
    return;
  }
  const conn = await db.whatsAppConnection.findFirst({ where: { wabaId: { in: [entryId, v.waba_info?.waba_id ?? "-"] }, status: { not: "DISCONNECTED" } } });
  if (!conn || !(await mayChange(conn, by))) return;
  await db.whatsAppConnection.update({ where: { id: conn.id }, data: { lastWebhookAt: new Date() } });
  const template = { connectionId: conn.id, OR: [{ metaId: String(v.message_template_id ?? "-") }, { name: v.message_template_name ?? "-", language: v.message_template_language ?? "-" }] };
  switch (field) {
    case "message_template_status_update":
      if (v.event) await db.messageTemplate.updateMany({ where: template, data: { status: v.event, rejectedReason: v.reason && v.reason !== "NONE" ? v.reason : null } });
      break;
    case "message_template_quality_update":
      await db.messageTemplate.updateMany({ where: template, data: { qualityScore: v.new_quality_score } });
      break;
    case "template_category_update":
      if (v.new_category) await db.messageTemplate.updateMany({ where: template, data: { category: v.new_category } });
      break;
    case "phone_number_quality_update": {
      const digits = v.display_phone_number?.replace(/\D/g, "");
      const mine = (await db.whatsAppAsset.findMany({ where: { connectionId: conn.id } })).find((a) => a.displayPhoneNumber?.replace(/\D/g, "") === digits);
      if (mine) await db.whatsAppAsset.update({ where: { id: mine.id }, data: { messagingLimit: v.current_limit ?? mine.messagingLimit } });
      break;
    }
    case "account_update": {
      const e = v.event ?? "";
      if (e === "PARTNER_REMOVED" || e === "ACCOUNT_DELETED") {
        await db.whatsAppConnection.update({ where: { id: conn.id }, data: { status: "DISCONNECTED", statusReason: `Access was removed in Meta${v.disconnection_info?.reason ? ` (${v.disconnection_info.reason})` : ""}.`, tokenEnc: null, appSecretEnc: null, webhookSubscribedAt: null, disconnectedAt: new Date() } });
        await db.automation.updateMany({ where: { organisationId: conn.organisationId, assetId: { in: (await db.whatsAppAsset.findMany({ where: { connectionId: conn.id } })).map((a) => a.id) } }, data: { enabled: false } });
      } else if (e === "ACCOUNT_RESTRICTION" || (e === "DISABLED_UPDATE" && v.ban_info?.waba_ban_state !== "REINSTATE")) {
        await db.whatsAppConnection.update({ where: { id: conn.id }, data: { status: "RESTRICTED", statusReason: v.restriction_info?.map((r) => r.restriction_type?.toLowerCase().replace(/_/g, " ")).filter(Boolean).join(", ") || "Meta restricted this account. See WhatsApp Manager for details." } });
      } else if (e === "DISABLED_UPDATE") {
        await db.whatsAppConnection.update({ where: { id: conn.id }, data: { status: "CONNECTED", statusReason: null } });
      }
      break;
    }
  }
}

const mediaOf = (m: WaMessage) => m.image ?? m.document ?? m.audio ?? m.video ?? m.sticker;

function textOf(m: WaMessage): string | null {
  if (m.text) return m.text.body;
  if (m.button) return m.button.text ?? null;
  if (m.interactive) return (m.interactive.button_reply ?? m.interactive.list_reply)?.title ?? null;
  if (m.reaction) return m.reaction.emoji ? `Reacted ${m.reaction.emoji}` : "Removed a reaction";
  if (m.location) return [m.location.name, m.location.address, `${m.location.latitude}, ${m.location.longitude}`].filter(Boolean).join(", ");
  if (m.contacts) return `Shared contact: ${m.contacts.map((c) => c.name?.formatted_name).filter(Boolean).join(", ")}`;
  if (m.system) return m.system.body ?? "Account details changed";
  if (m.errors) return "This message type is not supported by WhatsApp's business platform.";
  return mediaOf(m)?.caption ?? null;
}

type Asset = Prisma.WhatsAppAssetGetPayload<{ include: { connection: true } }>;

/** Matches on either identifier, since Meta may leave out the phone number of someone who uses a username. */
async function threadFor(asset: Asset, m: WaMessage, contacts: WaContact[]) {
  const waId = m.from ?? null;
  const bsuid = m.from_user_id ?? contacts.find((c) => c.wa_id && c.wa_id === waId)?.user_id ?? null;
  const who = contacts.find((c) => (waId && c.wa_id === waId) || (bsuid && c.user_id === bsuid));
  const previous = m.system?.previous_user_id;
  const found = await db.whatsAppConversation.findMany({ where: { assetId: asset.id, OR: [{ waId: waId ?? "-" }, { bsuid: bsuid ?? "-" }, { bsuid: previous ?? "-" }] }, orderBy: { lastMessageAt: "desc" } });
  let c = found.find((x) => bsuid && x.bsuid === bsuid) ?? found[0];
  const seen = { profileName: who?.profile?.name, username: who?.profile?.username };
  if (!c) {
    c = await db.whatsAppConversation.create({ data: { organisationId: asset.organisationId, assetId: asset.id, waId, bsuid, ...seen } }).catch(async (e) => {
      const again = await db.whatsAppConversation.findFirst({ where: { assetId: asset.id, OR: [{ waId: waId ?? "-" }, { bsuid: bsuid ?? "-" }] } });
      if (!again) throw e;
      return again;
    });
  } else {
    const id = c.id;
    const free = (k: "waId" | "bsuid", v: string | null) => v && !found.some((x) => x.id !== id && x[k] === v);
    c = await db.whatsAppConversation.update({
      where: { id },
      data: { ...(free("waId", m.system?.wa_id ?? waId) ? { waId: m.system?.wa_id ?? waId } : {}), ...(free("bsuid", m.system?.user_id ?? bsuid) ? { bsuid: m.system?.user_id ?? bsuid } : {}), ...seen },
    });
  }
  if (!c.contactId && c.waId) {
    const method = await db.contactMethod.findFirst({ where: { organisationId: asset.organisationId, kind: "PHONE", normalized: `+${c.waId}`, contact: { archivedAt: null } }, orderBy: { id: "asc" } });
    if (method) c = await db.whatsAppConversation.update({ where: { id: c.id }, data: { contactId: method.contactId } });
  }
  return c;
}

/** Shows a reply that was written on the phone in the same thread as the ones sent from here. */
async function recordEcho(asset: Asset, m: WaMessage & { to?: string }) {
  if (!m.to || m.type === "reaction" || m.type === "system") return;
  const c = await threadFor(asset, { ...m, from: m.to, from_user_id: undefined }, []);
  const [at, text] = [new Date(Number(m.timestamp) * 1000), textOf(m) ?? `[${m.type}]`];
  const made = await db.outboundMessage.createMany({ data: [{ organisationId: asset.organisationId, conversationId: c.id, idempotencyKey: `echo:${m.id}`, providerId: m.id, kind: m.type, text, payload: {}, status: "SENT", createdAt: at, sentAt: at }], skipDuplicates: true });
  if (made.count) await db.whatsAppConversation.update({ where: { id: c.id }, data: { lastMessageAt: new Date(), lastPreview: text.slice(0, 140) } });
}

/** A message to the company's card number. It goes to the sender's own account or nowhere. */
async function receiveCard(n: NonNullable<Awaited<ReturnType<typeof cardNumber>>>, m: WaMessage, contacts: WaContact[]) {
  if (m.type === "system" || (await db.inboundMessage.findUnique({ where: { providerId: m.id }, select: { id: true } }))) return;
  const waId = m.from ?? null;
  const from = { waId, bsuid: m.from_user_id ?? contacts.find((c) => c.wa_id && c.wa_id === waId)?.user_id ?? null };
  await redis().set("cards:last-message", Date.now()).catch(() => undefined);
  const to = await routeSender(n, from, m.id, m.text?.body);
  if (!to) return;
  const c = await sharedThread(to.orgId, from, contacts.find((x) => (waId && x.wa_id === waId) || (from.bsuid && x.user_id === from.bsuid))?.profile?.name);
  await record(c, m, { isAssistant: true });
}

async function ingest(asset: Asset, m: WaMessage, contacts: WaContact[]) {
  const orgId = asset.organisationId;
  if (await db.inboundMessage.findUnique({ where: { providerId: m.id }, select: { id: true } })) return;
  const c = await threadFor(asset, m, contacts);

  const code = m.text && /^\s*link\s+(\d{6})\s*$/i.exec(m.text.body)?.[1];
  if (code) await linkMember(orgId, c, code);
  const link = await db.memberPhoneLink.findFirst({
    where: { organisationId: orgId, verifiedAt: { not: null }, OR: [{ waId: c.waId ?? "-" }, { bsuid: c.bsuid ?? "-" }], user: { memberships: { some: { organisationId: orgId, status: "ACTIVE" } } } },
  });
  const isAssistant = Boolean(link);
  if (!(await record(c, m, { isAssistant, code: Boolean(code) }))) return;
  if (code) {
    await sendText({ orgId, userId: null }, c.id, isAssistant ? "Your WhatsApp is linked. Send a photo of a business card to save a contact, or type menu to see what else you can do." : "That code is not valid or has expired. Open Settings, then WhatsApp assistant, to get a new one.", `link:${m.id}`);
  }
}

/** Stores a message in its thread and starts what follows from it. False when it was stored before. */
async function record(thread: WhatsAppConversation, m: WaMessage, { isAssistant, code = false }: { isAssistant: boolean; code?: boolean }) {
  const orgId = thread.organisationId;
  const media = mediaOf(m);
  const text = textOf(m);
  const sentAt = new Date(Number(m.timestamp) * 1000);
  const isEvent = m.type === "reaction" || m.type === "system";
  const made = await db.inboundMessage.createMany({
    data: [{
      organisationId: orgId,
      conversationId: thread.id,
      providerId: m.id,
      type: m.type,
      text,
      payload: { button: m.button, interactive: m.interactive, reaction: m.reaction, voice: m.audio?.voice, filename: media?.filename } as Prisma.InputJsonValue,
      mediaId: media?.id,
      mediaStatus: media ? "PENDING" : null,
      sentAt,
      // The assistant picks up unhandled messages. Customer messages need no automatic reply.
      handledAt: isAssistant && !isEvent && !code ? null : new Date(),
    }],
    skipDuplicates: true,
  });
  if (!made.count) return false;
  const row = await db.inboundMessage.findUniqueOrThrow({ where: { providerId: m.id } });
  const c = await db.whatsAppConversation.update({
    where: { id: thread.id },
    data: {
      isAssistant,
      ...(isEvent ? {} : { lastInboundAt: !thread.lastInboundAt || sentAt > thread.lastInboundAt ? sentAt : thread.lastInboundAt, resolvedAt: null, unreadCount: { increment: 1 } }),
      lastMessageAt: new Date(),
      lastPreview: (text ?? `[${m.type}]`).slice(0, 140),
    },
  });
  if (!isAssistant && m.text) await optOutOrIn(orgId, c, m.text.body);
  if (media) await enqueue("whatsapp", "media", { orgId, id: row.id });
  else if (isAssistant) await enqueue("whatsapp", "assistant", { orgId, id: c.id });
  if (!isAssistant && c.contactId && !isEvent) await activity({ orgId, userId: null }, { type: "message", summary: "WhatsApp message received", contactId: c.contactId, conversationId: c.id });
  return true;
}

async function linkMember(orgId: string, c: { id: string; waId: string | null; bsuid: string | null }, code: string) {
  // Six digits can be guessed, so each sender gets a few tries an hour.
  if (!(await withinLimit(`link:${c.id}`, 5, 3600)) || !(await withinLimit(`link-org:${orgId}`, 100, 3600))) return;
  const row = await db.memberPhoneLink.findFirst({ where: { organisationId: orgId, codeHash: hashToken(`link:${orgId}:${code}`), codeExpiresAt: { gt: new Date() } } });
  if (!row) return;
  await db.memberPhoneLink.deleteMany({ where: { organisationId: orgId, id: { not: row.id }, OR: [{ waId: c.waId ?? "-" }, { bsuid: c.bsuid ?? "-" }] } });
  await db.memberPhoneLink.update({ where: { id: row.id }, data: { waId: c.waId, bsuid: c.bsuid, verifiedAt: new Date(), codeHash: null, codeExpiresAt: null } });
}

async function optOutOrIn(orgId: string, c: { waId: string | null; bsuid: string | null; contactId: string | null; id: string }, body: string) {
  const word = body.trim().toLowerCase().replace(/[.!]+$/, "");
  const addresses = [c.waId, c.bsuid].filter((x): x is string => Boolean(x));
  if (["stop", "unsubscribe", "opt out", "stop promotions"].includes(word)) {
    await db.suppressionRecord.createMany({ data: addresses.map((address) => ({ organisationId: orgId, address, reason: `Wrote "${body.trim().slice(0, 40)}"` })), skipDuplicates: true });
    if (c.contactId) await db.consentRecord.create({ data: { organisationId: orgId, contactId: c.contactId, granted: false, source: "whatsapp", evidence: body.trim().slice(0, 200) } });
    await activity({ orgId, userId: null }, { type: "consent", summary: "Opted out of WhatsApp messages", contactId: c.contactId, conversationId: c.id });
  } else if (word === "start") {
    await db.suppressionRecord.deleteMany({ where: { organisationId: orgId, channel: "WHATSAPP", address: { in: addresses } } });
    if (c.contactId) await db.consentRecord.create({ data: { organisationId: orgId, contactId: c.contactId, granted: true, source: "whatsapp", evidence: body.trim().slice(0, 200) } });
    await activity({ orgId, userId: null }, { type: "consent", summary: "Opted back in to WhatsApp messages", contactId: c.contactId, conversationId: c.id });
  }
}

/** Downloads one attachment with the credentials of the number that received it. */
export async function fetchMedia(id: string, lastAttempt: boolean) {
  const m = await db.inboundMessage.findUnique({ where: { id }, include: { conversation: { include: { asset: { include: { connection: true } } } } } });
  if (!m?.mediaId || m.mediaStatus === "STORED") return;
  const next = () => (m.conversation.isAssistant ? enqueue("whatsapp", "assistant", { orgId: m.organisationId, id: m.conversationId }) : undefined);
  const fail = async (msg: string) => {
    await db.inboundMessage.update({ where: { id }, data: { mediaStatus: "FAILED", mediaError: msg.slice(0, 300) } });
    await next();
  };
  let line: Awaited<ReturnType<typeof lineOf>> | undefined;
  try {
    line = await lineOf(m.conversation);
    const data = await graph.downloadMedia(m.mediaId, line.phone, line.token, 25 * 1024 * 1024, line.proof);
    const name = (m.payload as { filename?: string } | null)?.filename ?? `whatsapp-${m.type}`;
    const f = await saveFile({ orgId: m.organisationId, data, fileName: name, rule: m.type === "audio" ? "audio" : "media", kind: "whatsapp", contactId: m.conversation.isAssistant ? undefined : (m.conversation.contactId ?? undefined) });
    await db.inboundMessage.update({ where: { id }, data: { attachmentId: f.id, mediaStatus: "STORED", mediaError: null } });
    await next();
  } catch (e) {
    await line?.failed(e);
    const retry = e instanceof MetaError ? e.transient : !("status" in (e as object));
    if (retry && !lastAttempt) throw e;
    await fail((e as Error).message);
    throw new PermanentError((e as Error).message);
  }
}
