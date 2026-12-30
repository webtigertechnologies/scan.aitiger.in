import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../../env";
import { PermanentError } from "../../errors";

export type Mail = { to: string; subject: string; text: string; replyTo?: string; headers?: Record<string, string>; attachments?: { filename: string; content: Buffer; contentType: string }[] };
export interface EmailAdapter {
  send(m: Mail): Promise<{ id: string }>;
}

export const emailConfigured = () => env().EMAIL_PROVIDER === "smtp" && Boolean(env().SMTP_HOST && env().EMAIL_FROM);

let transport: Transporter | undefined;
/** Gmail and Outlook also work here, through their SMTP servers. */
export const smtp: EmailAdapter = {
  async send(m) {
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
  },
};
