import { googleApp, type OauthApp } from "../../apps";
import { env } from "../../env";
import { AppError, badRequest, notConfigured } from "../../errors";

export const PROVIDERS = {
  google_sheets: { name: "Google Sheets", scope: "https://www.googleapis.com/auth/spreadsheets" },
  google_contacts: { name: "Google Contacts", scope: "https://www.googleapis.com/auth/contacts" },
  google_calendar: { name: "Google Calendar", scope: "https://www.googleapis.com/auth/calendar.events" },
} as const;
export type GoogleProvider = keyof typeof PROVIDERS;
/** One person's own Gmail, for sending only. Not a workspace connection, so it is not among PROVIDERS. */
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const isGoogleProvider = (p: string): p is GoogleProvider => p in PROVIDERS;

export class GoogleError extends Error {
  name = "GoogleError";
  constructor(public status: number, message: string, public reason?: string) {
    super(message);
  }
  get transient() {
    return this.status === 0 || this.status === 429 || this.status >= 500 || this.reason === "rateLimitExceeded";
  }
}

const test = () => env().TEST_PROVIDER_BASE_URL;
const host = (h: string) => (test() ? `${test()}/${h}` : `https://${h}`);
export const redirectUri = () => env().GOOGLE_REDIRECT_URI ?? `${env().APP_URL}/api/v1/integrations/google/callback`;

async function creds() {
  const a = await googleApp();
  if (!a) throw notConfigured("Connecting Google is not open yet. The people who run this app still have to set it up.");
  return { client_id: a.clientId, client_secret: a.clientSecret };
}

export async function authUrl(scope: string, state: string) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  const q = { client_id: (await creds()).client_id, redirect_uri: redirectUri(), response_type: "code", access_type: "offline", prompt: "consent select_account", scope: `openid email ${scope}`, state };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return u.toString();
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new GoogleError(0, "Google could not be reached.");
  });
  const text = await r.text();
  let body: { error?: { message?: string; status?: string; errors?: { reason?: string }[] } | string; error_description?: string } = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    if (r.ok) throw new GoogleError(502, "Google sent an unreadable answer.");
  }
  if (!r.ok) {
    const e = body.error;
    throw typeof e === "string" ? new GoogleError(r.status, body.error_description ?? e, e) : new GoogleError(r.status, e?.message ?? `Google answered ${r.status}.`, e?.errors?.[0]?.reason ?? e?.status);
  }
  return body as T;
}

export type Tokens = { access_token: string; refresh_token?: string; expires_in: number; scope: string; id_token?: string };
const tokenUrl = () => `${host("oauth2.googleapis.com")}/token`;
const token = async (params: Record<string, string>) => send<Tokens>(tokenUrl(), { method: "POST", body: new URLSearchParams({ ...(await creds()), ...params }) });
/** The token came straight from Google over TLS, so its payload can be read without checking the signature. */
export const emailOf = (t: Tokens) => (t.id_token ? (JSON.parse(Buffer.from(t.id_token.split(".")[1]!, "base64url").toString()) as { email?: string }).email : undefined);

/** Asks Google to redeem a made-up code. Google looks at the client first, so its complaint tells whether the client is right. */
export async function checkGoogleApp(a: OauthApp) {
  try {
    await send(tokenUrl(), { method: "POST", body: new URLSearchParams({ client_id: a.clientId, client_secret: a.clientSecret, code: "check", grant_type: "authorization_code", redirect_uri: redirectUri() }) });
  } catch (e) {
    if (!(e instanceof GoogleError) || e.transient) throw new AppError(502, "google_unreachable", "Google did not answer, so nothing was saved. Try again.");
    if (["invalid_client", "unauthorized_client"].includes(e.reason ?? "")) throw badRequest("Google does not accept this client ID and secret together. Copy both again from Google Cloud.");
  }
}

export const google = {
  exchange: (code: string) => token({ code, grant_type: "authorization_code", redirect_uri: redirectUri() }),
  refresh: (refresh_token: string) => token({ refresh_token, grant_type: "refresh_token" }),
  revoke: (t: string) => send(host("oauth2.googleapis.com") + "/revoke", { method: "POST", body: new URLSearchParams({ token: t }) }),
  sendMail: (accessToken: string, mime: Buffer) =>
    send<{ id: string }>(`${host("gmail.googleapis.com")}/upload/gmail/v1/users/me/messages/send?uploadType=media`, { method: "POST", headers: { authorization: `Bearer ${accessToken}`, "content-type": "message/rfc822" }, body: new Uint8Array(mime) }),
  api: <T>(accessToken: string, method: string, hostAndPath: string, body?: unknown, headers: Record<string, string> = {}) =>
    send<T>(host(hostAndPath), { method, headers: { authorization: `Bearer ${accessToken}`, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }),
};
