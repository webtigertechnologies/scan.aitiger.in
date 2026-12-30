import { z } from "zod";
import { type TemplateComponent, templateSlots } from "@/lib/templates";
import { graph, type MetaTemplate, MetaError } from "../../adapters/meta/graph";
import { audit, type Actor } from "../../audit";
import { db, type Prisma } from "../../db";
import { AppError, badRequest, conflict } from "../../errors";
import { getConnection, noteTokenFailure, proofFor, tokenOf } from "./connection";

const quality = (q: MetaTemplate["quality_score"]) => (typeof q === "string" ? q : q?.score) ?? null;

export async function syncTemplates(orgId: string, connectionId: string) {
  const conn = await getConnection(orgId, connectionId);
  let list: MetaTemplate[];
  try {
    list = await graph.templates(conn.wabaId, tokenOf(conn), proofFor(conn));
  } catch (e) {
    await noteTokenFailure(connectionId, e);
    if (e instanceof MetaError) throw new AppError(502, "meta_error", `Meta: ${e.message}`);
    throw e;
  }
  const started = new Date();
  for (const t of list) {
    const data = {
      metaId: t.id,
      category: t.category,
      status: t.status,
      rejectedReason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
      qualityScore: quality(t.quality_score),
      parameterFormat: t.parameter_format ?? "POSITIONAL",
      components: t.components as unknown as Prisma.InputJsonValue,
      syncedAt: started,
    };
    const key = { connectionId, name: t.name, language: t.language };
    await db.messageTemplate.upsert({ where: { connectionId_name_language: key }, create: { ...key, ...data, organisationId: orgId }, update: data });
  }
  // Anything Meta no longer lists was deleted there. Keep the row so old messages still show its name.
  await db.messageTemplate.updateMany({ where: { connectionId, metaId: { not: null }, OR: [{ syncedAt: { lt: started } }, { syncedAt: null }] }, data: { status: "DELETED" } });
  await db.whatsAppConnection.update({ where: { id: connectionId }, data: { templatesSyncedAt: started } });
  return list.length;
}

const line = (max: number) => z.string().trim().max(max);
export const templateInput = z.object({
  connectionId: z.string(),
  name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "Use lower-case letters, numbers and underscores only."),
  language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "Use a code such as en, en_US or hi."),
  category: z.enum(["MARKETING", "UTILITY"]),
  header: line(60).default(""),
  body: line(1024).min(1, "Write the message body."),
  footer: line(60).default(""),
  buttons: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("QUICK_REPLY"), text: line(25).min(1) }),
    z.object({ type: z.literal("URL"), text: line(25).min(1), url: line(2000).min(1), example: line(2000).optional() }),
    z.object({ type: z.literal("PHONE_NUMBER"), text: line(25).min(1), phone_number: line(20).min(5) }),
  ])).max(10).default([]),
  /** Example value for each placeholder, keyed "header:1" or "body:1". Meta requires them. */
  examples: z.record(z.string(), line(500)).default({}),
});

export function buildTemplate(i: z.infer<typeof templateInput>): TemplateComponent[] {
  const count = (t: string) => {
    const n = [...new Set([...t.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]!))];
    if (n.some((v) => !/^\d+$/.test(v))) throw badRequest("Use numbered placeholders such as {{1}} and {{2}}.");
    const sorted = n.map(Number).sort((a, b) => a - b);
    if (sorted.some((v, k) => v !== k + 1)) throw badRequest("Number placeholders in order, starting at {{1}}.");
    return sorted;
  };
  const example = (prefix: string, n: number[]) =>
    n.map((v) => {
      const e = i.examples[`${prefix}:${v}`];
      if (!e) throw badRequest(`Add an example for ${prefix} {{${v}}}. Meta needs one to review the template.`);
      return e;
    });
  const out: TemplateComponent[] = [];
  if (i.header) {
    const n = count(i.header);
    if (n.length > 1) throw badRequest("A header can have one placeholder.");
    out.push({ type: "HEADER", format: "TEXT", text: i.header, ...(n.length ? { example: { header_text: example("header", n) } } : {}) });
  }
  const b = count(i.body);
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(i.body)) throw badRequest("The body cannot start or end with a placeholder.");
  out.push({ type: "BODY", text: i.body, ...(b.length ? { example: { body_text: [example("body", b)] } } : {}) });
  if (i.footer) out.push({ type: "FOOTER", text: i.footer });
  if (i.buttons.length) {
    // Meta rejects quick replies mixed in between other buttons.
    const quick = i.buttons.filter((x) => x.type === "QUICK_REPLY");
    const rest = i.buttons.filter((x) => x.type !== "QUICK_REPLY");
    out.push({
      type: "BUTTONS",
      buttons: [...quick, ...rest].map((x) => {
        if (x.type !== "URL") return x;
        const n = count(x.url);
        if (n.length > 1 || (n.length && !x.url.endsWith("{{1}}"))) throw badRequest("A button link can have one placeholder, at the very end.");
        if (n.length && !x.example) throw badRequest("Add a full example link for the button.");
        return { type: "URL", text: x.text, url: x.url, ...(n.length ? { example: [x.example!] } : {}) };
      }),
    });
  }
  return out;
}

/** Submits to Meta and stores the status Meta returned, whatever it is. */
export async function submitTemplate(a: Actor, i: z.infer<typeof templateInput>) {
  const conn = await getConnection(a.orgId, i.connectionId);
  const components = buildTemplate(i);
  if (await db.messageTemplate.findFirst({ where: { connectionId: conn.id, name: i.name, language: i.language, status: { not: "DELETED" } } })) throw conflict("You already have a template with this name and language.");
  let r;
  try {
    r = await graph.createTemplate(conn.wabaId, tokenOf(conn), { name: i.name, language: i.language, category: i.category, parameter_format: "POSITIONAL", components }, proofFor(conn));
  } catch (e) {
    await noteTokenFailure(conn.id, e);
    if (e instanceof MetaError) throw new AppError(e.httpStatus && e.httpStatus < 500 ? 422 : 502, "meta_error", `Meta did not accept this template: ${e.message}`);
    throw e;
  }
  const data = { metaId: r.id, status: r.status, category: r.category ?? i.category, components: components as unknown as Prisma.InputJsonValue, rejectedReason: null, syncedAt: new Date(), organisationId: a.orgId };
  const key = { connectionId: conn.id, name: i.name, language: i.language };
  const row = await db.messageTemplate.upsert({ where: { connectionId_name_language: key }, create: { ...key, ...data }, update: data });
  await audit(a, "whatsapp.template_submitted", { type: "template", id: row.id }, { name: i.name, status: r.status });
  return row;
}

export const slotsOf = (t: { components: unknown }) => templateSlots(t.components as TemplateComponent[]);
