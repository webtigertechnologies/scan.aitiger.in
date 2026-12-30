import { describe, expect, it } from "vitest";
import { checkGstin, cleanHost, EMPTY, fullCard, isGoogleReviewUrl, isLocalHost, slugOf, socialUrl, upiLink, upiOk, visible } from "@/lib/card";

describe("GST number", () => {
  it("accepts a well-formed number and names its state", () => expect(checkGstin("27aapfu0939f1zv")).toEqual({ ok: true, state: "Maharashtra" }));
  it.each([["27AAPFU0939F1ZW", /last character/], ["27AAPFU0939F1Z", /15 characters/], ["00AAPFU0939F1ZV", /No state/], ["2AAAPFU0939F1ZV", /not how/]])("refuses %s", (v, why) => {
    const r = checkGstin(v);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.why).toMatch(why);
  });
});
describe("links", () => {
  it.each([["@sohan.s", "https://www.instagram.com/sohan.s"], ["instagram.com/sohan", "https://instagram.com/sohan"], ["https://www.instagram.com/x/", "https://www.instagram.com/x/"], ["", ""], ["https://evil.example/instagram.com", null], ["https://instagram.com.evil.example/x", null], ["javascript:alert(1)", null]])("reads the Instagram entry %s", (v, out) => expect(socialUrl("instagram", v)).toBe(out));
  it("knows Google review links", () => {
    for (const ok of ["https://g.page/r/abc/review", "https://search.google.com/local/writereview?placeid=x", "https://maps.app.goo.gl/x", "https://www.google.co.in/maps/place/x"]) expect(isGoogleReviewUrl(ok), ok).toBe(true);
    for (const no of ["https://google.com.evil.example/", "https://example.com/review", "x"]) expect(isGoogleReviewUrl(no), no).toBe(false);
  });
  it("makes a UPI link", () => {
    expect(upiOk("sohan.s@okhdfcbank")).toBe(true);
    expect(upiOk("sohan@bank&am=1")).toBe(false);
    expect(upiLink("a@bank", "A & B")).toBe("upi://pay?pa=a@bank&pn=A%20%26%20B&cu=INR");
  });
});
describe("addresses", () => {
  it.each([["Sohan Singh", "sohan-singh"], ["Zoë  O'Neil", "zoe-o-neil"], ["Al", "al-card"], ["सोहन", "my-card"]])("turns %s into %s", (n, s) => expect(slugOf(n)).toBe(s));
  it.each([["https://Card.Example.com/x", "card.example.com"], ["example.com.", "example.com"], ["localhost", null], ["10.0.0.1", null], ["a b.com", null], ["-x.com", null]])("reads the domain %s", (v, h) => expect(cleanHost(v)).toBe(h));
  it("knows private names", () => expect(["localhost", "10.0.0.1", "app.local", "crm.example.com"].map(isLocalHost)).toEqual([true, true, true, false]));
});
describe("stored cards", () => {
  it("fills in what an older card lacks", () => expect(fullCard({ name: "A", products: [{ name: "P" }] })).toMatchObject({ name: "A", pay: EMPTY.pay, products: [{ name: "P", price: "" }] }));
  it("keeps hidden parts from visitors", () => {
    const v = visible({ ...EMPTY, media: "photo", photoId: "p", videoId: "v", gst: { number: "27AAPFU0939F1ZV", show: false } });
    expect([v.photoId, v.videoId, v.gst.number]).toEqual(["p", "", ""]);
  });
});
