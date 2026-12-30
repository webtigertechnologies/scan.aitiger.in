import { prettyMobile, RESEND_AFTER } from "@/lib/mobile";
import type { CodePurpose } from "@/generated/prisma/enums";
import type { Admin } from "../auth/session";
import { cardNumber } from "../apps";
import { graph, MetaError, type MetaTemplate } from "../adapters/meta/graph";
import { decrypt, encrypt, hashToken, safeEqual, sixDigits } from "../crypto";
import { db } from "../db";
import { onLocalhost, testLoginCode } from "../env";
import { AppError, badRequest, conflict, notConfigured, notFound } from "../errors";
import { log } from "../logger";
import { withinLimit } from "../redis";
import { record } from "./platform";

/*
 * One-time codes for signing in with a mobile number, and the company's own
 * WhatsApp number that sends them. Customers' WhatsApp connections are separate
 * and are never used here.
 */

const MINUTES = 5; // unless the template tells people something else
const TRIES = 5;
/** The number in use, and a new one that still has to pass its test. */
const LIVE = "company";
const DRAFT = "draft";
const TOKEN = "login-sender:token";
const SECRET = "login-sender:app-secret";

// ───────── Codes ─────────

/** "whatsapp" sends real codes, "test" uses the fixed code, "off" means that nobody can get a code. */
export async function codeMode(): Promise<"whatsapp" | "test" | "off"> {
  if (await db.loginSender.findUnique({ where: { id: LIVE }, select: { id: true } })) return "whatsapp";
  return testLoginCode() ? "test" : "off";
}

const hashOf = (id: string, code: string) => hashToken(`login-code:${id}:${code}`);

/**
 * Makes a code and sends it. The answer is the same whether or not an account
 * uses the number. The returned id belongs to this one request, so someone else
 * asking for codes for the same number cannot use up or replace this one.
 */
export async function sendCode(phone: string, purpose: CodePurpose, userId?: string): Promise<{ id: string; test?: boolean; testCode?: string }> {
  const mode = purpose === "TEST" ? "whatsapp" : await codeMode();
  if (mode === "off") throw notConfigured("Sign-in is not open yet, because no WhatsApp number is connected for the codes.");
  const test = mode === "test" ? testLoginCode()! : undefined;
  if (!test) {
    const k = hashToken(phone);
    if (!(await withinLimit(`code:pause:${k}`, 1, RESEND_AFTER))) throw new AppError(429, "rate_limited", `Wait ${RESEND_AFTER} seconds before asking for another code.`);
    if (!(await withinLimit(`code:hour:${k}`, 5, 3600)) || !(await withinLimit(`code:day:${k}`, 10, 86400))) throw new AppError(429, "rate_limited", "Too many codes were sent to this number. Try again later.");
  }
  const code = test ?? sixDigits();
  const which = purpose === "TEST" ? DRAFT : LIVE;
  const minutes = test ? MINUTES : ((await db.loginSender.findUnique({ where: { id: which }, select: { codeMinutes: true } }))?.codeMinutes ?? MINUTES);
  const row = await db.loginCode.create({ data: { phone, purpose, userId, codeHash: "", expiresAt: new Date(Date.now() + minutes * 60_000) } });
  await db.loginCode.update({ where: { id: row.id }, data: { codeHash: hashOf(row.id, code) } });
  // A public site does not show the code to every visitor.
  if (test) return onLocalhost() ? { id: row.id, test: true, testCode: test } : { id: row.id, test: true };
  try {
    await deliver(phone, code, which);
  } catch (e) {
    await db.loginCode.delete({ where: { id: row.id } });
    // Meta's own words help an administrator who is testing. Everyone else gets a way forward.
    if (purpose === "TEST" && e instanceof MetaError) throw new AppError(502, "meta_error", `Meta: ${e.message}`);
    throw new AppError(502, "code_not_sent", "The code could not be sent on WhatsApp. Check the number and try again.");
  }
  return { id: row.id };
}

/** Checks a code and uses it up. Every try is counted before comparing, so parallel guesses do not help. */
export async function redeemCode(id: string, code: string, purpose: CodePurpose, userId?: string): Promise<string> {
  const again = () => badRequest("This code has expired or was already used. Ask for a new one.");
  const open = { id, purpose, userId: userId ?? null, usedAt: null, expiresAt: { gt: new Date() } };
  const counted = await db.loginCode.updateMany({ where: { ...open, attempts: { lt: TRIES } }, data: { attempts: { increment: 1 } } });
  if (!counted.count) throw again();
  const row = await db.loginCode.findUniqueOrThrow({ where: { id } });
  if (!safeEqual(row.codeHash, hashOf(id, code))) throw row.attempts >= TRIES ? badRequest("Too many wrong codes. Ask for a new one.") : badRequest("That code is not right. Check it and try again.");
  const used = await db.loginCode.updateMany({ where: open, data: { usedAt: new Date() } });
  if (!used.count) throw again();
  return row.phone;
}

async function deliver(phone: string, code: string, which: string) {
  const s = await db.loginSender.findUnique({ where: { id: which } });
  if (!s) throw notConfigured("No company number is connected.");
  const text = [{ type: "text", text: code }];
  try {
    await graph.send(s.phoneNumberId, decrypt(s.tokenEnc, TOKEN), {
      recipient_type: "individual",
      to: phone.slice(1),
      type: "template",
      // Meta wants the code twice: in the text and in the button that copies it.
      template: { name: s.templateName, language: { code: s.templateLanguage }, components: [{ type: "body", parameters: s.supportContact ? [...text, { type: "text", text: s.supportContact }] : text }, { type: "button", sub_type: "url", index: "0", parameters: text }] },
    }, s.appSecretEnc ? decrypt(s.appSecretEnc, SECRET) : null);
  } catch (e) {
    // It may still arrive, so the person should be able to type it.
    if (e instanceof MetaError && e.uncertain) return;
    log.error({ err: e as Error }, "sign-in code not sent");
    await db.loginSender.updateMany({ where: { id: which }, data: { lastError: e instanceof MetaError ? e.message.slice(0, 500) : "The code could not be sent.", lastErrorAt: new Date() } });
    throw e;
  }
  if (s.lastError) await db.loginSender.updateMany({ where: { id: which }, data: { lastError: null, lastErrorAt: null } });
}

// ───────── The company number ─────────

export type SenderAccess = { wabaId: string; token?: string; appSecret?: string };

/**
 * What a template for one-time codes needs, or null when it cannot send them.
 * Meta makes these texts itself: the code, then possibly a support contact.
 */
export function codeTemplate(t: Pick<MetaTemplate, "category" | "status" | "components">): { needsContact: boolean; minutes: number } | null {
  const part = (type: string) => t.components.find((c) => c.type.toUpperCase() === type);
  const button = part("BUTTONS")?.buttons;
  const places = new Set(part("BODY")?.text?.match(/\{\{\w+\}\}/g)).size;
  if (t.category.toUpperCase() !== "AUTHENTICATION" || t.status !== "APPROVED" || button?.length !== 1 || places < 1 || places > 2) return null;
  const said = Number(/[?&]code_expiration_minutes=(\d+)/.exec(button[0]!.url ?? "")?.[1] ?? MINUTES);
  // A code that stays valid for long is easier to misuse, whatever the template says.
  return { needsContact: places === 2, minutes: Math.min(Math.max(said, 1), 10) };
}

/** An empty token means the one already saved for this account, here or for the cards. */
async function complete(i: SenderAccess) {
  if (i.token) return { ...i, token: i.token };
  const card = await cardNumber();
  const known = (await senderAccess(i.wabaId)) ?? (card?.wabaId === i.wabaId ? card : null);
  if (!known) throw badRequest("Enter the access token.");
  return { wabaId: i.wabaId, token: known.token, appSecret: i.appSecret || known.appSecret };
}

/** Asks Meta what this access can use. Nothing is stored. */
export async function checkSender(typed: SenderAccess) {
  const i = await complete(typed);
  try {
    const proof = i.appSecret || null;
    const [phones, templates] = await Promise.all([graph.phones(i.wabaId, i.token, proof), graph.templates(i.wabaId, i.token, proof)]);
    return {
      phones: phones.map((p) => ({ id: p.id, number: p.display_phone_number ?? p.id, name: p.verified_name ?? null, ready: p.status === "CONNECTED" })),
      templates: templates.flatMap((t) => {
        const needs = codeTemplate(t);
        return needs ? [{ name: t.name, language: t.language, ...needs }] : [];
      }),
    };
  } catch (e) {
    if (e instanceof MetaError) throw new AppError(502, "meta_error", `Meta: ${e.message}`);
    throw e;
  }
}

/** Saved beside the number in use, which goes on sending until the new one has passed its test and is started. */
export async function saveSender(a: Admin, typed: SenderAccess & { phoneNumberId: string; templateName: string; templateLanguage: string; supportContact?: string }) {
  const i = { ...typed, ...(await complete(typed)) };
  const found = await checkSender(i);
  const phone = found.phones.find((p) => p.id === i.phoneNumberId);
  if (!phone) throw badRequest("That number does not belong to this WhatsApp Business Account.");
  const template = found.templates.find((t) => t.name === i.templateName && t.language === i.templateLanguage);
  if (!template) throw badRequest("Choose an approved authentication template.");
  if (template.needsContact && !i.supportContact) throw badRequest("This template tells people whom to contact. Enter your customer care number.");
  const data = {
    wabaId: i.wabaId, phoneNumberId: phone.id, displayNumber: phone.number, verifiedName: phone.name,
    tokenEnc: encrypt(i.token, TOKEN), appSecretEnc: i.appSecret ? encrypt(i.appSecret, SECRET) : null,
    templateName: i.templateName, templateLanguage: i.templateLanguage,
    supportContact: template.needsContact ? i.supportContact! : null, codeMinutes: template.minutes, testedAt: null, lastError: null, lastErrorAt: null,
  };
  await db.$transaction(async (tx) => {
    // A code sent with the old settings must not prove the new ones.
    await tx.loginCode.deleteMany({ where: { purpose: "TEST" } });
    await tx.loginSender.upsert({ where: { id: DRAFT }, create: { id: DRAFT, ...data }, update: data });
    await record(a, "login_sender.saved", { label: phone.number }, { template: i.templateName }, tx);
  });
}

/** The access already entered for the sign-in number, when the card number belongs to the same account. */
export async function senderAccess(wabaId: string) {
  const s = await db.loginSender.findFirst({ where: { wabaId }, orderBy: { id: "asc" } });
  return s && { token: decrypt(s.tokenEnc, TOKEN), appSecret: s.appSecretEnc ? decrypt(s.appSecretEnc, SECRET) : undefined };
}

/** For screens. Never holds the stored access. */
export async function getSenders() {
  const rows = await db.loginSender.findMany({ select: { id: true, wabaId: true, phoneNumberId: true, displayNumber: true, verifiedName: true, templateName: true, templateLanguage: true, supportContact: true, testedAt: true, lastError: true, lastErrorAt: true } });
  return { live: rows.find((r) => r.id === LIVE) ?? null, draft: rows.find((r) => r.id === DRAFT) ?? null };
}

export async function testSender(a: Admin, phone: string) {
  if (!(await getSenders()).draft) throw notConfigured("Save the company number first.");
  return sendCode(phone, "TEST", a.userId);
}
export async function confirmTest(a: Admin, id: string, code: string) {
  const phone = await redeemCode(id, code, "TEST", a.userId);
  await db.loginSender.updateMany({ where: { id: DRAFT }, data: { testedAt: new Date() } });
  await record(a, "login_sender.tested", { label: prettyMobile(phone) });
}

/** Puts the tested number into use, in place of the one before. */
export async function startSender(a: Admin) {
  await db.$transaction(async (tx) => {
    const d = await tx.loginSender.findUnique({ where: { id: DRAFT } });
    if (!d) throw notConfigured("Save the company number first.");
    if (!d.testedAt) throw conflict("Send yourself a test code and enter it first.");
    await tx.loginSender.deleteMany({ where: { id: LIVE } });
    // The stamp makes sure that these are still the settings that were tested.
    const r = await tx.loginSender.updateMany({ where: { id: DRAFT, testedAt: d.testedAt }, data: { id: LIVE } });
    if (!r.count) throw conflict("The settings have just changed. Reload the page.");
    await record(a, "login_sender.on", { label: d.displayNumber ?? d.phoneNumberId }, undefined, tx);
  });
}

/** Codes are the only way in, so the number in use can be replaced but not removed. While the test code works, there is still a way in. */
export async function removeSender(a: Admin, which: string) {
  const s = which === LIVE || which === DRAFT ? (await getSenders())[which === LIVE ? "live" : "draft"] : null;
  if (!s) throw notFound("Number");
  if (which === LIVE && !testLoginCode()) throw conflict("Nobody could sign in without this number. Connect another one to replace it.");
  await db.loginSender.deleteMany({ where: { id: which } });
  await record(a, "login_sender.removed", { label: s.displayNumber ?? s.phoneNumberId });
}
