import { describe, expect, it } from "vitest";
import { sniff } from "@/lib/filetype";
import { combine, type Line, parseCard } from "@/lib/card-parse";
import { brokenMobile, mobileOf, normalizeEmail, normalizePhone, normalizeTag, normalizeWebsite, splitNumbers } from "@/lib/normalize";
import { vcard } from "@/lib/vcard";

const lines = (side: Line["side"], ...t: [string, number?, number?][]): Line[] => t.map(([text, height = 30, confidence = 0.95]) => ({ text, height, confidence, side }));
describe("reading a card", () => {
  const front = parseCard(lines("front", ["Example Foods Pvt Ltd", 34], ["Priya Sharma", 50], ["Head of Partnerships"], ["+91 98765 43210"], ["priya@examplefoods.example"], ["www.examplefoods.example"], ["12 MG Road, Pune 411001, India"]));
  it("finds each field", () => {
    expect(front.fields.name?.value).toBe("Priya Sharma");
    expect(front.fields.company?.value).toBe("Example Foods Pvt Ltd");
    expect(front.fields.title?.value).toBe("Head of Partnerships");
    expect(front.fields.website?.value).toContain("examplefoods.example");
    expect(front.phones[0]?.value.replace(/\D/g, "")).toBe("919876543210");
    expect(front.emails[0]?.value).toBe("priya@examplefoods.example");
  });
  it("adds the back without losing the front", () => {
    const both = combine(front, parseCard(lines("back", ["Mumbai office"], ["+91 22 5555 0100"])));
    expect(both.fields.name?.value).toBe("Priya Sharma");
    expect(both.phones).toHaveLength(2);
    expect(both.phones[1]!.side).toBe("back");
  });
  it("says so when there is nothing to read", () => {
    const e = parseCard([]);
    expect(e.fields.name).toBeUndefined();
  });
});
describe("putting each detail in its own field", () => {
  const show = (...t: [string, number?, number?][]) => {
    const e = parseCard(lines("front", ...t));
    return { ...Object.fromEntries(Object.entries(e.fields).map(([k, f]) => [k, f!.value])), phones: e.phones.map((p) => p.value), emails: e.emails.map((p) => p.value), nameSure: (e.fields.name?.confidence ?? 0) >= 0.75 };
  };
  it("reads an Indian card with an address over several lines", () => {
    expect(show(["AITIGER", 60], ["Artificial Intelligence for Business", 18], ["Sohan Singh", 44], ["Founder & CEO", 24], ["Mob: +91 98765 43210"], ["Tel: 022 4012 3456"], ["E: sohan@aitiger.example"], ["W: www.aitiger.example"], ["Office No. 12, Shree Plaza,"], ["Andheri East,"], ["Mumbai - 400069,"], ["Maharashtra, India"])).toEqual({
      name: "Sohan Singh", title: "Founder & CEO", company: "AITIGER", website: "www.aitiger.example", phones: ["+91 98765 43210", "022 4012 3456"], emails: ["sohan@aitiger.example"],
      address: "Office No. 12, Shree Plaza, Andheri East, Mumbai - 400069, Maharashtra, India", city: "Mumbai", region: "Maharashtra", country: "India", nameSure: true,
    });
  });
  it("is not misled by a title word in a company name, a tax number, a fax or a slogan", () => {
    expect(show(["Raj Marketing Pvt. Ltd.", 40], ["Quality You Can Trust", 34], ["MUKESH KUMAR", 30], ["Sales Manager", 20], ["98200 11223 / 98200 11224"], ["Fax: 011-2345 6789"], ["GSTIN: 27AAPFU0939F1ZV 9820011229"], ["rajmarketing@gmail.com"], ["Plot 7, Phase II, Okhla Industrial Area, New Delhi 110020"])).toMatchObject({ name: "MUKESH KUMAR", title: "Sales Manager", company: "Raj Marketing Pvt. Ltd.", phones: ["98200 11223", "98200 11224"], city: "New Delhi", nameSure: true });
  });
  it("splits a name and a designation on one line, and two numbers side by side", () => {
    expect(show(["Priya Sharma, Director"], ["Sunrise Traders"], ["9876543210 9876543211"], ["12 Station Road, Sangli 416416"])).toMatchObject({ name: "Priya Sharma", title: "Director", company: "Sunrise Traders", phones: ["9876543210", "9876543211"], city: "Sangli" });
    expect(show(["Dr. Anil Mehta, MBBS, MD"], ["Consultant Physician"], ["Mehta Clinic"], ["+91-9812345678"])).toMatchObject({ name: "Dr. Anil Mehta", title: "Consultant Physician", company: "Mehta Clinic", nameSure: true });
  });
  it("leaves the name in doubt when several lines could be it", () => {
    expect(show(["Ravi Kumar", 30], ["Suresh Patil", 30], ["9876543210"]).nameSure).toBe(false);
  });
});
describe("tidying values", () => {
  it("reads numbers with and without a country code", () => {
    expect(normalizePhone("098765 43210", "IN")).toEqual({ value: "+919876543210", valid: true });
    expect(normalizePhone("+44 20 7946 0101", "IN")?.value).toBe("+442079460101");
    expect(normalizePhone("ext", "IN")).toBeNull();
  });
  it("handles emails, tags and links", () => {
    expect(normalizeEmail(" A@Example.COM ")).toBe("a@example.com");
    expect(normalizeEmail("nope")).toBeNull();
    expect(normalizeTag("#Expo 2026!")).toBe("expo-2026");
    expect(normalizeWebsite("example.com")).toBe("https://example.com");
    expect(normalizeWebsite("javascript:alert(1)")).toBeNull();
  });
});
it("writes a valid vCard", () => {
  const v = vcard({ name: "Priya Sharma", company: "Foods; Ltd, Pune", phones: ["+919876543210"], emails: [], note: "a\nb" });
  expect(v).toContain("N:Sharma;Priya;;;");
  expect(v).toContain("ORG:Foods\\; Ltd\\, Pune");
  expect(v).toContain("NOTE:a\\nb");
  expect(vcard({ name: "शर्मा ".repeat(30), phones: [], emails: [] }).split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
});
it("trusts file contents, not names", () => {
  expect(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))?.mime).toBe("image/png");
  expect(sniff(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
  expect(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
});

it("keeps one Indian mobile number apart from all other numbers", () => {
  for (const v of ["9820011111", "98200 11111", "+91 98200-11111", "+919820011111", "09820011111", "0091 98200 11111", "91 9820011111"]) expect(mobileOf(v), v).toBe("+919820011111");
  for (const v of ["080 2222 1111", "022 2345 6789", "+91 80 4123 4567", "+44 20 7946 0101", "1800 123 4567", "98200 1111", "982001111122", ""]) expect(mobileOf(v), v).toBeNull();
  expect(splitNumbers(["022 2345 6789", "98200 11111", "98200 22222"])).toEqual({ mobile: "+919820011111", phones: ["022 2345 6789", "98200 22222"] });
  expect(splitNumbers(["+1 202 555 0120"])).toEqual({ mobile: null, phones: ["+1 202 555 0120"] });
  expect(["98200 1111", "+91 98200 111", "+91 98200 111112"].every(brokenMobile)).toBe(true);
  expect(["98200 11111", "2345 6789", "022 2345 6789"].some(brokenMobile)).toBe(false);
});
it("asks to check a mobile number with a missing digit", () => {
  const line = (text: string) => ({ text, confidence: 0.98, side: "front" as const });
  const e = parseCard(["Priya Sharma", "+91 98200 1111", "priya@example.com"].map(line));
  expect(e.phones[0]!.confidence).toBeLessThan(0.75);
  expect(e.issues).toEqual(["No Indian mobile number was found.", 'Check this one: "+91 98200 1111".']);
});

it("is not put off by a trade mark sign beside a company that the email address confirms", () => {
  const e = parseCard(lines("front", ["Asha Rao", 50], ["TIGERWORKS®", 34, 0.6], ["Director"], ["98200 11111"], ["asha@tigerworks.example"]));
  expect(e.fields.company?.value).toBe("TIGERWORKS");
  expect(e.issues).toEqual([]);
  expect(parseCard(lines("front", ["Asha Rao", 50], ["TIGERW0RKS Pvt Ltd", 34, 0.6], ["asha@tigerworks.example"])).issues.join()).toContain("Company is uncertain");
});
