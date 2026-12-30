import { beforeAll, describe, expect, it } from "vitest";
import { cardForm, Person, signUp, until } from "../support/client";

const contact = (name: string, x: object = {}) => ({ name, ...x });

describe("accounts and roles", () => {
  it("signs in and out, and has no way in with an email or password", async () => {
    const p = await signUp("Alpha");
    const q = new Person("x", p.phone);
    await q.enter();
    expect((await q.ok("GET", "me")).organisation.name).toBe("Alpha");
    expect((await q.ok("GET", "audit")).data.map((a: { action: string }) => a.action)).toContain("auth.sign_in");
    for (const path of ["auth/signin", "auth/signup", "auth/forgot", "auth/reset", "me/password"]) expect((await q.call("POST", path, { email: "a@example.com", password: "a-long-password", name: "A" })).status, path).toBe(404);
    for (const path of ["/signin", "/signin?by=email"]) {
      const { html } = await new Person().page(path);
      expect(html).toContain("Mobile number");
      expect(html).not.toMatch(/type="(email|password)"/);
    }
    await q.ok("POST", "auth/signout");
    expect((await q.call("GET", "me")).status).toBe(401);
    expect((await q.page("/")).res.headers.get("location")).toContain("/signin");
  });
  it("refuses writes that come from another site", async () => {
    const p = await signUp();
    expect((await p.raw("POST", "/api/v1/contacts", { name: "x" }, { origin: "https://evil.example" })).status).toBe(403);
  });
  it("invites a teammate once, with that role, for that number only", async () => {
    const owner = await signUp("Beta");
    const viewer = new Person("Viewer");
    const { link, share } = await owner.ok("POST", "team/invitations", { phone: viewer.phone, role: "VIEWER" });
    expect(share).toContain(`https://wa.me/91${viewer.phone}?text=`);
    const token = new URL(link).searchParams.get("token")!;
    const wrong = await signUp();
    expect((await wrong.call("POST", "auth/accept-invite", { token })).status).toBe(403);
    expect((await new Person().page(`/invite?token=${token}`)).html).toContain("Join Beta");
    const stranger = new Person();
    const { ticket } = await stranger.enter();
    expect((await stranger.call("POST", "auth/code/signup", { ticket, name: "B", inviteToken: token })).status).toBe(403);
    await viewer.join({ inviteToken: token });
    expect(await viewer.ok("GET", "me")).toMatchObject({ role: "VIEWER", organisation: { name: "Beta" } });
    expect((await viewer.call("POST", "contacts", contact("Nope"))).status).toBe(403);
    expect((await viewer.call("GET", "contacts/export")).status).toBe(403);
    expect((await viewer.call("GET", "audit")).status).toBe(403);
    expect((await stranger.call("POST", "auth/code/signup", { ticket, name: "B", inviteToken: token })).status).toBe(400);
    const m = (await owner.ok("GET", "team")).data.find((x: { user: { phone: string } }) => x.user.phone === `+91${viewer.phone}`);
    await owner.ok("PATCH", `team/${m.id}`, { status: "DEACTIVATED" });
    expect((await viewer.call("GET", "contacts")).status).toBe(401);
  });
  it("keeps the last owner", async () => {
    const p = await signUp("Gamma");
    const me = (await p.ok("GET", "team")).data[0];
    expect((await p.call("PATCH", `team/${me.id}`, { role: "MEMBER" })).status).toBe(409);
    expect((await p.call("POST", "me/delete")).status).toBe(409);
  });
});

describe("one workspace cannot see another", () => {
  let a: Person, b: Person, id: string, taskId: string, fileId: string;
  beforeAll(async () => {
    [a, b] = [await signUp("A"), await signUp("B")];
    id = (await a.ok("POST", "contacts", contact("Secret Person", { note: "private words" }))).id;
    taskId = (await a.ok("POST", "tasks", { title: "Secret task", contactId: id })).id;
    const f = new FormData();
    f.set("file", new File(["%PDF-1.4 secret"], "a.pdf"));
    fileId = (await a.ok("POST", `contacts/${id}/attachments`, f)).id;
  });
  it.each([
    ["GET", () => `contacts/${id}`], ["PATCH", () => `contacts/${id}`], ["DELETE", () => `contacts/${id}`], ["POST", () => `contacts/${id}/notes`], ["GET", () => `contacts/${id}/vcard`],
    ["GET", () => `tasks/${taskId}`], ["PATCH", () => `tasks/${taskId}`], ["GET", () => `attachments/${fileId}`], ["DELETE", () => `attachments/${fileId}`],
  ])("%s on another tenant's record is not found (%#)", async (m, path) => {
    const r = await b.call(m, path(), m === "GET" || m === "DELETE" ? undefined : { body: "x", title: "x", name: "x" });
    expect(r.status).toBe(404);
  });
  it("does not list, link, merge, bulk edit or export them", async () => {
    expect((await b.ok("GET", "contacts?q=secret")).pagination.total).toBe(0);
    expect((await b.call("POST", "tasks", { title: "t", contactId: id })).status).toBeGreaterThanOrEqual(400);
    const mine = (await b.ok("POST", "contacts", contact("Mine"))).id;
    expect((await b.call("POST", `contacts/${mine}/merge`, { sourceId: id })).status).toBe(404);
    await b.call("POST", "contacts/bulk", { ids: [id], archive: true });
    expect((await a.ok("GET", `contacts/${id}`)).archivedAt).toBeNull();
    expect(await b.ok("GET", `contacts/export?ids=${id}`)).not.toContain("Secret");
    expect((await b.page(`/contacts/${id}`)).html).not.toContain("private words");
  });
});

describe("contacts", () => {
  let p: Person;
  beforeAll(async () => { p = await signUp("Contacts Co"); });
  it("warns about a duplicate and saves both only when told to", async () => {
    await p.ok("POST", "contacts", contact("Priya Sharma", { phones: "+44 20 7946 0101", company: "Example Foods" }));
    const r = await p.call("POST", "contacts", contact("P. Sharma", { phones: "020 7946 0101".replace("0", "+44 ") }));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: "duplicates", details: { duplicates: [{ name: "Priya Sharma" }] } });
    await p.ok("POST", "contacts", contact("P. Sharma", { phones: "+442079460101", allowDuplicate: true }));
  });
  it("finds people by tag, note, number and plain question", async () => {
    const { id } = await p.ok("POST", "contacts", contact("Mei Tanaka", { city: "Osaka", leadStatus: "HOT", tags: "Buyer, Expo 2026", phones: "+1 202 555 0103", event: "Food Expo" }));
    await p.ok("POST", `contacts/${id}/notes`, { body: "Needs matcha #urgent" });
    for (const q of ["q=matcha", "tag=urgent", "tag=expo-2026", "q=5550103", "city=osaka", "status=HOT"]) expect((await p.ok("GET", `contacts?${q}`)).data.map((c: { name: string }) => c.name), q).toEqual(["Mei Tanaka"]);
    const r = await p.ok("GET", `contacts/ask?q=${encodeURIComponent("hot leads I met at Food Expo")}`);
    expect(r).toMatchObject({ pagination: { total: 1 }, filters: { status: "HOT", event: "Food Expo" } });
  });
  it("merges without losing anything", async () => {
    const x = (await p.ok("POST", "contacts", contact("Lukas Weber", { company: "Weber" }))).id;
    const y = (await p.ok("POST", "contacts", contact("Lucas Weber", { emails: "lukas@weber.example", tags: "cold", allowDuplicate: true, note: "from the fair" }))).id;
    await p.ok("POST", `contacts/${x}/merge`, { sourceId: y });
    const c = await p.ok("GET", `contacts/${x}`);
    expect(c.name).toBe("Lukas Weber");
    expect(c.methods[0].normalized).toBe("lukas@weber.example");
    expect((await p.page(`/contacts/${x}`)).html).toContain("from the fair");
    expect((await p.ok("GET", "contacts?q=weber")).pagination.total).toBe(1);
  });
  it("imports a CSV after a preview and exports safely", async () => {
    const csv = 'Full Name,Company,Mobile,City\n"Arjun Mehta",=1+1,+44 20 7946 0106,Mumbai\nPriya Sharma,Example Foods,+44 20 7946 0101,Pune\n,No Name,,\n';
    const v = await p.ok("POST", "contacts/import/preview", { csv });
    expect(v).toMatchObject({ total: 3, duplicates: 1, invalid: 1 });
    expect(await p.ok("POST", "contacts/import", { csv, mapping: v.mapping, onDuplicate: "skip" })).toMatchObject({ created: 1, skipped: 1, errors: [{ row: 4 }] });
    const out = (await p.ok("GET", "contacts/export")) as string;
    expect(out).toContain("Arjun Mehta");
    expect(out).toContain("'=1+1");
  });
  it("rejects a file that is not what it claims to be", async () => {
    const { id } = await p.ok("POST", "contacts", contact("File Person"));
    const f = new FormData();
    f.set("file", new File(["<html><script>1</script>"], "photo.png", { type: "image/png" }));
    expect((await p.call("POST", `contacts/${id}/attachments`, f)).status).toBe(400);
  });
  it("erases a person for good", async () => {
    const { id } = await p.ok("POST", "contacts", contact("Erase Me", { note: "gone" }));
    await p.ok("DELETE", `contacts/${id}`);
    expect((await p.call("GET", `contacts/${id}`)).status).toBe(404);
  });
});

describe("cards", () => {
  it("reads a photo, waits for a check, then saves with note and tags", async () => {
    const p = await signUp("Cards Co");
    const { id } = await p.ok("POST", "scans", await cardForm(["Daniel Okafor", "Founder", "Okafor Packaging Ltd", "+44 20 7946 0102", "daniel@okafor.com", "www.okafor.com"], { event: "Food Expo", note: "Wants samples #packaging" }));
    const s = await until("the card to be read", async () => { const x = await p.ok("GET", `scans/${id}`); return ["NEEDS_REVIEW", "FAILED"].includes(x.status) && x; }, 25_000);
    expect(s).toMatchObject({ status: "NEEDS_REVIEW", extraction: { fields: { name: { value: "Daniel Okafor" } }, emails: [{ value: "daniel@okafor.com" }] } });
    expect((await p.ok("GET", "contacts")).pagination.total).toBe(0);
    const page = await p.page(`/scans/${id}`);
    expect(page.html).toContain("Daniel Okafor");
    const { contactId } = await p.ok("POST", `scans/${id}/save`, { name: "Daniel Okafor", company: "Okafor Packaging", phones: ["+442079460102"], event: "Food Expo", note: "Wants samples #packaging" });
    const c = await p.ok("GET", `contacts/${contactId}`);
    expect(c).toMatchObject({ company: "Okafor Packaging", source: "scan", event: "Food Expo", tags: [{ tag: { name: "packaging" } }] });
    expect((await p.call("POST", `scans/${id}/save`, { name: "Again" })).status).toBe(400);
  }, 40_000);
});

describe("follow-ups", () => {
  it("reads a sentence, reminds the owner once, and records completion", async () => {
    const p = await signUp("Tasks Co");
    const { id: contactId } = await p.ok("POST", "contacts", contact("Priya Sharma"));
    const parsed = await p.ok("POST", "tasks/parse", { text: "remind me to call Priya tomorrow at 4 pm" });
    expect(parsed).toMatchObject({ title: "call Priya", unclear: [], contact: { id: contactId } });
    expect(new Date(parsed.dueAt).toISOString()).toMatch(/T10:30/); // 4 pm in Kolkata
    const t = await p.ok("POST", "tasks", { title: "Soon", dueAt: new Date(Date.now() + 1500).toISOString(), contactId });
    const done = await until("the reminder", async () => { const x = await p.ok("GET", `tasks/${t.id}`); return x.reminders[0]?.status === "SENT" && x; }, 28_000);
    expect(done.reminders).toHaveLength(1);
    expect((await p.page("/")).html).toContain("Soon");
    await p.ok("PATCH", `tasks/${t.id}`, { status: "DONE" });
    const after = await p.ok("GET", `tasks/${t.id}`);
    expect(after.completedAt).toBeTruthy();
    expect(after.history.length).toBeGreaterThanOrEqual(2);
  }, 40_000);
});

describe("every screen", () => {
  const PAGES = ["/", "/contacts", "/contacts?ask=hot", "/contacts/new", "/scans", "/tasks", "/tasks?view=calendar", "/inbox", "/templates", "/templates?tab=automations", "/templates?tab=log", "/templates?tab=optouts", "/templates?tab=email", "/reports", "/reports?days=90", "/team", "/integrations/whatsapp", "/settings", ...["email", "selfie", "sheets", "calendar", "google-contacts", "import", "whatsapp", "whatsapp-follow-ups", "crm", "event", "names", "messages", "analytics", "enquiries", "support", "privacy", "ai", "fair-usage", "services", "account", "workspace", "jobs"].map((x) => `/settings/${x}`), "/meetings", "/nearby", "/profile", "/events", "/referrals"];
  it("opens for an owner, with a script policy that has no inline allowance", async () => {
    const p = await signUp("Pages Co");
    expect((await p.page("/meetings")).status).toBe(404);
    for (const m of ["meetings", "nearby", "events", "referrals"]) await p.ok("PATCH", "workspace/modules", { module: m, enabled: true });
    for (const path of PAGES) {
      const r = await p.page(path);
      expect(r.status, path).toBe(200);
      expect(r.html, path).not.toContain("could not be loaded");
    }
    const csp = (await p.page("/")).res.headers.get("content-security-policy")!;
    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+'(;|$)/);
    expect(csp).not.toContain("facebook");
  });
  it("shows WhatsApp as not connected", async () => {
    const p = await signUp("No WhatsApp Co");
    expect((await p.page("/inbox")).html).toContain("WhatsApp is not connected");
    expect((await p.page("/settings/whatsapp")).html).toContain("Not connected");
    for (const [old, now] of [["/integrations", "/settings"], ["/jobs", "/settings/jobs"], ["/contacts/import", "/settings/import"]]) expect((await p.page(old!)).res.headers.get("location"), old).toContain(now);
  });
});

describe("workspace data", () => {
  it("prepares an export and can cancel a deletion", async () => {
    const p = await signUp("Export Co");
    await p.ok("POST", "contacts", contact("Exported Person"));
    await p.ok("POST", "workspace/export");
    const href = await until("the export", async () => /\/api\/v1\/attachments\/[a-z0-9]+/.exec((await p.page("/settings/privacy")).html)?.[0]);
    const all = await (await p.raw("GET", href)).json();
    expect(all.contacts.map((c: { name: string }) => c.name)).toEqual(["Exported Person"]);
    expect(JSON.stringify(all)).not.toContain("passwordHash");
    expect((await p.call("POST", "workspace/delete", { confirm: "wrong" })).status).toBe(400);
    await p.ok("POST", "workspace/delete", { confirm: "Export Co" });
    expect((await p.page("/")).html).toContain("will be deleted for good");
    await p.ok("POST", "workspace/delete/cancel");
    expect((await p.page("/")).html).not.toContain("will be deleted for good");
  });
  it("runs meetings only after consent", async () => {
    const p = await signUp("Meet Co");
    await p.ok("PATCH", "workspace/modules", { module: "meetings", enabled: true });
    const { id } = await p.ok("POST", "meetings", { title: "Kickoff", heldAt: "2027-01-05T10:00", participants: "A\nB" });
    expect((await p.call("PUT", `meetings/${id}/transcript`, { text: "hello" })).status).toBe(400);
    await p.ok("POST", `meetings/${id}/consent`, { note: "asked" });
    await p.ok("PUT", `meetings/${id}/transcript`, { text: "hello" });
    await p.ok("PUT", `meetings/${id}/summary`, { summary: "Met", decisions: "Go", actions: "Send quote" });
    expect((await p.page(`/meetings/${id}`)).html).toContain("Send quote");
  });
});
