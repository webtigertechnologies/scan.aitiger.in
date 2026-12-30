import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it, vi } from "vitest";
import { finish, LOW_CONFIDENCE } from "@/lib/card-parse";
import { applyCase, DEFAULT_PREFS, eventNow, fillMessage, nameFor, readPrefs } from "@/lib/prefs";

describe("preferences", () => {
  it("fills in what an older record does not have", () => {
    expect(readPrefs(null)).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ bothSides: true, frame: { line1: "A" } })).toMatchObject({ bothSides: true, duplicates: true, frame: { line1: "A", style: "band" } });
  });
  it("stops an event tag after its last day, in the person's own time zone", () => {
    const p = { event: { name: "Expo", until: "2027-01-10" } };
    const at = new Date("2027-01-10T19:00:00Z"); // already the 11th in India
    expect(eventNow(p, "UTC", at)).toBe("Expo");
    expect(eventNow(p, "Asia/Kolkata", at)).toBeNull();
    expect(eventNow({ event: { name: "Always", until: null } }, "UTC", at)).toBe("Always");
  });
  it("spells names without spoiling ones that are already mixed", () => {
    expect(applyCase("title", "ANNE-MARIE D'SOUZA")).toBe("Anne-Marie D'Souza");
    expect(applyCase("title", "Ronald McDonald")).toBe("Ronald McDonald");
    expect(applyCase("upper", "Asha Rao")).toBe("ASHA RAO");
    expect(applyCase("printed", "ASHA")).toBe("ASHA");
    expect(nameFor("name_event", { name: "Asha", event: null })).toBe("Asha");
    expect(nameFor("company_name", { name: "Asha", company: "Rao" })).toBe("Rao - Asha");
  });
  it("leaves unknown placeholders visible and empty ones blank", () => {
    expect(fillMessage("Hi {{contact.first_name}}, {{oops}} {{card.link}}", { "contact.first_name": "Asha" })).toBe("Hi Asha, {{oops}}");
  });
});

describe("translating a card", () => {
  let reply: object;
  const server = createServer((req, res) => { req.resume(); req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply))); });
  afterAll(() => void server.close());
  it("changes only what is not English, and shows the printed words", async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv("AI_PROVIDER", "anthropic");
    vi.stubEnv("AI_API_KEY", "test-key");
    const { translateCard } = await import("@/server/adapters/ai");
    const f = (value: string) => ({ value, confidence: 0.95, side: "front" as const });
    const card = finish({ fields: { name: f("山田太郎"), city: f("Tokyo") }, phones: [], emails: [], issues: [] });
    reply = { id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ language: "Japanese", fields: [{ key: "name", english: "Taro Yamada" }, { key: "title", english: "Made up" }] }) }] };
    const r = await translateCard(card);
    expect(r.fields.name?.value).toBe("Taro Yamada");
    expect(r.fields.name!.confidence).toBeLessThan(LOW_CONFIDENCE);
    expect(r.fields.city?.value).toBe("Tokyo");
    expect(r.fields.title).toBeUndefined();
    expect(r.issues.join()).toContain("山田太郎");
    expect(card.fields.name?.value).toBe("山田太郎");
  });
});
