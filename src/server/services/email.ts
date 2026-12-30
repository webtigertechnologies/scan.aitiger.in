import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { activity, audit } from "../audit";
import type { Ctx } from "../auth/session";
import { db } from "../db";
import { sendFromCompany } from "../adapters/email";
import { emailConfigured } from "../apps";
import { mailboxOf, optOutLink, sendFromMailbox } from "./mailbox";
import { env } from "../env";
import { badRequest, notConfigured, notFound, PermanentError } from "../errors";
import { enqueue } from "../queues";
import { fillText } from "@/lib/variables";
import { readFileData } from "./files";
import { contactVars } from "./contacts";

/** Emails from the app itself, sent from the company's address. Without a mail provider these are saved to .data/outbox in development and reported as not configured. */
export async function sendSystemEmail(to: string, subject: string, body: string, purpose: string, orgId?: string, attachmentIds: string[] = []) {
  const on = await emailConfigured();
  if (!on && env().NODE_ENV !== "production") {
    const dir = path.resolve(/* turbopackIgnore: true */ ".data/outbox");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${Date.now()}-${purpose}.txt`), `To: ${to}\nSubject: ${subject}\n\n${body}\n`, { mode: 0o600 });
  }
  const row = await db.emailMessage.create({ data: { organisationId: orgId, toAddress: to, subject, body: on ? body : "", purpose, attachmentIds, status: on ? "QUEUED" : "NOT_CONFIGURED" } });
  // Without the workspace, so that a payment reminder reaches a suspended one too.
  if (on) await enqueue("email", "send", { orgId: purpose.startsWith("billing:") ? undefined : orgId, id: row.id });
  return row;
}

export async function sendContactEmail(ctx: Ctx, contactId: string, i: { to: string; subject: string; body: string; attachmentIds: string[] }) {
  const own = await mailboxOf(ctx.orgId, ctx.userId);
  // Never from the company's address: contacts belong to the customer, not to the company.
  if (!own) throw notConfigured("Connect your email address in Settings first.");
  const contact = await db.contact.findFirst({ where: { id: contactId, organisationId: ctx.orgId }, include: { methods: true, addresses: true } });
  if (!contact) throw notFound("Contact");
  const to = i.to.toLowerCase();
  if (!contact.methods.some((m) => m.kind === "EMAIL" && m.normalized === to)) throw badRequest("Choose one of this contact's saved email addresses.");
  if (await db.suppressionRecord.findFirst({ where: { organisationId: ctx.orgId, channel: "EMAIL", address: to } })) throw badRequest("This address has opted out of email.");
  const files = await db.attachment.count({ where: { id: { in: i.attachmentIds }, organisationId: ctx.orgId } });
  if (files !== new Set(i.attachmentIds).size) throw notFound("Attachment");
  const vars = contactVars(contact, ctx.user.name);
  const row = await db.emailMessage.create({
    data: { organisationId: ctx.orgId, contactId, toAddress: to, subject: fillText(i.subject, vars), body: fillText(i.body, vars), attachmentIds: i.attachmentIds, sentById: ctx.userId, fromMailbox: true },
  });
  await activity(ctx, { type: "email", summary: `Email queued: ${row.subject}`, contactId });
  await audit(ctx, "email.send", { type: "contact", id: contactId });
  await enqueue("email", "send", { orgId: ctx.orgId, id: row.id });
  return row;
}

/** Worker side. */
export async function deliverEmail(id: string) {
  const claimed = await db.emailMessage.updateMany({ where: { id, status: { in: ["QUEUED", "FAILED"] } }, data: { status: "SENDING", error: null } });
  if (!claimed.count) return;
  const m = await db.emailMessage.findUniqueOrThrow({ where: { id } });
  try {
    const files = await db.attachment.findMany({ where: { id: { in: m.attachmentIds }, organisationId: m.organisationId ?? "" } });
    const sender = m.sentById ? await db.user.findUnique({ where: { id: m.sentById } }) : null;
    const mail = {
      to: m.toAddress,
      subject: m.subject,
      text: m.body,
      replyTo: sender?.email ?? undefined,
      attachments: await Promise.all(files.map(async (f) => ({ filename: f.fileName, content: await readFileData(f), contentType: f.mimeType }))),
      // Mail programs show their own "unsubscribe" button for this.
      headers: m.purpose === "contact" && m.dedupeKey && m.organisationId ? { "List-Unsubscribe": `<${optOutLink(m.organisationId, m.toAddress)}>` } : undefined,
    };
    const r = m.fromMailbox ? await sendFromMailbox(m.organisationId!, m.sentById!, mail) : await sendFromCompany(mail);
    // Account emails hold one-time links, so their text is dropped once sent.
    await db.emailMessage.update({ where: { id }, data: { status: "SENT", providerId: r.id, sentAt: new Date(), ...(m.purpose === "contact" ? {} : { body: "" }) } });
  } catch (err) {
    await db.emailMessage.update({ where: { id }, data: { status: err instanceof PermanentError ? "BOUNCED" : "FAILED", error: (err as Error).message.slice(0, 500) } });
    throw err;
  }
}
