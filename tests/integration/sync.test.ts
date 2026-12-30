import { beforeAll, describe, expect, it } from "vitest";
import { APP, mock, type Person, signUp, until } from "../support/client";

async function google(p: Person, provider: string, code: string) {
  const { url } = await p.ok("POST", `integrations/google/${provider}/connect`);
  const u = new URL(url);
  expect(u.origin).toBe("https://accounts.google.com");
  const r = await p.raw("GET", `/api/v1/integrations/google/callback?code=${code}&state=${encodeURIComponent(u.searchParams.get("state")!)}`);
  return r.headers.get("location")!;
}
describe("Google", () => {
  let p: Person;
  beforeAll(async () => { p = await signUp("Google Co"); });
  it("refuses a sign-in started by someone else, or without the needed permission", async () => {
    const q = await signUp("Other Co");
    const { url } = await q.ok("POST", "integrations/google/google_sheets/connect");
    const r = await p.raw("GET", `/api/v1/integrations/google/callback?code=s&state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}`);
    expect(r.headers.get("location")).toContain(`${APP}/settings/sheets?error=`);
    expect(await google(p, "google_sheets", "x")).toContain("error=");
  });
  it("keeps one sheet row per contact", async () => {
    expect(await google(p, "google_sheets", "s1")).toContain("connected=");
    await p.ok("POST", "integrations/sheets/config", { columns: ["name", "company"] });
    const { id } = await p.ok("POST", "contacts", { name: "Row Person", company: "=1+1" });
    const rows = async () => (await mock.state()).sheets.at(-1).rows;
    await until("row", async () => (await rows()).length === 2);
    await p.ok("PATCH", `contacts/${id}`, { company: "Changed" });
    await until("update", async () => (await rows())[1]?.[2] === "Changed");
    expect(await rows()).toHaveLength(2);
  });
  it("flags a contact changed in Google and lets a person choose", async () => {
    await google(p, "google_contacts", "c1");
    const { id } = await p.ok("POST", "contacts", { name: "Sync Person" });
    const person = async () => (await mock.state()).people.find((x: { names: { unstructuredName: string }[] }) => /Sync/.test(x.names[0]!.unstructuredName));
    await until("person", person);
    await until("link", async () => (await p.page(`/contacts/${id}`)).html.includes("Synced to"));
    await mock.touchPeople();
    await p.ok("PATCH", `contacts/${id}`, { name: "Sync Person Two" });
    const conflict = await until("conflict", async () => /integrations\/conflicts\/([a-z0-9]+)/.exec((await p.page("/settings/google-contacts")).html)?.[1]);
    expect((await person()).names[0].unstructuredName).toBe("Sync Person");
    await p.ok("POST", `integrations/conflicts/${conflict}`, { keep: "ours" });
    expect((await person()).names[0].unstructuredName).toBe("Sync Person Two");
  });
  it("adds, moves and removes calendar events", async () => {
    await google(p, "google_calendar", "e1");
    const at = new Date(Date.now() + 86400_000).toISOString();
    const t = await p.ok("POST", "tasks", { title: "Calendar call", dueAt: at });
    const ev = async () => (await mock.state()).events.find((e: { summary: string }) => e.summary.includes("Calendar call"));
    await until("event", async () => (await ev())?.start.dateTime === at);
    await until("link saved", async () => (await p.page("/settings/calendar")).html.includes("Last sync: ") && !(await p.page("/settings/calendar")).html.includes("none yet"));
    await p.ok("PATCH", `tasks/${t.id}`, { status: "CANCELLED" });
    await until("removed", async () => !(await ev()));
  });
  it("retries a failed sync and shows it", async () => {
    await mock.fail("sheets.googleapis.com", 1, 403, { error: { message: "No access to this sheet" } });
    await p.ok("POST", "contacts", { name: "Failed Row" });
    const id = await until("failure", async () => /integrations\/sync-jobs\/([a-z0-9]+)/.exec((await p.page("/settings/sheets")).html)?.[1]);
    await p.ok("POST", `integrations/sync-jobs/${id}/retry`);
    await until("row", async () => JSON.stringify((await mock.state()).sheets).includes("Failed Row"));
  });
});
describe("webhooks to a CRM", () => {
  it("refuses private addresses", async () => {
    const p = await signUp("Hooks Co");
    for (const url of ["http://example.com/x", "https://127.0.0.1/x", "https://169.254.169.254/latest"]) expect((await p.call("POST", "webhook-endpoints", { url, events: ["contact.created"] })).status, url).toBe(400);
    const r = await p.ok("POST", "webhook-endpoints", { url: "https://hooks.example.com/x", events: ["contact.created"] });
    expect(r.secret).toMatch(/^whsec_/);
    expect((await p.page("/settings/crm")).html).not.toContain(r.secret);
  });
});
