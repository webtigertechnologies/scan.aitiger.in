import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP, cardImage, connect, hook, inbound, mock, newNumber, Person, phoneOf, sent, signUp, text, until } from "../support/client";

const W = "1888000";
const N = phoneOf(W);
const SECRET = "card-app-secret";
const pg = new Client({ connectionString: process.env.DATABASE_URL });
const number = { wabaId: W, token: `tok-good-${W}`, appSecret: SECRET };
const vision = { endpoint: "https://aitiger.cognitiveservices.azure.com/", key: "azure-key-new" };

/** The number belongs to its own Meta app, so that app's secret signs. */
const deliver = (body: object) => hook(body, `sha256=${createHmac("sha256", SECRET).update(JSON.stringify(body)).digest("hex")}`);
const wa = (p: { phone: string }) => `91${p.phone}`;
const say = (from: string, t: string) => deliver(inbound(W, from, text(t)));
const photoOf = async (lines: string[]) => ({ type: "image", image: { id: await mock.media(N, await cardImage(lines), "image/png"), mime_type: "image/png" } });
const answers = async (to: string) => (await sent(N)).filter((m) => m.to === to).map((m) => (m.text?.body ?? m.interactive?.body.text ?? "") as string);
const answer = (to: string, find: string) => until(`"${find}" to ${to}`, async () => (await answers(to)).find((t) => t.includes(find)), 28_000);
const contacts = async (p: Person) => (await p.ok("GET", "contacts")).data as { id: string; name: string }[];

describe("the company's WhatsApp number for cards", () => {
  let admin: Person, sohan: Person, mukesh: Person;
  beforeAll(async () => {
    await pg.connect();
    [admin, sohan, mukesh] = [await signUp("Admin Co"), await signUp("Sohan Traders"), await signUp("Mukesh Mills")];
    execFileSync("node", ["dist/admin-grant.js", admin.phone]);
  });
  afterAll(async () => {
    for (const k of ["cards", "vision"]) await admin.call("DELETE", `platform/apps/${k}`);
    await pg.end();
  });

  it("is set up only by an administrator, after Meta and Azure accept it", async () => {
    for (const [m, path, body] of [["POST", "platform/apps/cards/check", number], ["PUT", "platform/apps/cards", { ...number, phoneNumberId: N }], ["PUT", "platform/apps/vision", vision], ["POST", "platform/cards/try"], ["GET", "platform/webhook"]] as [string, string, object?][]) expect((await sohan.call(m, path, body)).status, path).toBeGreaterThanOrEqual(403);
    expect((await sohan.page("/admin/settings/cards")).status).not.toBe(200);
    expect((await sohan.page("/settings/whatsapp-cards")).html).not.toContain("wa.me");

    expect((await admin.call("PUT", "platform/apps/cards", { ...number, token: "bad", phoneNumberId: N })).status).toBe(502);
    expect((await admin.call("PUT", "platform/apps/cards", { ...number, phoneNumberId: "123456" })).status).toBe(400);
    const { phones } = await admin.ok("POST", "platform/apps/cards/check", number);
    expect(phones).toMatchObject([{ id: N, ready: false }]);
    await admin.ok("PUT", "platform/apps/cards", { ...number, phoneNumberId: N });
    const calls = (await mock.log()).filter((h) => h.token === number.token).map((h) => `${h.method} ${h.path.split("/").slice(2).join("/")}`);
    expect(calls).toEqual(expect.arrayContaining([`POST ${N}/register`, `POST ${W}/subscribed_apps`]));

    expect((await admin.call("PUT", "platform/apps/vision", { ...vision, endpoint: "https://evil.example/" })).status).toBe(422);
    expect((await admin.call("PUT", "platform/apps/vision", { ...vision, endpoint: "https://evil.example/.cognitiveservices.azure.com" })).status).toBe(422);
    expect((await admin.call("PUT", "platform/apps/vision", { ...vision, key: "nonsense" })).body.error.message).toContain("Azure does not accept this key");
    await admin.ok("PUT", "platform/apps/vision", vision);
    expect((await admin.ok("GET", "platform/apps")).data).toMatchObject({ cards: { number: "+1 202-555-8000" }, vision: { api: "4.0" } });
  });

  it("gives the webhook to enter at Meta, and answers Meta's check", async () => {
    const h = (await admin.ok("GET", "platform/webhook")).data;
    expect(h).toMatchObject({ address: `${APP}/api/v1/webhooks/meta`, token: "test-verify-token", ready: true });
    const check = (t: string) => fetch(`${h.address}?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=4711`);
    expect(await (await check(h.token)).text()).toBe("4711");
    expect((await check("wrong")).status).toBe(403);
    const { html } = await admin.page("/admin/settings/cards");
    for (const t of [h.address, h.token, "Confirmed by Meta"]) expect(html).toContain(t);
  });

  it("saves each customer's cards in that customer's account only, every detail in its own field", async () => {
    await Promise.all([
      deliver(inbound(W, wa(sohan), await photoOf(["Priya Sharma", "Sales Manager", "Lotus Textiles Pvt Ltd", "022 2345 6789", "98200 11111", "priya@lotustextiles.com", "14 MG Road", "Delhi 110001"]))),
      deliver(inbound(W, wa(mukesh), await photoOf(["Daniel Okafor", "Founder", "Okafor Packaging Ltd", "+91 98200 22222", "daniel@okafor.com"]))),
    ]);
    const reply = await answer(wa(sohan), "Saved to your account");
    for (const t of ["*Name:* Priya Sharma", "*Designation:* Sales Manager", "*Mobile:* +919820011111", "*Phone:* 022 2345 6789", "*Email:* priya@lotustextiles.com"]) expect(reply).toContain(t);
    await answer(wa(mukesh), "Daniel Okafor");
    const [a, b] = [await contacts(sohan), await contacts(mukesh)];
    expect([a.map((c) => c.name), b.map((c) => c.name)]).toEqual([["Priya Sharma"], ["Daniel Okafor"]]);
    const c = await sohan.ok("GET", `contacts/${a[0]!.id}`);
    expect(c).toMatchObject({ name: "Priya Sharma", title: "Sales Manager", company: "Lotus Textiles Pvt Ltd", source: "whatsapp" });
    expect(c.methods.filter((m: { kind: string }) => m.kind === "PHONE").map((m: { value: string; isPrimary: boolean }) => [m.value, m.isPrimary])).toEqual([["+919820011111", true], ["022 2345 6789", false]]);
    expect(c.methods.find((m: { kind: string }) => m.kind === "EMAIL").normalized).toBe("priya@lotustextiles.com");
    expect(c.addresses[0]).toMatchObject({ line: expect.stringContaining("14 MG Road"), city: "Delhi" });
    const page = (await sohan.page(`/contacts/${a[0]!.id}`)).html;
    expect(page).toContain("Visiting card, front");
    const photo = /\/api\/v1\/attachments\/\w+/.exec(page)![0];
    expect((await sohan.raw("GET", photo)).status).toBe(200);
    expect((await mukesh.raw("GET", photo)).status).toBe(404);
    expect((await mukesh.call("GET", `contacts/${a[0]!.id}`)).status).toBe(404);
    expect((await mock.log()).some((h) => h.path.includes("aitiger.cognitiveservices.azure.com/computervision"))).toBe(true);
    // These chats are not the customer's business inbox.
    expect((await sohan.ok("GET", "conversations?view=all")).data).toEqual([]);
  }, 60_000);

  it("saves a photo once when Meta delivers it twice, and refuses a forged one", async () => {
    const p = await signUp("Twice Co");
    const m = inbound(W, wa(p), await photoOf(["Ravi Kumar", "Director", "+91 98200 33333", "ravi@example.com"]));
    await deliver(m);
    await deliver(m);
    await answer(wa(p), "Saved to your account");
    expect((await p.ok("GET", "scans")).pagination.total).toBe(1);
    const forged = inbound(W, wa(p), await photoOf(["Forged Person", "forged@example.com"]));
    expect((await hook(forged, `sha256=${"0".repeat(64)}`)).status).toBeGreaterThanOrEqual(400);
    expect((await admin.ok("GET", "platform/webhook")).data.refused).toBeTruthy();
    expect((await p.ok("GET", "scans")).pagination.total).toBe(1);
  }, 60_000);

  it("sends a contact card that the phone can save, only for the sender's own contacts", async () => {
    const press = (from: string, id: string) => deliver(inbound(W, from, { type: "interactive", interactive: { type: "button_reply", button_reply: { id, title: "Save to phone" } } }));
    const buttons = async (to: string) => (await sent(N)).filter((m) => m.to === to).flatMap((m) => (m.interactive?.action.buttons ?? []).map((b: { reply: { id: string; title: string } }) => b.reply));
    const cards = async (to: string) => (await sent(N)).filter((m) => m.to === to && m.type === "contacts").map((m) => m.contacts);
    const [c] = await contacts(sohan);
    const b = (await buttons(wa(sohan))).find((x) => x.title === "Save to phone");
    expect(b).toEqual({ id: `card:${c!.id}`, title: "Save to phone" });
    await press(wa(mukesh), b!.id);
    await answer(wa(mukesh), "no longer find that contact");
    expect(await cards(wa(mukesh))).toEqual([]);
    await press(wa(sohan), b!.id);
    const card = await until("the card", async () => (await cards(wa(sohan)))[0]);
    expect(card).toEqual([{
      name: { formatted_name: "Priya Sharma", first_name: "Priya", last_name: "Sharma" },
      phones: [{ phone: "+919820011111", type: "Mobile", wa_id: "919820011111" }, { phone: "+912223456789", type: "Work" }],
      emails: [{ email: "priya@lotustextiles.com", type: "Work" }],
      org: { company: "Lotus Textiles Pvt Ltd", title: "Sales Manager" },
      addresses: [expect.objectContaining({ city: "Delhi", type: "Work" })],
    }]);
  }, 60_000);

  it("takes corrections by reply", async () => {
    await say(wa(sohan), "designation: Regional Head");
    await answer(wa(sohan), "Corrected designation");
    expect((await sohan.ok("GET", `contacts/${(await contacts(sohan))[0]!.id}`)).title).toBe("Regional Head");
    await say(wa(sohan), "mobile: 022 2345 6789");
    await answer(wa(sohan), "not an Indian mobile number");
    await say(wa(sohan), "mobile: 98200 99999");
    await answer(wa(sohan), "Corrected mobile");
    await say(wa(sohan), "mobile: 98200 11111");
    await until("the number", async () => (await sohan.ok("GET", "contacts")).data[0].methods.some((m: { value: string; isPrimary: boolean }) => m.isPrimary && m.value === "+919820011111"));
  });

  it("asks before saving someone twice, or when the person wants to check every card", async () => {
    await deliver(inbound(W, wa(sohan), await photoOf(["Priya Sharma", "Sales Manager", "Lotus Textiles Pvt Ltd", "+91 98200 11111"])));
    await answer(wa(sohan), "already have this person");
    expect(await contacts(sohan)).toHaveLength(1);
    await mukesh.ok("PATCH", "me/preferences", { autoSave: false });
    await deliver(inbound(W, wa(mukesh), await photoOf(["Mei Tanaka", "Buyer", "+91 98200 44444", "mei@tanaka.com"])));
    await answer(wa(mukesh), "Mei Tanaka");
    expect(await contacts(mukesh)).toHaveLength(1);
    expect((await mukesh.ok("GET", "scans?status=NEEDS_REVIEW")).data).toHaveLength(1);
  }, 60_000);

  it("stores nothing for a number without an account, and says how to sign up", async () => {
    const stranger = `91${newNumber()}`;
    await deliver(inbound(W, stranger, await photoOf(["Nobody Known", "nobody@example.com"])));
    expect(await answer(stranger, "has no AITIGER account")).toContain(APP);
    for (const t of ["InboundMessage", "WhatsAppConversation"]) expect((await pg.query(`SELECT count(*)::int AS n FROM "${t}" x WHERE x::text LIKE $1`, [`%${stranger}%`])).rows[0].n, t).toBe(0);
  });

  it("links another phone with a code from that phone, once", async () => {
    const other = `91${newNumber()}`;
    const { url } = await sohan.ok("POST", "me/card-inbox/link");
    const code = new URL(url).searchParams.get("text")!;
    expect(code).toMatch(/^LINK \d{12}$/);
    await say(other, "LINK 000000000000");
    await answer(other, "expired");
    await say(other, code);
    await answer(other, "is linked");
    await deliver(inbound(W, other, await photoOf(["Asha Rao", "Architect", "+91 98200 55555", "asha@example.com"])));
    await answer(other, "Saved to your account");
    expect((await contacts(sohan)).map((c) => c.name)).toContain("Asha Rao");
    expect((await sohan.page("/settings/whatsapp-cards")).html).toContain("linked from that phone");
    const thief = `91${newNumber()}`;
    await say(thief, code);
    await answer(thief, "expired");
    await sohan.ok("DELETE", "me/card-inbox/link");
    await say(other, "tasks");
    await answer(other, "has no AITIGER account");
  }, 60_000);

  it("saves in the workspace a person chose, and only in one of their own", async () => {
    const p = await signUp("First Place");
    const { link } = await mukesh.ok("POST", "team/invitations", { phone: p.phone, role: "MEMBER" });
    await p.ok("POST", "auth/accept-invite", { token: new URL(link).searchParams.get("token") });
    const org = (x: Person) => x.ok("GET", "me").then((m) => m.organisation.id as string);
    expect((await p.call("PUT", "me/card-inbox", { organisationId: await org(sohan) })).status).toBe(400);
    await p.ok("PUT", "me/card-inbox", { organisationId: await org(mukesh) });
    await deliver(inbound(W, wa(p), await photoOf(["Team Card", "Engineer", "+91 98200 66666", "team@example.com"])));
    await answer(wa(p), "Saved to your account");
    expect((await contacts(mukesh)).map((c) => c.name)).toContain("Team Card");
  }, 60_000);

  it("cannot be taken over by a customer who connects the same account", async () => {
    await expect(connect(sohan, W)).rejects.toThrow(/409|400/);
  });

  it("reads the card on this server when Azure refuses the key, and tells the administrator", async () => {
    await admin.ok("PUT", "platform/apps/vision", { ...vision, key: "azure-key-old" });
    expect((await admin.ok("GET", "platform/apps")).data.vision.api).toBe("3.2");
    const attempt = async (lines: string[]) => {
      const f = new FormData();
      f.set("file", new File([new Uint8Array(await cardImage(lines))], "c.png", { type: "image/png" }));
      return admin.ok("POST", "platform/cards/try", f);
    };
    const r = await attempt(["Old Region", "Manager", "old@example.com"]);
    expect(r).toMatchObject({ by: "Azure Vision", problem: null });
    expect(r.rows).toContainEqual(["Name", "Old Region"]);
    await mock.fail("cognitiveservices.azure.com", 1, 401, { error: { message: "Access denied" } });
    const back = await attempt(["Fall Back", "fall@example.com"]);
    expect(back).toMatchObject({ by: "Local OCR", problem: expect.stringContaining("Azure refused the key") });
    expect(back.rows).toContainEqual(["Name", "Fall Back"]);
  }, 60_000);

  it("never shows a secret, and shows the number to customers", async () => {
    const seen = (await admin.page("/admin/settings/cards")).html + (await admin.page("/admin/settings")).html + JSON.stringify([await admin.ok("GET", "platform/apps"), await admin.ok("GET", "platform/log?pageSize=100")]) + JSON.stringify((await pg.query('SELECT * FROM "PlatformApp"')).rows);
    for (const s of [number.token, SECRET, "azure-key-new", "azure-key-old"]) expect(seen).not.toContain(s);
    for (const p of ["/", "/scans", "/settings", "/settings/whatsapp-cards", "/settings/services", "/settings/ai"]) {
      const r = await sohan.page(p);
      expect(r.status, p).toBe(200);
      if (p !== "/settings/ai") expect(r.html, p).toContain("+1 202-555-8000");
      expect(r.html).not.toContain(number.token);
    }
    expect((await sohan.page("/settings/ai")).html).toContain("Microsoft Azure");
    await admin.ok("DELETE", "platform/apps/cards");
    expect((await sohan.page("/settings/whatsapp-cards")).html).not.toContain("+1 202-555-8000");
  });
});
