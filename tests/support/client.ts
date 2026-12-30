import { createHmac, randomUUID } from "node:crypto";
import sharp from "sharp";
import type { Hit } from "./mock";

export const APP = "http://localhost:3100";
export const MOCK = "http://localhost:3190";
type R = { status: number; body: any; res: Response }; // eslint-disable-line @typescript-eslint/no-explicit-any

let next = 6_000_000_000 + Math.floor(Math.random() * 3_900_000_000);
export const newNumber = () => String(next++);
export const COMPANY = "177700010001";
export const codeSentTo = async (phone: string) => (await sent(phoneOf(COMPANY))).filter((m) => m.to === `91${phone}`).at(-1)?.template.components[0].parameters[0].text as string;

export class Person {
  cookie = "";
  constructor(public name = "Test Person", public phone = newNumber()) {}
  /** For things that need an address. Accounts have none. */
  readonly email = `${randomUUID()}@example.com`;
  /** Asks for a code and enters it: the fixed one, or the one that reached the stand-in for Meta. */
  async enter(phone = this.phone): Promise<{ ticket?: string }> {
    const { id, testCode } = await this.ok("POST", "auth/code", { phone });
    return this.ok("POST", "auth/code/verify", { id, code: testCode ?? (await codeSentTo(phone)) });
  }
  async join(extra: object = {}) {
    const { ticket } = await this.enter();
    await this.ok("POST", "auth/code/signup", { ticket, name: this.name, timezone: "Asia/Kolkata", ...extra });
    return this;
  }
  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const form = body instanceof FormData;
    const res = await fetch(`${APP}${path}`, { method, redirect: "manual", headers: { origin: APP, cookie: this.cookie, ...(body && !form ? { "content-type": "application/json" } : {}), ...headers }, body: form ? body : body ? JSON.stringify(body) : undefined });
    const set = res.headers.getSetCookie().find((c) => c.startsWith("session="));
    if (set) this.cookie = set.split(";")[0]!;
    return res;
  }
  async call(method: string, path: string, body?: unknown): Promise<R> {
    const res = await this.raw(method, `/api/v1/${path}`, body);
    const text = await res.text();
    let json: unknown = text;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body: json, res };
  }
  /** Fails the test with the server's own message when the call does not succeed. */
  async ok(method: string, path: string, body?: unknown) {
    const r = await this.call(method, path, body);
    if (r.status >= 400) throw new Error(`${method} ${path} gave ${r.status}: ${JSON.stringify(r.body)}`);
    return r.body;
  }
  async page(path: string) {
    const res = await this.raw("GET", path);
    return { status: res.status, html: (await res.text()).replace(/<!-- -->/g, ""), res };
  }
}
export async function signUp(workspace?: string, extra: object = {}) {
  return new Person().join({ workspace, ...extra });
}
export async function until<T>(what: string, f: () => Promise<T | false | null | undefined>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
export const mock = {
  log: async () => (await (await fetch(`${MOCK}/_log`)).json()) as Hit[],
  state: async () => (await fetch(`${MOCK}/_state`)).json(),
  fail: (path: string, times: number, status: number, body: object | null = null) => fetch(`${MOCK}/_fail`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, times, status, body }) }),
  media: async (phone: string, data: Buffer, mime: string) => ((await (await fetch(`${MOCK}/_media/${phone}`, { method: "POST", headers: { "content-type": mime }, body: new Uint8Array(data) })).json()) as { id: string }).id,
  dns: (name: string, values: string[]) => fetch(`${MOCK}/_dns`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, values }) }),
  forgetMicrosoft: () => fetch(`${MOCK}/_forget-microsoft`),
  touchPeople: () => fetch(`${MOCK}/_touch`),
};
export const sent = async (phone: string) => (await mock.log()).filter((h) => h.path.endsWith(`/${phone}/messages`) && h.body?.type).map((h) => h.body as any); // eslint-disable-line @typescript-eslint/no-explicit-any

export async function connect(p: Person, waba: string) {
  const { state } = await p.ok("POST", "whatsapp/onboarding");
  const r = await p.ok("POST", "whatsapp/onboarding/finish", { state, code: `good-${waba}`, wabaId: waba, phoneNumberId: phoneOf(waba) });
  await until("templates", async () => (await p.ok("GET", "whatsapp/templates")).data.length >= 3);
  return r;
}
export const phoneOf = (waba: string) => `2${waba.slice(1)}`;
export const hook = (body: object, signature?: string) => {
  const raw = JSON.stringify(body);
  return fetch(`${APP}/api/v1/webhooks/meta`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": signature ?? `sha256=${createHmac("sha256", "test-app-secret").update(raw).digest("hex")}` }, body: raw });
};
export const change = (waba: string, field: string, value: object) => ({ object: "whatsapp_business_account", entry: [{ id: waba, changes: [{ field, value }] }] });
let seq = 0;
export const inbound = (waba: string, from: string, msg: object, name = "Customer") =>
  change(waba, "messages", { messaging_product: "whatsapp", metadata: { phone_number_id: phoneOf(waba) }, contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id: `wamid.in${Date.now()}${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] });
export const text = (body: string) => ({ type: "text", text: { body } });

export const cardImage = (lines: string[], height = Math.max(600, 110 + lines.length * 82)) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1050" height="${height}"><rect width="1050" height="${height}" fill="#fff"/>${lines.map((l, i) => `<text x="70" y="${110 + i * 82}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${i === 0 ? 54 : 36}" ${i === 0 ? 'font-weight="bold"' : ""} fill="#111">${l.replace(/&/g, "&amp;")}</text>`).join("")}</svg>`)).png().toBuffer();
export const cardForm = async (lines: string[], extra: Record<string, string> = {}) => {
  const f = new FormData();
  f.set("front", new File([new Uint8Array(await cardImage(lines))], "card.png", { type: "image/png" }));
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
};
