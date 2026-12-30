/** Indian mobile numbers, as people type them to sign in. Small enough for the browser. */
export const CODE_LENGTH = 6;
/** Seconds before another code can be asked for. */
export const RESEND_AFTER = 30;

/** The ten digits of an Indian mobile number, also when it was pasted with +91, 91 or 0 in front. Null when it is not one. */
export function tenDigits(raw: string): string | null {
  if (/[a-z@]/i.test(raw)) return null; // an email address can hold ten digits too
  const d = raw.replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten) && !(raw.trim().startsWith("+") && d.length !== 12) ? ten : null;
}
/** What a person typing a number should hear, or null when it is fine. */
export function numberProblem(typed: string): string | null {
  if (!typed) return "Enter your 10-digit mobile number.";
  if (!/^[6-9]/.test(typed)) return "Indian mobile numbers start with 6, 7, 8 or 9.";
  if (typed.length < 10) return `Enter all 10 digits. You have entered ${typed.length}.`;
  return tenDigits(typed) ? null : "Enter exactly 10 digits.";
}
export const toE164 = (ten: string) => `+91${ten}`;
/** +919876543210 as +91 98765 43210. */
export const prettyMobile = (e164: string) => e164.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2");

/** What an account signs in with, for showing to people. */
export const loginName = (u: { email: string | null; phone?: string | null }) => u.email ?? (u.phone ? prettyMobile(u.phone) : "");
