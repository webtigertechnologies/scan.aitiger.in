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
