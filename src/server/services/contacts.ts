import { nameFor } from "@/lib/prefs";
import { prefsOf } from "./prefs";
import type { Contact, ContactAddress, ContactMethod } from "@/generated/prisma/client";
import { fold, mobileOf, normalizeEmail, normalizePhone, hashtags, normalizeTag, splitNumbers } from "@/lib/normalize";
import type { Vars } from "@/lib/variables";
import { activity, audit, type Actor } from "../audit";
import type { Ctx } from "../auth/session";
import { db, Prisma, type Tx } from "../db";
import { badRequest, notFound } from "../errors";
import { assertMember } from "./accounts";
import { contactChanged } from "./events";
import { removeFiles } from "./files";
import type { contactPatch, ContactFilters, ContactInput } from "./schemas";
import type { z } from "zod";

export const contactInclude = { methods: { orderBy: [{ isPrimary: "desc" }, { id: "asc" }] }, addresses: true, tags: { include: { tag: true } } } satisfies Prisma.ContactInclude;
export type FullContact = Prisma.ContactGetPayload<{ include: typeof contactInclude }>;

export function contactVars(c: Contact & { addresses: ContactAddress[] }, sender: string): Vars {
  return {
    "contact.first_name": c.name.split(/\s+/)[0],
    "contact.name": c.name,
    "contact.company": c.company ?? undefined,
    "contact.title": c.title ?? undefined,
    "contact.city": c.addresses[0]?.city ?? undefined,
    "contact.event": c.event ?? undefined,
    "sender.name": sender,
  };
}

type Method = Pick<ContactMethod, "kind" | "value" | "normalized" | "isPrimary">;
/** The contact's one mobile number. Every other number is a phone number. */
export const mobileIn = <M extends Method>(methods: M[]) => methods.find((m) => m.kind === "PHONE" && m.isPrimary);
export const phonesIn = <M extends Method>(methods: M[]) => methods.filter((m) => m.kind === "PHONE" && !m.isPrimary);

/** What goes on a contact card for a phone, with the name written the way the person chose in their preferences. */
export async function cardOf(orgId: string, userId: string, c: FullContact) {
  return { ...c, name: nameFor((await prefsOf(orgId, userId)).nameFormat, c), mobile: mobileIn(c.methods)?.normalized ?? null, phones: phonesIn(c.methods).map((m) => m.normalized), emails: c.methods.filter((m) => m.kind === "EMAIL").map((m) => m.normalized), address: c.addresses[0] };
}

export function buildMethods(i: { mobile?: string | null; phones: string[]; emails: string[] }, country: string): Method[] {
  const { emails } = i;
  const own = i.mobile ? mobileOf(i.mobile, country) : null;
  if (i.mobile && !own) throw badRequest(`"${i.mobile}" is not an Indian mobile number. Enter 10 digits, or +91 and 10 digits. Put a landline or a foreign number under Phone numbers.`);
  const { mobile, phones } = own ? { mobile: own, phones: i.phones } : splitNumbers(i.phones, country);
  const out = new Map<string, Method>();
  if (mobile) out.set(`P${mobile}`, { kind: "PHONE", value: mobile, normalized: mobile, isPrimary: true });
  phones.forEach((value) => {
    const n = normalizePhone(value, country);
    if (!n) throw badRequest(`"${value}" does not look like a phone number.`);
    if (!out.has(`P${n.value}`)) out.set(`P${n.value}`, { kind: "PHONE", value, normalized: n.value, isPrimary: false });
  });
  emails.forEach((value) => {
    const n = normalizeEmail(value);
    if (!n) throw badRequest(`"${value}" does not look like an email address.`);
    if (!out.has(`E${n}`)) out.set(`E${n}`, { kind: "EMAIL", value, normalized: n, isPrimary: ![...out.values()].some((m) => m.kind === "EMAIL") });
  });
  return [...out.values()];
}

export type Duplicate = { id: string; name: string; company: string | null; reason: string; strong: boolean };

export async function findDuplicates(orgId: string, i: { name: string; company?: string | null; mobile?: string | null; phones: string[]; emails: string[] }, country: string, excludeId?: string): Promise<Duplicate[]> {
  const phones = [...(i.mobile ? [i.mobile] : []), ...i.phones].map((p) => normalizePhone(p, country)?.value).filter((v): v is string => Boolean(v));
  const emails = i.emails.map(normalizeEmail).filter((v): v is string => Boolean(v));
  const base = { organisationId: orgId, archivedAt: null, ...(excludeId ? { id: { not: excludeId } } : {}) };
  const first = i.name.trim().split(/\s+/)[0] ?? "";
  const [strong, loose] = await Promise.all([
    phones.length + emails.length
      ? db.contact.findMany({ where: { ...base, methods: { some: { normalized: { in: [...phones, ...emails] } } } }, include: { methods: true }, take: 10 })
      : [],
    first.length > 1 ? db.contact.findMany({ where: { ...base, name: { contains: first, mode: "insensitive" } }, take: 200 }) : [],
  ]);
  const out: Duplicate[] = strong.map((c) => {
    const hit = c.methods.find((m) => phones.includes(m.normalized) || emails.includes(m.normalized))!;
    return { id: c.id, name: c.name, company: c.company, reason: `Same ${hit.kind === "EMAIL" ? "email" : hit.isPrimary ? "mobile number" : "phone"}: ${hit.value}`, strong: true };
  });
  for (const c of loose) {
    if (out.some((d) => d.id === c.id) || fold(c.name) !== fold(i.name)) continue;
    if (i.company && c.company && fold(i.company) !== fold(c.company)) continue;
    out.push({ id: c.id, name: c.name, company: c.company, reason: i.company && c.company ? "Same name and company" : "Same name", strong: false });
  }
  return out.slice(0, 10);
}

async function setTags(tx: Tx, orgId: string, contactId: string, names: string[], replace: boolean) {
  const clean = [...new Set(names.map(normalizeTag).filter(Boolean))];
  await tx.tag.createMany({ data: clean.map((name) => ({ organisationId: orgId, name })), skipDuplicates: true });
  const tags = await tx.tag.findMany({ where: { organisationId: orgId, name: { in: clean } } });
  if (replace) await tx.contactTag.deleteMany({ where: { contactId, tagId: { notIn: tags.map((t) => t.id) } } });
  await tx.contactTag.createMany({ data: tags.map((t) => ({ contactId, tagId: t.id })), skipDuplicates: true });
}

const hasAddress = (i: Partial<ContactInput>) => Boolean(i.address || i.city || i.region || i.country);

export async function createContact(a: Actor & { country: string }, i: ContactInput, extra: { source: string; fieldSources?: Prisma.InputJsonValue; scanId?: string }) {
  if (i.ownerId) await assertMember(a, i.ownerId);
  const methods = buildMethods(i, a.country);
  const ownerId = i.ownerId ?? a.userId;
  const contact = await db.$transaction(async (tx) => {
    if (extra.scanId) {
      // Claim the scan first, so pressing Save twice cannot create two contacts.
      const claimed = await tx.cardScan.updateMany({ where: { id: extra.scanId, organisationId: a.orgId, status: "NEEDS_REVIEW" }, data: { status: "SAVED" } });
      if (!claimed.count) throw badRequest("This card was already saved or is not ready.");
    }
    const c = await tx.contact.create({
      data: {
        organisationId: a.orgId,
        name: i.name,
        company: i.company,
        title: i.title,
        website: i.website,
        industry: i.industry,
        event: i.event,
        leadStatus: i.leadStatus,
        source: extra.source,
        fieldSources: extra.fieldSources,
        ownerId,
        createdById: a.userId,
        methods: { create: methods.map((m) => ({ ...m, organisationId: a.orgId })) },
        ...(hasAddress(i) ? { addresses: { create: { organisationId: a.orgId, line: i.address, city: i.city, region: i.region, country: i.country } } } : {}),
        ...(ownerId ? { assignments: { create: { organisationId: a.orgId, assigneeId: ownerId, assignedById: a.userId } } } : {}),
      },
    });
    await setTags(tx, a.orgId, c.id, [...i.tags, ...hashtags(i.note ?? "")], false);
    if (i.note) await tx.contactNote.create({ data: { organisationId: a.orgId, contactId: c.id, authorId: a.userId, body: i.note, source: extra.source } });
    if (i.whatsappOptIn) await tx.consentRecord.create({ data: { organisationId: a.orgId, contactId: c.id, granted: true, source: extra.source, recordedById: a.userId, evidence: "Recorded by a teammate when saving the contact" } });
    if (extra.scanId) await tx.cardScan.update({ where: { id: extra.scanId }, data: { contactId: c.id } });
    await activity(a, { type: extra.scanId ? "scan" : "created", summary: extra.scanId ? "Saved from a card scan" : `Contact added (${extra.source})`, contactId: c.id }, tx);
    return c;
  });
  await contactChanged(a.orgId, contact.id, "contact.created");
  return contact;
}

export async function getContact(orgId: string, id: string): Promise<FullContact> {
  const c = await db.contact.findFirst({ where: { id, organisationId: orgId }, include: contactInclude });
  if (!c) throw notFound("Contact");
  return c;
}

export async function updateContact(a: Actor & { country: string }, id: string, p: z.infer<typeof contactPatch>, source = "web") {
  const before = await getContact(a.orgId, id);
  if (p.ownerId) await assertMember(a, p.ownerId);
  const country = a.country;
  const methods = p.mobile !== undefined || p.phones || p.emails
    ? buildMethods({
        mobile: p.mobile === undefined ? mobileIn(before.methods)?.value : p.mobile,
        phones: p.phones ?? phonesIn(before.methods).map((m) => m.value),
        emails: p.emails ?? before.methods.filter((m) => m.kind === "EMAIL").map((m) => m.value),
      }, country)
    : null;
  const scalars = ["name", "company", "title", "website", "industry", "event", "leadStatus", "ownerId"] as const;
  const changed: string[] = scalars.filter((k) => p[k] !== undefined && (p[k] ?? null) !== (before[k] ?? null));
  const addr = (["address", "city", "region", "country"] as const).some((k) => p[k] !== undefined);
  await db.$transaction(async (tx) => {
    const data = Object.fromEntries(changed.map((k) => [k, p[k as (typeof scalars)[number]] ?? null]));
    await tx.contact.update({ where: { id }, data: { ...data, ...(p.city !== undefined || p.address !== undefined ? { geocodedAt: null, latitude: null, longitude: null } : {}) } });
    if (methods) {
      await tx.contactMethod.deleteMany({ where: { contactId: id } });
      await tx.contactMethod.createMany({ data: methods.map((m) => ({ ...m, contactId: id, organisationId: a.orgId })) });
      changed.push("phone/email");
    }
    if (addr) {
      const old = before.addresses[0];
      const next = {
        line: p.address === undefined ? old?.line : p.address,
        city: p.city === undefined ? old?.city : p.city,
        region: p.region === undefined ? old?.region : p.region,
        country: p.country === undefined ? old?.country : p.country,
      };
      if (old) await tx.contactAddress.update({ where: { id: old.id }, data: next });
      else await tx.contactAddress.create({ data: { ...next, contactId: id, organisationId: a.orgId } });
      changed.push("address");
    }
    if (p.tags) {
      await setTags(tx, a.orgId, id, p.tags, true);
      changed.push("tags");
    }
    if (changed.includes("ownerId")) await recordAssignment(tx, a, id, p.ownerId ?? null);
    const rest = changed.filter((c) => c !== "ownerId");
    if (rest.length) await activity(a, { type: "edited", summary: `Edited ${rest.map((c) => (c === "leadStatus" ? "lead status" : c)).join(", ")}`, contactId: id, detail: { source, leadStatus: p.leadStatus } }, tx);
  });
  if (changed.length) await contactChanged(a.orgId, id, "contact.updated");
}

/** Adds what is new from `i` to a saved contact. Values already there always win. */
export async function fillContact(a: Actor & { country: string }, id: string, i: ContactInput, source: string) {
  const cur = await getContact(a.orgId, id);
  const old = cur.addresses[0];
  const fill = Object.fromEntries((["company", "title", "website", "industry", "event"] as const).filter((k) => !cur[k] && i[k]).map((k) => [k, i[k]]));
  await updateContact(a, id, {
    ...fill,
    ...(!old && hasAddress(i) ? { address: i.address, city: i.city, region: i.region, country: i.country } : {}),
    // A second mobile number is kept, but as a phone number.
    phones: [...phonesIn(cur.methods).map((m) => m.value), ...(i.mobile ? [i.mobile] : []), ...i.phones],
    emails: [...cur.methods.filter((m) => m.kind === "EMAIL").map((m) => m.value), ...i.emails],
    tags: [...cur.tags.map((t) => t.tag.name), ...i.tags],
  }, source);
  if (i.note) await addNote(a, id, i.note, source);
  if (i.whatsappOptIn) await recordConsent(a, id, true, source, "Recorded by a teammate when saving the contact");
}

export async function recordConsent(a: Actor, contactId: string, granted: boolean, source: string, evidence?: string) {
  await getContact(a.orgId, contactId);
  await db.consentRecord.create({ data: { organisationId: a.orgId, contactId, granted, source, evidence, recordedById: a.userId } });
  await activity(a, { type: "consent", summary: granted ? "WhatsApp opt-in recorded" : "WhatsApp opt-in withdrawn", contactId });
  await audit(a, "contact.consent", { type: "contact", id: contactId }, { granted, evidence });
}

async function recordAssignment(tx: Tx, a: Actor, contactId: string, assigneeId: string | null) {
  await tx.leadAssignment.create({ data: { organisationId: a.orgId, contactId, assigneeId, assignedById: a.userId } });
  const who = assigneeId ? (await tx.user.findUnique({ where: { id: assigneeId }, select: { name: true } }))?.name : null;
  await activity(a, { type: "assigned", summary: who ? `Assigned to ${who}` : "Unassigned", contactId }, tx);
  await audit(a, "contact.assign", { type: "contact", id: contactId }, { assigneeId }, tx);
  if (assigneeId && assigneeId !== a.userId) {
    const c = await tx.contact.findUnique({ where: { id: contactId }, select: { name: true } });
    await tx.notification.create({ data: { organisationId: a.orgId, userId: assigneeId, title: `${c?.name} was assigned to you`, href: `/contacts/${contactId}` } });
  }
}

export async function addNote(a: Actor, contactId: string, body: string, source = "web") {
  await getContact(a.orgId, contactId);
  const note = await db.contactNote.create({ data: { organisationId: a.orgId, contactId, authorId: a.userId, body, source } });
  await activity(a, { type: "note", summary: "Note added", contactId });
  const tags = hashtags(body);
  if (tags.length) await addTags(a, contactId, tags);
  return note;
}

export async function addTags(a: Actor, contactId: string, tags: string[]) {
  await getContact(a.orgId, contactId);
  await db.$transaction(async (tx) => {
    await setTags(tx, a.orgId, contactId, tags, false);
    await activity(a, { type: "tagged", summary: `Tagged ${tags.map((t) => `#${normalizeTag(t)}`).join(" ")}`, contactId }, tx);
  });
  await contactChanged(a.orgId, contactId, "contact.updated");
}

export async function setArchived(a: Actor, ids: string[], archived: boolean) {
  const rows = await db.contact.findMany({ where: { id: { in: ids }, organisationId: a.orgId, mergedIntoId: null }, select: { id: true } });
  await db.contact.updateMany({ where: { id: { in: rows.map((r) => r.id) }, organisationId: a.orgId }, data: { archivedAt: archived ? new Date() : null } });
  for (const r of rows) await activity(a, { type: archived ? "archived" : "restored", summary: archived ? "Archived" : "Restored", contactId: r.id });
  return rows.length;
}

export async function bulk(ctx: Ctx, ids: string[], op: { tag?: string; ownerId?: string }) {
  const rows = await db.contact.findMany({ where: { id: { in: ids }, organisationId: ctx.orgId }, select: { id: true } });
  if (op.ownerId) await assertMember(ctx, op.ownerId);
  for (const { id } of rows) {
    if (op.tag) await addTags(ctx, id, [op.tag]);
    if (op.ownerId) await updateContact({ ...ctx, country: ctx.org.defaultCountry }, id, { ownerId: op.ownerId });
  }
  return rows.length;
}

/** Folds `sourceId` into `targetId`. Empty fields are filled, and nothing the target already has is overwritten. */
export async function mergeContacts(a: Actor, targetId: string, sourceId: string) {
  if (targetId === sourceId) throw badRequest("Choose two different contacts.");
  const [t, s] = [await getContact(a.orgId, targetId), await getContact(a.orgId, sourceId)];
  if (s.mergedIntoId || t.mergedIntoId) throw badRequest("One of these contacts was already merged.");
  await db.$transaction(async (tx) => {
    const fill = Object.fromEntries((["company", "title", "website", "industry", "event"] as const).filter((k) => !t[k] && s[k]).map((k) => [k, s[k]]));
    await tx.contact.update({ where: { id: t.id }, data: fill });
    const have = new Set(t.methods.map((m) => m.kind + m.normalized));
    await tx.contactMethod.createMany({
      data: s.methods.filter((m) => !have.has(m.kind + m.normalized)).map((m) => ({ organisationId: a.orgId, contactId: t.id, kind: m.kind, value: m.value, normalized: m.normalized, isPrimary: m.isPrimary && !t.methods.some((x) => x.kind === m.kind && x.isPrimary) })),
    });
    if (!t.addresses.length && s.addresses[0]) await tx.contactAddress.updateMany({ where: { id: s.addresses[0].id }, data: { contactId: t.id } });
    await tx.contactTag.createMany({ data: s.tags.map((x) => ({ contactId: t.id, tagId: x.tagId })), skipDuplicates: true });
    const move = { where: { contactId: s.id }, data: { contactId: t.id } };
    await tx.contactNote.updateMany(move);
    await tx.attachment.updateMany(move);
    await tx.task.updateMany(move);
    await tx.activityEvent.updateMany(move);
    await tx.cardScan.updateMany(move);
    await tx.whatsAppConversation.updateMany(move);
    await tx.consentRecord.updateMany(move);
    await tx.emailMessage.updateMany(move);
    await tx.leadAssignment.updateMany(move);
    await tx.meeting.updateMany(move);
    await tx.profileInquiry.updateMany(move);
    await tx.contact.update({ where: { id: s.id }, data: { archivedAt: new Date(), mergedIntoId: t.id } });
    await activity(a, { type: "merged", summary: `Merged with ${s.name}${s.company ? ` (${s.company})` : ""}`, contactId: t.id }, tx);
    await audit(a, "contact.merge", { type: "contact", id: t.id }, { from: s.id }, tx);
  });
  await contactChanged(a.orgId, t.id, "contact.updated");
}

/** Permanent erasure. Unlike archiving, this cannot be undone. */
export async function eraseContact(a: Actor, id: string) {
  await getContact(a.orgId, id);
  const convos = await db.whatsAppConversation.findMany({ where: { contactId: id, organisationId: a.orgId }, include: { inbound: { select: { attachmentId: true } } } });
  const scans = await db.cardScan.findMany({ where: { contactId: id, organisationId: a.orgId } });
  const ids = [...convos.flatMap((c) => c.inbound.map((m) => m.attachmentId)), ...scans.flatMap((s) => [s.frontId, s.backId])].filter((x): x is string => Boolean(x));
  const files = await db.attachment.findMany({ where: { organisationId: a.orgId, OR: [{ contactId: id }, { id: { in: ids } }] } });
  await removeFiles(files);
  await db.$transaction(async (tx) => {
    await tx.whatsAppConversation.deleteMany({ where: { id: { in: convos.map((c) => c.id) } } });
    await tx.cardScan.deleteMany({ where: { contactId: id } });
    await tx.emailMessage.deleteMany({ where: { contactId: id } });
    await tx.webhookDelivery.deleteMany({ where: { organisationId: a.orgId, payload: { path: ["data", "id"], equals: id } } });
    await tx.contact.deleteMany({ where: { OR: [{ id }, { mergedIntoId: id }], organisationId: a.orgId } });
    await audit(a, "contact.erased", { type: "contact", id }, undefined, tx);
  });
}

// ───────── Search ─────────

export function contactWhere(orgId: string, f: ContactFilters): Prisma.ContactWhereInput {
  const like = (s: string) => ({ contains: s, mode: "insensitive" as const });
  const and: Prisma.ContactWhereInput[] = [];
  for (const word of (f.q ?? "").split(/\s+/).filter(Boolean).slice(0, 8)) {
    const digits = word.replace(/\D/g, "");
    and.push({
      OR: [
        { name: like(word) },
        { company: like(word) },
        { title: like(word) },
        { event: like(word) },
        { industry: like(word) },
        { methods: { some: { OR: [{ normalized: like(word) }, ...(digits.length >= 4 ? [{ normalized: { contains: digits } }] : [])] } } },
        { addresses: { some: { OR: [{ city: like(word) }, { region: like(word) }] } } },
        { tags: { some: { tag: { name: like(word.replace(/^#/, "")) } } } },
        { notes: { some: { body: like(word), deletedAt: null } } },
      ],
    });
  }
  return {
    organisationId: orgId,
    mergedIntoId: null,
    archivedAt: f.archived === "1" ? { not: null } : null,
    ...(f.status ? { leadStatus: f.status } : {}),
    ...(f.owner ? { ownerId: f.owner === "none" ? null : f.owner } : {}),
    ...(f.event ? { event: { equals: f.event, mode: "insensitive" } } : {}),
    ...(f.industry ? { industry: { equals: f.industry, mode: "insensitive" } } : {}),
    ...(f.tag ? { tags: { some: { tag: { name: normalizeTag(f.tag) } } } } : {}),
    ...(f.city ? { addresses: { some: { city: { equals: f.city, mode: "insensitive" } } } } : {}),
    AND: and,
  };
}

const ORDER: Record<string, Prisma.ContactOrderByWithRelationInput> = { recent: { createdAt: "desc" }, name: { name: "asc" }, company: { company: { sort: "asc", nulls: "last" } }, updated: { updatedAt: "desc" } };

export async function listContacts(orgId: string, f: ContactFilters, p: { page: number; pageSize: number }) {
  const where = contactWhere(orgId, f);
  const [rows, total] = await Promise.all([
    db.contact.findMany({ where, include: contactInclude, orderBy: [ORDER[f.sort ?? "recent"]!, { id: "asc" }], skip: (p.page - 1) * p.pageSize, take: p.pageSize }),
    db.contact.count({ where }),
  ]);
  return { rows, total };
}

export async function filterOptions(orgId: string) {
  const live = { organisationId: orgId, archivedAt: null };
  const [tags, events, cities, industries] = await Promise.all([
    db.tag.findMany({ where: { organisationId: orgId, contacts: { some: {} } }, orderBy: { name: "asc" }, take: 500 }),
    db.contact.findMany({ where: { ...live, event: { not: null } }, distinct: ["event"], select: { event: true }, take: 200 }),
    db.contactAddress.findMany({ where: { organisationId: orgId, city: { not: null }, contact: { archivedAt: null } }, distinct: ["city"], select: { city: true }, take: 300 }),
    db.contact.findMany({ where: { ...live, industry: { not: null } }, distinct: ["industry"], select: { industry: true }, take: 200 }),
  ]);
  return { tags: tags.map((t) => t.name), events: events.map((e) => e.event!), cities: cities.map((c) => c.city!), industries: industries.map((c) => c.industry!) };
}
