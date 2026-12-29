import type { Extraction } from "@/lib/card-parse";
import { extractCard } from "../adapters/ai";
import type { Actor } from "../audit";
import { db } from "../db";
import { AppError, badRequest, notFound, PermanentError } from "../errors";
import { enqueue } from "../queues";
import { createContact, fillContact, findDuplicates } from "./contacts";
import { readFileData } from "./files";
import type { ContactInput } from "./schemas";
import { meter } from "./usage";

export async function createScan(a: Actor, i: { frontId: string; backId?: string | null; note?: string | null; event?: string | null; source: string }) {
  await meter(a.orgId, "scans");
  const scan = await db.cardScan.create({
    data: { organisationId: a.orgId, createdById: a.userId, frontId: i.frontId, backId: i.backId, note: i.note, event: i.event, source: i.source },
  });
  await enqueue("scan", "extract", { orgId: a.orgId, id: scan.id });
  return scan;
}

export async function getScan(orgId: string, id: string) {
  const s = await db.cardScan.findFirst({ where: { id, organisationId: orgId } });
  if (!s) throw notFound("Scan");
  return s;
}

export async function addBack(a: Actor, id: string, backId: string) {
  const r = await db.cardScan.updateMany({ where: { id, organisationId: a.orgId, status: { in: ["NEEDS_REVIEW", "FAILED", "QUEUED"] } }, data: { backId, status: "QUEUED", error: null } });
  if (!r.count) throw badRequest("This card was already saved, or is being read right now.");
  await enqueue("scan", "extract", { orgId: a.orgId, id });
}

export async function retryScan(a: Actor, id: string) {
  const r = await db.cardScan.updateMany({ where: { id, organisationId: a.orgId, status: { in: ["FAILED", "NEEDS_REVIEW"] } }, data: { status: "QUEUED", error: null } });
  if (!r.count) throw badRequest("Only cards that failed or are waiting for review can be read again.");
  await enqueue("scan", "extract", { orgId: a.orgId, id });
}

export async function discardScan(a: Actor, id: string) {
  const r = await db.cardScan.updateMany({ where: { id, organisationId: a.orgId, status: { not: "SAVED" } }, data: { status: "DISCARDED" } });
  if (!r.count) throw badRequest("A saved card cannot be discarded. Archive the contact instead.");
}

/** Worker side. Returns the scan when it finished here, so the caller can notify the person. */
export async function processScan(id: string, lastAttempt: boolean) {
  const claimed = await db.cardScan.updateMany({
    where: { id, OR: [{ status: "QUEUED" }, { status: "PROCESSING", updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } }] },
    data: { status: "PROCESSING" },
  });
  if (!claimed.count) return null;
  const scan = await db.cardScan.findUniqueOrThrow({ where: { id } });
  try {
    const files = await db.attachment.findMany({ where: { organisationId: scan.organisationId, id: { in: [scan.frontId, scan.backId].filter((x): x is string => Boolean(x)) } } });
    const front = files.find((f) => f.id === scan.frontId);
    const back = files.find((f) => f.id === scan.backId);
    if (!front) throw new PermanentError("The card image is no longer stored.");
    const r = await extractCard({ front: await readFileData(front), back: back ? await readFileData(back) : null });
    return await db.cardScan.update({
      where: { id },
      data: { status: "NEEDS_REVIEW", extraction: r.extraction, rawText: r.rawText, provider: r.provider, error: null },
    });
  } catch (err) {
    const final = lastAttempt || err instanceof PermanentError;
    const updated = await db.cardScan.update({ where: { id }, data: { status: final ? "FAILED" : "QUEUED", error: (err as Error).message.slice(0, 500) } });
    if (!final) throw err;
    return updated;
  }
}

/** Starting values for the review form. */
export function draftFrom(scan: { extraction: unknown; note: string | null; event: string | null }) {
  const e = scan.extraction as Extraction | null;
  const v = (k: keyof Extraction["fields"]) => e?.fields[k]?.value ?? null;
  return {
    name: v("name") ?? "",
    company: v("company"),
    title: v("title"),
    website: v("website"),
    address: v("address"),
    city: v("city"),
    region: v("region"),
    country: v("country"),
    phones: e?.phones.map((p) => p.value) ?? [],
    emails: e?.emails.map((p) => p.value) ?? [],
    note: scan.note,
    event: scan.event,
  };
}

export const sourcesOf = (e: Extraction | null) => (e ? { ...Object.fromEntries(Object.entries(e.fields).map(([k, f]) => [k, f!.side])), phones: e.phones.map((p) => p.side), emails: e.emails.map((p) => p.side) } : undefined);

/**
 * Turns a reviewed card into a contact. Likely duplicates stop the save until the
 * person picks: update the existing record, or keep both.
 */
export async function saveScan(a: Actor & { country: string }, id: string, input: ContactInput, choice: { action: "ask" | "new" } | { action: "update"; contactId: string }, source: string) {
  const scan = await getScan(a.orgId, id);
  if (scan.status !== "NEEDS_REVIEW") throw badRequest(scan.status === "SAVED" ? "This card was already saved." : "This card is not ready to save.");
  let contactId: string;
  if (choice.action === "update") {
    if (!(await db.contact.findFirst({ where: { id: choice.contactId, organisationId: a.orgId, archivedAt: null } }))) throw notFound("Contact");
    const claimed = await db.cardScan.updateMany({ where: { id, status: "NEEDS_REVIEW" }, data: { status: "SAVED", contactId: choice.contactId } });
    if (!claimed.count) throw badRequest("This card was already saved.");
    await fillContact(a, choice.contactId, input, "scan").catch(async (e) => {
      await db.cardScan.update({ where: { id }, data: { status: "NEEDS_REVIEW", contactId: null } });
      throw e;
    });
    contactId = choice.contactId;
  } else {
    if (choice.action === "ask") {
      const duplicates = await findDuplicates(a.orgId, input, a.country);
      if (duplicates.length) throw new AppError(409, "duplicates", "This looks like someone you already saved.", { duplicates });
    }
    contactId = (await createContact(a, input, { source, scanId: id, fieldSources: sourcesOf(scan.extraction as Extraction | null) })).id;
  }
  await db.attachment.updateMany({ where: { organisationId: a.orgId, id: { in: [scan.frontId, scan.backId].filter((x): x is string => Boolean(x)) } }, data: { contactId } });
  await enqueue("whatsapp", "automation", { orgId: a.orgId, id: contactId, savedBy: a.userId }, { jobId: `auto-${id}` });
  return contactId;
}
