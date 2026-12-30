import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { connect, hook, inbound, Person, phoneOf, sent, signUp, text, until } from "../support/client";

const grant = (email: string, ...flags: string[]) => execFileSync("node", ["dist/admin-grant.js", email, ...flags], { stdio: "pipe" }).toString();
const orgOf = async (p: Person) => (await p.ok("GET", "me")).organisation.id as string;

describe("super admin", () => {
  let admin: Person, owner: Person, orgId: string;
  beforeAll(async () => {
    [admin, owner] = [await signUp("Service HQ"), await signUp("Customer One")];
    orgId = await orgOf(owner);
    expect(grant(admin.email)).toContain("now a server administrator");
  });

  it("does not exist for anyone else, and stops as soon as the right is taken away", async () => {
    const calls: [string, string, object?][] = [
      ["GET", "platform/overview"], ["GET", "platform/workspaces"], ["GET", `platform/workspaces/${orgId}`], ["GET", "platform/people"], ["GET", "platform/plans"], ["GET", "platform/log"],
      ["POST", `platform/workspaces/${orgId}/suspend`, { reason: "x" }], ["POST", `platform/workspaces/${orgId}/reactivate`, {}], ["PUT", `platform/workspaces/${orgId}/plan`, { planId: null }],
      ["POST", "platform/people/x/signout", {}], ["POST", "platform/people/x/reset", {}], ["POST", "platform/plans", { name: "x" }], ["PUT", "platform/plans/x", { name: "x" }], ["DELETE", "platform/plans/x"],
    ];
    for (const [m, path, body] of calls) {
      expect((await owner.call(m, path, body)).status, `${m} ${path}`).toBe(404);
      expect((await new Person().call(m, path, body)).status, `${m} ${path}`).toBe(401);
    }
    const r = await owner.page("/admin/workspaces");
    expect(r.html).not.toContain("Service HQ");
    expect((await owner.page("/")).html).not.toContain("Super admin");
    expect((await new Person().page("/admin")).html).not.toContain("Newest workspaces");
    const brief = await signUp();
    grant(brief.email);
    expect((await brief.call("GET", "platform/overview")).status).toBe(200);
    grant(brief.email, "--revoke");
    expect((await brief.call("GET", "platform/overview")).status).toBe(404);
  });

  it("refuses writes from another site", async () => {
    expect((await admin.raw("POST", `/api/v1/platform/workspaces/${orgId}/suspend`, { reason: "x" }, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("shows counts but never a customer's records", async () => {
    await owner.ok("POST", "contacts", { name: "Hidden Contact", phones: "+442079460177", note: "hidden words" });
    const found = await admin.ok("GET", `platform/workspaces?q=${encodeURIComponent(owner.email)}`);
    expect(found.data).toMatchObject([{ id: orgId, name: "Customer One", status: "ACTIVE", members: 1, owner: { email: owner.email } }]);
    const w = await admin.call("GET", `platform/workspaces/${orgId}`);
    expect(w.body._count.contacts).toBe(1);
    const all = JSON.stringify(w.body) + (await admin.page(`/admin/workspaces/${orgId}`)).html;
    expect(all).toContain(owner.email);
    for (const secret of ["Hidden Contact", "hidden words", "460177", "tokenEnc", "passwordHash"]) expect(all).not.toContain(secret);
    expect((await admin.call("GET", "contacts?q=hidden")).body.pagination.total).toBe(0);
    for (const p of ["/admin", "/admin/workspaces", "/admin/people", "/admin/plans", "/admin/log"]) expect((await admin.page(p)).status, p).toBe(200);
    expect((await admin.page("/admin/workspaces/nope")).html).toContain("Page not found");
  });

  it("applies a plan's limits, records it for both sides and protects plans in use", async () => {
    const { id } = await admin.ok("POST", "platform/plans", { name: "Solo", maxMembers: "1", maxScans: "", maxMessages: "", isDefault: false });
    expect((await admin.call("POST", "platform/plans", { name: "solo" })).status).toBe(409);
    expect((await admin.call("POST", "platform/plans", { name: "Bad", maxMembers: "0" })).status).toBe(422);
    await admin.ok("PUT", `platform/workspaces/${orgId}/plan`, { planId: id });
    expect((await owner.call("POST", "team/invitations", { email: new Person().email, role: "MEMBER" })).status).toBe(402);
    expect((await admin.call("DELETE", `platform/plans/${id}`)).status).toBe(400);
    expect((await owner.ok("GET", "audit")).data).toContainEqual(expect.objectContaining({ action: "workspace.plan_changed", actorId: null, detail: { from: null, to: "Solo" } }));
    await admin.ok("PUT", `platform/workspaces/${orgId}/plan`, { planId: "" });
    await admin.ok("DELETE", `platform/plans/${id}`);
    expect((await admin.ok("GET", "platform/log?pageSize=100")).data.map((l: { action: string }) => l.action)).toEqual(expect.arrayContaining(["admin.granted", "plan.created", "workspace.plan_changed", "plan.deleted"]));
  });

  it("signs a person out everywhere, and does not claim to send an email it cannot send", async () => {
    const p = await signUp("Lost Phone");
    const { id } = (await p.ok("GET", "me")).user;
    await admin.ok("POST", `platform/people/${id}/signout`);
    expect((await p.call("GET", "me")).status).toBe(401);
    expect((await admin.call("POST", `platform/people/${id}/reset`)).status).toBe(409);
  });

  it("will not suspend a workspace that a server administrator belongs to", async () => {
    expect((await admin.call("POST", `platform/workspaces/${await orgOf(admin)}/suspend`, { reason: "oops" })).status).toBe(409);
  });
});

describe("a suspended workspace", () => {
  it("locks people out without moving their work elsewhere, and opens again with everything in place", async () => {
    const [admin, owner, helper] = [await signUp("HQ 2"), await signUp("Late Payer"), await signUp("Helper Home")];
    grant(admin.email);
    const orgId = await orgOf(owner);
    const { link } = await owner.ok("POST", "team/invitations", { email: helper.email, role: "MEMBER" });
    const pending = new URL((await owner.ok("POST", "team/invitations", { email: "someone@example.com", role: "MEMBER" })).link).searchParams.get("token");
    await helper.ok("POST", "auth/accept-invite", { token: new URL(link).searchParams.get("token") });
    const { id: contactId } = await owner.ok("POST", "contacts", { name: "Kept Person" });

    expect((await admin.call("POST", `platform/workspaces/${orgId}/suspend`, { reason: " " })).status).toBe(422);
    await admin.ok("POST", `platform/workspaces/${orgId}/suspend`, { reason: "Invoice 12 is unpaid." });
    expect((await admin.call("POST", `platform/workspaces/${orgId}/suspend`, { reason: "again" })).status).toBe(409);

    for (const p of [owner, helper]) {
      const r = await p.call("POST", "contacts", { name: "Misplaced" });
      expect([r.status, r.body.error.code]).toEqual([403, "workspace_suspended"]);
    }
    expect((await owner.call("GET", `contacts/${contactId}`)).status).toBe(403);
    expect((await owner.page("/")).res.headers.get("location")).toContain("/no-workspace");
    expect((await owner.page("/no-workspace")).html).toContain("Invoice 12 is unpaid.");
    expect((await owner.call("POST", "me/workspace", { organisationId: orgId })).status).toBe(403);
    const again = new Person("x", owner.email);
    await again.ok("POST", "auth/signin", { email: owner.email, password: "a-long-password" });
    expect((await again.call("GET", "me")).status).toBe(403);
    expect((await new Person("S", "someone@example.com").call("POST", "auth/signup", { name: "S", email: "someone@example.com", password: "a-long-password", timezone: "UTC", inviteToken: pending })).status).toBe(400);

    // The helper has a workspace of their own and can go there on purpose.
    const html = (await helper.page("/no-workspace")).html;
    expect(html).toContain("Helper Home");
    const other = (await admin.ok("GET", `platform/people?q=${encodeURIComponent(helper.email)}`)).data[0].memberships.find((m: { organisation: { name: string } }) => m.organisation.name === "Helper Home").organisation.id;
    await helper.ok("POST", "me/workspace", { organisationId: other });
    expect((await helper.ok("GET", "contacts")).pagination.total).toBe(0);

    await admin.ok("POST", `platform/workspaces/${orgId}/reactivate`);
    expect((await admin.call("POST", `platform/workspaces/${orgId}/reactivate`)).status).toBe(409);
    expect((await owner.ok("GET", `contacts/${contactId}`)).name).toBe("Kept Person");
    expect((await owner.ok("GET", "audit")).data.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(["workspace.suspended", "workspace.reactivated"]));
  });

  it("sends nothing, keeps incoming messages, and holds reminders until it is reactivated", async () => {
    const waba = "1000000777";
    const [admin, owner] = [await signUp("HQ 3"), await signUp("Quiet Shop")];
    grant(admin.email);
    const orgId = await orgOf(owner);
    await connect(owner, waba);
    await hook(inbound(waba, "12025550188", text("Hello")));
    const thread = await until("the thread", async () => (await owner.ok("GET", "conversations")).data[0]);
    await owner.ok("POST", "tasks", { title: "Held reminder", dueAt: new Date(Date.now() + 5000).toISOString(), remindAt: new Date(Date.now() + 5000).toISOString() });
    await admin.ok("POST", `platform/workspaces/${orgId}/suspend`, { reason: "Test" });
    const before = (await sent(phoneOf(waba))).length;
    // An unknown code normally gets an answer. While suspended, the question is kept and the answer is not sent.
    await hook(inbound(waba, "12025550188", text("link 123456")));
    await new Promise((r) => setTimeout(r, 22_000));
    expect((await sent(phoneOf(waba))).length).toBe(before);
    await admin.ok("POST", `platform/workspaces/${orgId}/reactivate`);
    const page = (await owner.page(`/inbox?c=${thread.id}`)).html;
    expect(page).toContain("link 123456");
    expect(page).toContain("suspended before this was sent");
    // The reminder fell due while the workspace was closed, so it arrives only now.
    expect((await owner.page("/")).html).not.toContain("1 unread");
    await until("the held reminder", async () => (await owner.page("/")).html.includes("1 unread"));
  }, 60_000);
});
