import { decrypt, encrypt, randomToken } from "./crypto";
import { db, type Prisma } from "./db";
import { env } from "./env";
import { log } from "./logger";

/*
 * The company's own accounts at Google, Microsoft, Meta and a mail server.
 * An administrator enters them in Super admin > Settings. Without that, the
 * values in .env are used. Read on every use, so a change applies at once in
 * the web app and in the worker.
 */

export type AppKey = "google" | "microsoft" | "meta" | "mail" | "cards" | "vision";
type Source = { from: "panel" | "env" };
export type OauthApp = { clientId: string; clientSecret: string };
export type MetaApp = { appId: string; appSecret: string; configId: string; signupVersion: "v4" | "v5"; verifyToken: string };
export type MailApp = { provider: string; host: string; port: number; username: string; password: string; fromName: string; fromAddress: string };

/** The company's WhatsApp number that every customer sends card photos to. */
export type CardNumber = { wabaId: string; phoneNumberId: string; displayNumber: string; verifiedName: string | null; token: string; appSecret?: string; pin?: string };
/** Azure Vision. `api` is the version that this resource's region answers. */
export type VisionApp = { endpoint: string; api: "4.0" | "3.2"; key: string };

export const appContext = (id: string) => `platform-app:${id}`;
const SECRETS = { google: ["clientSecret"], microsoft: ["clientSecret"], meta: ["appSecret", "verifyToken"], mail: ["password"], cards: ["token", "appSecret", "pin"], vision: ["key"] } as const;

async function stored<T>(id: AppKey | "webhook"): Promise<(T & Source) | null> {
  const row = await db.platformApp.findUnique({ where: { id } });
  if (!row) return null;
  try {
    return { ...(row.config as object), ...JSON.parse(decrypt(row.secretEnc, appContext(id))), from: "panel" };
  } catch (err) {
    // Happens when ENCRYPTION_KEY was replaced. The panel must still open, so that it can be entered again.
    log.error({ err: err as Error, app: id }, "stored app settings cannot be read");
    return null;
  }
}

export async function storeApp(id: AppKey, values: OauthApp | MetaApp | MailApp | CardNumber | VisionApp, tx: Prisma.TransactionClient = db) {
  const secret = Object.fromEntries(Object.entries(values).filter(([k]) => (SECRETS[id] as readonly string[]).includes(k)));
  const config = Object.fromEntries(Object.entries(values).filter(([k]) => !(k in secret)));
  const data = { config, secretEnc: encrypt(JSON.stringify(secret), appContext(id)), lastError: null, lastErrorAt: null };
  await tx.platformApp.upsert({ where: { id }, create: { id, ...data }, update: data });
}

const oauth = async (id: "google" | "microsoft", clientId?: string, clientSecret?: string): Promise<(OauthApp & Source) | null> =>
  (await stored<OauthApp>(id)) ?? (clientId && clientSecret ? { clientId, clientSecret, from: "env" } : null);
export const googleApp = () => oauth("google", env().GOOGLE_CLIENT_ID, env().GOOGLE_CLIENT_SECRET);
export const microsoftApp = () => oauth("microsoft", env().MICROSOFT_CLIENT_ID, env().MICROSOFT_CLIENT_SECRET);

export async function metaApp(): Promise<(MetaApp & Source) | null> {
  const e = env();
  const s = await stored<MetaApp>("meta");
  if (s) return s;
  if (!e.META_APP_ID || !e.META_APP_SECRET || !e.META_EMBEDDED_SIGNUP_CONFIG_ID || !e.META_WEBHOOK_VERIFY_TOKEN) return null;
  return { appId: e.META_APP_ID, appSecret: e.META_APP_SECRET, configId: e.META_EMBEDDED_SIGNUP_CONFIG_ID, signupVersion: e.META_EMBEDDED_SIGNUP_VERSION, verifyToken: e.META_WEBHOOK_VERIFY_TOKEN, from: "env" };
}

export const cardNumber = () => stored<CardNumber>("cards");
export const visionApp = () => stored<VisionApp>("vision");

/** Keeps the last problem with a service where an administrator sees it. Null clears it. */
export async function noteApp(id: AppKey, error: string | null) {
  await db.platformApp.updateMany({ where: { id, ...(error ? {} : { lastError: { not: null } }) }, data: { lastError: error?.slice(0, 500) ?? null, lastErrorAt: error ? new Date() : null } });
}

/**
 * The text Meta asks for when the webhook address is entered. It is made once
 * and then stays, whatever else changes, because Meta was told it.
 */
export async function webhookToken(): Promise<string> {
  const known = (await metaApp())?.verifyToken ?? (await stored<{ verifyToken: string }>("webhook"))?.verifyToken ?? env().META_WEBHOOK_VERIFY_TOKEN;
  if (known) return known;
  const verifyToken = randomToken(24);
  const secretEnc = encrypt(JSON.stringify({ verifyToken }), appContext("webhook"));
  await db.platformApp.createMany({ data: [{ id: "webhook", config: {}, secretEnc }], skipDuplicates: true });
  const kept = (await stored<{ verifyToken: string }>("webhook"))?.verifyToken;
  if (kept) return kept;
  await db.platformApp.update({ where: { id: "webhook" }, data: { secretEnc } }); // made with a replaced ENCRYPTION_KEY
  return verifyToken;
}
/** Every app secret that Meta may sign with. The card number can belong to another Meta app than the customers' sign-up. */
export const webhookSecrets = async () => [(await metaApp())?.appSecret, (await cardNumber())?.appSecret].filter((s): s is string => Boolean(s));
export const webhookAddress = () => env().META_WEBHOOK_CALLBACK_URL ?? `${env().APP_URL}/api/v1/webhooks/meta`;

/** The company's address. With "env" the details stay in .env, because that server may be a private relay. */
export async function mailApp(): Promise<(MailApp & { from: "panel" }) | { from: "env"; address: string } | null> {
  const s = await stored<MailApp>("mail");
  if (s) return { ...s, from: "panel" };
  const e = env();
  return e.EMAIL_PROVIDER === "smtp" && e.SMTP_HOST && e.EMAIL_FROM ? { from: "env", address: e.EMAIL_FROM } : null;
}

export const googleConfigured = async () => Boolean(await googleApp());
export const microsoftConfigured = async () => Boolean(await microsoftApp());
export const metaConfigured = async () => Boolean(await metaApp());
export const emailConfigured = async () => Boolean(await mailApp());
