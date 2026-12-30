import { z } from "zod";
import { CRM_FORMS } from "@/lib/crm";
import { env } from "../../env";
import { badRequest } from "../../errors";
import { GoogleError as ApiError } from "../google";

/** Empty fields are left out, so they never erase what the CRM already has. */
export type CrmRecord = { first?: string; last: string; company?: string; title?: string; website?: string; email?: string; mobile?: string; phone?: string; city?: string; country?: string };
export type CrmConfig = { account: string; base: string };
type Token = { access: string; seconds: number; base: string };
type Session = { access: string; base: string };
type Secret = Record<string, string>;
interface Crm {
  name: string;
  /** Turns what the person typed into stored access, after the CRM has accepted it. */
  connect(input: Record<string, string>): Promise<{ secret: Secret; token: Token; account: { id: string; name: string } }>;
  token(secret: Secret): Promise<Token>;
  /** Creates or updates the record and returns its id in the CRM. */
  save(s: Session, r: CrmRecord, id: string | null): Promise<string>;
}
export type CrmKey = keyof typeof CRM_FORMS;
export const isCrm = (p: string): p is CrmKey => p in CRM_FORMS;

type Reply = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function http(name: string, url: string, init: RequestInit = {}): Promise<Reply> {
  const test = env().TEST_PROVIDER_BASE_URL;
  // A redirect could carry the access to another server, so none is followed.
  const r = await fetch(test ? url.replace("https:/", test) : url, { ...init, redirect: "manual", signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new ApiError(0, `${name} could not be reached.`);
  });
  const text = await r.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    if (r.ok) throw new ApiError(502, `${name} sent an unreadable answer.`);
  }
  return { status: r.status, body };
}
const json = (method: string, authorization: string, body?: unknown): RequestInit => ({ method, headers: { authorization, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
const ok = (r: Reply) => r.status >= 200 && r.status < 300;
const filled = (o: Record<string, string | undefined>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
const need = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => {
  const r = schema.safeParse(input);
  if (!r.success) throw badRequest(r.error.issues[0]!.message);
  return r.data;
};
const must = (label: string) => z.string(`Enter the ${label}.`).min(1, `Enter the ${label}.`);

// ───────── HubSpot ─────────

const HUB = "https://api.hubapi.com";
const hubError = (r: Reply) => new ApiError(r.status, r.body?.message ?? `HubSpot answered ${r.status}.`);
const hubspot: Crm = {
  name: "HubSpot",
  async connect(input) {
    const { token } = need(z.object({ token: must("service key") }), input);
    const r = await http("HubSpot", `${HUB}/crm/v3/objects/contacts?limit=1`, json("GET", `Bearer ${token}`));
    if (!ok(r)) throw hubError(r);
    // Only shown to people. A key without the right to read it still works.
    const who = await http("HubSpot", `${HUB}/account-info/v3/details`, json("GET", `Bearer ${token}`)).catch(() => null);
    const id = who && ok(who) ? String(who.body?.portalId ?? "") : "";
    return { secret: { token }, token: await this.token({ token }), account: { id: id || `key-${token.slice(-6)}`, name: id ? `HubSpot account ${id}` : "HubSpot account" } };
  },
  token: async (s) => ({ access: s.token!, seconds: 365 * 86400, base: HUB }),
  async save({ access }, r, id) {
    const properties = filled({ firstname: r.first, lastname: r.last, email: r.email, mobilephone: r.mobile, phone: r.phone, company: r.company, jobtitle: r.title, website: r.website, city: r.city, country: r.country });
    const send = (method: string, path: string) => http("HubSpot", `${HUB}/crm/v3/objects/contacts${path}`, json(method, `Bearer ${access}`, { properties }));
    if (id) {
      const u = await send("PATCH", `/${encodeURIComponent(id)}`);
      if (ok(u)) return id;
      if (u.status !== 404) throw hubError(u);
    }
    const c = await send("POST", "");
    if (ok(c)) return String(c.body.id);
    // Someone with this email is already there, so that record is updated instead.
    const known = c.status === 409 ? /Existing ID:\s*(\d+)/i.exec(c.body?.message ?? "")?.[1] : null;
    if (!known) throw hubError(c);
    const u = await send("PATCH", `/${known}`);
    if (!ok(u)) throw hubError(u);
    return known;
  },
};

// ───────── Zoho CRM ─────────

const zohoHost = (region: string) => (region === "ca" ? "accounts.zohocloud.ca" : `accounts.zoho.${region}`);
const ZOHO_API = /^https:\/\/(www\.)?(zohoapis\.(in|com|eu|com\.au|jp|sa)|zohocloud\.ca)$/;
async function zohoToken(region: string, params: Record<string, string>) {
  const r = await http("Zoho", `https://${zohoHost(region)}/oauth/v2/token`, { method: "POST", body: new URLSearchParams(params) });
  // Zoho reports a refused code with status 200 and an "error" field.
  if (!ok(r) || !r.body?.access_token) {
    const e = String(r.body?.error ?? "");
    throw new ApiError(e ? 400 : r.status, { invalid_code: "The code has expired or was already used. Generate a new one.", invalid_client: "The client ID is not known in this region.", invalid_client_secret: "The client secret is wrong." }[e] ?? (e || `Zoho answered ${r.status}.`), params.refresh_token && /^invalid/.test(e) ? "invalid_grant" : e);
  }
  const base = String(r.body.api_domain ?? "");
  if (!ZOHO_API.test(base)) throw new ApiError(502, "Zoho sent an unexpected address.");
  return { access: String(r.body.access_token), refresh: r.body.refresh_token as string | undefined, seconds: Number(r.body.expires_in) || 3600, base };
}
const zoho: Crm = {
  name: "Zoho CRM",
  async connect(input) {
    const i = need(z.object({ region: z.enum(["in", "com", "eu", "com.au", "jp", "sa", "ca"], "Choose where you sign in to Zoho."), clientId: must("client ID"), clientSecret: must("client secret"), code: must("code") }), input);
    const client = { client_id: i.clientId, client_secret: i.clientSecret };
    const t = await zohoToken(i.region, { ...client, code: i.code, grant_type: "authorization_code" });
    if (!t.refresh) throw badRequest("Zoho did not give lasting access. Generate a new code and try again.");
    const r = await http("Zoho", `${t.base}/crm/v8/Leads?fields=Last_Name&per_page=1`, json("GET", `Zoho-oauthtoken ${t.access}`));
    if (!ok(r)) throw new ApiError(r.status, r.body?.message ?? `Zoho answered ${r.status}. Check that the scope is ZohoCRM.modules.leads.ALL.`);
    return { secret: { region: i.region, clientId: i.clientId, clientSecret: i.clientSecret, refresh: t.refresh }, token: t, account: { id: `${i.region}:${i.clientId}`, name: `Zoho CRM, ${zohoHost(i.region).replace("accounts.", "")}` } };
  },
  token: (s) => zohoToken(s.region!, { client_id: s.clientId!, client_secret: s.clientSecret!, refresh_token: s.refresh!, grant_type: "refresh_token" }),
  async save({ access, base }, r, id) {
    const lead = filled({ First_Name: r.first, Last_Name: r.last, Company: r.company ?? (id ? undefined : "Not given"), Email: r.email, Mobile: r.mobile, Phone: r.phone, Designation: r.title, Website: r.website, City: r.city, Country: r.country, Lead_Source: id ? undefined : "AITIGER" });
    const send = async (method: string, path: string, extra: object = {}) => {
      const x = await http("Zoho", `${base}/crm/v8/Leads${path}`, json(method, `Zoho-oauthtoken ${access}`, { data: [lead], ...extra }));
      const row = x.body?.data?.[0];
      return ok(x) && row?.status === "success" ? { id: String(row.details.id) } : { error: new ApiError(ok(x) ? 400 : x.status, row?.message ?? x.body?.message ?? `Zoho answered ${x.status}.`, row?.code ?? x.body?.code) };
    };
    if (id) {
      const u = await send("PUT", `/${encodeURIComponent(id)}`);
      if (u.id) return id;
      if (u.error!.reason !== "INVALID_DATA" && u.error!.status !== 404) throw u.error;
      lead.Company ??= "Not given";
    }
    const c = r.email ? await send("POST", "/upsert", { duplicate_check_fields: ["Email"] }) : await send("POST", "");
    if (!c.id) throw c.error;
    return c.id;
  },
};

// ───────── Salesforce ─────────

const SF_API = "/services/data/v65.0";
const SF_HOST = /^[a-z0-9-]+(\.(sandbox|develop|scratch|trailblaze|demo))?\.my\.salesforce\.com$/;
const sfError = (r: Reply) => {
  const e = Array.isArray(r.body) ? r.body[0] : r.body;
  return new ApiError(r.status, e?.message ?? e?.error_description ?? `Salesforce answered ${r.status}.`, e?.errorCode ?? e?.error);
};
const salesforce: Crm = {
  name: "Salesforce",
  async connect(input) {
    const i = need(z.object({ domain: z.string("Enter your My Domain address.").toLowerCase().transform((v) => v.replace(/^https:\/\//, "").replace(/\/.*$/, "").replace(".lightning.force.com", ".my.salesforce.com")).refine((v) => SF_HOST.test(v), "Enter your My Domain address, such as yourcompany.my.salesforce.com."), clientId: must("consumer key"), clientSecret: must("consumer secret") }), input);
    const token = await this.token(i);
    const r = await http("Salesforce", `${token.base}${SF_API}/sobjects/Lead/describe`, json("GET", `Bearer ${token.access}`));
    if (!ok(r)) throw sfError(r);
    if (r.body?.createable === false) throw badRequest("The chosen Salesforce user may not create leads.");
    return { secret: i, token, account: { id: i.domain, name: i.domain } };
  },
  async token(s) {
    const r = await http("Salesforce", `https://${s.domain}/services/oauth2/token`, { method: "POST", body: new URLSearchParams({ grant_type: "client_credentials", client_id: s.clientId!, client_secret: s.clientSecret! }) });
    if (!ok(r) || !r.body?.access_token) throw new ApiError(r.status, r.body?.error_description ?? "Salesforce refused the consumer key or secret.", /^invalid/.test(String(r.body?.error)) ? "invalid_grant" : undefined);
    const base = String(r.body.instance_url ?? "");
    if (!/^https:\/\/[a-z0-9.-]+\.salesforce\.com$/i.test(base)) throw new ApiError(502, "Salesforce sent an unexpected address.");
    return { access: String(r.body.access_token), seconds: 1800, base };
  },
  async save({ access, base }, r, id) {
    const lead = filled({ FirstName: r.first, LastName: r.last, Company: r.company ?? (id ? undefined : "Not given"), Email: r.email, MobilePhone: r.mobile, Phone: r.phone, Title: r.title, Website: r.website, City: r.city, LeadSource: id ? undefined : "AITIGER" });
    const call = (method: string, path: string, body?: unknown) => http("Salesforce", `${base}${SF_API}${path}`, json(method, `Bearer ${access}`, body));
    let known = id;
    if (!known && r.email) {
      const q = `SELECT Id FROM Lead WHERE IsConverted = false AND Email = '${r.email.replace(/[\\']/g, "\\$&")}' ORDER BY CreatedDate LIMIT 1`;
      const f = await call("GET", `/query?q=${encodeURIComponent(q)}`);
      if (!ok(f)) throw sfError(f);
      known = f.body?.records?.[0]?.Id ?? null;
      if (known) {
        delete lead.LeadSource;
        if (!r.company) delete lead.Company;
      }
    }
    if (known) {
      const u = await call("PATCH", `/sobjects/Lead/${encodeURIComponent(known)}`, lead);
      if (ok(u)) return known;
      if (u.status !== 404) throw sfError(u);
      lead.Company ??= "Not given";
    }
    const c = await call("POST", "/sobjects/Lead", lead);
    if (!ok(c)) throw sfError(c);
    return String(c.body.id);
  },
};

export const CRMS: Record<CrmKey, Crm> = { hubspot, zoho_crm: zoho, salesforce };
