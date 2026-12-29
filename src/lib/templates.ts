import { type VarName, VARIABLES, type Vars } from "./variables";

/** Component shapes as the Graph API returns them. Unknown keys are kept, never dropped. */
export type TemplateButton = { type: string; text?: string; url?: string; phone_number?: string; example?: unknown; [k: string]: unknown };
export type TemplateComponent = { type: string; format?: string; text?: string; buttons?: TemplateButton[]; example?: unknown; [k: string]: unknown };

export type Slot = {
  /** Stable key such as "body:1", "header:media" or "button:0:1". */
  key: string;
  component: "header" | "body" | "button";
  /** Zero-based position of the button in the template. */
  buttonIndex?: number;
  subType?: "url" | "copy_code" | "quick_reply";
  /** The placeholder exactly as Meta has it: "1", or a name for named templates. */
  placeholder: string;
  order: number;
  kind: "text" | "image" | "video" | "document";
  label: string;
};
export type SlotValue = { var: VarName } | { text: string } | { attachmentId: string };
export type Mapping = Record<string, SlotValue>;

const holes = (t: string) => [...t.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map((m) => m[1]!);

/** Every value the template needs, in Meta's component and position order. */
export function templateSlots(components: TemplateComponent[]): Slot[] {
  const out: Slot[] = [];
  for (const c of components) {
    const type = c.type.toUpperCase();
    if (type === "HEADER") {
      const format = (c.format ?? "TEXT").toUpperCase();
      if (format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT") {
        out.push({ key: "header:media", component: "header", placeholder: format.toLowerCase(), order: 0, kind: format.toLowerCase() as Slot["kind"], label: `Header ${format.toLowerCase()}` });
      } else holes(c.text ?? "").forEach((p, order) => out.push({ key: `header:${p}`, component: "header", placeholder: p, order, kind: "text", label: `Header {{${p}}}` }));
    } else if (type === "BODY") {
      [...new Set(holes(c.text ?? ""))].sort((a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : 0)).forEach((p, order) => out.push({ key: `body:${p}`, component: "body", placeholder: p, order, kind: "text", label: `Body {{${p}}}` }));
    } else if (type === "BUTTONS") {
      c.buttons?.forEach((b, i) => {
        const bt = b.type.toUpperCase();
        if (bt === "URL") holes(b.url ?? "").forEach((p, order) => out.push({ key: `button:${i}:${p}`, component: "button", buttonIndex: i, subType: "url", placeholder: p, order, kind: "text", label: `Button ${i + 1} link {{${p}}}` }));
        if (bt === "COPY_CODE") out.push({ key: `button:${i}:code`, component: "button", buttonIndex: i, subType: "copy_code", placeholder: "code", order: 0, kind: "text", label: `Button ${i + 1} coupon code` });
      });
    }
  }
  return out;
}

const SENDABLE = new Set(["HEADER", "BODY", "FOOTER", "BUTTONS"]);
const BUTTONS_OK = new Set(["QUICK_REPLY", "URL", "PHONE_NUMBER", "COPY_CODE"]);
/** Says why this app cannot send a template, or null when it can. */
export function unsupportedReason(t: { components: TemplateComponent[]; category: string }): string | null {
  if (t.category.toUpperCase() === "AUTHENTICATION") return "Authentication templates are for one-time codes and are not sent from here.";
  for (const c of t.components) {
    const type = c.type.toUpperCase();
    if (!SENDABLE.has(type)) return `${type.toLowerCase().replace(/_/g, " ")} templates are not supported here yet.`;
    if (type === "HEADER" && (c.format ?? "TEXT").toUpperCase() === "LOCATION") return "Location headers are not supported here yet.";
    const b = c.buttons?.find((x) => !BUTTONS_OK.has(x.type.toUpperCase()));
    if (b) return `${b.type.toLowerCase().replace(/_/g, " ")} buttons are not supported here yet.`;
  }
  return null;
}

export function resolveValues(slots: Slot[], mapping: Mapping, vars: Vars): { values: Record<string, string>; missing: Slot[] } {
  const values: Record<string, string> = {};
  const missing: Slot[] = [];
  for (const s of slots) {
    const m = mapping[s.key];
    const v = !m ? "" : "attachmentId" in m ? m.attachmentId : "text" in m ? m.text : m.var in VARIABLES ? (vars[m.var] ?? "") : "";
    // Meta rejects line breaks, tabs and long runs of spaces inside a parameter.
    const flat = s.kind === "text" ? v.replace(/[\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() : v;
    if (flat) values[s.key] = flat;
    else missing.push(s);
  }
  return { values, missing };
}

/** Builds the `components` array for a send. Each value keeps its own component and button index. */
export function sendComponents(slots: Slot[], values: Record<string, string>, named: boolean, media: { id: string; fileName?: string } | null) {
  const text = (s: Slot) => ({ type: "text", ...(named ? { parameter_name: s.placeholder } : {}), text: values[s.key]! });
  const out: Record<string, unknown>[] = [];
  for (const component of ["header", "body"] as const) {
    const mine = slots.filter((s) => s.component === component).sort((a, b) => a.order - b.order);
    if (!mine.length) continue;
    out.push({ type: component, parameters: mine.map((s) => (s.kind === "text" ? text(s) : { type: s.kind, [s.kind]: { id: media!.id, ...(s.kind === "document" && media!.fileName ? { filename: media!.fileName } : {}) } })) });
  }
  const buttons = new Map<number, Slot[]>();
  slots.filter((s) => s.component === "button").forEach((s) => buttons.set(s.buttonIndex!, [...(buttons.get(s.buttonIndex!) ?? []), s]));
  for (const [index, list] of [...buttons].sort((a, b) => a[0] - b[0])) {
    out.push({
      type: "button",
      sub_type: list[0]!.subType,
      index: String(index),
      parameters: list.sort((a, b) => a.order - b.order).map((s) => (s.subType === "copy_code" ? { type: "coupon_code", coupon_code: values[s.key]! } : { type: "text", text: values[s.key]! })),
    });
  }
  return out;
}

export type Preview = { header?: string; headerMedia?: string; body: string; footer?: string; buttons: string[] };
export function previewTemplate(components: TemplateComponent[], values: Record<string, string>): Preview {
  const fill = (t: string, prefix: string) => t.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, p) => values[`${prefix}:${p}`] ?? all);
  const get = (t: string) => components.find((c) => c.type.toUpperCase() === t);
  const h = get("HEADER");
  const media = h?.format && h.format.toUpperCase() !== "TEXT" ? h.format.toLowerCase() : undefined;
  return {
    header: h && !media ? fill(h.text ?? "", "header") : undefined,
    headerMedia: media,
    body: fill(get("BODY")?.text ?? "", "body"),
    footer: get("FOOTER")?.text,
    buttons: get("BUTTONS")?.buttons?.map((b) => b.text ?? b.type) ?? [],
  };
}
export const previewText = (p: Preview) => [p.header ?? (p.headerMedia ? `[${p.headerMedia}]` : ""), p.body, p.footer].filter(Boolean).join("\n\n");
