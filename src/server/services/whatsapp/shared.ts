import { randomInt } from "node:crypto";
import { hasRole } from "@/server/auth/roles";
import { graph } from "../../adapters/meta/graph";
import { type CardNumber, cardNumber, metaApp, noteApp } from "../../apps";
import type { Ctx } from "../../auth/session";
import { audit } from "../../audit";
import { hashToken } from "../../crypto";
import { db } from "../../db";
import { env } from "../../env";
import { badRequest } from "../../errors";
import { log } from "../../logger";
import { withinLimit } from "../../redis";

/*
 * The company's card number. All customers send their card photos to this one
 * number, and the sender's own number decides whose account a card is saved in.
 * Nothing in a message can choose another account.
 */

/** The secret of the Meta app behind the number. Without one of its own it belongs to the app that customers sign up with. */
export const proofOf = async (n: CardNumber) => n.appSecret ?? (await metaApp())?.appSecret ?? null;

export type Sender = { waId: string | null; bsuid: string | null };
const either = (s: Sender) => [...(s.waId ? [{ waId: s.waId }] : []), ...(s.bsuid ? [{ bsuid: s.bsuid }] : [])];

/** The person a WhatsApp number belongs to: whoever linked it from that phone, or else whoever signs in with it. */
export async function ownerOf(s: Sender) {
  const any = either(s);
  const linked = any.length ? await db.cardInbox.findFirst({ where: { verifiedAt: { not: null }, OR: any }, include: { user: true } }) : null;
  const user = linked?.user ?? (s.waId ? await db.user.findUnique({ where: { phone: `+${s.waId}` } }) : null);
  return user && !user.deletedAt ? user : null;
}

/** The workspaces a person could save cards in, and the one in use: their choice, or else the first they may add to. */
export async function inboxOf(userId: string) {
  const [row, all] = await Promise.all([
    db.cardInbox.findUnique({ where: { userId } }),
    db.membership.findMany({ where: { userId, status: "ACTIVE", organisation: { suspendedAt: null } }, include: { organisation: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
  ]);
  const use = all.find((m) => m.organisationId === row?.organisationId) ?? all.find((m) => hasRole(m.role, "MEMBER")) ?? all[0];
  return { row, orgId: use?.organisationId ?? null, options: all.map((m) => m.organisation) };
}

export async function chooseWorkspace(ctx: Ctx, organisationId: string) {
  if (!(await inboxOf(ctx.userId)).options.some((o) => o.id === organisationId)) throw badRequest("Choose one of your own workspaces.");
  await db.cardInbox.upsert({ where: { userId: ctx.userId }, create: { userId: ctx.userId, organisationId }, update: { organisationId } });
}

// ───────── Linking another phone ─────────

const codeHash = (code: string) => hashToken(`card-link:${code}`);
/** Long, because it is looked up among everyone's codes. The person never types it: a link opens WhatsApp with it. */
export async function linkCode(ctx: Ctx) {
  const n = await cardNumber();
  if (!n) throw badRequest("The WhatsApp number for cards is not set up yet.");
  const code = Array.from({ length: 12 }, () => randomInt(10)).join("");
  const data = { codeHash: codeHash(code), codeExpiresAt: new Date(Date.now() + 10 * 60_000) };
  await db.cardInbox.upsert({ where: { userId: ctx.userId }, create: { userId: ctx.userId, ...data }, update: data });
  return { url: `${chatLink(n)}?text=${encodeURIComponent(`LINK ${code}`)}` };
}
export const chatLink = (n: Pick<CardNumber, "displayNumber">) => `https://wa.me/${n.displayNumber.replace(/\D/g, "")}`;

export async function unlink(ctx: Ctx) {
  await db.cardInbox.updateMany({ where: { userId: ctx.userId }, data: { waId: null, bsuid: null, verifiedAt: null, codeHash: null, codeExpiresAt: null } });
  await audit(ctx, "cards.phone_unlinked");
}

/** Links the phone a code came from. The newest proof wins, so a number that changed hands moves with its phone. */
async function redeem(s: Sender, code: string) {
  if (!(await withinLimit(`card-link:${s.waId ?? s.bsuid}`, 5, 3600))) return false;
  const row = await db.cardInbox.findFirst({ where: { codeHash: codeHash(code), codeExpiresAt: { gt: new Date() } } });
  if (!row) return false;
  await db.$transaction([
    db.cardInbox.updateMany({ where: { userId: { not: row.userId }, OR: either(s) }, data: { waId: null, bsuid: null, verifiedAt: null } }),
    db.cardInbox.update({ where: { userId: row.userId }, data: { ...s, verifiedAt: new Date(), codeHash: null, codeExpiresAt: null } }),
  ]);
  return true;
}

// ───────── Receiving ─────────

/** Answers someone directly, without storing anything about them. */
async function tell(n: CardNumber, s: Sender, body: string) {
  await graph.send(n.phoneNumberId, n.token, { recipient_type: "individual", ...(s.waId ? { to: s.waId } : { recipient: s.bsuid }), type: "text", text: { body, preview_url: false } }, await proofOf(n)).catch((err) => log.warn({ err }, "a stranger could not be answered"));
}

/**
 * Finds the account for a message, or explains to the sender why there is none.
 * `text` is the message's words, which matter only for linking a phone.
 */
export async function routeSender(n: CardNumber, s: Sender, messageId: string, text: string | undefined) {
  if (!s.waId && !s.bsuid) return null;
  const code = /^\s*link\s+(\d{12})\s*$/i.exec(text ?? "")?.[1];
  // Meta can deliver twice, and a code works once, so the second delivery must not say that it failed.
  const first = () => withinLimit(`card-msg:${messageId}`, 1, 86_400);
  if (code) {
    if (await first()) await tell(n, s, (await redeem(s, code)) ? "This WhatsApp is linked. Send me a photo of a business card and I will save it in your account." : "That link has expired. Open Settings, then Cards from WhatsApp, and press the button again.");
    return null;
  }
  const user = await ownerOf(s);
  const orgId = user && (await inboxOf(user.id)).orgId;
  if (user && orgId) return { userId: user.id, orgId };
  log.info({ known: Boolean(user) }, "card number: message from a phone without an account");
  if ((await withinLimit(`card-stranger:${s.waId ?? s.bsuid}`, 2, 3600)) && (await first()))
    await tell(n, s, user ? `Your ${env().APP_NAME} account has no active workspace, so I could not save this.` : `This WhatsApp number has no ${env().APP_NAME} account yet, so I did not save anything.\n\nSign up with this number at ${env().APP_URL} and send the photo again. If you already have an account with another number, open Settings, then Cards from WhatsApp, to link this phone.`);
  return null;
}

/** One thread for each workspace and sender. */
export async function sharedThread(orgId: string, s: Sender, profileName?: string) {
  const sharedKey = `${orgId}:${s.waId ?? s.bsuid}`;
  await db.whatsAppConversation.createMany({ data: [{ organisationId: orgId, sharedKey, ...s, profileName, isAssistant: true }], skipDuplicates: true });
  return db.whatsAppConversation.update({ where: { sharedKey }, data: { ...(profileName ? { profileName } : {}) } });
}

/** The person's thread for reminders: on the workspace's own number if they linked it, or else on the card number. */
export async function assistantThread(orgId: string, userId: string) {
  const newest = { orderBy: { lastInboundAt: "desc" as const } };
  const own = await db.memberPhoneLink.findFirst({ where: { organisationId: orgId, userId, verifiedAt: { not: null } } });
  const c = own && (await db.whatsAppConversation.findFirst({ where: { organisationId: orgId, assetId: { not: null }, isAssistant: true, OR: [{ waId: own.waId ?? "-" }, { bsuid: own.bsuid ?? "-" }] }, ...newest }));
  if (c) return c;
  const rows = await db.whatsAppConversation.findMany({ where: { organisationId: orgId, sharedKey: { not: null } }, ...newest });
  for (const r of rows) if ((await ownerOf(r))?.id === userId) return r;
  return null;
}

export const noteCardNumber = (error: string | null) => noteApp("cards", error);
