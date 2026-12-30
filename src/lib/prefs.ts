import { VARIABLES } from "./variables";

/** Each person's own scanning and sharing choices in one workspace. Safe to import in the browser. */
export const NAME_FORMATS = {
  name: { label: "Name", example: "Asha Rao" },
  name_company: { label: "Name, then company", example: "Asha Rao (Rao Textiles)" },
  company_name: { label: "Company, then name", example: "Rao Textiles - Asha Rao" },
  name_event: { label: "Name, then where you met", example: "Asha Rao (Expo 2027)" },
} as const;
export const NAME_CASES = { printed: "As printed on the card", title: "Capital first letters, when a card prints all capitals", upper: "ALL CAPITALS" } as const;
export const FRAME_STYLES = { none: "No frame", band: "Coloured band", border: "Border", ticket: "Name tag", own: "My own picture" } as const;

export type NameFormat = keyof typeof NAME_FORMATS;
export type NameCase = keyof typeof NAME_CASES;
export type FrameStyle = keyof typeof FRAME_STYLES;
export type Frame = { style: FrameStyle; color: string; line1: string; line2: string; imageId: string };
export type ReadyMessage = { id: string; name: string; body: string };
export type Prefs = {
  bothSides: boolean;
  duplicates: boolean;
  /** Cards sent to the shared WhatsApp number become contacts by themselves when they read clearly. */
  autoSave: boolean;
  event: { name: string; until: string | null } | null;
  nameFormat: NameFormat;
  nameCase: NameCase;
  translate: boolean;
  messages: ReadyMessage[];
  frame: Frame;
};

export const DEFAULT_PREFS: Prefs = {
  bothSides: false,
  duplicates: true,
  autoSave: true,
  event: null,
  nameFormat: "name",
  nameCase: "printed",
  translate: false,
  messages: [{ id: "first", name: "Good to meet you", body: "Hi {{contact.first_name}}, this is {{sender.name}}. It was good to meet you. Here are my contact details: {{card.link}}" }],
  frame: { style: "band", color: "#0a5a5c", line1: "", line2: "", imageId: "" },
};
export const readPrefs = (raw: unknown): Prefs => {
  const p = (raw ?? {}) as Partial<Prefs>;
  return { ...DEFAULT_PREFS, ...p, frame: { ...DEFAULT_PREFS.frame, ...p.frame } };
};

/** The event new cards are tagged with, unless its last day has passed in the person's time zone. */
export function eventNow(p: Pick<Prefs, "event">, zone: string, now = new Date()): string | null {
  if (!p.event?.name) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now);
  return p.event.until && p.event.until < today ? null : p.event.name;
}

export function nameFor(f: NameFormat, c: { name: string; company?: string | null; event?: string | null }) {
  if (f === "name_company" && c.company) return `${c.name} (${c.company})`;
  if (f === "company_name" && c.company) return `${c.company} - ${c.name}`;
  if (f === "name_event" && c.event) return `${c.name} (${c.event})`;
  return c.name;
}

/** Mixed spelling such as "McDonald" or "PK Sharma" is left alone, because only its owner knows it. */
export function applyCase(c: NameCase, name: string) {
  if (c === "upper") return name.toUpperCase();
  if (c === "printed" || (name !== name.toUpperCase() && name !== name.toLowerCase())) return name;
  return name.toLowerCase().replace(/(^|[\s.'’-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

/** What ready-made messages and automatic emails may use. */
export const MESSAGE_VARIABLES = { ...VARIABLES, "card.link": "Link to your digital card" } as const;
export type MessageVars = Partial<Record<keyof typeof MESSAGE_VARIABLES, string>>;
export const fillMessage = (text: string, vars: MessageVars) =>
  text
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (all, k: string) => (k in MESSAGE_VARIABLES ? (vars[k as keyof MessageVars] ?? "") : all))
    .replace(/[ \t]{2,}/g, " ")
    .trim();
