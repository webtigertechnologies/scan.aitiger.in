import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { audit } from "../audit";
import type { Ctx } from "../auth/session";
import { db } from "../db";
import { AppError, badRequest } from "../errors";
import { contactInclude, contactWhere, createContact, fillContact, findDuplicates, type FullContact, mobileIn, phonesIn } from "./contacts";
import { type ContactFilters, contactInput, LEAD } from "./schemas";

/** Stops a spreadsheet from running a cell as a formula. Plain phone numbers are left alone. */
export const safeCell = (v: string) => (/^[=+\-@\t\r]/.test(v) && !/^\+?[\d\s()-]+$/.test(v) ? `'${v}` : v);

const COLUMNS: [string, (c: FullContact) => string | null | undefined][] = [
  ["Name", (c) => c.name],
  ["Company", (c) => c.company],
  ["Job title", (c) => c.title],
  ["Mobile number", (c) => mobileIn(c.methods)?.normalized],
  ["Phone numbers", (c) => phonesIn(c.methods).map((m) => m.normalized).join("; ")],
  ["Emails", (c) => c.methods.filter((m) => m.kind === "EMAIL").map((m) => m.normalized).join("; ")],
  ["Website", (c) => c.website],
  ["Address", (c) => c.addresses[0]?.line],
  ["City", (c) => c.addresses[0]?.city],
  ["State", (c) => c.addresses[0]?.region],
  ["Country", (c) => c.addresses[0]?.country],
  ["Industry", (c) => c.industry],
  ["Event", (c) => c.event],
  ["Lead status", (c) => c.leadStatus],
  ["Tags", (c) => c.tags.map((t) => t.tag.name).join("; ")],
  ["Source", (c) => c.source],
  ["Added", (c) => c.createdAt.toISOString()],
];

export async function exportCsv(ctx: Ctx, f: ContactFilters, ids?: string[]) {
  const rows = await db.contact.findMany({ where: { ...contactWhere(ctx.orgId, f), ...(ids ? { id: { in: ids } } : {}) }, include: contactInclude, orderBy: { createdAt: "desc" }, take: 50_000 });
  await audit(ctx, "contacts.export", undefined, { rows: rows.length });
  // The byte-order mark makes Excel read non-Latin names correctly.
  return "\uFEFF" + stringify([COLUMNS.map((c) => c[0]), ...rows.map((r) => COLUMNS.map(([, get]) => safeCell(get(r) ?? "")))]);
}

export const IMPORT_FIELDS = { name: "Name", company: "Company", title: "Job title", mobile: "Mobile number", phones: "Phone number", emails: "Email", website: "Website", address: "Address", city: "City", region: "State", country: "Country", industry: "Industry", event: "Event", leadStatus: "Lead status", tags: "Tags", note: "Note" } as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
const GUESS: [ImportField, RegExp][] = [
  ["company", /company|organi[sz]ation|firm|business/i], ["title", /title|designation|role|position/i], ["mobile", /mobile|mob\b|cell|whatsapp/i], ["phones", /phone|mobile|tel|landline|whatsapp|contact n/i], ["emails", /e-?mail/i], ["website", /web|url|site/i],
  ["city", /city|town/i], ["region", /state|region|province/i], ["country", /country/i], ["address", /address|street/i], ["industry", /industry|sector|category/i], ["event", /event|met at/i], ["leadStatus", /status|stage/i], ["tags", /tag|label/i], ["note", /note|remark|comment/i], ["name", /name/i],
];

function read(csv: string): { headers: string[]; rows: string[][] } {
  let all: string[][];
  try {
    all = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true, trim: true });
  } catch (e) {
    throw badRequest(`This file is not valid CSV: ${(e as Error).message}`);
  }
  const [headers, ...rows] = all;
  if (!headers || !rows.length) throw badRequest("The file needs a header row and at least one contact.");
  if (rows.length > 2000) throw badRequest("Import up to 2,000 contacts at a time.");
  return { headers, rows };
}

export type Mapping = Partial<Record<ImportField, number>>;
export function guessMapping(headers: string[]): Mapping {
  const m: Mapping = {};
  headers.forEach((h, i) => {
    const hit = GUESS.find(([f, re]) => re.test(h) && m[f] === undefined);
    if (hit) m[hit[0]] = i;
  });
  return m;
}

function toInput(row: string[], m: Mapping) {
  const get = (f: ImportField) => (m[f] === undefined ? undefined : row[m[f]!]?.replace(/^'(?=[=+\-@])/, "") || undefined);
  const status = get("leadStatus")?.toUpperCase();
  const raw = Object.fromEntries((Object.keys(IMPORT_FIELDS) as ImportField[]).map((f) => [f, get(f)]));
  // A cell can hold several numbers, or one that is not a mobile number, so all of them are sorted together.
  const phones = [get("mobile"), get("phones")].filter(Boolean).join(";");
  return contactInput.safeParse({ ...raw, mobile: undefined, phones, leadStatus: LEAD.find((s) => s === status), website: get("website") ?? null });
}

export async function previewImport(ctx: Ctx, csv: string, mapping?: Mapping) {
  const { headers, rows } = read(csv);
  const map = mapping ?? guessMapping(headers);
  if (map.name === undefined) return { headers, mapping: map, total: rows.length, sample: [], duplicates: 0, invalid: 0, needsName: true };
  let duplicates = 0;
  let invalid = 0;
  const sample = [];
  for (const [i, row] of rows.entries()) {
    const p = toInput(row, map);
    if (!p.success) invalid++;
    const dup = p.success ? (await findDuplicates(ctx.orgId, p.data, ctx.org.defaultCountry))[0] : undefined;
    if (dup) duplicates++;
    if (sample.length < 20 && (i < 5 || dup || !p.success)) {
      sample.push({ row: i + 2, name: p.success ? p.data.name : (row[map.name] ?? ""), company: p.success ? p.data.company : null, duplicate: dup ? `${dup.name} (${dup.reason})` : null, error: p.success ? null : (p.error.issues[0]?.message ?? "Invalid") });
    }
  }
  return { headers, mapping: map, total: rows.length, sample, duplicates, invalid, needsName: false };
}

export async function runImport(ctx: Ctx, csv: string, mapping: Mapping, onDuplicate: "skip" | "update" | "create") {
  const { rows } = read(csv);
  const actor = { ...ctx, country: ctx.org.defaultCountry };
  const res = { created: 0, updated: 0, skipped: 0, errors: [] as { row: number; message: string }[] };
  for (const [i, row] of rows.entries()) {
    const p = toInput(row, mapping);
    if (!p.success) {
      res.errors.push({ row: i + 2, message: p.error.issues[0]?.message ?? "Invalid" });
      continue;
    }
    try {
      const dup = onDuplicate === "create" ? undefined : (await findDuplicates(ctx.orgId, p.data, ctx.org.defaultCountry))[0];
      if (dup && onDuplicate === "skip") res.skipped++;
      else if (dup) {
        await fillContact(actor, dup.id, p.data, "import");
        res.updated++;
      } else {
        await createContact(actor, p.data, { source: "import" });
        res.created++;
      }
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      res.errors.push({ row: i + 2, message: e.message });
    }
  }
  await audit(ctx, "contacts.import", undefined, { created: res.created, updated: res.updated, skipped: res.skipped, errors: res.errors.length });
  return res;
}
