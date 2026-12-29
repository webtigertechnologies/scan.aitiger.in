import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt, hashToken, verifyMetaSignature } from "@/server/crypto";
import { guessMapping, safeCell } from "@/server/services/csv";
import { checkUrl, isPublicAddress } from "@/server/services/webhooks-out";

describe("stored secrets", () => {
  it("open only for their owner", () => {
    const v = encrypt("token", "wa-token:org1:1");
    expect(v).not.toContain("token");
    expect(decrypt(v, "wa-token:org1:1")).toBe("token");
    expect(() => decrypt(v, "wa-token:org2:1")).toThrow();
    expect(() => decrypt(v.slice(0, -2) + "xx", "wa-token:org1:1")).toThrow();
  });
  it("never repeat", () => expect(encrypt("a", "x")).not.toBe(encrypt("a", "x")));
  it("hashes are keyed", () => expect(hashToken("a")).toBe(createHmac("sha256", process.env.SESSION_SECRET!).update("a").digest("hex")));
});
it("checks Meta's signature over the exact bytes", () => {
  const raw = Buffer.from('{"a":1}');
  const good = `sha256=${createHmac("sha256", "s").update(raw).digest("hex")}`;
  expect(verifyMetaSignature(raw, good, "s")).toBe(true);
  expect(verifyMetaSignature(Buffer.from('{"a": 1}'), good, "s")).toBe(false);
  expect(verifyMetaSignature(raw, good, "other")).toBe(false);
  expect(verifyMetaSignature(raw, null, "s")).toBe(false);
  expect(verifyMetaSignature(raw, "sha256=", "s")).toBe(false);
});
describe("webhook addresses", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fc00::1", "fe80::1", "::ffff:10.0.0.1", "224.0.0.1"])("%s is private", (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(["8.8.8.8", "2606:4700::1111"])("%s is public", (ip) => expect(isPublicAddress(ip)).toBe(true));
  it.each(["http://example.com", "https://localhost/x", "https://127.0.0.1/", "https://user:pw@example.com", "ftp://example.com", "nope"])("refuses %s", (u) => expect(() => checkUrl(u)).toThrow());
});
it("keeps spreadsheet cells from running as formulas", () => {
  expect(safeCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
  expect(safeCell("@SUM(1)")).toBe("'@SUM(1)");
  expect(safeCell("+91 98765 43210")).toBe("+91 98765 43210");
});
it("matches CSV headers to fields", () => expect(guessMapping(["Full Name", "Company Name", "Mobile", "E-mail", "Remarks"])).toEqual({ name: 0, company: 1, phones: 2, emails: 3, note: 4 }));
