import { z } from "zod";
import { DEFAULT_AUTO_EMAIL, MAIL_PROVIDERS } from "@/lib/mail";
import { fillMessage } from "@/lib/prefs";
import { activity, audit, type Actor } from "../audit";
import type { Mail } from "../adapters/email";
import { checkSmtp, MailboxAuthError, microsoftSignIn, sendMicrosoft, sendSmtp } from "../adapters/email/mailbox";
import type { Ctx } from "../auth/session";
import { decrypt, encrypt, hashToken, readState, safeEqual, signState } from "../crypto";
import { db } from "../db";
import { env } from "../env";
import { badRequest, notFound, PermanentError } from "../errors";
import { enqueue } from "../queues";
import { contactVars, getContact } from "./contacts";
import { cardLink } from "./prefs";

const secretCtx = (orgId: string, userId: string) => `mailbox:${orgId}:${userId}`;
const key = (orgId: string, userId: string) => ({ organisationId_userId: { organisationId: orgId, userId } });

/** The person's own mailbox, when it can send. */
export const mailboxOf = (orgId: string, userId: string) => db.mailbox.findFirst({ where: { organisationId: orgId, userId, status: "CONNECTED" } });

const hostName = z.string().trim().toLowerCase().max(253);
export const mailboxInput = z.object({
  provider: z.enum(Object.keys(MAIL_PROVIDERS) as [keyof typeof MAIL_PROVIDERS]),
  address: z.string().trim().toLowerCase().pipe(z.email("Enter your email address.").max(254)),
  fromName: z.string().trim().min(1, "Enter the name people should see.").max(100),
  password: z.string().min(1, "Enter the password.").max(500),
  host: hostName.optional(),
  port: z.coerce.number().refine((p) => p === 465 || p === 587, "Use port 465 or 587.").optional(),
  username: z.string().trim().max(254).optional(),
});

async function store(ctx: Ctx, data: { kind: "smtp" | "microsoft"; address: string; fromName: string; secret: string; host?: string; port?: number; username?: string }) {
  const { secret, ...rest } = data;
  const all = { host: null, port: null, username: null, ...rest, secretEnc: encrypt(secret, secretCtx(ctx.orgId, ctx.userId)), status: "CONNECTED", statusReason: null };
  await db.mailbox.upsert({ where: key(ctx.orgId, ctx.userId), create: { ...all, organisationId: ctx.orgId, userId: ctx.userId, autoSubject: DEFAULT_AUTO_EMAIL.subject, autoBody: DEFAULT_AUTO_EMAIL.body }, update: all });
  await audit(ctx, "mailbox.connected", { type: "mailbox" }, { address: data.address, kind: data.kind });
}

export async function connectSmtp(ctx: Ctx, i: z.infer<typeof mailboxInput>) {
  const preset = MAIL_PROVIDERS[i.provider];
  const host = preset.host || i.host;
  if (!host || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw badRequest("Enter the name of your mail server, such as mail.example.com.");
  const port = preset.host ? 465 : (i.port ?? 465);
  // Google shows app passwords in groups of four, and people copy the spaces too.
  const password = i.provider === "gmail" ? i.password.replace(/\s/g, "") : i.password;
  const username = i.username || i.address;
  await checkSmtp({ host, port, username, password, from: { name: i.fromName, address: i.address } });
  await store(ctx, { kind: "smtp", address: i.address, fromName: i.fromName, secret: password, host, port, username });
}

export const microsoftState = (ctx: Ctx) => signState({ kind: "mailbox", org: ctx.orgId, user: ctx.userId, session: ctx.sessionId });
export async function finishMicrosoft(ctx: Ctx, code: string, state: string) {
  const s = readState(state);
  // Tied to this browser session, so a link from someone else cannot attach their mailbox here.
  if (!s || s.kind !== "mailbox" || s.session !== ctx.sessionId || s.org !== ctx.orgId) throw badRequest("This connection attempt has expired. Start again.");
  const me = await microsoftSignIn(code);
  await store(ctx, { kind: "microsoft", address: me.address, fromName: me.name || ctx.user.name, secret: me.refresh });
}

export async function disconnectMailbox(ctx: Ctx) {
  const r = await db.mailbox.deleteMany({ where: { organisationId: ctx.orgId, userId: ctx.userId } });
  if (!r.count) throw notFound("Mailbox");
  await db.emailMessage.updateMany({ where: { organisationId: ctx.orgId, sentById: ctx.userId, fromMailbox: true, status: "QUEUED" }, data: { status: "CANCELLED", error: "The mailbox was disconnected before this was sent." } });
  await audit(ctx, "mailbox.disconnected", { type: "mailbox" });
}

export const autoInput = z.object({ autoOn: z.boolean(), autoSubject: z.string().trim().min(1, "Write a subject.").max(200), autoBody: z.string().trim().min(1, "Write a message.").max(5000) });
export async function saveAuto(ctx: Ctx, i: z.infer<typeof autoInput>) {
  const r = await db.mailbox.updateMany({ where: { organisationId: ctx.orgId, userId: ctx.userId }, data: i });
  if (!r.count) throw badRequest("Connect your email address first.");
  await audit(ctx, i.autoOn ? "mailbox.auto_on" : "mailbox.auto_off", { type: "mailbox" });
}

/** Sends to the person's own address only, so they can see what others will get. */
export async function sendTest(ctx: Ctx) {
  const box = await mailboxOf(ctx.orgId, ctx.userId);
  if (!box) throw badRequest("Connect your email address first.");
  await sendFromMailbox(ctx.orgId, ctx.userId, { to: box.address, subject: `Test from ${env().APP_NAME}`, text: `Your mailbox is connected. Emails you send from ${env().APP_NAME} come from this address.` }).catch((e) => {
    throw e instanceof PermanentError ? badRequest(e.message) : e;
  });
}

/** Worker side, and for the test message. */
export async function sendFromMailbox(orgId: string, userId: string, m: Mail) {
  const b = await db.mailbox.findUnique({ where: key(orgId, userId) });
  if (!b) throw new PermanentError("The sender's mailbox is no longer connected.");
  if (b.status !== "CONNECTED") throw new PermanentError("The sender's mailbox needs to be connected again.");
  const cx = secretCtx(orgId, userId);
  const from = { name: b.fromName, address: b.address };
  const secret = decrypt(b.secretEnc, cx);
  try {
    if (b.kind === "microsoft") return await sendMicrosoft(secret, from, m, (fresh) => db.mailbox.updateMany({ where: { id: b.id }, data: { secretEnc: encrypt(fresh, cx) } }));
    return await sendSmtp({ host: b.host!, port: b.port!, username: b.username!, password: secret, from }, m);
  } catch (e) {
    if (e instanceof MailboxAuthError) {
      await db.mailbox.updateMany({ where: { id: b.id }, data: { status: "ACTION_NEEDED", statusReason: `${e.message} Connect it again to keep sending.` } });
      await db.notification.create({ data: { organisationId: orgId, userId, title: "Your email needs to be connected again", body: e.message, href: "/settings/email" } });
    }
    throw e;
  }
}

// ───────── The email that follows a scanned card ─────────

const sign = (body: string) => hashToken(`optout:${body}`);
export function optOutLink(orgId: string, address: string) {
  const body = Buffer.from(JSON.stringify([orgId, address])).toString("base64url");
  return `${env().APP_URL}/unsubscribe/${body}.${sign(body)}`;
}
export function readOptOut(token: string) {
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, sign(body))) return null;
  const [orgId, address] = JSON.parse(Buffer.from(body, "base64url").toString()) as [string, string];
  return { orgId, address };
}
export async function optOut(token: string) {
  const o = readOptOut(token);
  if (!o || !(await db.organisation.findUnique({ where: { id: o.orgId }, select: { id: true } }))) throw notFound("Link");
  await db.suppressionRecord.createMany({ data: [{ organisationId: o.orgId, channel: "EMAIL", address: o.address, reason: "unsubscribed" }], skipDuplicates: true });
  await db.emailMessage.updateMany({ where: { organisationId: o.orgId, toAddress: o.address, purpose: "contact", status: "QUEUED" }, data: { status: "CANCELLED", error: "The person unsubscribed before this was sent." } });
}

/** Sends the person's chosen email to someone whose card they just saved. Once per address, and only if they turned it on. */
export async function sendCardEmail(a: Actor, contactId: string) {
  if (!a.userId) return;
  const box = await db.mailbox.findUnique({ where: key(a.orgId, a.userId) });
  if (!box?.autoOn) return;
  const c = await getContact(a.orgId, contactId);
  const to = c.methods.find((m) => m.kind === "EMAIL")?.normalized;
  const skip = async (why: string) => void (await activity(a, { type: "email", summary: `Automatic email not sent: ${why}`, contactId }));
  if (!to) return skip("the card has no email address");
  if (box.status !== "CONNECTED") return skip("your mailbox needs to be connected again");
  if (await db.suppressionRecord.findFirst({ where: { organisationId: a.orgId, channel: "EMAIL", address: to } })) return skip("this person has opted out of email");
  const sender = await db.user.findUniqueOrThrow({ where: { id: a.userId }, select: { name: true } });
  const vars = { ...contactVars(c, sender.name), "card.link": await cardLink(a.orgId, a.userId) };
  const made = await db.emailMessage.createMany({
    data: [{ organisationId: a.orgId, contactId, toAddress: to, subject: fillMessage(box.autoSubject, vars), body: `${fillMessage(box.autoBody, vars)}\n\nDo not want emails from me? ${optOutLink(a.orgId, to)}`, sentById: a.userId, fromMailbox: true, dedupeKey: `card:${a.orgId}:${a.userId}:${to}` }],
    skipDuplicates: true,
  });
  if (!made.count) return skip("this address already got it from you");
  const row = await db.emailMessage.findUniqueOrThrow({ where: { dedupeKey: `card:${a.orgId}:${a.userId}:${to}` } });
  await activity(a, { type: "email", summary: `Automatic email queued: ${row.subject}`, contactId });
  await enqueue("email", "send", { orgId: a.orgId, id: row.id });
}
