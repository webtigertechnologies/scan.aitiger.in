import { describe, expect, it } from "vitest";
import { previewTemplate, resolveValues, sendComponents, type TemplateComponent, templateSlots, unsupportedReason } from "@/lib/templates";
import { buildTemplate, templateInput } from "@/server/services/whatsapp/templates";

const parts: TemplateComponent[] = [
  { type: "HEADER", format: "IMAGE" },
  { type: "BODY", text: "Hi {{2}}, from {{1}}. Again {{2}}." },
  { type: "FOOTER", text: "Reply STOP to opt out" },
  { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Yes" }, { type: "URL", text: "Open", url: "https://x.example/{{1}}" }, { type: "COPY_CODE", text: "Copy" }] },
];
describe("templates", () => {
  const slots = templateSlots(parts);
  it("finds every value, in Meta's order, without repeats", () => expect(slots.map((s) => s.key)).toEqual(["header:media", "body:1", "body:2", "button:1:1", "button:2:code"]));
  it("reports what is missing", () => {
    const r = resolveValues(slots, { "body:1": { text: "Asha" }, "body:2": { var: "contact.name" } }, { "contact.name": "" });
    expect(r.missing.map((s) => s.key)).toEqual(["header:media", "body:2", "button:1:1", "button:2:code"]);
  });
  it("builds the send payload with the right button positions", () => {
    const { values, missing } = resolveValues(slots, { "header:media": { attachmentId: "f1" }, "body:1": { text: "Asha\nDemo" }, "body:2": { var: "contact.name" }, "button:1:1": { text: "abc" }, "button:2:code": { text: "SAVE" } }, { "contact.name": "Priya" });
    expect(missing).toEqual([]);
    expect(sendComponents(slots, values, false, { id: "m1" })).toEqual([
      { type: "header", parameters: [{ type: "image", image: { id: "m1" } }] },
      { type: "body", parameters: [{ type: "text", text: "Asha Demo" }, { type: "text", text: "Priya" }] },
      { type: "button", sub_type: "url", index: "1", parameters: [{ type: "text", text: "abc" }] },
      { type: "button", sub_type: "copy_code", index: "2", parameters: [{ type: "coupon_code", coupon_code: "SAVE" }] },
    ]);
    expect(previewTemplate(parts, values).body).toBe("Hi Priya, from Asha Demo. Again Priya.");
  });
  it("names parameters for named templates", () => {
    const s = templateSlots([{ type: "BODY", text: "Hi {{first_name}}" }]);
    expect(sendComponents(s, { "body:first_name": "Mei" }, true, null)).toEqual([{ type: "body", parameters: [{ type: "text", parameter_name: "first_name", text: "Mei" }] }]);
  });
  it("refuses kinds it cannot send", () => {
    expect(unsupportedReason({ components: parts, category: "UTILITY" })).toBeNull();
    expect(unsupportedReason({ components: [], category: "AUTHENTICATION" })).toContain("one-time codes");
    expect(unsupportedReason({ components: [{ type: "CAROUSEL" }], category: "MARKETING" })).toContain("carousel");
  });
});
describe("creating a template", () => {
  const make = (x: object) => buildTemplate(templateInput.parse({ connectionId: "c", name: "hello_1", language: "en", category: "UTILITY", body: "Hi {{1}}, thanks.", examples: { "body:1": "Asha" }, ...x }));
  it("adds the examples Meta asks for", () => expect(make({})).toEqual([{ type: "BODY", text: "Hi {{1}}, thanks.", example: { body_text: [["Asha"]] } }]));
  it.each([[{ body: "{{1}} hi" }, "start or end"], [{ body: "Hi {{2}} there" }, "in order"], [{ body: "Hi {{name}} there" }, "numbered"], [{ examples: {} }, "example"]])("refuses %j", (x, m) => expect(() => make(x)).toThrow(m));
});
