/**
 * A local stand-in for the parts of Meta's Graph API and Google's APIs that the
 * app calls. It checks what a real server would check: that a token may use a
 * number, that a template exists, that required fields are present.
 */
import { createSocket } from "node:dgram";
import { createServer, type IncomingMessage } from "node:http";
import { createWorker, type Worker } from "tesseract.js";
import { crmMock, type SentMail, startSmtp } from "./mock-services";

type Json = Record<string, unknown>;
type Tpl = { id: string; name: string; language: string; status: string; category: string; components: Json[]; parameter_format: string };
export type Hit = { method: string; path: string; token: string | null; body: Json | null; proof: boolean };

/** Reads the picture for real, and answers in the two shapes that Azure uses. The key decides which version the "region" has. */
let reader: Promise<Worker> | undefined;
async function readText(raw: Buffer) {
  reader ??= createWorker("eng", 1, { langPath: "node_modules/@tesseract.js-data/eng/4.0.0_best_int", cacheMethod: "none", gzip: true });
  const { data } = await (await reader).recognize(raw, {}, { blocks: true });
  return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({ text: l.text.trim(), confidence: l.confidence / 100, height: l.bbox.y1 - l.bbox.y0 }));
}
const azureResults = new Map<string, unknown>();
async function azure(path: string, key: string | undefined, raw: Buffer): Promise<{ status: number; body: unknown; headers?: Record<string, string> }> {
  if (key !== "azure-key-new" && key !== "azure-key-old") return { status: 401, body: { error: { code: "401", message: "Access denied due to invalid subscription key or wrong API endpoint." } } };
  if (path.includes("/analyzeResults/")) return { status: 200, body: azureResults.get(path.split("/").at(-1)!) };
  const v4 = path === "computervision/imageanalysis:analyze";
  if (v4 && key === "azure-key-old") return { status: 400, body: { error: { code: "InvalidRequest", message: "The feature is not supported in this region." } } };
  const lines = await readText(raw);
  const words = (l: (typeof lines)[number]) => l.text.split(" ").map((text) => ({ text, confidence: l.confidence }));
  if (v4) return { status: 200, body: { readResult: { blocks: lines.length ? [{ lines: lines.map((l) => ({ text: l.text, boundingPolygon: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: l.height }, { x: 0, y: l.height }], words: words(l) })) }] : [] } } };
  const id = `read-${azureResults.size + 1}`;
  azureResults.set(id, { status: "succeeded", analyzeResult: { readResults: [{ lines: lines.map((l) => ({ text: l.text, boundingBox: [0, 0, 9, 0, 9, l.height, 0, l.height], words: words(l) })) }] } });
  return { status: 202, body: null, headers: { "operation-location": `https://elsewhere.example/vision/v3.2/read/analyzeResults/${id}` } };
}

/** Answers TXT, A and AAAA questions from `records`, and "no such name" for the rest. */
function startDns(port: number, records: Map<string, string[]>) {
  const s = createSocket("udp4");
  s.on("message", (q, from) => {
    const labels: string[] = [];
    let i = 12;
    while (q[i]) { labels.push(q.subarray(i + 1, i + 1 + q[i]!).toString()); i += q[i]! + 1; }
    const type = q.readUInt16BE(i + 1);
    const all = records.get(labels.join(".").toLowerCase());
    const ip = /^\d+\.\d+\.\d+\.\d+$/;
    const found = (all ?? []).filter((v) => (type === 16 ? !ip.test(v) : type === 1 && ip.test(v)));
    const head = Buffer.from(q.subarray(0, i + 5));
    head.writeUInt16BE(all ? 0x8180 : 0x8183, 2);
    head.writeUInt16BE(found.length, 6);
    head.writeUInt32BE(0, 8);
    const answers = found.map((v) => {
      const data = type === 16 ? Buffer.concat([Buffer.from([v.length]), Buffer.from(v)]) : Buffer.from(v.split(".").map(Number));
      const h = Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 1, 0, 0]);
      h.writeUInt16BE(data.length, 10);
      return Buffer.concat([h, data]);
    });
    s.send(Buffer.concat([head, ...answers]), from.port, from.address);
  });
  s.bind(port, "127.0.0.1");
  return s;
}

export function startMock(port: number) {
  const names = new Map<string, string[]>();
  const dns = startDns(port + 1, names);
  const base = `http://localhost:${port}`;
  const mails: SentMail[] = [];
  const smtp = startSmtp(port + 2, mails);
  const others = crmMock(mails);
  let n = 100;
  const log: Hit[] = [];
  const fail = new Map<string, { times: number; status: number; body: Json | null }>();
  const templates = new Map<string, Tpl[]>();
  const subscribed = new Set<string>();
  const registered = new Set<string>();
  const media = new Map<string, { data: Buffer; mime: string; phone: string }>();
  const sheets = new Map<string, { title: string; tab: string; rows: string[][] }>();
  const people = new Map<string, Json & { etag: string }>();
  const events = new Map<string, Json & { etag: string }>();

  const phoneOf = (waba: string) => `2${waba.slice(1)}`;
  const own = (waba: string): Tpl[] => {
    if (!templates.has(waba)) templates.set(waba, [
      { id: `t1${waba}`, name: "follow_up", language: "en", status: "APPROVED", category: "UTILITY", parameter_format: "POSITIONAL", components: [{ type: "HEADER", format: "TEXT", text: "Hello {{1}}" }, { type: "BODY", text: "Good to meet you at {{1}}, {{2}}." }, { type: "BUTTONS", buttons: [{ type: "URL", text: "Brochure", url: "https://example.com/{{1}}" }, { type: "QUICK_REPLY", text: "Thanks" }] }] },
      { id: `t2${waba}`, name: "waiting", language: "en", status: "PENDING", category: "MARKETING", parameter_format: "POSITIONAL", components: [{ type: "BODY", text: "Soon" }] },
      { id: `t3${waba}`, name: "reminder", language: "en", status: "APPROVED", category: "UTILITY", parameter_format: "POSITIONAL", components: [{ type: "BODY", text: "Reminder: {{1}} is due {{2}}." }] },
    ]);
    // Only the company's own account has a template for one-time codes.
    if (waba.startsWith("1777") && !templates.get(waba)!.some((t) => t.category === "AUTHENTICATION")) templates.get(waba)!.push({ id: `t4${waba}`, name: "login_code", language: "en", status: "APPROVED", category: "AUTHENTICATION", parameter_format: "POSITIONAL", components: [{ type: "BODY", text: "*{{1}}* is your verification code." }, { type: "BUTTONS", buttons: [{ type: "URL", text: "Copy code", url: "https://www.whatsapp.com/otp/code/?otp_type=COPY_CODE&code=otp{{1}}" }] }] }, { id: `t5${waba}`, name: "login_code_help", language: "en_US", status: "APPROVED", category: "AUTHENTICATION", parameter_format: "POSITIONAL", components: [{ type: "BODY", text: "*{{1}}* is your verification code.\n\nIf you have any concerns or questions, contact us at {{2}}." }, { type: "FOOTER", text: "Expires in 10 minutes." }, { type: "BUTTONS", buttons: [{ type: "URL", text: "Copy code", url: "https://www.whatsapp.com/otp/code/?otp_type=COPY_CODE&code_expiration_minutes=10&code=otp{{1}}" }] }] });
    return templates.get(waba)!;
  };
  const err = (status: number, code: number, message: string) => ({ status, body: { error: { message, code, type: "OAuthException" } } });

  function meta(method: string, p: string, q: URLSearchParams, token: string | null, body: Json | null, raw: Buffer, type: string): { status?: number; body: unknown } {
    if (p === "oauth/access_token") {
      const code = q.get("code")!;
      return /^(good|noscope|other)-/.test(code) ? { body: { access_token: `tok-${code}`, token_type: "bearer" } } : err(400, 100, "This authorization code has expired.");
    }
    if (p === "debug_token") {
      const [, kind, waba] = q.get("input_token")!.split("-");
      const scopes = kind === "noscope" ? ["whatsapp_business_management"] : ["whatsapp_business_management", "whatsapp_business_messaging"];
      return { body: { data: { app_id: kind === "own" ? "999888777" : "111222333", is_valid: true, expires_at: 0, scopes, granular_scopes: [{ scope: "whatsapp_business_management", target_ids: [waba] }] } } };
    }
    if (p === "oauth/revoke") return { body: { success: true } };
    if (p === "999888777") return token === "999888777|own-app-secret" ? { body: { id: p, name: "Customer's app" } } : err(400, 190, "Error validating client secret.");
    if (p === "111222333") return token === "111222333|test-app-secret" ? { body: { id: p, name: "Test app" } } : err(400, 190, "Error validating client secret.");
    const waba = token?.split("-")[2];
    if (!waba) return err(401, 190, "Invalid OAuth access token.");
    const [id, edge] = p.split("/");
    if (media.has(id!) && !edge) return media.get(id!)!.phone === q.get("phone_number_id") && phoneOf(waba) === media.get(id!)!.phone ? { body: { url: `${base}/media-file/${id}`, mime_type: media.get(id!)!.mime, file_size: media.get(id!)!.data.length } } : err(400, 100, "Media does not belong to this number.");
    if (id !== waba && id !== phoneOf(waba)) return err(400, 100, "Unsupported request. Object does not exist or permission is missing.");
    // Accounts that start with 15 may not see one of the fields, and Meta then refuses the whole request.
    const fields = q.get("fields")?.split(",") ?? [];
    if (!edge && waba.startsWith("15") && fields.includes("throughput")) return err(400, 100, "Tried accessing nonexisting field (throughput)");
    const only = (all: Json) => ({ body: { id, ...Object.fromEntries(Object.entries(all).filter(([k]) => fields.includes(k))) } });
    if (!edge && id === phoneOf(waba)) {
      const blocked = waba.startsWith("16");
      const sends = (entity_type: string, eid: string) => ({ entity_type, id: eid, can_send_message: "AVAILABLE" });
      return only({ status: registered.has(waba) ? "CONNECTED" : "PENDING", name_status: "APPROVED", code_verification_status: "VERIFIED", platform_type: "CLOUD_API", throughput: { level: "STANDARD" }, is_on_biz_app: waba.startsWith("14"), is_official_business_account: false,
        health_status: { can_send_message: blocked ? "BLOCKED" : "AVAILABLE", entities: [sends("PHONE_NUMBER", id), blocked ? { entity_type: "WABA", id: waba, can_send_message: "BLOCKED", errors: [{ error_code: 141006, error_description: "There is an error with the payment method.", possible_solution: "Add a payment method to the account." }] } : sends("WABA", waba), sends("BUSINESS", `9${waba}`), sends("APP", token!.split("-")[1] === "own" ? "999888777" : "111222333")] } });
    }
    if (!edge && fields.includes("business_verification_status")) return only({ status: "ACTIVE", country: "IN", currency: "INR", business_verification_status: "verified", account_review_status: "APPROVED", marketing_messages_onboarding_status: "ONBOARDED", is_enabled_for_insights: false });
    if (!edge) return { body: { id: waba, name: `Business ${waba}`, owner_business_info: { id: `9${waba}` } } };
    if (edge === "phone_numbers") return { body: { data: [{ id: phoneOf(waba), display_phone_number: `+1 202-555-${waba.slice(-4)}`, verified_name: `Shop ${waba}`, quality_rating: "GREEN", status: registered.has(waba) ? "CONNECTED" : "PENDING", whatsapp_business_manager_messaging_limit: "TIER_250" }] } };
    if (edge === "subscribed_apps") {
      if (method === "POST") subscribed.add(waba);
      if (method === "DELETE") subscribed.delete(waba);
      return { body: method === "GET" ? { data: subscribed.has(waba) ? [{ whatsapp_business_api_data: { id: token!.split("-")[1] === "own" ? "999888777" : "111222333" } }] : [] } : { success: true } };
    }
    if (edge === "register") {
      registered.add(waba);
      return /^\d{6}$/.test(String(body?.pin)) ? { body: { success: true } } : err(400, 100, "Bad pin");
    }
    if (edge === "message_templates") {
      if (method === "GET") return { body: { data: own(waba) } };
      const t = { id: String(++n), status: "PENDING", ...(body as object) } as Tpl;
      own(waba).push(t);
      return { body: { id: t.id, status: t.status, category: t.category } };
    }
    if (edge === "media") {
      const mid = `up${++n}`;
      media.set(mid, { data: raw, mime: type, phone: id! });
      return { body: { id: mid } };
    }
    if (edge === "messages") {
      if (body?.status === "read") return { body: { success: true } };
      if (body?.messaging_product !== "whatsapp" || (!body.to && !body.recipient)) return err(400, 100, "Missing recipient");
      const pressable = body.interactive as { body: { text: string }; action: { buttons: { reply: { id: string; title: string } }[] } } | undefined;
      if (pressable && (pressable.body.text.length > 1024 || pressable.action.buttons.some((b) => b.reply.title.length > 20 || b.reply.id.length > 256))) return err(400, 100, "Interactive message is too long");
      if (body.type === "contacts" && !(body.contacts as { name?: { formatted_name?: string; first_name?: string } }[]).every((c) => c.name?.formatted_name && c.name.first_name)) return err(400, 131009, "Contact name is missing");
      if (body.type === "template") {
        const t = body.template as { name: string; language: { code: string }; components: { type: string; parameters: unknown[]; index?: string }[] };
        const real = own(waba).find((x) => x.name === t.name && x.language === t.language.code && x.status === "APPROVED");
        if (!real) return err(404, 132001, "Template name does not exist in the translation");
        const holes = ((real.components.find((c) => c.type === "BODY")!.text as string).match(/\{\{/g) ?? []).length;
        if ((t.components.find((c) => c.type === "body")?.parameters.length ?? 0) !== holes) return err(400, 132000, "Number of parameters does not match");
      }
      return { body: { messaging_product: "whatsapp", contacts: [{ wa_id: body.to }], messages: [{ id: `wamid.out${++n}`, message_status: "accepted" }] } };
    }
    return err(404, 100, `No such edge ${p}`);
  }

  function google(method: string, host: string, p: string, body: Json | null, form: URLSearchParams, raw: string): { status?: number; body: unknown } {
    if (host === "oauth2.googleapis.com") {
      if (p === "revoke") return { body: {} };
      if (form.get("client_secret") === "wrong-secret") return { status: 401, body: { error: "invalid_client", error_description: "Unauthorized" } };
      if (form.get("code") === "check") return { status: 400, body: { error: "invalid_grant" } };
      if (form.get("refresh_token") === "dead") return { status: 400, body: { error: "invalid_grant" } };
      const code = form.get("code") ?? "";
      const scope = { s: "https://www.googleapis.com/auth/spreadsheets", c: "https://www.googleapis.com/auth/contacts", e: "https://www.googleapis.com/auth/calendar.events", m: "https://www.googleapis.com/auth/gmail.send" }[code[0]!] ?? "";
      return { body: { access_token: "ga", refresh_token: "gr", expires_in: 3600, scope: `openid email ${scope}`, id_token: `x.${Buffer.from(JSON.stringify({ email: "owner@example.com" })).toString("base64url")}.x` } };
    }
    if (host === "gmail.googleapis.com") {
      mails.push({ from: "gmail", to: [/^To: (.*)$/m.exec(raw)![1]!.trim()], user: "gmail", text: raw });
      return { body: { id: `gm${++n}` } };
    }
    if (host === "sheets.googleapis.com") {
      const [, , , id, , rawRange] = `/${p}`.split("/");
      if (!id) {
        const sid = `sheet${++n}`.padEnd(24, "x");
        sheets.set(sid, { title: (body as { properties: { title: string } }).properties.title, tab: "Contacts", rows: [] });
        return { body: view(sid) };
      }
      const s = sheets.get(id);
      if (!s) return { status: 404, body: { error: { message: "Not found" } } };
      if (!rawRange) return { body: view(id) };
      const range = decodeURIComponent(rawRange).split("!")[1]!;
      if (method === "GET") return { body: range === "A:A" ? { values: s.rows.map((r) => [r[0]]) } : { values: s.rows[0] ? [s.rows[0]] : undefined } };
      const values = (body as { values: string[][] }).values;
      if (method === "POST") s.rows.push(...values);
      else s.rows[Number(/^A(\d+)/.exec(range)![1]) - 1] = values[0]!;
      return { body: {} };
    }
    const map = host === "people.googleapis.com" ? people : events;
    const etag = `e${++n}`;
    if (host === "people.googleapis.com") {
      if (p.endsWith("people:createContact")) {
        const r = { ...body, resourceName: `people/c${n}`, etag };
        people.set(r.resourceName, r);
        return { body: r };
      }
      const key = p.replace(/^v1\//, "").replace(/:updateContact$/, "");
      if (!people.has(key)) return { status: 404, body: { error: { message: "gone" } } };
      if (method === "PATCH") people.set(key, { ...people.get(key), ...body, resourceName: key, etag } as never);
      return { body: people.get(key) };
    }
    const id = p.split("/events/")[1] ?? String(body?.id);
    if (method === "POST" && map.has(id)) return { status: 409, body: { error: { message: "duplicate" } } };
    if (method === "DELETE") return map.delete(id), { body: {} };
    if (method !== "GET") events.set(id, { ...events.get(id), ...body, id, etag } as never);
    return map.has(id) ? { body: map.get(id) } : { status: 404, body: { error: { message: "gone" } } };
  }
  const view = (id: string) => ({ spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}`, properties: { title: sheets.get(id)!.title }, sheets: [{ properties: { title: sheets.get(id)!.tab } }] });

  const read = async (req: IncomingMessage) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    return Buffer.concat(parts);
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, base);
    const raw = await read(req);
    const type = req.headers["content-type"] ?? "";
    const body = type.includes("json") && raw.length ? (JSON.parse(raw.toString()) as Json) : null;
    const [first, ...rest] = url.pathname.slice(1).split("/");
    const path = rest.join("/");
    const send = (status: number, b: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(status === 204 ? undefined : JSON.stringify(b));
    if (first === "_log") return send(200, log);
    if (first === "_state") return send(200, { sheets: [...sheets.values()], people: [...people.values()], events: [...events.values()], ...others.state() });
    if (first === "_forget-microsoft") return others.forgetMicrosoft(), send(200, {});
    if (first === "_fail") {
      const f = body as { path: string; times: number; status: number; body: Json | null };
      return fail.set(f.path, f), send(200, {});
    }
    if (first === "_dns") return names.set((body as { name: string }).name, (body as { values: string[] }).values), send(200, {});
    if (first === "_media") {
      const id = `in${++n}`;
      return media.set(id, { data: raw, mime: type, phone: path }), send(200, { id });
    }
    if (first === "_touch") return people.forEach((p) => Object.assign(p, { etag: `x${++n}` })), send(200, {});
    if (first === "hook") {
      log.push({ method: req.method!, path: url.pathname, token: null, body, proof: false });
      return send(200, {});
    }
    const token = req.headers.authorization?.replace("Bearer ", "") ?? null;
    if (first === "media-file") {
      const m = media.get(path);
      return m && token ? void res.writeHead(200, { "content-type": m.mime }).end(m.data) : send(404, {});
    }
    log.push({ method: req.method!, path: url.pathname, token, body, proof: url.searchParams.has("appsecret_proof") });
    const f = [...fail.entries()].find(([k]) => url.pathname.includes(k));
    if (f && f[1].times > 0) {
      f[1].times--;
      return f[1].status === 0 ? void res.destroy() : send(f[1].status, f[1].body);
    }
    if (first!.endsWith(".cognitiveservices.azure.com")) {
      const r = await azure(path, req.headers["ocp-apim-subscription-key"] as string | undefined, raw);
      return void res.writeHead(r.status, { "content-type": "application/json", ...r.headers }).end(JSON.stringify(r.body));
    }
    const other = others.find(first!);
    const r = other ? other(req.method!, path, url.searchParams, token, body, new URLSearchParams(raw.toString()), raw.toString()) : first?.startsWith("v") ? meta(req.method!, path, url.searchParams, token, body, raw, type) : google(req.method!, first!, path, body, new URLSearchParams(raw.toString()), raw.toString());
    send(r.status ?? 200, r.body);
  });
  return new Promise<{ base: string; close: () => void }>((ok) => server.listen(port, () => ok({ base, close: () => (server.close(), dns.close(), smtp.close(), void reader?.then((w) => w.terminate())) })));
}
