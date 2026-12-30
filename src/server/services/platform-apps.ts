import { z } from "zod";
import { BILLING_MAILS, type BillingMail } from "@/lib/billing-mail";
import { MAIL_PROVIDERS } from "@/lib/mail";
import { sendFromCompany } from "../adapters/email";
import { checkMicrosoftApp } from "../adapters/email/mailbox";
import { checkGoogleApp } from "../adapters/google";
import { graph, MetaError } from "../adapters/meta/graph";
import { type AppKey, emailConfigured, googleApp, mailApp, metaApp, microsoftApp, storeApp } from "../apps";
import type { Admin } from "../auth/session";
import { randomToken } from "../crypto";
import { db } from "../db";
import { env } from "../env";
import { AppError, badRequest, notConfigured, notFound, PermanentError } from "../errors";
import { sendSystemEmail } from "./email";
import { saveFile } from "./files";
import { openSmtp } from "./mailbox";
import { record } from "./platform";

/*
 * Super admin > Settings: the company's own apps at Google, Microsoft and Meta,
 * and its email address. Customers then connect with one click. Each secret is
 * checked before it is stored, and never shown again.
 */

export const APP_NAMES: Record<AppKey, string> = { google: "Google", microsoft: "Microsoft", meta: "WhatsApp Business app", mail: "Company email" };

const secret = z.string().trim().max(1000).optional().transform((v) => v || undefined);
export const googleInput = z.object({ clientId: z.string().trim().max(200).regex(/^[\w-]+\.apps\.googleusercontent\.com$/, "It ends in .apps.googleusercontent.com."), clientSecret: secret });
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const microsoftInput = z.object({
  clientId: z.string().trim().regex(uuid, "Copy the Application (client) ID from the app's overview page."),
  clientSecret: secret.refine((v) => !v || !uuid.test(v), "This is the ID of the secret. Copy its Value instead."),
});
const long = (what: string) => z.string().trim().regex(/^\d{5,25}$/, `The ${what} is a long number.`);
export const metaInput = z.object({ appId: long("app ID"), configId: long("configuration ID"), signupVersion: z.enum(["v4", "v5"]), appSecret: secret });
export const mailInput = z.object({
  provider: z.enum(Object.keys(MAIL_PROVIDERS) as [keyof typeof MAIL_PROVIDERS]),
  fromAddress: z.string().trim().toLowerCase().pipe(z.email("Enter the company's email address.").max(254)),
  fromName: z.string().trim().min(1, "Enter the name people should see.").max(100),
  password: z.string().max(500).optional(),
  host: z.string().trim().toLowerCase().max(253).optional(),
  port: z.coerce.number().refine((p) => p === 465 || p === 587, "Use port 465 or 587.").optional(),
  username: z.string().trim().max(254).optional(),
});

/** An empty secret keeps the stored one, but only while it still belongs to the same app. */
function keep(typed: string | undefined, same: boolean, old: string | undefined, what: string) {
  const v = typed || (same ? old : undefined);
  if (!v) throw badRequest(`Enter the ${what}.`);
  return v;
}
const saved = (a: Admin, k: AppKey, values: Parameters<typeof storeApp>[1], detail: object) =>
  db.$transaction(async (tx) => {
    await storeApp(k, values, tx);
    await record(a, "app.saved", { id: k, label: APP_NAMES[k] }, { ...detail }, tx);
  });

export async function saveGoogle(a: Admin, i: z.infer<typeof googleInput>) {
  const old = await googleApp();
  const app = { clientId: i.clientId, clientSecret: keep(i.clientSecret, old?.clientId === i.clientId, old?.clientSecret, "client secret") };
  await checkGoogleApp(app);
  await saved(a, "google", app, { clientId: i.clientId });
}
export async function saveMicrosoft(a: Admin, i: z.infer<typeof microsoftInput>) {
  const old = await microsoftApp();
  const app = { clientId: i.clientId, clientSecret: keep(i.clientSecret, old?.clientId === i.clientId, old?.clientSecret, "client secret") };
  await checkMicrosoftApp(app);
  await saved(a, "microsoft", app, { clientId: i.clientId });
}
export async function saveMeta(a: Admin, i: z.infer<typeof metaInput>) {
  const old = await metaApp();
  const appSecret = keep(i.appSecret, old?.appId === i.appId, old?.appSecret, "app secret");
  try {
    await graph.app(i.appId, appSecret);
  } catch (e) {
    if (e instanceof MetaError) throw e.transient ? new AppError(502, "meta_error", "Meta did not answer, so nothing was saved. Try again.") : badRequest(`Meta does not accept this app ID and secret together: ${e.message}`);
    throw e;
  }
  // Meta was told this text once. A new one would break the webhook, so it stays the same.
  await saved(a, "meta", { ...i, appSecret, verifyToken: old?.verifyToken ?? env().META_WEBHOOK_VERIFY_TOKEN ?? randomToken(24) }, { appId: i.appId, configId: i.configId });
}
export async function saveMail(a: Admin, i: z.infer<typeof mailInput>) {
  const old = await mailApp();
  const same = old?.from === "panel" && old.provider === i.provider && old.fromAddress === i.fromAddress && (i.provider !== "other" || (old.host === i.host && old.username === (i.username || i.fromAddress)));
  const { from, ...box } = await openSmtp({ ...i, address: i.fromAddress, password: keep(i.password, same, same ? old.password : undefined, "password") });
  await saved(a, "mail", { ...box, provider: i.provider, fromName: from.name, fromAddress: from.address }, { address: from.address });
}

/** Goes back to what .env says, which may be nothing. */
export async function removeApp(a: Admin, key: string) {
  if (!Object.hasOwn(APP_NAMES, key)) throw notFound("Setting");
  await db.$transaction(async (tx) => {
    const r = await tx.platformApp.deleteMany({ where: { id: key } });
    if (!r.count) throw notFound("Setting");
    await record(a, "app.removed", { id: key, label: APP_NAMES[key as AppKey] }, undefined, tx);
  });
}

/** For screens. No secrets, except the text that Meta asks the administrator to paste. */
export async function getApps() {
  const [g, m, w, s, rows, google, gmail, outlook, whatsapp] = await Promise.all([
    googleApp(), microsoftApp(), metaApp(), mailApp(), db.platformApp.findMany({ select: { id: true, updatedAt: true, lastError: true, lastErrorAt: true } }),
    db.integrationConnection.count({ where: { provider: { startsWith: "google_" }, status: { not: "DISCONNECTED" } } }),
    db.mailbox.count({ where: { kind: "google" } }),
    db.mailbox.count({ where: { kind: "microsoft" } }),
    db.whatsAppConnection.count({ where: { status: { not: "DISCONNECTED" } } }),
  ]);
  const row = (id: AppKey) => rows.find((r) => r.id === id) ?? null;
  return {
    google: g && { from: g.from, clientId: g.clientId, used: google + gmail, row: row("google") },
    microsoft: m && { from: m.from, clientId: m.clientId, used: outlook, row: row("microsoft") },
    meta: w && { from: w.from, appId: w.appId, configId: w.configId, signupVersion: w.signupVersion, verifyToken: w.verifyToken, used: whatsapp, row: row("meta") },
    mail: s && (s.from === "env" ? { from: s.from, address: s.address, row: null, box: null } : { from: s.from, address: `${s.fromName} <${s.fromAddress}>`, row: row("mail"), box: { provider: s.provider as keyof typeof MAIL_PROVIDERS, host: s.host, port: s.port, username: s.username, fromName: s.fromName, fromAddress: s.fromAddress } }),
  };
}

export async function testMail(a: Admin, to: string) {
  if (!(await emailConfigured())) throw notConfigured("Save the company email first.");
  await sendFromCompany({ to, subject: `Test from ${env().APP_NAME}`, text: `The company email of ${env().APP_NAME} works. Invoices, payment messages and notices to customers come from this address.` }).catch((e) => {
    throw e instanceof AppError ? e : badRequest(e instanceof PermanentError ? e.message : `The mail server reported a problem: ${(e as Error).message.slice(0, 200)}`);
  });
  await record(a, "app.tested", { id: "mail", label: to });
}

// ───────── Invoices, payments and notices to a customer ─────────

const PURPOSE = "billing:";
export const billingInput = z.object({
  kind: z.enum(Object.keys(BILLING_MAILS) as [BillingMail]),
  to: z.string().trim().toLowerCase().pipe(z.email("Enter the customer's email address.").max(254)),
  subject: z.string().trim().min(1, "Write a subject.").max(200),
  body: z.string().trim().min(1, "Write a message.").max(10_000),
});
export async function emailWorkspace(a: Admin, orgId: string, i: z.infer<typeof billingInput>, file: { data: Buffer; fileName: string } | null) {
  if (!(await emailConfigured())) throw notConfigured("Set up the company email in Settings first.");
  const o = await db.organisation.findUnique({ where: { id: orgId }, select: { name: true } });
  if (!o) throw notFound("Workspace");
  const f = file && (await saveFile({ orgId, userId: a.userId, ...file, rule: "document", kind: "billing" }));
  const m = await sendSystemEmail(i.to, i.subject, i.body, PURPOSE + i.kind, orgId, f ? [f.id] : []);
  await record(a, "workspace.emailed", { orgId, id: m.id, label: o.name }, { kind: BILLING_MAILS[i.kind].name, to: i.to });
  return { id: m.id };
}
export const billingMails = (orgId: string) =>
  db.emailMessage.findMany({ where: { organisationId: orgId, purpose: { startsWith: PURPOSE } }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, purpose: true, toAddress: true, subject: true, status: true, error: true, attachmentIds: true, createdAt: true } })
    .then((rows) => rows.map(({ purpose, ...r }) => ({ ...r, kind: BILLING_MAILS[purpose.slice(PURPOSE.length) as BillingMail]?.name ?? "Email" })));
