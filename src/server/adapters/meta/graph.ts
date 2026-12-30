import { createHmac } from "node:crypto";
import { metaApp } from "../../apps";
import { env } from "../../env";
import { notConfigured } from "../../errors";
import type { TemplateComponent } from "@/lib/templates";

/** The only file that talks to Meta. The Graph API version comes from META_GRAPH_API_VERSION. */
const base = () => `${env().TEST_PROVIDER_BASE_URL ?? "https://graph.facebook.com"}/${env().META_GRAPH_API_VERSION}`;

export class MetaError extends Error {
  name = "MetaError";
  constructor(
    message: string,
    public code: number | null,
    public subcode: number | null,
    public httpStatus: number | null,
    public transient: boolean,
    /** True when Meta may have acted on the request even though we got no clear answer. */
    public uncertain = false,
  ) {
    super(message);
  }
  get tokenInvalid() {
    return this.code === 190 || this.httpStatus === 401;
  }
}

// Throttling and "try again" codes from Meta's Cloud API error reference.
const RETRYABLE = new Set([1, 2, 4, 80007, 130429, 131016, 131048, 131056, 133004]);

/** The secret of the app that owns the token. Null when unknown. Left out, it is this server's own Meta app. */
type Proof = string | null;
type Opts = { token?: string; query?: Record<string, string>; json?: unknown; form?: FormData; headers?: Record<string, string>; url?: string; proof?: Proof };

async function call<T>(method: string, path: string, o: Opts = {}): Promise<T> {
  const url = new URL(o.url ?? `${base()}/${path}`);
  for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
  const secret = o.proof === undefined ? (await metaApp())?.appSecret : o.proof;
  if (o.token && secret) url.searchParams.set("appsecret_proof", createHmac("sha256", secret).update(o.token).digest("hex"));
  let r: Response;
  try {
    r = await fetch(url, {
      method,
      headers: { ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.json ? { "content-type": "application/json" } : {}), ...o.headers },
      body: o.json ? JSON.stringify(o.json) : o.form,
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    });
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    // These fail before anything is sent, so a retry is safe.
    const neverSent = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code ?? "");
    throw new MetaError(neverSent ? "Meta could not be reached." : "Meta did not answer in time.", null, null, null, true, !neverSent);
  }
  const body = (await r.json().catch(() => null)) as ({ error?: { message?: string; code?: number; error_subcode?: number; is_transient?: boolean; error_user_msg?: string; error_data?: { details?: string } } } & T) | null;
  if (!r.ok || body?.error || body === null) {
    const e = body?.error;
    throw new MetaError(
      e?.error_data?.details || e?.error_user_msg || e?.message || `Meta answered with status ${r.status}.`,
      e?.code ?? null,
      e?.error_subcode ?? null,
      r.status,
      e ? Boolean(e.is_transient) || RETRYABLE.has(e.code ?? -1) || r.status === 429 : r.status >= 500,
      !e && (r.ok || r.status >= 500),
    );
  }
  return body;
}

const app = async () => {
  const a = await metaApp();
  if (!a) throw notConfigured("Meta is not set up on this server.");
  return { id: a.appId, secret: a.appSecret, token: `${a.appId}|${a.appSecret}` };
};

export type Phone = { id: string; display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string; status?: string; whatsapp_business_manager_messaging_limit?: string };
export type MetaTemplate = { id: string; name: string; language: string; category: string; status: string; rejected_reason?: string; parameter_format?: string; quality_score?: { score?: string } | string; components: TemplateComponent[] };
/** What Meta says about sending, for a number and everything it depends on. */
export type Health = { can_send_message?: string; entities?: { entity_type: string; id?: string; can_send_message?: string; additional_info?: string[]; errors?: { error_code?: number; error_description?: string; possible_solution?: string }[] }[] };
export type WabaDetails = { status?: string; country?: string; currency?: string; business_verification_status?: string; account_review_status?: string; marketing_messages_onboarding_status?: string; is_enabled_for_insights?: boolean };
export type PhoneDetails = { status?: string; name_status?: string; code_verification_status?: string; platform_type?: string; throughput?: { level?: string }; is_on_biz_app?: boolean; is_official_business_account?: boolean; health_status?: Health };
const WABA_DETAILS = ["status", "country", "currency", "business_verification_status", "account_review_status", "marketing_messages_onboarding_status", "is_enabled_for_insights"];
const PHONE_DETAILS = ["status", "name_status", "code_verification_status", "platform_type", "throughput", "is_on_biz_app", "is_official_business_account", "health_status"];
type Page<T> = { data: T[]; paging?: { cursors?: { after?: string }; next?: string } };

async function all<T>(path: string, token: string, query: Record<string, string>, proof?: Proof): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  for (let i = 0; i < 50; i++) {
    const p: Page<T> = await call("GET", path, { token, proof, query: { ...query, ...(after ? { after } : {}) } });
    out.push(...p.data);
    after = p.paging?.next ? p.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return out;
}

/** Meta refuses a whole request over one field that an account may not see. Then each field is asked for by itself. */
async function details<T extends object>(id: string, fields: string[], token: string, proof?: Proof): Promise<T> {
  const ask = (f: string[]) => call<T>("GET", id, { token, proof, query: { fields: f.join(",") } });
  const unavailable = (e: unknown) => e instanceof MetaError && !e.transient && !e.tokenInvalid;
  try {
    return await ask(fields);
  } catch (e) {
    if (!unavailable(e)) throw e;
    const parts = await Promise.all(fields.map((f) => ask([f]).catch((x) => { if (unavailable(x)) return {}; throw x; })));
    return Object.assign({}, ...parts) as T;
  }
}

export const graph = {
  /** Meta answers only when the app ID and the secret belong together. */
  app: (id: string, secret: string) => call<{ id: string; name?: string }>("GET", id, { token: `${id}|${secret}`, proof: null, query: { fields: "id,name" } }),

  // ── Onboarding
  /** The code from Embedded Signup lasts 30 seconds, so this runs first. */
  async exchangeCode(code: string) {
    const a = await app();
    return call<{ access_token: string; expires_in?: number }>("GET", "oauth/access_token", { query: { client_id: a.id, client_secret: a.secret, code } });
  },
  /** `by` is the customer's own app, for a connection made by hand. */
  async debugToken(token: string, by?: { id: string; secret: string }) {
    const own = by ? { id: by.id, token: `${by.id}|${by.secret}` } : await app();
    const r = await call<{ data: { app_id?: string; is_valid: boolean; expires_at?: number; scopes?: string[]; granular_scopes?: { scope: string; target_ids?: string[] }[] } }>("GET", "debug_token", { query: { input_token: token, access_token: own.token } });
    if (!r.data.is_valid || (r.data.app_id && r.data.app_id !== own.id)) throw new MetaError(by ? "This access token has expired or was made for another app than the one entered." : "Meta says this authorisation is not valid for this app.", 190, null, null, false);
    return r.data;
  },
  waba: (id: string, token: string, proof?: Proof) => call<{ id: string; name?: string; account_review_status?: string; owner_business_info?: { id?: string } }>("GET", id, { token, proof, query: { fields: "id,name,account_review_status,owner_business_info" } }),
  wabaDetails: (id: string, token: string, proof?: Proof) => details<WabaDetails>(id, WABA_DETAILS, token, proof),
  phoneDetails: (id: string, token: string, proof?: Proof) => details<PhoneDetails>(id, PHONE_DETAILS, token, proof),
  phones: (waba: string, token: string, proof?: Proof) => all<Phone>(`${waba}/phone_numbers`, token, { fields: "id,display_phone_number,verified_name,quality_rating,code_verification_status,status,whatsapp_business_manager_messaging_limit", limit: "100" }, proof),
  subscribe: (waba: string, token: string, proof?: Proof) => call<{ success: boolean }>("POST", `${waba}/subscribed_apps`, { token, proof }),
  async isSubscribed(waba: string, token: string, by?: { id: string; secret: string }) {
    const r = await call<{ data: { whatsapp_business_api_data?: { id?: string } }[] }>("GET", `${waba}/subscribed_apps`, { token, proof: by?.secret });
    const { id } = by ?? (await app());
    return r.data.some((d) => d.whatsapp_business_api_data?.id === id);
  },
  unsubscribe: (waba: string, token: string) => call<{ success: boolean }>("DELETE", `${waba}/subscribed_apps`, { token }),
  register: (phone: string, token: string, pin: string, proof?: Proof) => call<{ success: boolean }>("POST", `${phone}/register`, { token, proof, json: { messaging_product: "whatsapp", pin } }),
  async revoke(token: string) {
    const a = await app();
    return call<unknown>("GET", "oauth/revoke", { query: { client_id: a.id, client_secret: a.secret, revoke_token: token, access_token: a.token } });
  },

  // ── Templates
  templates: (waba: string, token: string, proof?: Proof) => all<MetaTemplate>(`${waba}/message_templates`, token, { fields: "id,name,language,category,status,rejected_reason,parameter_format,quality_score,components", limit: "100" }, proof),
  createTemplate: (waba: string, token: string, t: { name: string; language: string; category: string; parameter_format: string; components: TemplateComponent[] }, proof?: Proof) =>
    call<{ id: string; status: string; category: string }>("POST", `${waba}/message_templates`, { token, proof, json: t }),

  // ── Messages
  send: (phone: string, token: string, payload: Record<string, unknown>, proof?: Proof) =>
    call<{ messages: { id: string; message_status?: string }[]; contacts?: { wa_id?: string; user_id?: string }[] }>("POST", `${phone}/messages`, { token, proof, json: { messaging_product: "whatsapp", ...payload } }),
  markRead: (phone: string, token: string, messageId: string) => call("POST", `${phone}/messages`, { token, json: { messaging_product: "whatsapp", status: "read", message_id: messageId } }),
  async uploadMedia(phone: string, token: string, file: { data: Buffer; mime: string; name: string }, proof?: Proof) {
    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("type", file.mime);
    form.set("file", new File([new Uint8Array(file.data)], file.name, { type: file.mime }));
    return call<{ id: string }>("POST", `${phone}/media`, { token, proof, form });
  },
  /** Looks the media up through the receiving number, so another tenant's media is refused by Meta as well. */
  async downloadMedia(mediaId: string, phone: string, token: string, maxBytes: number, proof?: Proof) {
    const meta = await call<{ url: string; mime_type?: string; file_size?: number }>("GET", mediaId, { token, proof, query: { phone_number_id: phone } });
    if ((meta.file_size ?? 0) > maxBytes) throw new MetaError("This attachment is larger than the limit.", null, null, null, false);
    const host = new URL(meta.url).hostname;
    const test = env().TEST_PROVIDER_BASE_URL;
    // The token goes along with this request, so it may only go to Meta.
    if (!/(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/.test(host) && !(test && new URL(test).hostname === host)) throw new MetaError("Meta returned an unexpected media address.", null, null, null, false);
    const r = await fetch(meta.url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000), redirect: "error" }).catch(() => null);
    if (!r?.ok || !r.body) throw new MetaError(`The attachment could not be downloaded (${r?.status ?? "no answer"}).`, null, null, r?.status ?? null, !r || r.status >= 500);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      size += c.length;
      if (size > maxBytes) throw new MetaError("This attachment is larger than the limit.", null, null, null, false);
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  },
};
