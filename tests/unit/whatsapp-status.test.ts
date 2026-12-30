import { describe, expect, it } from "vitest";
import { canSend, dailyLimit, healthRows, plain } from "@/lib/whatsapp-status";

const ok = { status: "CONNECTED", statusReason: null };
const number = (state?: string) => ({ registeredAt: new Date(), details: state ? { health_status: { can_send_message: state } } : null });

describe("whether a number can send", () => {
  it("follows Meta's answer once the setup is done", () => {
    expect(canSend(ok, number("AVAILABLE")).tone).toBe("good");
    expect(canSend(ok, number("LIMITED")).tone).toBe("warn");
    expect(canSend(ok, number("BLOCKED")).tone).toBe("bad");
    expect(canSend(ok, number()).title).toBe("Connected"); // says nothing that Meta did not say
  });
  it("does not say yes while a step is missing", () => {
    expect(canSend({ status: "ACTION_NEEDED", statusReason: "Token expired." }, number("AVAILABLE"))).toMatchObject({ tone: "bad", detail: "Token expired." });
    expect(canSend(ok, { ...number("AVAILABLE"), registeredAt: null }).tone).toBe("bad");
    expect(canSend(ok, undefined).tone).toBe("bad");
    expect(canSend({ status: "RESTRICTED", statusReason: null }, number("AVAILABLE")).tone).toBe("bad");
  });
});
describe("Meta's codes in words", () => {
  it("knows the common ones and passes on the rest", () => {
    expect(dailyLimit("TIER_1K")).toBe("1,000 people in 24 hours");
    expect(dailyLimit("TIER_100K")).toBe("1,00,000 people in 24 hours");
    expect(dailyLimit("TIER_UNLIMITED")).toBe("No limit");
    expect(dailyLimit("SOMETHING_NEW")).toBe("Something new");
    expect(dailyLimit(null)).toBeNull();
    expect(plain("GREEN")).toBe("High");
  });
  it("lists the reason and what to do", () => {
    expect(healthRows({ entities: [{ entity_type: "WABA", id: "1", can_send_message: "BLOCKED", errors: [{ error_description: "No card.", possible_solution: "Add one." }] }] })).toEqual([{ name: "WhatsApp Business Account", id: "1", state: "BLOCKED", notes: ["No card. Add one."] }]);
    expect(healthRows(undefined)).toEqual([]);
  });
});
