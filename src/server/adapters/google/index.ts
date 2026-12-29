import { env, googleConfigured } from "../../env";
import { notConfigured } from "../../errors";

export const PROVIDERS = {
  google_sheets: { name: "Google Sheets", scope: "https://www.googleapis.com/auth/spreadsheets" },
  google_contacts: { name: "Google Contacts", scope: "https://www.googleapis.com/auth/contacts" },
  google_calendar: { name: "Google Calendar", scope: "https://www.googleapis.com/auth/calendar.events" },
} as const;
export type GoogleProvider = keyof typeof PROVIDERS;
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

function creds() {
  const e = env();
  if (!googleConfigured()) throw notConfigured("Google is not set up on this server. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing.");
  return { client_id: e.GOOGLE_CLIENT_ID!, client_secret: e.GOOGLE_CLIENT_SECRET! };
}

export function authUrl(provider: GoogleProvider, state: string) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  const q = { client_id: creds().client_id, redirect_uri: redirectUri(), response_type: "code", access_type: "offline", prompt: "consent", scope: `openid email ${PROVIDERS[provider].scope}`, state };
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
const token = (params: Record<string, string>) => send<Tokens>(host("oauth2.googleapis.com") + "/token", { method: "POST", body: new URLSearchParams({ ...creds(), ...params }) });

export const google = {
  exchange: (code: string) => token({ code, grant_type: "authorization_code", redirect_uri: redirectUri() }),
  refresh: (refresh_token: string) => token({ refresh_token, grant_type: "refresh_token" }),
  revoke: (t: string) => send(host("oauth2.googleapis.com") + "/revoke", { method: "POST", body: new URLSearchParams({ token: t }) }),
  api: <T>(accessToken: string, method: string, hostAndPath: string, body?: unknown, headers: Record<string, string> = {}) =>
    send<T>(host(hostAndPath), { method, headers: { authorization: `Bearer ${accessToken}`, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }),
};
