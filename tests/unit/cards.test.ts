import { describe, expect, it } from "vitest";
import { sniff } from "@/lib/filetype";
import { combine, type Line, parseCard } from "@/lib/card-parse";
import { normalizeEmail, normalizePhone, normalizeTag, normalizeWebsite } from "@/lib/normalize";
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
