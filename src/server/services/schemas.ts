import { z } from "zod";
import { normalizeWebsite } from "@/lib/normalize";

const text = (max: number) => z.string().trim().max(max);
const opt = (max: number) => z.preprocess((v) => (v === "" ? null : v), text(max).nullish());
export const LEAD = ["NEW", "HOT", "WARM", "COLD", "WON", "LOST"] as const;
const list = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean) : v), z.array(text(max).min(1)).max(10));

export const contactInput = z.object({
  name: text(200).min(1, "Enter a name."),
  company: opt(200),
  title: opt(200),
  /** Indian, any spelling. Without it, the first mobile number among `phones` is used. */
  mobile: opt(40),
  phones: list(40).default([]),
  emails: list(254).default([]),
  website: z.preprocess((v) => (v === "" ? null : v), z.string().max(500).nullish().transform((v, c) => {
    if (!v) return null;
    const u = normalizeWebsite(v);
    if (!u) c.addIssue({ code: "custom", message: "Enter a valid web address." });
    return u;
  })),
  address: opt(500),
  city: opt(100),
  region: opt(100),
  country: opt(100),
  industry: opt(100),
  event: opt(200),
  leadStatus: z.enum(LEAD).default("NEW"),
  tags: list(40).default([]),
  note: opt(5000),
  ownerId: z.preprocess((v) => (v === "" ? null : v), z.string().nullish()),
  whatsappOptIn: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()).default(false),
});
export type ContactInput = z.infer<typeof contactInput>;
/** Zod defaults would blank omitted fields on a partial update, so patches use this version. */
export const contactPatch = z.object({
  ...contactInput.omit({ note: true, whatsappOptIn: true }).shape,
  phones: list(40),
  emails: list(254),
  tags: list(40),
  leadStatus: z.enum(LEAD),
}).partial();

export const contactFilters = z.object({
  q: z.string().trim().max(200).optional(),
  tag: z.string().optional(),
  status: z.enum(LEAD).optional().catch(undefined),
  owner: z.string().optional(),
  event: z.string().optional(),
  city: z.string().optional(),
  industry: z.string().optional(),
  archived: z.enum(["0", "1"]).optional(),
  sort: z.enum(["recent", "name", "company", "updated"]).optional().catch(undefined),
});
export type ContactFilters = z.infer<typeof contactFilters>;
