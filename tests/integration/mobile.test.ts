import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeSentTo, COMPANY, mock, newNumber as number, Person, phoneOf, sent, signUp } from "../support/client";

const TEST = "123456";
const run = (script: string, ...args: string[]) => execFileSync("node", [`dist/${script}.js`, ...args], { stdio: "pipe" }).toString();
const pg = new Client({ connectionString: process.env.DATABASE_URL });
beforeAll(() => pg.connect());
afterAll(() => pg.end());

async function begin(p: Person, phone: string) {
  return (await p.ok("POST", "auth/code", { phone })) as { id: string; testCode?: string };
}
/** As if the person had signed in an hour ago. */
const age = (id: string) => pg.query(`UPDATE "Session" SET "createdAt" = now() - interval '1 hour' WHERE "userId" = $1`, [id]);

describe("signing in with a mobile number on a test copy", () => {
  it("makes an account for a new number, and opens the same one next time", async () => {
    const p = await new Person("Mobile Person").join({ workspace: "Mobile Traders" });
    const { phone } = p;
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

  it("lets an account from before mobile sign-in back in with a server link, once, and add its number", async () => {
    const email = `old-${number()}@example.com`;
    const old = `old${number()}`;
    await pg.query(`INSERT INTO "User" (id, email, name, "passwordHash", "updatedAt") VALUES ($1, $2, 'Old Hand', 'x', now())`, [old, email]);
    await pg.query(`INSERT INTO "Organisation" (id, name, "updatedAt") VALUES ($1, 'Old Firm', now())`, [old]);
    await pg.query(`INSERT INTO "Membership" (id, "organisationId", "userId", role, "updatedAt") VALUES ($1, $1, $1, 'OWNER', now())`, [old]);
    const link = new URL(/https?:\S+/.exec(run("sign-in-link", email))![0]);
    const token = link.searchParams.get("token")!;
    const p = new Person();
    // Looking at the page does not use the link up.
    expect((await p.page(`/open?token=${token}`)).html).toContain("Sign in as Old Hand");
    await p.ok("POST", "auth/link", { token });
    expect((await new Person().call("POST", "auth/link", { token })).status).toBe(400);
    expect((await p.ok("GET", "me")).organisation.name).toBe("Old Firm");
    expect((await p.page("/")).html).toContain("Add yours now");
    // Someone still signed in from long ago can add a first number.
    await age(old);
    const { id } = await p.ok("POST", "me/phone", { phone: p.phone });
    // This code belongs to that request. It cannot sign anyone in, and nobody else can use it.
    expect((await new Person().call("POST", "auth/code/verify", { id, code: TEST })).status).toBe(400);
    expect((await (await signUp()).call("POST", "me/phone/verify", { id, code: TEST })).status).toBe(400);
    await p.ok("POST", "me/phone/verify", { id, code: TEST });
    expect((await p.page("/")).html).not.toContain("Add yours now");
    // Changing it later needs a recent sign-in.
    expect((await p.call("POST", "me/phone", { phone: number() })).body.error.code).toBe("sign_in_again");
    const again = new Person("x", p.phone);
    await again.enter();
    expect((await again.ok("GET", "me")).user.id).toBe(old);
    expect(() => run("sign-in-link", "nobody@example.com")).toThrow();
    // On a new server the first account is made the same way.
    const first = number();
    expect(() => run("sign-in-link", first)).toThrow();
    const made = new URL(/https?:\S+/.exec(run("sign-in-link", first, "First Person"))![0]).searchParams.get("token");
    const f = new Person("x", first);
    await f.ok("POST", "auth/link", { token: made });
    expect((await f.ok("GET", "me")).role).toBe("OWNER");
  });

  it("opens one account per number, and deletes an account only after a recent sign-in", async () => {
    const [p, other] = [await signUp(), await signUp()];
    const { id } = await other.ok("POST", "me/phone", { phone: p.phone });
    expect((await other.call("POST", "me/phone/verify", { id, code: TEST })).status).toBe(409);
    const me = await p.ok("GET", "me");
    await p.ok("POST", "workspace/delete", { confirm: me.organisation.name });
    await age(me.user.id);
    expect((await p.call("POST", "me/delete")).status).toBe(403);
    const back = new Person("x", p.phone);
    await back.enter();
    await back.ok("POST", "me/delete");
    expect(await new Person("x", p.phone).enter()).toHaveProperty("ticket");
  });
});

describe("the company number", () => {
  let admin: Person;
  const access = { wabaId: COMPANY, token: `tok-good-${COMPANY}` };
  const choice = { ...access, phoneNumberId: phoneOf(COMPANY), templateName: "login_code", templateLanguage: "en" };
  beforeAll(async () => {
    admin = await signUp();
    expect(run("admin-grant", admin.phone)).toContain("now a server administrator");
  });

  it("is for server administrators only", async () => {
    const p = await signUp();
    for (const [m, path, body] of [["GET", "platform/login-sender"], ["POST", "platform/login-sender/check", access], ["PUT", "platform/login-sender", choice], ["POST", "platform/login-sender/test", { phone: number() }], ["POST", "platform/login-sender/start", {}], ["DELETE", "platform/login-sender/company"]] as [string, string, object?][]) expect((await p.call(m, path, body)).status, path).toBe(404);
  });

  it("is checked at Meta, tested, and only then used", async () => {
    expect((await admin.call("POST", "platform/login-sender/check", { ...access, wabaId: "188800010001" })).body.error.message).toContain("Meta:");
    const found = await admin.ok("POST", "platform/login-sender/check", access);
    expect(found).toMatchObject({ phones: [{ id: phoneOf(COMPANY) }], templates: [{ name: "login_code", language: "en", needsContact: false, minutes: 5 }, { name: "login_code_help", language: "en_US", needsContact: true, minutes: 10 }] });
    expect((await admin.call("PUT", "platform/login-sender", { ...choice, templateName: "follow_up" })).status).toBe(400);
    expect((await admin.call("PUT", "platform/login-sender", { ...choice, phoneNumberId: "299900010001" })).status).toBe(400);
    await admin.ok("PUT", "platform/login-sender", choice);
    expect((await admin.call("POST", "platform/login-sender/start")).status).toBe(409);
    const mine = number();
    const { id } = await admin.ok("POST", "platform/login-sender/test", { phone: mine });
    const t = (await sent(phoneOf(COMPANY))).filter((m) => m.to === `91${mine}`).at(-1)!.template;
    const code = await codeSentTo(mine);
    expect(t).toMatchObject({ name: "login_code", language: { code: "en" }, components: [{ type: "body" }, { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] }] });
    expect(code).toMatch(/^\d{6}$/);
    await admin.ok("POST", "platform/login-sender/test/verify", { id, code });
    expect((await begin(new Person(), number())).testCode).toBe(TEST); // the draft sends nothing yet
    await admin.ok("POST", "platform/login-sender/start");
    const seen = JSON.stringify((await admin.ok("GET", "platform/login-sender")).data) + (await admin.page("/admin/settings/sign-in")).html;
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
    const code = await codeSentTo(phone);
    if (code !== TEST) expect((await p.call("POST", "auth/code/verify", { id: r.id, code: TEST })).status).toBe(400);
    expect(await p.ok("POST", "auth/code/verify", { id: r.id, code })).toHaveProperty("ticket");
    expect((await p.call("POST", "auth/code", { phone })).status).toBe(429);
  });

  it("says so when Meta refuses, and shows the reason to administrators only", async () => {
    await mock.fail(`${phoneOf(COMPANY)}/messages`, 1, 400, { error: { message: "Recipient cannot be reached", code: 131026 } });
    const r = await new Person().call("POST", "auth/code", { phone: number() });
    expect(r.status).toBe(502);
    expect(r.body.error.message).not.toContain("Recipient");
    expect((await admin.page("/admin/settings/sign-in")).html).toContain("Recipient cannot be reached");
    await begin(new Person(), number());
    expect((await admin.ok("GET", "platform/login-sender")).data.live.lastError).toBeNull();
  });

  it("goes on sending while a replacement waits for its test", async () => {
    await admin.ok("PUT", "platform/login-sender", choice);
    const { data } = await admin.ok("GET", "platform/login-sender");
    expect([Boolean(data.live), data.draft.testedAt]).toEqual([true, null]);
    expect((await begin(new Person(), number())).testCode).toBeUndefined();
    await admin.ok("DELETE", "platform/login-sender/draft");
  });

  it("fills in the support contact of a template that names one, without asking for the token again", async () => {
    const help = { wabaId: COMPANY, phoneNumberId: phoneOf(COMPANY), templateName: "login_code_help", templateLanguage: "en_US" };
    expect((await admin.call("POST", "platform/login-sender/check", { wabaId: "177700019999" })).body.error.message).toBe("Enter the access token.");
    expect((await admin.call("PUT", "platform/login-sender", help)).body.error.message).toContain("customer care number");
    await admin.ok("PUT", "platform/login-sender", { ...help, supportContact: "+91 98765 43210" });
    const mine = number();
    const { id } = await admin.ok("POST", "platform/login-sender/test", { phone: mine });
    const code = await codeSentTo(mine);
    const t = (await sent(phoneOf(COMPANY))).filter((m) => m.to === `91${mine}`).at(-1)!.template;
    expect(t.components[0]!.parameters).toEqual([{ type: "text", text: code }, { type: "text", text: "+91 98765 43210" }]);
    const { rows } = await pg.query(`SELECT extract(epoch FROM "expiresAt" - now()) AS left FROM "LoginCode" WHERE id = $1`, [id]);
    expect(Number(rows[0].left)).toBeGreaterThan(9 * 60);
    await admin.ok("POST", "platform/login-sender/test/verify", { id, code });
    await admin.ok("POST", "platform/login-sender/start");
    const phone = number();
    const p = new Person();
    const r = await begin(p, phone);
    expect(await p.ok("POST", "auth/code/verify", { id: r.id, code: await codeSentTo(phone) })).toHaveProperty("ticket");
  });

  it("can be removed on a local copy, which goes back to its test code", async () => {
    await admin.ok("DELETE", "platform/login-sender/company");
    expect((await admin.ok("GET", "platform/login-sender")).data).toEqual({ live: null, draft: null });
    const log = (await admin.ok("GET", "platform/log?pageSize=100")).data.map((l: { action: string }) => l.action);
    expect(log).toEqual(expect.arrayContaining(["login_sender.saved", "login_sender.tested", "login_sender.on", "login_sender.removed", "person.link_made"]));
    expect((await begin(new Person(), number())).testCode).toBe(TEST);
  });
});
