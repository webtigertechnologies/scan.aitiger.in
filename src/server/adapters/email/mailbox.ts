import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { env } from "../../env";
import { AppError, notConfigured, PermanentError } from "../../errors";
import { publicLookup } from "../../services/webhooks-out";
import type { Mail } from "./index";

/** The person has to sign in again. Nothing will send until they do. */
export class MailboxAuthError extends PermanentError {}

// ───────── A mailbox with a password (SMTP) ─────────

export type SmtpBox = { host: string; port: number; username: string; password: string; from: { name: string; address: string } };

/** Resolves the name once and connects to that address, so it cannot be swapped for a private one afterwards. */
async function transport(b: SmtpBox) {
  const test = env().TEST_PROVIDER_BASE_URL;
  const common = { auth: { user: b.username, pass: b.password }, connectionTimeout: 12_000, greetingTimeout: 12_000, socketTimeout: 30_000, disableFileAccess: true, disableUrlAccess: true };
  if (test) return nodemailer.createTransport({ ...common, host: "127.0.0.1", port: Number(new URL(test).port) + 2, secure: false, ignoreTLS: true });
  const address = await new Promise<string>((ok, no) => publicLookup(b.host, { family: 0 }, (e, a) => (e ? no(new AppError(400, "bad_host", `The mail server ${b.host} could not be found on the internet. Check its name.`)) : ok(String(a)))));
  return nodemailer.createTransport({ ...common, host: address, port: b.port, secure: b.port === 465, requireTLS: b.port !== 465, tls: { servername: b.host } });
}

type SmtpFailure = { code?: string; responseCode?: number; message?: string };
const wrongPassword = (e: SmtpFailure) => e.code === "EAUTH" || e.responseCode === 535 || e.responseCode === 534;

/** Signs in without sending anything. */
export async function checkSmtp(b: SmtpBox) {
  const t = await transport(b);
  try {
    await t.verify();
  } catch (x) {
    const e = x as SmtpFailure;
    if (wrongPassword(e)) throw new AppError(400, "mailbox_refused", "The mail server refused this address and password.");
    if (["ETIMEDOUT", "ECONNREFUSED", "ESOCKET", "ECONNECTION", "EDNS"].includes(e.code ?? "")) throw new AppError(400, "mailbox_unreachable", `The mail server ${b.host} did not answer on port ${b.port}. Check the name and port, and that this server may send email.`);
    throw new AppError(400, "mailbox_failed", `The mail server reported a problem: ${(e.message ?? "unknown").slice(0, 200)}`);
  } finally {
    t.close();
  }
}

export async function sendSmtp(b: SmtpBox, m: Mail) {
  const t = await transport(b);
  try {
    return { id: (await t.sendMail({ ...m, from: b.from, replyTo: undefined })).messageId };
  } catch (x) {
    const e = x as SmtpFailure;
    if (wrongPassword(e)) throw new MailboxAuthError("The mail server no longer accepts this password.");
    if (e.responseCode && e.responseCode >= 500) throw new PermanentError(`The mail server refused this message (${e.responseCode}).`);
    throw x;
  } finally {
    t.close();
  }
}

// ───────── Outlook and Microsoft 365 (sign-in) ─────────

const host = (h: string) => (env().TEST_PROVIDER_BASE_URL ? `${env().TEST_PROVIDER_BASE_URL}/${h}` : `https://${h}`);
export const microsoftRedirect = () => `${env().APP_URL}/api/v1/mailbox/microsoft/callback`;
const SCOPE = "offline_access User.Read Mail.Send";
function creds() {
  const { MICROSOFT_CLIENT_ID: client_id, MICROSOFT_CLIENT_SECRET: client_secret } = env();
  if (!client_id || !client_secret) throw notConfigured("Outlook is not set up on this server. MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET are missing.");
  return { client_id, client_secret };
}
export function microsoftUrl(state: string) {
  const u = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  for (const [k, v] of Object.entries({ client_id: creds().client_id, response_type: "code", redirect_uri: microsoftRedirect(), response_mode: "query", scope: SCOPE, prompt: "select_account", state })) u.searchParams.set(k, v);
  return u.toString();
}

const reach = (url: string, init: RequestInit) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }).catch(() => {
    throw new Error("Microsoft could not be reached.");
  });
async function token(params: Record<string, string>) {
  const r = await reach(`${host("login.microsoftonline.com")}/common/oauth2/v2.0/token`, { method: "POST", body: new URLSearchParams({ ...creds(), scope: SCOPE, ...params }) });
  const b = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string };
  if (r.ok && b.access_token && b.refresh_token) return { access: b.access_token, refresh: b.refresh_token };
  if (["invalid_grant", "interaction_required", "consent_required"].includes(b.error ?? "")) throw new MailboxAuthError("Microsoft access expired or was removed.");
  throw new Error(`Microsoft did not give access (${b.error ?? r.status}).`);
}
export async function microsoftSignIn(code: string) {
  const t = await token({ grant_type: "authorization_code", code, redirect_uri: microsoftRedirect() });
  const r = await reach(`${host("graph.microsoft.com")}/v1.0/me?$select=displayName,mail,userPrincipalName`, { headers: { authorization: `Bearer ${t.access}` } });
  const me = (await r.json().catch(() => ({}))) as { displayName?: string; mail?: string | null; userPrincipalName?: string };
  const address = (me.mail || me.userPrincipalName || "").toLowerCase();
  if (!r.ok || !address.includes("@")) throw new AppError(400, "no_mailbox", "This Microsoft account has no mailbox.");
  return { address, name: me.displayName ?? "", refresh: t.refresh };
}
/** Returns the new refresh token as well, because Microsoft replaces it on every use. */
export async function sendMicrosoft(refresh: string, from: { name: string; address: string }, m: Mail, keep: (refresh: string) => Promise<unknown>) {
  const t = await token({ grant_type: "refresh_token", refresh_token: refresh });
  await keep(t.refresh);
  const composed = new MailComposer({ ...m, from, replyTo: undefined }).compile();
  const id = composed.messageId();
  const mime = await composed.build();
  const r = await reach(`${host("graph.microsoft.com")}/v1.0/me/sendMail`, { method: "POST", headers: { authorization: `Bearer ${t.access}`, "content-type": "text/plain" }, body: mime.toString("base64") });
  if (r.ok) return { id };
  const e = ((await r.json().catch(() => ({}))) as { error?: { message?: string; code?: string } }).error;
  if (r.status === 401 || r.status === 403) throw new MailboxAuthError(`Microsoft refused to send: ${e?.message ?? r.status}`);
  if (r.status >= 400 && r.status < 500 && r.status !== 429) throw new PermanentError(`Microsoft refused this message: ${e?.message ?? r.status}`);
  throw new Error(`Microsoft answered ${r.status}.`);
}
