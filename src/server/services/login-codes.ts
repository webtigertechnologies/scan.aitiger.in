import { prettyMobile, RESEND_AFTER } from "@/lib/mobile";
import type { CodePurpose } from "@/generated/prisma/enums";
import type { Admin } from "../auth/session";
import { graph, MetaError, type MetaTemplate } from "../adapters/meta/graph";
import { decrypt, encrypt, hashToken, safeEqual, sixDigits } from "../crypto";
import { db } from "../db";
import { testLoginCode } from "../env";
import { AppError, badRequest, conflict, notConfigured } from "../errors";
import { log } from "../logger";
import { withinLimit } from "../redis";
import { record } from "./platform";

/*
 * One-time codes for signing in with a mobile number, and the company's own
 * WhatsApp number that sends them. Customers' WhatsApp connections are separate
 * and are never used here.
 */

const MINUTES = 5;
const TRIES = 5;
const ID = "company";
const TOKEN = "login-sender:token";
const SECRET = "login-sender:app-secret";

// ───────── Codes ─────────

/** "whatsapp" sends real codes, "test" uses the fixed code of a local copy, "off" hides mobile sign-in. */
export async function codeMode(): Promise<"whatsapp" | "test" | "off"> {
  if (await db.loginSender.findFirst({ where: { id: ID, enabled: true }, select: { id: true } })) return "whatsapp";
  return testLoginCode() ? "test" : "off";
}

const hashOf = (id: string, code: string) => hashToken(`login-code:${id}:${code}`);

/**
 * Makes a code and sends it. The answer is the same whether or not an account
 * uses the number. The returned id belongs to this one request, so someone else
 * asking for codes for the same number cannot use up or replace this one.
 */
export async function sendCode(phone: string, purpose: CodePurpose, userId?: string): Promise<{ id: string; testCode?: string }> {
  const mode = purpose === "TEST" ? "whatsapp" : await codeMode();
  if (mode === "off") throw notConfigured("Signing in with a mobile number is not available yet. Use your email.");
  const test = mode === "test" ? testLoginCode()! : undefined;
  if (!test) {
    const k = hashToken(phone);
    if (!(await withinLimit(`code:pause:${k}`, 1, RESEND_AFTER))) throw new AppError(429, "rate_limited", `Wait ${RESEND_AFTER} seconds before asking for another code.`);
    if (!(await withinLimit(`code:hour:${k}`, 5, 3600)) || !(await withinLimit(`code:day:${k}`, 10, 86400))) throw new AppError(429, "rate_limited", "Too many codes were sent to this number. Try again later.");
  }
  const code = test ?? sixDigits();
  const row = await db.loginCode.create({ data: { phone, purpose, userId, codeHash: "", expiresAt: new Date(Date.now() + MINUTES * 60_000) } });
  await db.loginCode.update({ where: { id: row.id }, data: { codeHash: hashOf(row.id, code) } });
  if (test) return { id: row.id, testCode: test };
  try {
    await deliver(phone, code);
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

async function deliver(phone: string, code: string) {
  const s = await db.loginSender.findUnique({ where: { id: ID } });
  if (!s) throw notConfigured("No company number is connected.");
  const text = [{ type: "text", text: code }];
  try {
    await graph.send(s.phoneNumberId, decrypt(s.tokenEnc, TOKEN), {
      recipient_type: "individual",
      to: phone.slice(1),
      type: "template",
      // Meta wants the code twice: in the text and in the button that copies it.
      template: { name: s.templateName, language: { code: s.templateLanguage }, components: [{ type: "body", parameters: text }, { type: "button", sub_type: "url", index: "0", parameters: text }] },
    }, s.appSecretEnc ? decrypt(s.appSecretEnc, SECRET) : null);
  } catch (e) {
    // It may still arrive, so the person should be able to type it.
    if (e instanceof MetaError && e.uncertain) return;
    log.error({ err: e as Error }, "sign-in code not sent");
    await db.loginSender.updateMany({ where: { id: ID }, data: { lastError: e instanceof MetaError ? e.message.slice(0, 500) : "The code could not be sent.", lastErrorAt: new Date() } });
    throw e;
  }
  if (s.lastError) await db.loginSender.updateMany({ where: { id: ID }, data: { lastError: null, lastErrorAt: null } });
}

// ───────── The company number ─────────

export type SenderAccess = { wabaId: string; token: string; appSecret?: string };

/** One value in the text and one button, as Meta makes them for one-time codes. */
const isCodeTemplate = (t: MetaTemplate) => t.category.toUpperCase() === "AUTHENTICATION" && t.status === "APPROVED" && t.components.some((c) => c.type.toUpperCase() === "BUTTONS" && c.buttons?.length === 1);

/** Asks Meta what this access can use. Nothing is stored. */
export async function checkSender(i: SenderAccess) {
  try {
    const proof = i.appSecret || null;
    const [phones, templates] = await Promise.all([graph.phones(i.wabaId, i.token, proof), graph.templates(i.wabaId, i.token, proof)]);
    return {
      phones: phones.map((p) => ({ id: p.id, number: p.display_phone_number ?? p.id, name: p.verified_name ?? null, ready: p.status === "CONNECTED" })),
      templates: templates.filter(isCodeTemplate).map((t) => ({ name: t.name, language: t.language })),
    };
  } catch (e) {
    if (e instanceof MetaError) throw new AppError(502, "meta_error", `Meta: ${e.message}`);
    throw e;
  }
}

/** Saved settings start turned off. They can be turned on once a code sent with them has arrived. */
export async function saveSender(a: Admin, i: SenderAccess & { phoneNumberId: string; templateName: string; templateLanguage: string }) {
  const found = await checkSender(i);
  const phone = found.phones.find((p) => p.id === i.phoneNumberId);
  if (!phone) throw badRequest("That number does not belong to this WhatsApp Business Account.");
  if (!found.templates.some((t) => t.name === i.templateName && t.language === i.templateLanguage)) throw badRequest("Choose an approved authentication template.");
  const data = {
    wabaId: i.wabaId, phoneNumberId: phone.id, displayNumber: phone.number, verifiedName: phone.name,
    tokenEnc: encrypt(i.token, TOKEN), appSecretEnc: i.appSecret ? encrypt(i.appSecret, SECRET) : null,
    templateName: i.templateName, templateLanguage: i.templateLanguage, testedAt: null, enabled: false, lastError: null, lastErrorAt: null,
  };
  await db.$transaction(async (tx) => {
    // A code sent with the old settings must not prove the new ones.
    await tx.loginCode.deleteMany({ where: { purpose: "TEST" } });
    await tx.loginSender.upsert({ where: { id: ID }, create: { id: ID, ...data }, update: data });
    await record(a, "login_sender.saved", { label: phone.number }, { template: i.templateName }, tx);
  });
}

/** For screens. Never holds the stored access. */
export const getSender = () => db.loginSender.findUnique({ where: { id: ID }, select: { wabaId: true, phoneNumberId: true, displayNumber: true, verifiedName: true, templateName: true, templateLanguage: true, testedAt: true, enabled: true, lastError: true, lastErrorAt: true } });
/** People who would have no way to sign in without codes. */
export const mobileOnly = () => db.user.count({ where: { deletedAt: null, phone: { not: null }, passwordHash: null } });

export async function testSender(a: Admin, phone: string) {
  if (!(await getSender())) throw notConfigured("Save the company number first.");
  return sendCode(phone, "TEST", a.userId);
}
export async function confirmTest(a: Admin, id: string, code: string) {
  const phone = await redeemCode(id, code, "TEST", a.userId);
  await db.loginSender.updateMany({ where: { id: ID }, data: { testedAt: new Date() } });
  await record(a, "login_sender.tested", { label: prettyMobile(phone) });
}

export async function setSenderOn(a: Admin, on: boolean) {
  const s = await getSender();
  if (!s) throw notConfigured("Save the company number first.");
  if (on && !s.testedAt) throw conflict("Send yourself a test code and enter it first.");
  // Checked again in the update, in case the settings were replaced a moment ago.
  const r = await db.loginSender.updateMany({ where: { id: ID, ...(on ? { testedAt: { not: null } } : {}) }, data: { enabled: on } });
  if (!r.count) throw conflict("The settings have just changed. Reload the page.");
  await record(a, on ? "login_sender.on" : "login_sender.off", { label: s.displayNumber ?? s.phoneNumberId });
}
export async function removeSender(a: Admin) {
  const s = await getSender();
  if (!s) return;
  await db.loginSender.deleteMany({ where: { id: ID } });
  await record(a, "login_sender.removed", { label: s.displayNumber ?? s.phoneNumberId });
}
