import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mock, type Person, signUp, until } from "../support/client";

const pg = new Client({ connectionString: process.env.DATABASE_URL });
const mails = async () => (await mock.state()).mails as { from: string; to: string[]; user: string; text: string }[];
const mailTo = (a: string) => until(`mail to ${a}`, async () => (await mails()).find((m) => m.to.includes(a)));
const google = { clientId: "123-panel.apps.googleusercontent.com", clientSecret: "panel-google-secret" };
const microsoft = { clientId: "11111111-2222-3333-4444-555555555555", clientSecret: "panel-ms-secret~value" };
// The same app and secret as in the test server's .env, because other tests run at the same time and rely on them.
const meta = { appId: "111222333", appSecret: "test-app-secret", configId: "999888777", signupVersion: "v5" };
const mail = { provider: "hostinger", fromAddress: "billing@company.example", fromName: "AITIGER Billing", password: "panel-mail-password" };
const PAGES = ["", "/whatsapp", "/google", "/microsoft", "/email", "/sign-in"].map((p) => `/admin/settings${p}`);

describe("the company's own apps and email", () => {
  let admin: Person;
  let customer: Person;
  beforeAll(async () => {
    await pg.connect();
    admin = await signUp("Admin Co");
    execFileSync("node", ["dist/admin-grant.js", admin.phone]);
    customer = await signUp("Customer Co");
  });
  afterAll(() => pg.end());
  const put = (app: string, body: object) => admin.call("PUT", `platform/apps/${app}`, body);
  const search = async (path: string) => new URL((await customer.ok("POST", path)).url).searchParams;

  it("do not exist for anyone but a server administrator", async () => {
    for (const p of PAGES) {
      expect((await customer.page(p)).res.headers.get("location"), p).toContain("/admin/login");
      expect((await admin.page(p)).status, p).toBe(200);
    }
    const org = (await customer.ok("GET", "me")).organisation.id;
    for (const [m, path, body] of [["GET", "platform/apps"], ["PUT", "platform/apps/google", google], ["PUT", "platform/apps/microsoft", microsoft], ["PUT", "platform/apps/meta", meta], ["PUT", "platform/apps/mail", mail], ["POST", "platform/apps/mail/test", { to: "a@example.com" }], ["DELETE", "platform/apps/google"], ["POST", `platform/workspaces/${org}/email`]] as [string, string, object?][]) expect((await customer.call(m, path, body)).status, path).toBe(404);
  });

  it("are refused when the provider does not accept them, and nothing is stored", async () => {
    expect((await put("google", { ...google, clientSecret: "wrong-secret" })).body.error.message).toContain("Google does not accept");
    expect((await put("google", { ...google, clientId: "nonsense" })).status).toBe(422);
    expect((await put("google", { clientId: google.clientId })).body.error.message).toBe("Enter the client secret.");
    expect((await put("microsoft", { ...microsoft, clientSecret: "wrong-secret" })).body.error.message).toContain("Microsoft does not accept");
    expect((await put("microsoft", { ...microsoft, clientSecret: microsoft.clientId })).body.error.message).toContain("Copy its Value");
    expect((await put("meta", { ...meta, appSecret: "nope" })).body.error.message).toContain("Meta does not accept");
    expect((await put("mail", { ...mail, password: "wrong" })).body.error.message).toContain("refused this address");
    expect((await pg.query('SELECT id FROM "PlatformApp" WHERE id IN (\'google\', \'microsoft\', \'meta\', \'mail\')')).rows).toEqual([]);
    expect((await admin.ok("GET", "platform/apps")).data).toMatchObject({ google: { from: "env" }, meta: { from: "env" }, mail: null });
  });

  it("replace the settings file at once, so customers only sign in", async () => {
    for (const [k, v] of Object.entries({ google, microsoft, meta })) expect((await put(k, v)).body, k).toEqual({ ok: true });
    expect((await search("mailbox/google/connect")).get("client_id")).toBe(google.clientId);
    expect((await search("integrations/google/google_calendar/connect")).get("client_id")).toBe(google.clientId);
    expect((await search("mailbox/microsoft/connect")).get("client_id")).toBe(microsoft.clientId);
    expect(await customer.ok("POST", "whatsapp/onboarding")).toMatchObject({ appId: meta.appId, configId: meta.configId, signupVersion: "v5" });
    expect((await customer.page("/settings/email")).html).toContain("Continue with Google");
    expect((await customer.page("/integrations/whatsapp")).html).toContain(meta.configId);
    // An empty secret keeps the stored one, but not for another app.
    expect((await put("google", { clientId: google.clientId, clientSecret: "" })).status).toBe(200);
    expect((await put("google", { clientId: "456-other.apps.googleusercontent.com" })).status).toBe(400);
    // The verify token that Meta already has stays the same.
    expect((await admin.ok("GET", "platform/apps")).data.meta.verifyToken).toBe("test-verify-token");
  });

  it("sends invoices and payment messages from the company's address", async () => {
    const org = (await customer.ok("GET", "me")).organisation.id;
    const invoice = (x: Record<string, string> = {}) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ kind: "invoice", to: "accounts@customer.example", subject: "Your invoice", body: "Attached.", ...x })) f.set(k, v);
      f.set("file", new File(["%PDF-1.4 a small test invoice"], "INV-1.pdf", { type: "application/pdf" }));
      return admin.call("POST", `platform/workspaces/${org}/email`, f);
    };
    expect((await invoice()).status).toBe(409);
    expect((await put("mail", mail)).status).toBe(200);
    await admin.ok("POST", "platform/apps/mail/test", { to: "me@company.example" });
    expect((await mailTo("me@company.example")).from).toBe(mail.fromAddress);

    await customer.ok("PATCH", "workspace", { billingEmail: "Accounts@customer.example" });
    expect((await customer.call("PATCH", "workspace", { billingEmail: "nope" })).status).toBe(422);
    expect((await admin.page(`/admin/workspaces/${org}`)).html).toContain("accounts@customer.example");
    expect((await invoice({ to: "nope" })).status).toBe(422);
    expect((await invoice()).status).toBe(200);
    const m = await mailTo("accounts@customer.example");
    expect([m.from, m.user]).toEqual([mail.fromAddress, mail.fromAddress]);
    expect(m.text).toContain("AITIGER Billing");
    expect(m.text).toContain("INV-1.pdf");
    // A suspended customer still gets a payment reminder.
    await admin.ok("POST", `platform/workspaces/${org}/suspend`, { reason: "Unpaid" });
    expect((await invoice({ kind: "payment_due", to: "late@customer.example" })).status).toBe(200);
    await mailTo("late@customer.example");
    await until("the list", async () => (await admin.page(`/admin/workspaces/${org}`)).html.includes("Payment reminder"));
    await admin.ok("POST", `platform/workspaces/${org}/reactivate`);
  });

  it("never shows a secret, stores them encrypted, and logs who changed what", async () => {
    const html = (await Promise.all(PAGES.map(async (p) => (await admin.page(p)).html))).join("") + JSON.stringify((await admin.ok("GET", "platform/apps")).data) + JSON.stringify((await admin.ok("GET", "platform/log?pageSize=100")).data);
    const rows = JSON.stringify((await pg.query('SELECT * FROM "PlatformApp"')).rows);
    for (const s of [google.clientSecret, microsoft.clientSecret, meta.appSecret, mail.password]) {
      expect(html).not.toContain(s);
      expect(rows).not.toContain(s);
    }
    const log = (await admin.ok("GET", "platform/log?pageSize=100")).data.map((l: { action: string }) => l.action);
    expect(log).toEqual(expect.arrayContaining(["app.saved", "app.tested", "workspace.emailed"]));
  });

  it("can be removed, which goes back to the settings file", async () => {
    for (const k of ["google", "microsoft", "meta", "mail"]) await admin.ok("DELETE", `platform/apps/${k}`);
    expect((await admin.call("DELETE", "platform/apps/google")).status).toBe(404);
    expect((await admin.call("DELETE", "platform/apps/constructor")).status).toBe(404);
    expect((await admin.ok("GET", "platform/apps")).data).toMatchObject({ google: { from: "env" }, microsoft: { from: "env" }, meta: { from: "env", configId: "444555666" }, mail: null });
  });
});
