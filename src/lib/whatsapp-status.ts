import type { Health, PhoneDetails } from "@/server/adapters/meta/graph";

/** Puts Meta's codes into words. A code that is not listed is shown as it is. */
const PLAIN: Record<string, string> = {
  AVAILABLE: "Can send", LIMITED: "Can send, with limits", BLOCKED: "Cannot send",
  GREEN: "High", YELLOW: "Medium", RED: "Low", NA: "Not rated yet",
  AVAILABLE_WITHOUT_REVIEW: "Approved", PENDING_REVIEW: "In review", NON_EXISTS: "None", NONE: "None",
  CLOUD_API: "Cloud API", ON_PREMISE: "On-Premises API", NOT_APPLICABLE: "Not in use",
  ONBOARDED: "On", ELIGIBLE: "Available, not turned on",
};
export const plain = (v: string) => PLAIN[v.toUpperCase()] ?? (v.charAt(0).toUpperCase() + v.slice(1).toLowerCase()).replace(/_/g, " ");

/** TIER_1K means 1,000 people a day. */
export function dailyLimit(tier: string | null | undefined) {
  const m = /^TIER_(\d+)(K|M)?$/.exec(tier ?? "");
  if (m) return `${(Number(m[1]) * (m[2] === "K" ? 1000 : m[2] === "M" ? 1_000_000 : 1)).toLocaleString("en-IN")} people in 24 hours`;
  return tier === "TIER_UNLIMITED" ? "No limit" : tier ? plain(tier) : null;
}

const ENTITY: Record<string, string> = { PHONE_NUMBER: "Phone number", WABA: "WhatsApp Business Account", BUSINESS: "Business", APP: "Meta app" };
export const healthRows = (h: Health | undefined) =>
  (h?.entities ?? []).map((e) => ({
    name: ENTITY[e.entity_type] ?? plain(e.entity_type),
    id: e.id ?? null,
    state: e.can_send_message ?? "UNKNOWN",
    notes: [...(e.errors ?? []).map((x) => [x.error_description, x.possible_solution].filter(Boolean).join(" ")), ...(e.additional_info ?? [])].filter(Boolean),
  }));

/** One answer to "can this number send?". What this app still needs comes before what Meta says. */
export function canSend(c: { status: string; statusReason: string | null }, n: { registeredAt: Date | null; details: unknown } | undefined): { tone: "good" | "warn" | "bad"; title: string; detail: string } {
  const state = (n?.details as PhoneDetails | null)?.health_status?.can_send_message;
  if (c.status === "PENDING" || c.status === "ACTION_NEEDED") return { tone: "bad", title: "You cannot send yet", detail: c.statusReason ?? "One step of the setup is not finished." };
  if (!n?.registeredAt) return { tone: "bad", title: "You cannot send yet", detail: "The phone number is not registered at Meta." };
  if (state === "BLOCKED") return { tone: "bad", title: "Meta is blocking your messages", detail: "The reason and what to do are below." };
  if (c.status === "RESTRICTED") return { tone: "bad", title: "Meta has restricted this account", detail: c.statusReason ?? "See WhatsApp Manager for details." };
  if (state === "LIMITED") return { tone: "warn", title: "You can send, with limits", detail: "Meta's reason is below." };
  if (state === "AVAILABLE") return { tone: "good", title: "You can send messages", detail: "Meta reports no problem with your number, account, business or app." };
  return { tone: "warn", title: "Connected", detail: "Meta has not reported yet whether this number can send." };
}
