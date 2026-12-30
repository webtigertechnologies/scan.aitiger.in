import { type CountryCode, parsePhoneNumberFromString } from "libphonenumber-js/max";

/** E.164 when the number is valid. Otherwise bare digits, so it can still be matched and corrected. */
export function normalizePhone(raw: string, country: string): { value: string; valid: boolean } | null {
  const cleaned = raw.replace(/(ext|x)\.?\s*\d+$/i, "").trim();
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < 5) return null;
  const p = parsePhoneNumberFromString(cleaned, country as CountryCode);
  if (p?.isValid()) return { value: p.number, valid: true };
  // People often write the country code without a plus.
  const plus = parsePhoneNumberFromString(`+${digits}`);
  if (plus?.isValid() && digits.length > 10) return { value: plus.number, valid: true };
  return { value: digits, valid: false };
}

/**
 * An Indian mobile number as +91 and ten digits, without spaces, or null. A
 * landline is not one, although "080 2222 1111" also has ten digits.
 */
export function mobileOf(raw: string, country = "IN"): string | null {
  const n = normalizePhone(raw, country);
  if (!n?.valid || !/^\+91[6-9]\d{9}$/.test(n.value)) return null;
  return parsePhoneNumberFromString(n.value)?.getType() === "FIXED_LINE" ? null : n.value;
}
/** Sorts numbers into the one mobile number and all others. The first mobile number wins. */
export function splitNumbers(all: string[], country = "IN"): { mobile: string | null; phones: string[] } {
  const at = all.findIndex((v) => mobileOf(v, country));
  return { mobile: at < 0 ? null : mobileOf(all[at]!, country), phones: all.filter((_, i) => i !== at) };
}
/** Digits that were meant as a mobile number, but one is missing or too many. */
export function brokenMobile(raw: string) {
  if (normalizePhone(raw, "IN")?.valid) return false;
  const d = raw.replace(/\D/g, "");
  return /^\s*\+?91[\s-]*[6-9]/.test(raw) || (/^0?[6-9]/.test(d) && [9, 11].includes(d.replace(/^0/, "").length));
}

export function normalizeEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(e) ? e : null;
}

export const normalizeTag = (raw: string) => raw.trim().replace(/^#+/, "").toLowerCase().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 40);
/** The #tags inside a note. A bare number, as in "order #42", is not one. */
export const hashtags = (text: string) => [...text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu)].map((m) => m[1]!).filter((t) => /\p{L}/u.test(t));

export function normalizeWebsite(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.hostname.includes(".") && /^https?:$/.test(u.protocol) ? u.toString().replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

/** Name and company reduced for loose comparison. */
export const fold = (s?: string | null) =>
  (s ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|dr|shri|smt|pvt|private|ltd|limited|llp|inc|llc|corp|co)\b\.?/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
