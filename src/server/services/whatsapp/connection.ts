import type { WhatsAppConnection } from "@/generated/prisma/client";
import { graph, MetaError } from "../../adapters/meta/graph";
import { audit, type Actor } from "../../audit";
import { decrypt, encrypt, hashToken, randomToken, sixDigits } from "../../crypto";
import { db } from "../../db";
import { cardNumber, metaApp } from "../../apps";
import { env } from "../../env";
import { AppError, badRequest, conflict, notConfigured, notFound } from "../../errors";
import { log } from "../../logger";
import { enqueue } from "../../queues";
import { removeFiles } from "../files";

export const REQUIRED_SCOPES = ["whatsapp_business_management", "whatsapp_business_messaging"];
const tokenCtx = (orgId: string, wabaId: string) => `wa-token:${orgId}:${wabaId}`;

export function tokenOf(c: Pick<WhatsAppConnection, "organisationId" | "wabaId" | "tokenEnc" | "status">) {
  if (!c.tokenEnc || c.status === "DISCONNECTED") throw new AppError(409, "not_connected", "WhatsApp is not connected. Connect it again in Integrations.");
  return decrypt(c.tokenEnc, tokenCtx(c.organisationId, c.wabaId));
}

/** What the browser needs to open Meta's window. Holds no secret. */
export async function startOnboarding(a: Actor) {
  const m = await metaApp();
  if (!m) throw notConfigured("Connecting WhatsApp is not open yet. The people who run this app still have to set it up.");
  const state = randomToken();
  await db.whatsAppOnboarding.create({ data: { organisationId: a.orgId, userId: a.userId!, stateHash: hashToken(state), expiresAt: new Date(Date.now() + 60 * 60_000) } });
  return { state, appId: m.appId, configId: m.configId, graphVersion: env().META_GRAPH_API_VERSION, signupVersion: m.signupVersion };
}

export async function recordOnboardingExit(a: Actor, i: { state: string; step?: string; error?: string }) {
  await db.whatsAppOnboarding.updateMany({
    where: { organisationId: a.orgId, userId: a.userId!, stateHash: hashToken(i.state), status: "STARTED" },
    data: { status: i.error ? "ERROR" : "CANCELLED", detail: { step: i.step?.slice(0, 100), error: i.error?.slice(0, 500) } },
  });
}

/**
 * Finishes Embedded Signup. The ids sent by the browser are only hints: the
 * token exchange, granted scopes and phone list from Meta decide what is stored.
 */
export async function finishOnboarding(a: Actor, i: { state: string; code: string; wabaId: string; phoneNumberId?: string; businessId?: string }) {
  const claimed = await db.whatsAppOnboarding.updateMany({
    where: { organisationId: a.orgId, userId: a.userId!, stateHash: hashToken(i.state), status: "STARTED", expiresAt: { gt: new Date() } },
    data: { status: "EXCHANGING" },
  });
  if (!claimed.count) throw badRequest("This connection attempt has expired. Start again.");
  const done = (status: string, detail?: object) => db.whatsAppOnboarding.updateMany({ where: { stateHash: hashToken(i.state) }, data: { status, detail } });
  try {
    const { access_token: token } = await graph.exchangeCode(i.code);
    const info = await graph.debugToken(token);
    const scopes = info.scopes ?? info.granular_scopes?.map((g) => g.scope) ?? [];
    const missing = REQUIRED_SCOPES.filter((s) => !scopes.includes(s));
    if (missing.length) throw badRequest(`Meta did not grant: ${missing.join(", ")}. Start again and allow all requested permissions.`);
    const targets = info.granular_scopes?.find((g) => g.scope === "whatsapp_business_management")?.target_ids;
    if (targets?.length && !targets.includes(i.wabaId)) throw badRequest("The authorisation does not cover this WhatsApp Business Account.");
    const waba = await graph.waba(i.wabaId, token);
    const phones = await graph.phones(i.wabaId, token);
    if (i.phoneNumberId && !phones.some((p) => p.id === i.phoneNumberId)) throw badRequest("That phone number does not belong to this WhatsApp Business Account.");

    if ((await cardNumber())?.wabaId === i.wabaId) throw conflict("This WhatsApp Business Account holds the number that all customers send their cards to, so it cannot belong to one workspace.");
    const elsewhere = await db.whatsAppConnection.findFirst({ where: { wabaId: i.wabaId, organisationId: { not: a.orgId }, status: { not: "DISCONNECTED" } } });
    if (elsewhere) throw conflict("This WhatsApp Business Account is already connected to another workspace. Disconnect it there first.");

    const data = {
      businessId: i.businessId ?? waba.owner_business_info?.id,
      name: waba.name,
      tokenEnc: encrypt(token, tokenCtx(a.orgId, i.wabaId)),
      tokenExpiresAt: info.expires_at ? new Date(info.expires_at * 1000) : null,
      scopes,
      status: "PENDING" as const,
      statusReason: null,
      disconnectedAt: null,
      connectedById: a.userId,
    };
    const conn = await db.whatsAppConnection.upsert({
      where: { organisationId_wabaId: { organisationId: a.orgId, wabaId: i.wabaId } },
      create: { ...data, organisationId: a.orgId, wabaId: i.wabaId },
      update: data,
    });
    await savePhones(conn, phones, i.phoneNumberId);
    await audit(a, "whatsapp.authorised", { type: "whatsapp", id: conn.id }, { wabaId: i.wabaId });
    await done("AUTHORISED", { wabaId: i.wabaId });
    return await activate(a, conn.id);
  } catch (e) {
    await done("ERROR", { error: (e as Error).message.slice(0, 500) });
    if (e instanceof MetaError) throw new AppError(502, "meta_error", `Meta: ${e.message}`);
    throw e;
  }
}

async function savePhones(conn: WhatsAppConnection, phones: Awaited<ReturnType<typeof graph.phones>>, preferred?: string) {
  for (const p of phones) {
    const data = {
      connectionId: conn.id,
      organisationId: conn.organisationId,
      displayPhoneNumber: p.display_phone_number,
      verifiedName: p.verified_name,
      qualityRating: p.quality_rating,
      messagingLimit: p.whatsapp_business_manager_messaging_limit,
    };
    // A number left over from a disconnected workspace starts fresh here, without its old threads.
    const old = await db.whatsAppAsset.findUnique({ where: { phoneNumberId: p.id } });
    if (old && old.organisationId !== conn.organisationId) await db.whatsAppAsset.update({ where: { id: old.id }, data: { phoneNumberId: `released:${old.id}` } });
    // Meta reports CONNECTED for numbers that are already registered with Cloud API.
    const registered = p.status === "CONNECTED" ? { registeredAt: new Date() } : {};
    await db.whatsAppAsset.upsert({ where: { phoneNumberId: p.id }, create: { ...data, ...registered, phoneNumberId: p.id }, update: { ...data, ...registered } });
  }
  const mine = await db.whatsAppAsset.findMany({ where: { organisationId: conn.organisationId, connection: { status: { not: "DISCONNECTED" } } } });
  const pick = mine.find((m) => m.phoneNumberId === preferred) ?? (mine.some((m) => m.isDefault) ? null : mine[0]);
  if (pick) {
    await db.whatsAppAsset.updateMany({ where: { organisationId: conn.organisationId }, data: { isDefault: false } });
    await db.whatsAppAsset.update({ where: { id: pick.id }, data: { isDefault: true } });
  }
}

/** Subscribes webhooks and registers numbers. Safe to run again after fixing a problem. */
export async function activate(a: Actor, id: string, pin?: string) {
  const conn = await getConnection(a.orgId, id);
  const token = tokenOf(conn);
  const problems: string[] = [];
  let subscribed = conn.webhookSubscribedAt;
  try {
    await graph.subscribe(conn.wabaId, token);
    subscribed = new Date();
  } catch (e) {
    subscribed = null;
    problems.push(`Webhook subscription failed: ${(e as Error).message}`);
  }
  const assets = await db.whatsAppAsset.findMany({ where: { connectionId: id } });
  if (!assets.length) problems.push("No phone number was added. Open Meta's window again and add one.");
  for (const p of assets.filter((x) => !x.registeredAt)) {
    const usePin = pin ?? (p.pinEnc ? decrypt(p.pinEnc, `wa-pin:${p.id}`) : sixDigits());
    try {
      await graph.register(p.phoneNumberId, token, usePin);
      await db.whatsAppAsset.update({ where: { id: p.id }, data: { registeredAt: new Date(), pinEnc: encrypt(usePin, `wa-pin:${p.id}`) } });
    } catch (e) {
      const m = e as MetaError;
      problems.push(`${p.displayPhoneNumber ?? "The number"} could not be registered: ${m.message}${[133005, 133006, 133008].includes(m.code ?? 0) ? " Enter the number's existing two-step PIN and try again." : ""}`);
    }
  }
  const updated = await db.whatsAppConnection.update({
    where: { id },
    data: { status: problems.length ? "ACTION_NEEDED" : "CONNECTED", statusReason: problems.join(" ") || null, webhookSubscribedAt: subscribed, lastCheckedAt: new Date() },
  });
  await audit(a, "whatsapp.activated", { type: "whatsapp", id }, { status: updated.status });
  if (updated.status === "CONNECTED") await enqueue("whatsapp", "templates", { orgId: a.orgId, id });
  return updated;
}

export async function getConnection(orgId: string, id: string) {
  const c = await db.whatsAppConnection.findFirst({ where: { id, organisationId: orgId } });
  if (!c) throw notFound("WhatsApp connection");
  return c;
}

/** Records a dead token once, so screens show it and sends stop. */
export async function noteTokenFailure(connectionId: string, e: unknown) {
  if (e instanceof MetaError && e.tokenInvalid) {
    await db.whatsAppConnection.updateMany({ where: { id: connectionId, status: { not: "DISCONNECTED" } }, data: { status: "ACTION_NEEDED", statusReason: "Meta no longer accepts this authorisation. Reconnect WhatsApp." } });
  }
}

export async function checkHealth(orgId: string, id: string) {
  const conn = await getConnection(orgId, id);
  const token = tokenOf(conn);
  try {
    const info = await graph.debugToken(token);
    const scopes = info.scopes ?? conn.scopes;
    const missing = REQUIRED_SCOPES.filter((s) => !scopes.includes(s));
    const subscribed = await graph.isSubscribed(conn.wabaId, token);
    await savePhones(conn, await graph.phones(conn.wabaId, token));
    const unregistered = await db.whatsAppAsset.count({ where: { connectionId: id, registeredAt: null } });
    const reason = [missing.length && `Permission missing: ${missing.join(", ")}.`, !subscribed && "Webhooks are not subscribed.", unregistered && "A phone number is not registered yet."].filter(Boolean).join(" ");
    // A restriction is reported by webhook and is lifted the same way, so a clean check must not hide it.
    const status = reason ? "ACTION_NEEDED" : conn.status === "RESTRICTED" ? "RESTRICTED" : "CONNECTED";
    return db.whatsAppConnection.update({
      where: { id },
      data: { scopes, status, statusReason: status === "RESTRICTED" ? conn.statusReason : reason || null, webhookSubscribedAt: subscribed ? (conn.webhookSubscribedAt ?? new Date()) : null, tokenExpiresAt: info.expires_at ? new Date(info.expires_at * 1000) : null, lastCheckedAt: new Date() },
    });
  } catch (e) {
    await noteTokenFailure(id, e);
    if (e instanceof MetaError) throw new AppError(502, "meta_error", `Meta: ${e.message}`);
    throw e;
  }
}

/** Stops sends first, then cleans up at Meta. Local credentials are erased even if Meta cannot be reached. */
export async function disconnect(a: Actor, id: string, deleteHistory: boolean) {
  const conn = await getConnection(a.orgId, id);
  if (conn.status === "DISCONNECTED") throw badRequest("WhatsApp is already disconnected.");
  const token = conn.tokenEnc ? tokenOf(conn) : null;
  const assets = await db.whatsAppAsset.findMany({ where: { connectionId: id }, select: { id: true } });
  const assetIds = assets.map((x) => x.id);
  await db.$transaction(async (tx) => {
    await tx.whatsAppConnection.update({ where: { id }, data: { status: "DISCONNECTED", statusReason: null, tokenEnc: null, tokenExpiresAt: null, webhookSubscribedAt: null, disconnectedAt: new Date() } });
    await tx.whatsAppAsset.updateMany({ where: { connectionId: id }, data: { pinEnc: null, registeredAt: null, isDefault: false } });
    await tx.automation.updateMany({ where: { organisationId: a.orgId, assetId: { in: assetIds } }, data: { enabled: false } });
    await tx.outboundMessage.updateMany({ where: { status: "QUEUED", conversation: { assetId: { in: assetIds } } }, data: { status: "FAILED", errorMessage: "WhatsApp was disconnected before this was sent." } });
    await audit(a, "whatsapp.disconnected", { type: "whatsapp", id }, { deleteHistory }, tx);
  });
  const warnings: string[] = [];
  if (token) {
    await graph.unsubscribe(conn.wabaId, token).catch((e) => warnings.push(`Webhook unsubscribe failed: ${(e as Error).message}`));
    await graph.revoke(token).catch((e) => warnings.push(`Meta did not confirm that access was revoked: ${(e as Error).message}`));
  }
  if (warnings.length) log.warn({ connectionId: id, warnings }, "disconnect left work at Meta");
  if (deleteHistory) {
    const msgs = await db.inboundMessage.findMany({ where: { conversation: { assetId: { in: assetIds } }, attachmentId: { not: null } }, select: { attachmentId: true } });
    await removeFiles(await db.attachment.findMany({ where: { organisationId: a.orgId, contactId: null, id: { in: msgs.map((m) => m.attachmentId!) } } }));
    await db.whatsAppConversation.deleteMany({ where: { assetId: { in: assetIds } } });
    await db.messageTemplate.deleteMany({ where: { connectionId: id } });
  }
  return { warnings };
}
