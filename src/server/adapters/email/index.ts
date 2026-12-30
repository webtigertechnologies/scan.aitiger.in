import nodemailer, { type Transporter } from "nodemailer";
import { mailApp } from "../../apps";
import { db } from "../../db";
import { env } from "../../env";
import { PermanentError } from "../../errors";
import { MailboxAuthError, sendSmtp } from "./mailbox";

export type Mail = { to: string; subject: string; text: string; replyTo?: string; headers?: Record<string, string>; attachments?: { filename: string; content: Buffer; contentType: string }[] };

let transport: Transporter | undefined;
/** The mail server from .env. */
async function sendEnv(m: Mail) {
  const e = env();
  transport ??= nodemailer.createTransport({
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    secure: e.SMTP_SECURE,
    auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } : undefined,
    connectionTimeout: 15_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    const r = await transport.sendMail({ from: e.EMAIL_FROM, to: m.to, replyTo: m.replyTo, subject: m.subject, text: m.text, headers: m.headers, attachments: m.attachments });
    return { id: r.messageId };
  } catch (err) {
    const code = (err as { responseCode?: number }).responseCode;
    if (code && code >= 500) throw new PermanentError(`The mail server refused this message (${code}).`);
    throw err;
  }
}

/** Sends from the company's own address: invoices, notices and other mail from the app itself. */
export async function sendFromCompany(m: Mail) {
  const s = await mailApp();
  if (!s) throw new PermanentError("The company email is not set up.");
  if (s.from === "env") return sendEnv(m);
  const note = (lastError: string | null) => db.platformApp.updateMany({ where: { id: "mail", ...(lastError ? {} : { lastError: { not: null } }) }, data: { lastError: lastError?.slice(0, 500) ?? null, lastErrorAt: lastError ? new Date() : null } });
  try {
    const r = await sendSmtp({ host: s.host, port: s.port, username: s.username, password: s.password, from: { name: s.fromName, address: s.fromAddress } }, m);
    await note(null);
    return r;
  } catch (e) {
    // A refused recipient says nothing about the company's account. Everything else is shown to administrators.
    if (e instanceof MailboxAuthError || !(e instanceof PermanentError)) await note((e as Error).message);
    throw e;
  }
}
