import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { APP, cardForm, mock, Person, signUp, until } from "../support/client";

const mails = async () => (await mock.state()).mails as { from: string; to: string[]; user: string; text: string }[];
const plain = (t: string) => t.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
const boxTo = (address: string) => until(`mail to ${address}`, async () => (await mails()).find((m) => m.to.includes(address)));
const own = (p: Person, x: object = {}) => p.call("POST", "mailbox", { provider: "hostinger", address: p.email, fromName: "Asha Rao", password: "abcdefgh-ijkl", ...x });
async function scan(p: Person, lines: string[], extra: Record<string, string> = {}) {
  const { id } = await p.ok("POST", "scans", await cardForm(lines, extra));
  return until("the card to be read", async () => { const s = await p.ok("GET", `scans/${id}`); return s.status === "NEEDS_REVIEW" && s; }, 28_000);
}

describe("my own mailbox", () => {
  let p: Person;
  beforeAll(async () => { p = await signUp("Mail Co"); });
  it("connects only when the mail server accepts the password, and never shows it", async () => {
    const no = await own(p, { password: "wrong" });
    expect(no.status).toBe(400);
    expect(no.body.error.message).toContain("refused this address");
    expect((await p.page("/settings")).html).not.toContain("Sends after a scan");
    expect((await own(p)).status).toBeLessThan(300);
    const { html } = await p.page("/settings/email");
    expect(html).toContain("smtp.hostinger.com");
    expect(html).not.toContain("abcdefgh");
    await p.ok("POST", "mailbox/test");
    expect((await boxTo(p.email)).user).toBe(p.email);
    const r = await p.call("POST", "mailbox", { provider: "other", address: "a@b.example", fromName: "x", password: "x", host: "localhost" });
    expect(r.status).toBe(400);
  });
  it("sends from the person's address, not the server's", async () => {
    const { id } = await p.ok("POST", "contacts", { name: "Mail Person", emails: ["mail.person@example.com"] });
    await p.ok("POST", `contacts/${id}/email`, { to: "mail.person@example.com", subject: "Hello {{contact.first_name}}", body: "From me" });
    const m = await boxTo("mail.person@example.com");
    expect(m.from).toBe(p.email);
    expect(m.text).toContain("Subject: Hello Mail");
    expect(m.text).toContain("Asha Rao");
  });
  it("writes to someone after a scan once, only when turned on, and stops when they ask", async () => {
    const save = async (name: string, email: string) => {
      const { id } = await p.ok("POST", "scans", await cardForm([name, email, String(Math.random())]));
      await until("read", async () => (await p.ok("GET", `scans/${id}`)).status === "NEEDS_REVIEW");
      return (await p.ok("POST", `scans/${id}/save`, { name, emails: [email], duplicate: { action: "new" } })).contactId as string;
    };
    await save("Quiet Person", "quiet@example.com");
    await p.ok("PUT", "mailbox/auto", { autoOn: true, autoSubject: "Good to meet you, {{contact.first_name}}", autoBody: "Hi {{contact.first_name}}" });
    await save("Ravi Shah", "ravi@example.com");
    const m = await boxTo("ravi@example.com");
    expect(m.text).toContain("Subject: Good to meet you, Ravi");
    const link = /https?:\/\/\S+\/unsubscribe\/[\w.=-]+/.exec(plain(m.text))![0].replace(APP, "");
    expect(m.text).toContain("List-Unsubscribe:");
    await save("Ravi Shah", "ravi@example.com");
    expect((await new Person().page(link)).html).toContain("Stop emails from Mail Co?");
    await new Person().ok("POST", `public/${link.slice(1)}`);
    const again = await save("Ravi Again", "ravi@example.com");
    expect((await p.page(`/contacts/${again}`)).html).toContain("opted out of email");
    expect((await new Person().page(`${link}x`)).html).toContain("This link does not work");
    expect((await new Person().call("POST", `public/${link.slice(1)}x`)).status).toBe(404);
    const all = await mails();
    expect(all.filter((x) => x.to.includes("ravi@example.com"))).toHaveLength(1);
    expect(all.filter((x) => x.to.includes("quiet@example.com"))).toHaveLength(0);
  }, 90_000);
  it("connects Gmail by signing in at Google, and sends from it", async () => {
    const q = await signUp("Gmail Co");
    expect((await own(q, { provider: "gmail" })).status).toBe(422); // no app passwords for customers
    const start = async (who: Person) => new URL((await who.ok("POST", "mailbox/google/connect")).url);
    const u = await start(q);
    expect(u.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/gmail.send");
    const back = async (code: string, state: string) => decodeURIComponent((await q.raw("GET", `/api/v1/integrations/google/callback?code=${code}&state=${encodeURIComponent(state)}`)).headers.get("location")!);
    expect(await back("m", (await start(await signUp())).searchParams.get("state")!)).toContain("/settings/email?error=");
    expect(await back("s", u.searchParams.get("state")!)).toContain("not ticked");
    expect(await back("m", u.searchParams.get("state")!)).toContain("/settings/email?connected=1");
    expect((await q.page("/settings/email")).html).toContain("Connected through Google");
    const { id } = await q.ok("POST", "contacts", { name: "G", emails: ["via.gmail@example.com"] });
    await q.ok("POST", `contacts/${id}/email`, { to: "via.gmail@example.com", subject: "Hi", body: "x" });
    const m = await boxTo("via.gmail@example.com");
    expect([m.user, /^From: .*owner@example\.com/m.test(m.text)]).toEqual(["gmail", true]);
    await q.ok("DELETE", "mailbox");
    expect((await q.page("/settings/email")).html).toContain("Continue with Google");
  });
  it("never writes to a customer's contact from the company's address", async () => {
    const q = await signUp("No Mailbox Co");
    const { id } = await q.ok("POST", "contacts", { name: "N", emails: ["none@example.com"] });
    expect((await q.call("POST", `contacts/${id}/email`, { to: "none@example.com", subject: "Hi", body: "x" })).body.error.message).toContain("Connect your email address");
    expect((await q.page(`/contacts/${id}`)).html).toContain("Connect your email");
  });
  it("connects Outlook through Microsoft, and says so when access ends", async () => {
    const q = await signUp("Outlook Co");
    const start = async (who: Person) => new URL((await who.ok("POST", "mailbox/microsoft/connect")).url).searchParams.get("state")!;
    const other = await start(await signUp());
    const back = async (code: string, state: string) => (await q.raw("GET", `/api/v1/mailbox/microsoft/callback?code=${code}&state=${encodeURIComponent(state)}`)).headers.get("location")!;
    expect(await back("ms-code", other)).toContain("error=");
    expect(await back("ms-code", await start(q))).toContain("connected=1");
    expect((await q.page("/settings/email")).html).toContain("person@outlook.example");
    const { id } = await q.ok("POST", "contacts", { name: "M", emails: ["via.ms@example.com"] });
    const send = () => q.ok("POST", `contacts/${id}/email`, { to: "via.ms@example.com", subject: "Hi", body: "x" });
    await send();
    expect((await boxTo("via.ms@example.com")).user).toBe("microsoft");
    await send(); // the refresh token was replaced after the first message
    await until("second", async () => (await mails()).filter((m) => m.to.includes("via.ms@example.com")).length === 2);
    await mock.forgetMicrosoft();
    await send();
    await until("a warning", async () => (await q.page("/settings/email")).html.includes("Connect it again"));
  });
});

describe("CRM sync", () => {
  it.each([
    ["hubspot", "hubspot", { token: "bad" }, { token: "hub-123456" }, "lastname", "email", "company"],
    ["zoho_crm", "zoho", { region: "in", clientId: "c", clientSecret: "s", code: "old" }, { region: "in", clientId: "c", clientSecret: "s", code: "zoho-code" }, "Last_Name", "Email", "Company"],
    ["salesforce", "salesforce", { domain: "acme.my.salesforce.com", clientId: "c", clientSecret: "no" }, { domain: "https://acme.lightning.force.com/x", clientId: "c", clientSecret: "sf-secret" }, "LastName", "Email", "Company"],
  ])("copies contacts to %s and updates the same record", async (provider, store, wrong, right, last, email, company) => {
    const p = await signUp(`${provider} Co`);
    const to = `crm.${provider}@example.com`;
    const row = async () => ((await mock.state())[store] as Record<string, string>[]).filter((r) => r[email] === to);
    expect((await p.call("POST", `integrations/crm/${provider}/connect`, wrong)).status).toBe(400);
    expect((await p.page("/settings/crm")).html).not.toContain("Last sync");
    await p.ok("POST", `integrations/crm/${provider}/connect`, right);
    const { html } = await p.page("/settings/crm");
    expect(html).toContain("Last sync: none yet");
    for (const s of Object.values(right)) if (s.length > 6 && !s.includes("force")) expect(html).not.toContain(s);
    const { id } = await p.ok("POST", "contacts", { name: "Asha Devi Rao", company: "Rao Textiles", emails: [to] });
    await until("record", async () => (await row())[0]?.[last] === "Rao");
    await p.ok("PATCH", `contacts/${id}`, { company: "Rao Exports" });
    await until("change", async () => (await row())[0]?.[company] === "Rao Exports");
    // Someone the CRM already knows by email is updated, not added again.
    const q = await signUp(`${provider} Two`);
    await q.ok("POST", `integrations/crm/${provider}/connect`, right);
    await q.ok("POST", "contacts", { name: "Asha Verma", company: "Verma", emails: [to] });
    await until("merge", async () => (await row())[0]?.[last] === "Verma");
    expect(await row()).toHaveLength(1);
    await p.ok("POST", `integrations/crm/${provider}/disconnect`);
    await p.ok("PATCH", `contacts/${id}`, { company: "After leaving" });
    await new Promise((r) => setTimeout(r, 1500));
    expect((await row())[0]?.[company]).toBe("Verma");
  }, 60_000);
  it("is for administrators, and refuses other servers", async () => {
    const p = await signUp("Guard Co");
    const r = await p.call("POST", "integrations/crm/salesforce/connect", { domain: "evil.example", clientId: "c", clientSecret: "sf-secret" });
    expect(r.status).toBe(400);
    expect((await p.call("POST", "integrations/crm/other/connect", {})).status).toBe(404);
  });
});

describe("preferences", () => {
  it("keeps two switches pressed at once, and refuses nonsense", async () => {
    const p = await signUp("Prefs Co");
    await Promise.all([p.ok("PATCH", "me/preferences", { bothSides: true }), p.ok("PATCH", "me/preferences", { duplicates: false }), p.ok("PATCH", "me/preferences", { event: { name: "Expo", until: null } })]);
    const { html } = await p.page("/settings");
    expect(html).toMatch(/aria-checked="true" aria-label="Scan front and back"/);
    expect(html).toMatch(/aria-checked="false" aria-label="Stop duplicates"/);
    expect((await p.page("/scans")).html).toContain('value="Expo"');
    expect((await p.page("/scans")).html).toContain("nothing on the back");
    for (const bad of [{ nameFormat: "x" }, { event: { name: "a", until: "soon" } }, { messages: [{ id: "1", name: "", body: "x" }] }]) expect((await p.call("PATCH", "me/preferences", bad)).status).toBe(422);
    expect((await p.call("PATCH", "me/preferences", { translate: true })).status).toBe(409);
  });
  it("does not scan the same photo twice unless asked, and can be turned off", async () => {
    const p = await signUp("Twice Co");
    const lines = ["Meera Nair", "meera@example.com", "+91 98765 43211"];
    const s = await scan(p, lines);
    const r = await p.call("POST", "scans", await cardForm(lines));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: "already_scanned", details: { scanId: s.id } });
    expect((await p.call("POST", "scans", await cardForm(lines, { again: "1" }))).status).toBeLessThan(300);
    await p.ok("PATCH", "me/preferences", { duplicates: false });
    expect((await p.call("POST", "scans", await cardForm(lines))).status).toBeLessThan(300);
    const other = await signUp("Elsewhere Co");
    expect((await other.call("POST", "scans", await cardForm(lines))).status).toBeLessThan(300);
  }, 60_000);
  it("spells names the chosen way, and saves them that way to a phone", async () => {
    const p = await signUp("Names Co");
    await p.ok("PATCH", "me/preferences", { nameCase: "title", nameFormat: "company_name" });
    const s = await scan(p, ["KIRAN PATEL", "kiran@example.com"]);
    expect(s.extraction.fields.name.value).toBe("Kiran Patel");
    const { id } = await p.ok("POST", "contacts", { name: "Kiran Patel", company: "Patel Foods" });
    expect(await p.ok("GET", `contacts/${id}/vcard`)).toContain("FN:Patel Foods - Kiran Patel");
  }, 40_000);
  it("takes a frame picture only when a selfie can show through it", async () => {
    const p = await signUp("Frame Co");
    const up = async (alpha: number) => { const f = new FormData(); f.set("file", new File([new Uint8Array(await sharp({ create: { width: 300, height: 400, channels: 4, background: { r: 200, g: 0, b: 0, alpha } } }).png().toBuffer())], "f.png")); return p.call("POST", "me/frame/image", f); };
    expect((await p.call("PUT", "me/frame", { style: "own", color: "#0a5a5c", line1: "", line2: "" })).status).toBe(400);
    expect((await up(1)).status).toBe(400);
    const r = await up(0.4);
    expect((await p.raw("GET", `/api/v1/attachments/${r.body.id}`)).status).toBe(200);
    await p.ok("PUT", "me/frame", { style: "own", color: "#112233", line1: "Asha", line2: "Expo" });
    expect((await p.page("/settings")).html).toContain("My own picture");
  });
  it("remembers light or dark for this device", async () => {
    const p = await signUp();
    expect((await p.page("/settings")).html).toContain('<html lang="en">');
    p.cookie += "; theme=dark";
    expect((await p.page("/settings")).html).toContain('data-theme="dark"');
    p.cookie = p.cookie.replace("dark", '"><script>');
    expect((await p.page("/settings")).html).toContain('<html lang="en">');
  });
});

describe("the digital card's visitors", () => {
  it("counts visits and presses, but not the owner or robots", async () => {
    const p = await signUp("Visits Co");
    await p.ok("POST", "profile/publish", { published: true });
    const { slug } = await p.ok("GET", "profile");
    const phone = { "user-agent": "Mozilla/5.0 (iPhone) Mobile Safari" };
    const anon = new Person();
    await anon.raw("GET", `/p/${slug}?s=qr`, undefined, phone);
    await anon.raw("GET", `/p/${slug}`, undefined, { ...phone, referer: "https://www.google.com/" });
    await anon.raw("GET", `/p/${slug}`, undefined, { "user-agent": "Googlebot/2.1" });
    await p.raw("GET", `/p/${slug}`, undefined, phone);
    await anon.raw("POST", `/api/v1/public/profiles/${slug}/click`, { name: "save" }, phone);
    await anon.raw("POST", `/api/v1/public/profiles/${slug}/click`, { name: "made up" }, phone);
    expect((await anon.raw("POST", `/api/v1/public/profiles/${slug}/click`, { name: "save" }, { ...phone, origin: "https://evil.example" })).status).toBe(403);
    const html = await until("the numbers", async () => { const h = (await p.page("/settings/analytics")).html; return h.includes("QR code") && h.includes("Google") && h; });
    expect(html).toContain("opened 2 times");
    expect(html).not.toContain("made up");
  });
  it("asks visitors only when turned on, and lists what they sent", async () => {
    const p = await signUp("Ask Co");
    await p.ok("POST", "profile/publish", { published: true });
    const { slug } = await p.ok("GET", "profile");
    const leave = () => new Person().call("POST", `public/profiles/${slug}/inquiry`, { kind: "visitor", name: "Visiting Person", phone: "+91 98765 43299" });
    expect((await leave()).status).toBe(404);
    await p.ok("POST", "profile/ask-visitors", { on: true });
    expect((await leave()).status).toBeLessThan(300);
    const { html } = await p.page("/settings/enquiries");
    expect(html).toContain("Visiting Person");
    expect(html).toContain(">Mark as read</button>");
    await p.ok("POST", "profile/enquiries/read", {});
    expect((await p.page("/settings/enquiries")).html).not.toContain(">Mark as read</button>");
    expect((await (await signUp()).page("/settings/enquiries")).html).not.toContain("Visiting Person");
  });
});

describe("support and AI", () => {
  it("reaches a super admin and brings the answer back, and nobody else sees it", async () => {
    const [p, admin, other] = [await signUp("Help Co"), await signUp("Support HQ"), await signUp("Nosy Co")];
    execFileSync("node", ["dist/admin-grant.js", admin.phone], { stdio: "pipe" });
    await p.ok("POST", "support", { body: "How do I add a teammate?" });
    const list = (await admin.page("/admin/support")).html;
    expect(list).toContain("How do I add a teammate?");
    const path = /\/admin\/support\/([a-z0-9]+\/[a-z0-9]+)"[^>]*>[^<]*Help Co/.exec(list)![1]!;
    expect((await admin.page(`/admin/support/${path}`)).html).toContain("How do I add a teammate?");
    expect((await other.call("POST", `platform/support/${path}`, { body: "x" })).status).toBe(404);
    await admin.ok("POST", `platform/support/${path}`, { body: "Open Team and press Invite." });
    expect((await p.page("/")).html).toContain("Support answered you");
    expect((await p.page("/settings/support")).html).toContain("Open Team and press Invite.");
    expect((await other.page("/settings/support")).html).not.toContain("teammate");
    execFileSync("node", ["dist/admin-grant.js", admin.phone, "--revoke"], { stdio: "pipe" });
  });
  it("lets administrators stop AI sharing", async () => {
    const p = await signUp("Private Co");
    await p.ok("PATCH", "workspace/ai", { allowed: false });
    expect((await p.page("/settings")).html).toContain("Not allowed");
    const s = await scan(p, ["Local Reader", "local@example.com"]);
    expect(s.provider).toBe("Local OCR");
  }, 40_000);
});
