import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { mock, Person, phoneOf, sent, signUp } from "../support/client";

let n = 6000000000 + Math.floor(Math.random() * 1e9);
const number = () => String(n++);
const TEST = "123456";
const COMPANY = "177700010001";
const lastCode = async (to: string) => (await sent(phoneOf(COMPANY))).filter((m) => m.to === `91${to}`).at(-1)?.template;
const codeIn = (t: any) => t.components[0].parameters[0].text as string; // eslint-disable-line @typescript-eslint/no-explicit-any

async function begin(p: Person, phone: string) {
  return (await p.ok("POST", "auth/code", { phone })) as { id: string; testCode?: string };
}
async function join(phone = number(), extra: object = {}) {
  const p = new Person();
  const { id } = await begin(p, phone);
  const { ticket } = await p.ok("POST", "auth/code/verify", { id, code: TEST });
  await p.ok("POST", "auth/code/signup", { ticket, name: "Mobile Person", timezone: "Asia/Kolkata", ...extra });
  return { p, phone };
}

describe("signing in with a mobile number on a test copy", () => {
  it("makes an account for a new number, and opens the same one next time", async () => {
    const { p, phone } = await join(undefined, { workspace: "Mobile Traders" });
    const me = await p.ok("GET", "me");
    expect(me).toMatchObject({ user: { phone: `+91${phone}`, email: null }, organisation: { name: "Mobile Traders" }, role: "OWNER" });
    const again = new Person();
    const { id, testCode } = await begin(again, `+91 ${phone}`);
    expect(testCode).toBe(TEST);
    expect(await again.ok("POST", "auth/code/verify", { id, code: TEST })).toEqual({ ok: true });
    expect((await again.ok("GET", "me")).user.id).toBe(me.user.id);
    for (const path of ["/", "/settings", "/settings/account", "/settings/privacy", "/settings/email", "/team", "/profile"]) expect((await p.page(path)).status, path).toBe(200);
    expect((await p.page("/settings/account")).html).toContain("+91 " + phone.slice(0, 5));
  });

  it("refuses wrong numbers, wrong codes, used codes and forged tickets", async () => {
    const p = new Person();
    for (const phone of ["12345", "1234567890", "+14155550100"]) expect((await p.call("POST", "auth/code", { phone })).status, phone).toBe(422);
    const { id } = await begin(p, number());
    for (let i = 0; i < 5; i++) expect((await p.call("POST", "auth/code/verify", { id, code: "000000" })).status).toBe(400);
    // The right code no longer helps after five wrong ones.
    expect((await p.call("POST", "auth/code/verify", { id, code: TEST })).status).toBe(400);
    const next = await begin(p, number());
    const { ticket } = await p.ok("POST", "auth/code/verify", { id: next.id, code: TEST });
    expect((await p.call("POST", "auth/code/verify", { id: next.id, code: TEST })).status).toBe(400);
    const [body, sig] = ticket.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), phone: "+919999999999" })).toString("base64url");
    expect((await p.call("POST", "auth/code/signup", { ticket: `${forged}.${sig}`, name: "X" })).status).toBe(400);
    expect((await p.call("GET", "me")).status).toBe(401);
  });

  it("counts guesses made at the same moment", async () => {
    const p = new Person();
    const { id } = await begin(p, number());
    const r = await Promise.all(Array.from({ length: 12 }, () => p.call("POST", "auth/code/verify", { id, code: "111111" })));
    expect(r.filter((x) => x.body.error.message.startsWith("That code is not right") || x.body.error.message.startsWith("Too many wrong")).length).toBe(5);
  });

  it("lets an email account add a number, keeps both ways in, and protects the change", async () => {
    const p = await signUp("Email First");
    const phone = number();
    expect((await p.call("POST", "me/phone", { phone, password: "wrong-password" })).status).toBe(400);
    const { id } = await p.ok("POST", "me/phone", { phone, password: "a-long-password" });
    // This code belongs to that request. It cannot sign anyone in, and nobody else can use it.
    expect((await new Person().call("POST", "auth/code/verify", { id, code: TEST })).status).toBe(400);
    expect((await (await signUp()).call("POST", "me/phone/verify", { id, code: TEST })).status).toBe(400);
    await p.ok("POST", "me/phone/verify", { id, code: TEST });
    const byPhone = new Person();
    await byPhone.ok("POST", "auth/code/verify", { id: (await begin(byPhone, phone)).id, code: TEST });
    expect((await byPhone.ok("GET", "me")).user.email).toBe(p.email);
    await new Person().ok("POST", "auth/signin", { email: p.email, password: "a-long-password" });
    // A number opens one account only.
    const other = await signUp();
    const taken = await other.ok("POST", "me/phone", { phone, password: "a-long-password" });
    expect((await other.call("POST", "me/phone/verify", { id: taken.id, code: TEST })).status).toBe(409);
    await p.ok("POST", "me/phone/remove", { password: "a-long-password" });
    expect((await p.ok("GET", "me")).user.phone).toBeNull();
  });

  it("never leaves a mobile-only account without a way in, and deletes it without a password", async () => {
    const { p, phone } = await join();
    expect((await p.call("POST", "me/phone/remove", { password: "x" })).status).toBe(400);
    expect((await p.call("POST", "me/password", { current: "x", password: "a-long-password" })).status).toBe(400);
    expect((await new Person().call("POST", "auth/signin", { email: `+91${phone}`, password: "x" })).status).toBe(422);
    await p.ok("POST", "workspace/delete", { confirm: (await p.ok("GET", "me")).organisation.name });
    await p.ok("POST", "me/delete", {});
    const back = new Person();
    expect(await back.ok("POST", "auth/code/verify", { id: (await begin(back, phone)).id, code: TEST })).toHaveProperty("ticket");
  });
});

describe("the company number", () => {
  let admin: Person;
  const access = { wabaId: COMPANY, token: `tok-good-${COMPANY}` };
  const choice = { ...access, phoneNumberId: phoneOf(COMPANY), templateName: "login_code", templateLanguage: "en" };
  beforeAll(async () => {
    const a = await join();
    admin = a.p;
    expect(execFileSync("node", ["dist/admin-grant.js", a.phone], { stdio: "pipe" }).toString()).toContain("now a server administrator");
  });

  it("is for server administrators only", async () => {
    const p = await signUp();
    for (const [m, path, body] of [["GET", "platform/login-sender"], ["POST", "platform/login-sender/check", access], ["PUT", "platform/login-sender", choice], ["POST", "platform/login-sender/test", { phone: number() }], ["PUT", "platform/login-sender/on", { on: true }], ["DELETE", "platform/login-sender"]] as [string, string, object?][]) expect((await p.call(m, path, body)).status, path).toBe(404);
  });

  it("is checked at Meta, tested, and only then turned on", async () => {
    expect((await admin.call("POST", "platform/login-sender/check", { ...access, wabaId: "188800010001" })).body.error.message).toContain("Meta:");
    const found = await admin.ok("POST", "platform/login-sender/check", access);
    expect(found).toMatchObject({ phones: [{ id: phoneOf(COMPANY) }], templates: [{ name: "login_code", language: "en" }] });
    expect((await admin.call("PUT", "platform/login-sender", { ...choice, templateName: "follow_up" })).status).toBe(400);
    expect((await admin.call("PUT", "platform/login-sender", { ...choice, phoneNumberId: "299900010001" })).status).toBe(400);
    await admin.ok("PUT", "platform/login-sender", choice);
    expect((await admin.call("PUT", "platform/login-sender/on", { on: true })).status).toBe(409);
    const mine = number();
    const { id } = await admin.ok("POST", "platform/login-sender/test", { phone: mine });
    const t = await lastCode(mine);
    expect(t).toMatchObject({ name: "login_code", language: { code: "en" }, components: [{ type: "body" }, { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: codeIn(t) }] }] });
    expect(codeIn(t)).toMatch(/^\d{6}$/);
    await admin.ok("POST", "platform/login-sender/test/verify", { id, code: codeIn(t) });
    await admin.ok("PUT", "platform/login-sender/on", { on: true });
    const seen = JSON.stringify((await admin.ok("GET", "platform/login-sender")).data) + (await admin.page("/admin/sign-in")).html;
    expect(seen).not.toContain(access.token);
    expect(seen).not.toMatch(/tokenEnc|appSecretEnc/);
    // This account's own app secret was not given, so the server's must not be used to sign the calls.
    expect((await mock.log()).filter((h) => h.token === access.token).every((h) => !h.proof)).toBe(true);
  });

  it("then sends real codes, and the test code stops working", async () => {
    const p = new Person();
    const phone = number();
    const r = await begin(p, phone);
    expect(r).toEqual({ id: r.id });
    const code = codeIn(await lastCode(phone));
    if (code !== TEST) expect((await p.call("POST", "auth/code/verify", { id: r.id, code: TEST })).status).toBe(400);
    expect(await p.ok("POST", "auth/code/verify", { id: r.id, code })).toHaveProperty("ticket");
    expect((await p.call("POST", "auth/code", { phone })).status).toBe(429);
  });

  it("says so when Meta refuses, and shows the reason to administrators only", async () => {
    await mock.fail(`${phoneOf(COMPANY)}/messages`, 1, 400, { error: { message: "Recipient cannot be reached", code: 131026 } });
    const r = await new Person().call("POST", "auth/code", { phone: number() });
    expect(r.status).toBe(502);
    expect(r.body.error.message).not.toContain("Recipient");
    expect((await admin.page("/admin/sign-in")).html).toContain("Recipient cannot be reached");
    await begin(new Person(), number());
    expect((await admin.ok("GET", "platform/login-sender")).data.lastError).toBeNull();
  });

  it("can be removed, which erases the access", async () => {
    await admin.ok("DELETE", "platform/login-sender");
    expect((await admin.ok("GET", "platform/login-sender")).data).toBeNull();
    const log = (await admin.ok("GET", "platform/log?pageSize=100")).data.map((l: { action: string }) => l.action);
    expect(log).toEqual(expect.arrayContaining(["login_sender.saved", "login_sender.tested", "login_sender.on", "login_sender.removed"]));
    expect((await begin(new Person(), number())).testCode).toBe(TEST);
  });
});
