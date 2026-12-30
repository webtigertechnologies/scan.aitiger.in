import { beforeAll, describe, expect, it } from "vitest";
import { APP, cardImage, change, connect, hook, inbound, mock, type Person, phoneOf, sent, signUp, text, until } from "../support/client";

const convo = async (p: Person, view = "all") => (await p.ok("GET", `conversations?view=${view}`)).data;
const status = async (p: Person, find: string, want: string) => until(`${find} to be ${want}`, async () => { const h = (await p.page("/templates?tab=log")).html; return h.includes(find) && h.includes(want); });

describe("connecting", () => {
  it("connects only after Meta confirms, and never shows the token", async () => {
    const p = await signUp("Connect Co");
    const start = await p.ok("POST", "whatsapp/onboarding");
    expect(JSON.stringify(start)).not.toContain("test-app-secret");
    const bad = await p.call("POST", "whatsapp/onboarding/finish", { state: start.state, code: "expired", wabaId: "1000100" });
    expect(bad.status).toBe(502);
    expect((await p.call("POST", "whatsapp/onboarding/finish", { state: start.state, code: "good-1000100", wabaId: "1000100" })).status).toBe(400); // an attempt works once
    const s2 = await p.ok("POST", "whatsapp/onboarding");
    const scope = await p.call("POST", "whatsapp/onboarding/finish", { state: s2.state, code: "noscope-1000100", wabaId: "1000100" });
    expect(scope.body.error.message).toContain("whatsapp_business_messaging");
    const s3 = await p.ok("POST", "whatsapp/onboarding");
    expect((await p.call("POST", "whatsapp/onboarding/finish", { state: s3.state, code: "good-1000199", wabaId: "1000100" })).status).toBe(400); // token covers another account
    expect((await p.page("/settings/whatsapp")).html).toContain("Not connected");
    expect((await connect(p, "1000100")).status).toBe("CONNECTED");
    const html = (await p.page("/settings/whatsapp")).html;
    expect(html).toContain("Shop 1000100");
    expect(html).not.toContain("tok-good");
    const calls = (await mock.log()).filter((h) => h.token === "tok-good-1000100");
    expect(calls.some((h) => h.method === "POST" && h.path.endsWith("/1000100/subscribed_apps"))).toBe(true);
    expect(calls.some((h) => h.path.endsWith("/2000100/register"))).toBe(true);
    expect(calls.every((h) => h.proof)).toBe(true);
    const other = await signUp("Thief Co");
    const s4 = await other.ok("POST", "whatsapp/onboarding");
    expect((await other.call("POST", "whatsapp/onboarding/finish", { state: s4.state, code: "good-1000100", wabaId: "1000100" })).status).toBe(409);
    expect((await other.call("POST", "whatsapp/onboarding/finish", { state: start.state, code: "good-1000101", wabaId: "1000101" })).status).toBe(400);
  });
  it("shows a failed step, then recovers", async () => {
    const p = await signUp("Retry Co");
    await mock.fail("/2000102/register", 1, 400, { error: { message: "Two-step PIN mismatch", code: 133005 } });
    const { state } = await p.ok("POST", "whatsapp/onboarding");
    const c = await p.ok("POST", "whatsapp/onboarding/finish", { state, code: "good-1000102", wabaId: "1000102" });
    expect(c.status).toBe("ACTION_NEEDED");
    expect(c.statusReason).toContain("PIN");
    expect((await p.ok("POST", `whatsapp/connections/${c.id}/activate`, { pin: "123456" })).status).toBe("CONNECTED");
  });
  it("erases access on disconnect and stops sending", async () => {
    const p = await signUp("Leave Co");
    const c = await connect(p, "1000103");
    await hook(inbound("1000103", "12025550111", text("hi")));
    const [t] = await until("thread", async () => { const x = await convo(p); return x.length && x; });
    await p.ok("POST", `whatsapp/connections/${c.id}/disconnect`, { deleteHistory: false });
    expect((await mock.log()).some((h) => h.method === "DELETE" && h.path.endsWith("/1000103/subscribed_apps"))).toBe(true);
    expect((await p.call("POST", `conversations/${t.id}/messages`, { type: "text", key: "after-leaving", text: "x" })).status).toBe(409);
  });
});

describe("webhooks", () => {
  it("answers Meta's check only with the right token", async () => {
    const q = (t: string) => fetch(`${APP}/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=42`);
    expect(await (await q("test-verify-token")).text()).toBe("42");
    expect((await q("wrong")).status).toBe(403);
  });
  it("refuses a bad signature", async () => {
    expect((await hook(inbound("1000100", "12025550112", text("forged")), "sha256=00")).status).toBe(401);
    expect((await fetch(`${APP}/api/v1/webhooks/meta`, { method: "POST", body: "{}" })).status).toBe(401);
  });
});

describe("a connected workspace", () => {
  let p: Person;
  const W = "1000200";
  let tpl: { id: string; name: string; status: string; components: unknown[] }[];
  beforeAll(async () => {
    p = await signUp("Inbox Co");
    await connect(p, W);
    tpl = (await p.ok("GET", "whatsapp/templates")).data;
  });
  const mapping = { "header:1": { var: "contact.first_name" }, "body:1": { var: "contact.event" }, "body:2": { text: "friend" }, "button:0:1": { text: "abc" } };

  it("shows Meta's own names, languages and statuses", async () => {
    expect(tpl.map((t) => [t.name, t.status])).toEqual([["follow_up", "APPROVED"], ["reminder", "APPROVED"], ["waiting", "PENDING"]]);
    const html = (await p.page("/templates")).html;
    expect(html).toContain("follow_up");
    expect(html).toContain("Header {{1}}, Body {{1}}, Body {{2}}, Button 1 link {{1}}");
  });
  it("submits a template as pending, then follows Meta's decision", async () => {
    const r = await p.ok("POST", "whatsapp/templates", { connectionId: await connection(), name: "new_offer", language: "en", category: "MARKETING", body: "Hello {{1}}, we have news.", examples: { "body:1": "Asha" } });
    expect(r.status).toBe("PENDING");
    const metaId = String((await mock.log()).filter((h) => h.path.endsWith(`/${W}/message_templates`) && h.method === "POST").length) && (await p.ok("GET", "whatsapp/templates")).data.find((t: { name: string }) => t.name === "new_offer").metaId;
    await hook(change(W, "message_template_status_update", { event: "REJECTED", message_template_id: Number(metaId), message_template_name: "new_offer", message_template_language: "en", reason: "INVALID_FORMAT" }));
    await until("rejection", async () => (await p.ok("GET", "whatsapp/templates")).data.some((t: { name: string; status: string; rejectedReason: string }) => t.name === "new_offer" && t.status === "REJECTED" && t.rejectedReason === "INVALID_FORMAT"));
  });
  const connection = async () => /whatsapp\/connections\/([a-z0-9]+)|"connectionId":"([a-z0-9]+)"/.exec(JSON.stringify((await p.ok("GET", "whatsapp/templates")).data))![2]!;

  it("stores one message for a repeated delivery and links the contact by number", async () => {
    const { id } = await p.ok("POST", "contacts", { name: "Known Caller", phones: "+1 202 555 0120" });
    const body = inbound(W, "12025550120", text("Do you ship to Pune?"));
    await Promise.all([hook(body), hook(body), hook(body)]);
    await hook({ ...body, extra: 1 }); // same message inside a different envelope
    const t = await until("thread", async () => (await convo(p)).find((x: { waId: string }) => x.waId === "12025550120"));
    await new Promise((r) => setTimeout(r, 500));
    const now = (await convo(p)).find((x: { id: string }) => x.id === t.id);
    expect(now).toMatchObject({ unreadCount: 1, contactId: id, lastPreview: "Do you ship to Pune?" });
    expect((await p.page(`/inbox?c=${t.id}`)).html).toContain("Do you ship to Pune?");
  });
  it("replies from its own number once, and follows delivery", async () => {
    const t = (await convo(p)).find((x: { waId: string }) => x.waId === "12025550120");
    const body = { type: "text", key: "double-click", text: "Yes, we do" };
    const [a, b] = await Promise.all([p.ok("POST", `conversations/${t.id}/messages`, body), p.ok("POST", `conversations/${t.id}/messages`, body)]);
    expect(a.id).toBe(b.id);
    await until("send", async () => (await sent(phoneOf(W))).length > 0);
    const out = (await sent(phoneOf(W))).filter((m) => m.text?.body === "Yes, we do");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ to: "12025550120", type: "text" });
    const pid = await until("provider id", async () => /wamid\.out\d+/.exec(JSON.stringify((await messages(t.id))))?.[0]);
    const receipt = (s: string, at: number) => change(W, "messages", { metadata: { phone_number_id: phoneOf(W) }, statuses: [{ id: pid, status: s, timestamp: String(at), recipient_id: "12025550120" }] });
    await hook(receipt("read", 1800000002));
    await until("read", async () => (await p.page(`/inbox?c=${t.id}`)).html.includes(">Read<"));
    await hook(receipt("delivered", 1800000001)); // late and out of order
    await new Promise((r) => setTimeout(r, 600));
    expect((await p.page(`/inbox?c=${t.id}`)).html).toContain(">Read<");
  });
  // Provider ids are internal, so the test reads them from its own database.
  const messages = async (conversationId: string) => {
    const { Client } = await import("pg");
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const r = await c.query('SELECT "providerId", status FROM "OutboundMessage" WHERE "conversationId" = $1', [conversationId]);
    await c.end();
    return r.rows;
  };
  it("needs an opt-in before a template to someone who has not written", async () => {
    const { id } = await p.ok("POST", "contacts", { name: "Cold Lead", phones: "+1 202 555 0121", event: "Food Expo" });
    const { id: c } = await p.ok("POST", "conversations", { contactId: id });
    const t = tpl.find((x) => x.name === "follow_up")!;
    expect((await p.call("POST", `conversations/${c}/messages`, { type: "text", key: "no-window", text: "hi" })).body.error.code).toBe("template_required");
    expect((await p.call("POST", `conversations/${c}/messages`, { type: "template", key: "no-optin1", templateId: t.id, mapping })).status).toBe(409);
    await p.ok("POST", `contacts/${id}/consent`, { granted: true, evidence: "Asked at the booth" });
    expect((await p.call("POST", `conversations/${c}/messages`, { type: "template", key: "missing-1", templateId: t.id, mapping: {} })).body.error.message).toContain("Body {{1}}");
    expect((await p.call("POST", `conversations/${c}/messages`, { type: "template", key: "pending-1", templateId: tpl.find((x) => x.name === "waiting")!.id, mapping: {} })).body.error.message).toContain("pending");
    await p.ok("POST", `conversations/${c}/messages`, { type: "template", key: "approved-1", templateId: t.id, mapping });
    const m = await until("template", async () => (await sent(phoneOf(W))).find((x) => x.to === "12025550121"));
    expect(m.template).toEqual({ name: "follow_up", language: { code: "en" }, components: [{ type: "header", parameters: [{ type: "text", text: "Cold" }] }, { type: "body", parameters: [{ type: "text", text: "Food Expo" }, { type: "text", text: "friend" }] }, { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "abc" }] }] });
  });
  it("retries a throttled send, shows a refusal, and never blindly repeats an unclear one", async () => {
    const t = (await convo(p)).find((x: { waId: string }) => x.waId === "12025550120");
    const say = (s: string) => p.ok("POST", `conversations/${t.id}/messages`, { type: "text", key: `key-${s}-123`, text: s });
    await mock.fail(`/${phoneOf(W)}/messages`, 1, 429, { error: { message: "Rate limit hit", code: 130429 } });
    await say("throttled");
    await until("retry", async () => (await sent(phoneOf(W))).filter((m) => m.text?.body === "throttled").length === 2);
    await mock.fail(`/${phoneOf(W)}/messages`, 1, 400, { error: { message: "Recipient is not on WhatsApp", code: 131026 } });
    await say("refused");
    await status(p, "refused", "Recipient is not on WhatsApp");
    await mock.fail(`/${phoneOf(W)}/messages`, 1, 0);
    const { id } = await say("unclear");
    await status(p, "unclear", "Uncertain");
    expect((await sent(phoneOf(W))).filter((m) => m.text?.body === "unclear")).toHaveLength(1);
    expect((await p.call("POST", `messages/${id}/retry`, {})).status).toBeGreaterThanOrEqual(400);
    await p.ok("POST", `messages/${id}/retry`, { confirm: true });
    await until("second send", async () => (await sent(phoneOf(W))).filter((m) => m.text?.body === "unclear").length === 2);
  });
  it("fetches media with the right number and stores it", async () => {
    const mid = await mock.media(phoneOf(W), await cardImage(["Mei Tanaka", "Buyer", "mei@tanaka.com"]), "image/png");
    const foreign = await mock.media("2999999", Buffer.from("x"), "image/png");
    await hook(inbound(W, "12025550122", { type: "image", image: { id: mid, mime_type: "image/png", caption: "my card" } }));
    await hook(inbound(W, "12025550123", { type: "image", image: { id: foreign, mime_type: "image/png" } }));
    const t = await until("thread", async () => (await convo(p)).find((x: { waId: string }) => x.waId === "12025550122"));
    const href = await until("image", async () => /\/api\/v1\/attachments\/[a-z0-9]+/.exec((await p.page(`/inbox?c=${t.id}`)).html)?.[0]);
    expect((await p.raw("GET", href)).headers.get("content-type")).toBe("image/png");
    const other = await signUp("Peek Co");
    expect((await other.raw("GET", href)).status).toBe(404);
    expect((await other.call("PATCH", `conversations/${t.id}`, { read: true })).status).toBe(404);
    const u = await until("thread", async () => (await convo(p)).find((x: { waId: string }) => x.waId === "12025550123"));
    await until("failure shown", async () => (await p.page(`/inbox?c=${u.id}`)).html.includes("could not be downloaded"));
  });
  it("assigns, labels, notes, resolves and reopens", async () => {
    const t = (await convo(p)).find((x: { waId: string }) => x.waId === "12025550122");
    const me = (await p.ok("GET", "me")).user.id;
    await p.ok("PATCH", `conversations/${t.id}`, { assigneeId: me, labels: ["quote"], resolved: true, read: true });
    await p.ok("POST", `conversations/${t.id}/notes`, { body: "Private remark" });
    expect((await convo(p, "resolved")).map((x: { id: string }) => x.id)).toEqual([t.id]);
    expect((await p.page(`/inbox?c=${t.id}`)).html).toContain("Private remark");
    await hook(inbound(W, "12025550122", text("One more thing")));
    await until("reopened", async () => (await convo(p, "mine")).some((x: { id: string; resolvedAt: null }) => x.id === t.id && !x.resolvedAt));
    expect(JSON.stringify(await sent(phoneOf(W)))).not.toContain("Private remark");
  });
  it("honours STOP and START", async () => {
    const t = (await convo(p)).find((x: { waId: string }) => x.waId === "12025550120");
    await hook(inbound(W, "12025550120", text("STOP")));
    await until("opt-out", async () => (await p.page("/templates?tab=optouts")).html.includes("+12025550120"));
    const send = (key: string) => p.call("POST", `conversations/${t.id}/messages`, { type: "template", key, templateId: tpl.find((x) => x.name === "follow_up")!.id, mapping: { ...mapping, "body:1": { text: "x" } } });
    expect((await send("stopped-1")).status).toBe(409);
    await hook(inbound(W, "12025550120", text("start")));
    await until("opt-in", async () => !(await p.page("/templates?tab=optouts")).html.includes("+12025550120"));
    expect((await send("started-1")).status).toBe(200);
  });
  it("sends one automatic message after a saved card, and only with permission", async () => {
    const phones = await p.page("/templates?tab=automations");
    expect(phones.status).toBe(200);
    const { Client } = await import("pg");
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const assetId = (await c.query('SELECT id FROM "WhatsAppAsset" WHERE "phoneNumberId" = $1', [phoneOf(W)])).rows[0].id;
    await c.end();
    const { id } = await p.ok("POST", "whatsapp/automations", { name: "Thanks", templateId: tpl.find((x) => x.name === "follow_up")!.id, assetId, recipient: "CONTACT", mapping: { ...mapping, "body:1": { text: "the fair" } } });
    await p.ok("PATCH", `whatsapp/automations/${id}`, { enabled: true });
    const save = async (name: string, phone: string, optIn: boolean) => {
      const f = new FormData();
      f.set("front", new File([new Uint8Array(await cardImage([name, phone]))], "c.png"));
      const s = await p.ok("POST", "scans", f);
      await until("read", async () => (await p.ok("GET", `scans/${s.id}`)).status === "NEEDS_REVIEW", 25_000);
      return (await p.ok("POST", `scans/${s.id}/save`, { name, phones: [phone], whatsappOptIn: optIn })).contactId;
    };
    await save("Yes Person", "+1 202 555 0131", true);
    const no = await save("No Person", "+1 202 555 0132", false);
    await until("automation", async () => (await sent(phoneOf(W))).some((m) => m.to === "12025550131"));
    await until("reason", async () => (await p.page(`/contacts/${no}`)).html.includes("did not send"));
    expect((await sent(phoneOf(W))).filter((m) => m.to === "12025550132")).toHaveLength(0);
    await p.ok("PATCH", `whatsapp/automations/${id}`, { enabled: false });
  }, 60_000);
  it("shows a restriction and a removal made at Meta", async () => {
    const q = await signUp("Limits Co");
    await connect(q, "1000201");
    await hook(change("1000201", "account_update", { event: "ACCOUNT_RESTRICTION", restriction_info: [{ restriction_type: "RESTRICTED_BIZ_INITIATED_MESSAGING" }] }));
    await until("restricted", async () => (await q.page("/settings/whatsapp")).html.includes("restricted biz initiated messaging"));
    await hook(change("9", "account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: "1000201" } }));
    await until("removed", async () => (await q.page("/inbox")).html.includes("WhatsApp is not connected"));
  });
});

describe("the assistant for teammates", () => {
  it("links a phone, then turns a photo, a note and a reminder into records", async () => {
    const W = "1000300";
    const me = "12025550140";
    const p = await signUp("Assistant Co");
    await connect(p, W);
    const said = async (part: string) => until(`reply "${part}"`, async () => (await sent(phoneOf(W))).find((m) => m.to === me && JSON.stringify(m).includes(part)), 25_000);
    await hook(inbound(W, me, text("LINK 000000")));
    await said("not valid");
    const { code } = await p.ok("POST", "whatsapp/link");
    await hook(inbound(W, me, text(`link ${code}`)));
    await said("is linked");
    expect(await convo(p)).toEqual([]); // teammates stay out of the shared inbox
    const mid = await mock.media(phoneOf(W), await cardImage(["Arjun Mehta", "Owner", "Mehta Spices Ltd", "+44 20 7946 0106", "arjun@mehta.com"]), "image/png");
    await hook(inbound(W, me, { type: "image", image: { id: mid, mime_type: "image/png", caption: "Met at Food Expo #spices" } }));
    const ask = await said("Save contact");
    expect(JSON.stringify(ask)).toContain("Arjun Mehta");
    expect((await p.ok("GET", "contacts")).pagination.total).toBe(0);
    const button = ask.interactive.action.buttons[0].reply;
    await hook(inbound(W, me, { type: "interactive", interactive: { type: "button_reply", button_reply: button } }));
    await said("Saved Arjun Mehta");
    await hook(inbound(W, me, text("note wants a trial order")));
    await until("note", async () => (await p.ok("GET", "contacts?q=trial")).pagination.total === 1);
    await hook(inbound(W, me, text("remind me to call Arjun tomorrow at 4 pm")));
    await until("task", async () => (await p.ok("GET", "tasks")).data.some((t: { title: string; contactId: string }) => /call Arjun/i.test(t.title) && t.contactId));
    await hook(inbound(W, me, text("find spices")));
    await said("Found one");
  }, 90_000);
  it("asks for the back when both sides are wanted, tags the event, and skips a photo sent twice", async () => {
    const W = "1000301";
    const me = "12025550141";
    const p = await signUp("Both Sides Co");
    await connect(p, W);
    await p.ok("PATCH", "me/preferences", { bothSides: true, event: { name: "India Expo", until: null } });
    const said = async (part: string) => until(`reply "${part}"`, async () => (await sent(phoneOf(W))).find((m) => m.to === me && JSON.stringify(m).includes(part)), 25_000);
    const press = (ask: any, i = 0) => hook(inbound(W, me, { type: "interactive", interactive: { type: "button_reply", button_reply: ask.interactive.action.buttons[i].reply } })); // eslint-disable-line @typescript-eslint/no-explicit-any
    const photo = async (lines: string[]) => hook(inbound(W, me, { type: "image", image: { id: await mock.media(phoneOf(W), await cardImage(lines), "image/png"), mime_type: "image/png" } }));
    const { code } = await p.ok("POST", "whatsapp/link");
    await hook(inbound(W, me, text(`link ${code}`)));
    await said("is linked");
    const front = ["Nisha Verma", "Verma Tools Ltd", "nisha@example.com"];
    await photo(front);
    const back = await said("photo of the back");
    await press(back);
    const ask = await said("Save contact");
    expect(JSON.stringify(ask)).toContain("Nisha Verma");
    await photo(front);
    const same = await said("already sent me this photo");
    expect((await p.ok("GET", "scans")).pagination.total).toBe(1);
    await press(ask);
    await said("Saved Nisha Verma");
    const [c] = (await p.ok("GET", "contacts")).data;
    expect((await p.ok("GET", `contacts/${c.id}`)).event).toBe("India Expo");
    await press(same);
    await until("a second scan", async () => (await p.ok("GET", "scans")).pagination.total === 2);
  }, 90_000);
});
