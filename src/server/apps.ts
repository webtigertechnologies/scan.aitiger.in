import { decrypt, encrypt } from "./crypto";
import { db, type Prisma } from "./db";
import { env } from "./env";
import { log } from "./logger";

/*
 * The company's own accounts at Google, Microsoft, Meta and a mail server.
 * An administrator enters them in Super admin > Settings. Without that, the
 * values in .env are used. Read on every use, so a change applies at once in
 * the web app and in the worker.
 */

export type AppKey = "google" | "microsoft" | "meta" | "mail";
type Source = { from: "panel" | "env" };
export type OauthApp = { clientId: string; clientSecret: string };
export type MetaApp = { appId: string; appSecret: string; configId: string; signupVersion: "v4" | "v5"; verifyToken: string };
export type MailApp = { provider: string; host: string; port: number; username: string; password: string; fromName: string; fromAddress: string };

export const appContext = (id: string) => `platform-app:${id}`;
const SECRETS = { google: ["clientSecret"], microsoft: ["clientSecret"], meta: ["appSecret", "verifyToken"], mail: ["password"] } as const;

async function stored<T>(id: AppKey): Promise<(T & Source) | null> {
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

export async function storeApp(id: AppKey, values: OauthApp | MetaApp | MailApp, tx: Prisma.TransactionClient = db) {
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
