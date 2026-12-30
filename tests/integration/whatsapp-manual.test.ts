import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { APP, change, connect, inbound, mock, type Person, phoneOf, sent, signUp, text, until } from "../support/client";

const own = { appId: "999888777", appSecret: "own-app-secret" };
const access = (waba: string) => ({ ...own, wabaId: waba, token: `tok-own-${waba}` });
const manual = (p: Person, waba: string, extra: object = {}) => p.call("POST", "whatsapp/manual", { ...access(waba), phoneNumberId: phoneOf(waba), ...extra });
const convos = async (p: Person) => (await p.ok("GET", "conversations")).data as { id: string; waId: string; lastPreview: string }[];
const html = async (p: Person, path = "/settings/whatsapp") => (await p.page(path)).html;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The address and verify token as the person sees them. */
async function hookOf(p: Person) {
  const page = await html(p, "/integrations/whatsapp?way=manual");
  return { address: /http:\/\/localhost:3100\/api\/v1\/webhooks\/meta\/[a-z0-9]+/.exec(page)![0], token: /class="mono">([0-9a-f]{40})</.exec(page)![1]! };
}
const post = (address: string, body: object, secret = own.appSecret) => {
  const raw = JSON.stringify(body);
  return fetch(address, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` }, body: raw });
};

describe("connecting by hand", () => {
  let p: Person;
  const W = "1300100";
  beforeAll(async () => { p = await signUp("Manual Co"); });

  it("offers both ways", async () => {
    const page = await html(p);
    expect(page).toContain("Login with Facebook");
    expect(page).toContain("Set up manually");
  });
  it("checks every value with Meta before anything is stored", async () => {
    expect((await manual(p, W, { appSecret: "wrong" })).body.error.message).toContain("app ID and app secret");
    expect((await manual(p, W, { token: "tok-good-1300100" })).body.error.message).toContain("another app");
    expect((await manual(p, W, { phoneNumberId: "2999999" })).body.error.message).toContain("does not belong");
    expect((await manual(p, W, { wabaId: "1300199" })).status).toBe(400);
    expect((await manual(p, W, { wabaId: "abc" })).status).toBe(422);
    expect(await html(p)).toContain("Not connected");
  });
  it("fetches the numbers, connects and shows what Meta reports", async () => {
    expect((await p.ok("POST", "whatsapp/manual/numbers", access(W))).phones).toMatchObject([{ id: phoneOf(W), name: `Shop ${W}` }]);
    expect((await manual(p, W)).body.status).toBe("CONNECTED");
    const page = await html(p);
    for (const t of ["You can send messages", W, phoneOf(W), `9${W}`, own.appId, "Manual setup", "Verified", "250 people in 24 hours", "Approved", "Does not expire"]) expect(page, t).toContain(t);
    expect(page).not.toContain("tok-own");
    expect(page).not.toContain(own.appSecret);
    const calls = (await mock.log()).filter((h) => h.token === `tok-own-${W}`);
    expect(calls.length).toBeGreaterThan(5);
    expect(calls.every((h) => h.proof)).toBe(true);
    expect(calls.some((h) => h.method === "POST" && h.path.endsWith("/register"))).toBe(true);
    await until("templates", async () => (await p.ok("GET", "whatsapp/templates")).data.length >= 3);
  });
  it("receives on its own address and answers with its own token", async () => {
    const { address, token } = await hookOf(p);
    const q = (t: string) => fetch(`${address}?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=77`);
    expect((await q("test-verify-token")).status).toBe(403);
    expect(await (await q(token)).text()).toBe("77");
    expect(await html(p)).toContain("Confirmed");
    expect((await post(address, inbound(W, "12025550301", text("forged")), "test-app-secret")).status).toBe(401);
    expect((await post(address, inbound(W, "12025550301", text("Is it in stock?")))).status).toBe(200);
    const t = await until("thread", async () => (await convos(p)).find((x) => x.waId === "12025550301"));
    expect(t.lastPreview).toBe("Is it in stock?");
    await p.ok("POST", `conversations/${t.id}/messages`, { type: "text", key: "manual-reply", text: "Yes" });
    await until("send", async () => (await sent(phoneOf(W))).some((m) => m.text?.body === "Yes"));
  });
  it("cannot touch another workspace, whatever its app signs", async () => {
    const victim = await signUp("Victim Co");
    const V = "1300200";
    const c = await connect(victim, V);
    const manualVictim = await signUp("Second Victim Co");
    const V2 = "1300300";
    expect((await manual(manualVictim, V2)).body.status).toBe("CONNECTED"); // even with the same Meta app
    const { address } = await hookOf(p);
    for (const w of [V, V2]) {
      expect((await post(address, inbound(w, "12025550302", text("injected")))).status).toBe(200);
      await post(address, change(w, "account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: w } }));
    }
    await post(address, inbound(W, "12025550303", text("marker")));
    await until("marker", async () => (await convos(p)).some((x) => x.waId === "12025550303"));
    await wait(500);
    expect(await convos(victim)).toHaveLength(0);
    expect(await convos(manualVictim)).toHaveLength(0);
    expect((await victim.ok("POST", `whatsapp/connections/${c.id}/check`)).status).toBe("CONNECTED");
    expect(await html(manualVictim)).toContain("You can send messages");
    // The account is taken, for both ways to connect.
    expect((await manual(await signUp("Thief Co"), V)).status).toBe(409);
  });
  it("erases the access on disconnecting and leaves the customer's app alone", async () => {
    const { address } = await hookOf(p);
    const id = /whatsapp\/connections\/([a-z0-9]+)\/check/.exec(await html(p))![1];
    await p.ok("POST", `whatsapp/connections/${id}/disconnect`, { deleteHistory: false });
    expect((await mock.log()).some((h) => h.method === "DELETE" && h.path.endsWith(`/${W}/subscribed_apps`))).toBe(false);
    expect((await post(address, inbound(W, "12025550304", text("late")))).status).toBe(404);
    expect(await html(p)).toContain("Not connected");
  });
  it("is for administrators only", async () => {
    expect((await fetch(`${APP}/api/v1/whatsapp/manual`, { method: "POST", headers: { origin: APP, "content-type": "application/json" }, body: JSON.stringify(access(W)) })).status).toBe(401);
  });
});

describe("the account's status", () => {
  it("shows why Meta blocks sending", async () => {
    const p = await signUp("Blocked Co");
    await connect(p, "1600100");
    const page = await html(p);
    expect(page).toContain("Meta is blocking your messages");
    expect(page).toContain("Add a payment method to the account.");
  });
  it("shows the rest when Meta refuses one field", async () => {
    const p = await signUp("Old Fields Co");
    await connect(p, "1500100");
    const page = await html(p);
    expect(page).toContain("You can send messages");
    expect(page).not.toContain("Sending speed");
  });
  it("never registers a number that runs in the WhatsApp Business app, and shows replies from the phone", async () => {
    const p = await signUp("Phone Co");
    const W = "1400100";
    expect((await connect(p, W)).status).toBe("CONNECTED");
    expect((await mock.log()).some((h) => h.path.endsWith(`/${phoneOf(W)}/register`))).toBe(false);
    expect(await html(p)).toContain("Also in use on your phone");
    const raw = JSON.stringify(change(W, "smb_message_echoes", { metadata: { phone_number_id: phoneOf(W) }, message_echoes: [{ from: "12025550100", to: "12025550310", id: "wamid.echo1", timestamp: String(Math.floor(Date.now() / 1000)), ...text("Written on the phone") }] }));
    const send = () => fetch(`${APP}/api/v1/webhooks/meta`, { method: "POST", headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "test-app-secret").update(raw).digest("hex")}` }, body: raw });
    await Promise.all([send(), send()]);
    const t = await until("echo", async () => (await convos(p)).find((x) => x.waId === "12025550310"));
    expect(t.lastPreview).toBe("Written on the phone");
    expect((await p.page(`/inbox?c=${t.id}`)).html).toContain("Written on the phone");
    expect((await sent(phoneOf(W))).length).toBe(0);
  });
});
