import { request } from "node:http";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { CardData } from "@/lib/card";
import { APP, mock, Person, signUp } from "../support/client";

type Mine = { slug: string; published: boolean; card: CardData; domain: { host: string; verified: boolean; problem: string | null } | null };
const mine = (p: Person) => p.ok("GET", "profile") as Promise<Mine>;
const edit = async (p: Person, change: (c: CardData) => void, slug?: string) => {
  const m = await mine(p);
  change(m.card);
  return p.call("PUT", "profile", { slug: slug ?? m.slug, card: m.card });
};
const picture = () => sharp({ create: { width: 900, height: 600, channels: 3, background: "#a33" } }).withExif({ IFD0: { Copyright: "secret place" } }).jpeg().toBuffer();
const upload = async (p: Person, use: string, data: Buffer, name = "a.jpg") => {
  const f = new FormData();
  f.set("file", new File([new Uint8Array(data)], name));
  f.set("use", use);
  return p.call("POST", "profile/media", f);
};
/** `fetch` does not let a test choose the Host header. */
const visit = (host: string, path = "/", method = "GET", body?: object, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; html: string; headers: Record<string, string | string[] | undefined> }>((ok, no) => {
    const r = request(`${APP}${path}`, { method, headers: { host, ...(body ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let html = "";
      res.on("data", (d) => (html += d)).on("end", () => ok({ status: res.statusCode!, html: html.replace(/<!-- -->/g, ""), headers: res.headers }));
    });
    r.on("error", no).end(body && JSON.stringify(body));
  });

describe("my profile", () => {
  it("gives every person a private card and address of their own, whatever their role", async () => {
    const owner = await signUp("Card Co");
    const mail = new Person().email;
    const { link } = await owner.ok("POST", "team/invitations", { email: mail, role: "VIEWER" });
    const viewer = new Person("Test Person", mail);
    await viewer.ok("POST", "auth/signup", { name: "Test Person", email: mail, password: "a-long-password", timezone: "UTC", inviteToken: new URL(link).searchParams.get("token") });
    const [a, b] = [await mine(owner), await mine(viewer)];
    expect(a).toMatchObject({ published: false, card: { name: "Test Person", business: { name: "Card Co" } } });
    expect(a.slug).toMatch(/^test-person/);
    expect(b.slug).not.toBe(a.slug);
    expect((await edit(viewer, (c) => { c.title = "Viewer's title"; })).status).toBe(200);
    expect((await mine(owner)).card.title).toBe("");
    for (const p of [owner, viewer]) expect((await p.page("/profile")).html).toContain("Live preview");
    expect((await new Person().page(`/p/${b.slug}`)).status).toBe(404);
    expect((await edit(viewer, () => {}, a.slug)).status).toBe(409);
  });
  it("shows every section once published, and hides it all again", async () => {
    const p = await signUp("Sections Co");
    const photo = (await upload(p, "photo", await picture())).body.id;
    const r = await edit(p, (c) => {
      c.name = "Asha Rao"; c.title = "Founder"; c.city = "Pune"; c.photoId = photo; c.phone = "+91 98765 43210"; c.whatsapp = "919876543210";
      c.business.address = "12 MG Road"; c.socials.instagram = "@asha"; c.buttons = [{ label: "Book a call", url: "example.com/book" }];
      c.products = [{ name: "Site plan", detail: "Two weeks", price: "₹4,999", url: "", imageId: "" }];
      c.gst.number = "27aapfu0939f1zv"; c.pay.upi = "asha@okbank"; c.pay.account = "123456789"; c.pay.ifsc = "hdfc0001234"; c.reviews.url = "https://g.page/r/x/review";
    });
    expect(r.body.card).toMatchObject({ buttons: [{ url: "https://example.com/book" }], socials: { instagram: "https://www.instagram.com/asha" }, gst: { number: "27AAPFU0939F1ZV" }, pay: { ifsc: "HDFC0001234" } });
    await p.ok("POST", "profile/publish", { published: true });
    const { slug } = await mine(p);
    const anon = new Person();
    const { html } = await anon.page(`/p/${slug}`);
    for (const t of ["Asha Rao", "Founder", "Pune", "12 MG Road", "Book a call", "Site plan", "₹4,999", "27AAPFU0939F1ZV", "Maharashtra", "asha@okbank", "HDFC0001234", "review on Google", "Mobile number", "https://wa.me/919876543210"]) expect(html, t).toContain(t);
    const img = await anon.raw("GET", `/api/v1/public/profiles/${slug}/media/${photo}`);
    const bytes = Buffer.from(await img.arrayBuffer());
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 500, height: 500, format: "webp" });
    expect(bytes.includes("secret place")).toBe(false);
    expect(await anon.ok("GET", `public/profiles/${slug}/vcard`)).toContain("ORG:Sections Co");
    await p.ok("POST", "profile/publish", { published: false });
    expect((await anon.page(`/p/${slug}`)).status).toBe(404);
    expect((await anon.call("GET", `public/profiles/${slug}/media/${photo}`)).status).toBe(404);
    expect((await anon.call("GET", `public/profiles/${slug}/vcard`)).status).toBe(404);
  });
  it("says which field is wrong", async () => {
    const p = await signUp();
    const field = async (f: (c: CardData) => void) => { const r = await edit(p, f); return [r.status, r.body.error?.details?.[0]?.field]; };
    expect(await field((c) => { c.name = ""; })).toEqual([422, "card.name"]);
    expect(await field((c) => { c.gst.number = "27AAPFU0939F1ZX"; })).toEqual([422, "card.gst.number"]);
    expect(await field((c) => { c.buttons = [{ label: "x", url: "javascript:alert(1)" }]; })).toEqual([422, "card.buttons.0.url"]);
    expect(await field((c) => { c.socials.facebook = "https://evil.example/"; })).toEqual([422, "card.socials.facebook"]);
    expect(await field((c) => { c.reviews.url = "https://evil.example/"; })).toEqual([422, "card.reviews.url"]);
    expect(await field((c) => { c.pay.upi = "no"; })).toEqual([422, "card.pay.upi"]);
  });
  it("serves only the files the card shows", async () => {
    const [a, b] = [await signUp("Files A"), await signUp("Files B")];
    const id = (await upload(a, "photo", await picture())).body.id;
    expect((await edit(b, (c) => { c.photoId = id; })).status).toBe(400);
    await a.ok("POST", "profile/publish", { published: true });
    const { slug } = await mine(a);
    expect((await new Person().call("GET", `public/profiles/${slug}/media/${id}`)).status).toBe(404);
    expect((await upload(a, "photo", Buffer.from("not a picture at all"))).status).toBe(400);
    expect((await upload(a, "video", await picture())).status).toBe(400);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(500, 1)]);
    const vid = (await upload(a, "video", mp4, "me.mp4")).body.id;
    await edit(a, (c) => { c.media = "video"; c.videoId = vid; });
    const part = await new Person().raw("GET", `/api/v1/public/profiles/${slug}/media/${vid}`, undefined, { range: "bytes=0-99" });
    expect([part.status, part.headers.get("content-range"), (await part.arrayBuffer()).byteLength]).toEqual([206, `bytes 0-99/${mp4.length}`, 100]);
  });
});

describe("inquiries", () => {
  it("become a contact of the card's owner, and a note the second time", async () => {
    const p = await signUp("Inquiry Co");
    await p.ok("POST", "profile/publish", { published: true });
    const { slug } = await mine(p);
    const to = `public/profiles/${slug}/inquiry`;
    const anon = new Person();
    await anon.ok("POST", to, { name: "Ravi Kumar", phone: "98765 43211", message: "Need a quote" });
    const one = (await p.ok("GET", "contacts")).data;
    expect(one).toMatchObject([{ name: "Ravi Kumar", source: "digital_card" }]);
    expect((await p.page(`/contacts/${one[0].id}`)).html).toContain("Need a quote");
    expect((await p.page("/")).html).toContain("New inquiry from Ravi Kumar");
    await anon.ok("POST", to, { name: "Someone Else", phone: "+919876543211", message: "Again" });
    const two = (await p.ok("GET", "contacts")).data;
    expect(two).toHaveLength(1);
    expect(two[0].name).toBe("Ravi Kumar");
    await anon.ok("POST", to, { name: "Robot", phone: "9876543219", leave_empty: "x" });
    expect((await p.ok("GET", "contacts")).data).toHaveLength(1);
    expect((await anon.call("POST", to, { name: "X", phone: "12345" })).status).toBe(400);
    expect((await anon.raw("POST", `/api/v1/${to}`, { name: "X", phone: "9876543212" }, { origin: "https://evil.example" })).status).toBe(403);
    await edit(p, (c) => { c.inquiry.on = false; });
    expect((await anon.call("POST", to, { name: "X", phone: "9876543212" })).status).toBe(404);
  });
});

describe("own domain", () => {
  let a: Person, b: Person;
  const host = `card.t${Date.now()}.com`;
  const token = async (p: Person) => /_card-verify[^<]*<\/td><td><div class="row"><span class="mono">([\w-]+)</.exec((await p.page("/profile")).html)?.[1] ?? /"token":"([\w-]+)"/.exec((await p.page("/profile")).html.replace(/\\"/g, '"'))![1]!;
  beforeAll(async () => {
    [a, b] = [await signUp("Domain A"), await signUp("Domain B")];
    for (const p of [a, b]) await p.ok("POST", "profile/publish", { published: true });
    await edit(a, (c) => { c.name = "Owner A"; });
    await edit(b, (c) => { c.name = "Owner B"; });
  });
  it("opens the card only after the DNS record proves ownership", async () => {
    expect((await a.call("PUT", "profile/domain", { host: "localhost" })).status).toBe(400);
    for (const p of [a, b]) await p.ok("PUT", "profile/domain", { host: `https://${host.toUpperCase()}/` });
    await a.ok("POST", "profile/domain/check");
    expect((await mine(a)).domain).toMatchObject({ host, verified: false, problem: expect.stringContaining("TXT record was not found") });
    expect((await visit(host)).status).toBe(404);
    expect((await a.call("GET", `public/domains/check?domain=${host}`)).status).toBe(404);
    await mock.dns(`_card-verify.${host}`, [await token(a)]);
    await a.ok("POST", "profile/domain/check");
    expect((await mine(a)).domain).toMatchObject({ verified: true });
    expect((await a.call("GET", `public/domains/check?domain=${host}`)).status).toBe(200);
    const r = await visit(host);
    expect(r.status).toBe(200);
    expect(r.html).toContain("Owner A");
    expect((await visit(host, "/signin")).headers.location).toBe(`http://${host}/`);
    expect((await visit("unknown.example.com")).status).toBe(404);
  });
  it("takes inquiries from that domain", async () => {
    const { slug } = await mine(a);
    const send = (origin: string) => visit(host, `/api/v1/public/profiles/${slug}/inquiry`, "POST", { name: "Via Domain", phone: "9876543213" }, { origin });
    expect((await send("https://evil.example")).status).toBe(403);
    expect((await send(`https://${host}`)).status).toBe(200);
  });
  it("follows the domain's DNS when two people claim it", async () => {
    const [ta, tb] = [await token(a), await token(b)];
    await mock.dns(`_card-verify.${host}`, [ta, tb]);
    await b.ok("POST", "profile/domain/check");
    expect((await mine(b)).domain).toMatchObject({ verified: false, problem: expect.stringContaining("another card") });
    await mock.dns(`_card-verify.${host}`, [tb]);
    await b.ok("POST", "profile/domain/check");
    expect((await visit(host)).html).toContain("Owner B");
    expect((await mine(a)).domain).toMatchObject({ verified: false });
    await b.ok("DELETE", "profile/domain");
    expect((await visit(host)).status).toBe(404);
  });
});
