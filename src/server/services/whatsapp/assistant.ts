import type { CardScan, InboundMessage, WhatsAppConversation } from "@/generated/prisma/client";
import { type Extraction, finish, LOW_CONFIDENCE } from "@/lib/card-parse";
import { mobileOf, normalizeEmail, normalizeTag, normalizeWebsite, splitNumbers } from "@/lib/normalize";
import { eventNow } from "@/lib/prefs";
import { formatWhen, parseReminder } from "@/lib/when";
import { transcribe, transcriptionConfigured } from "../../adapters/ai";
import { randomToken } from "../../crypto";
import { db } from "../../db";
import { env } from "../../env";
import { AppError } from "../../errors";
import { hasRole } from "@/server/auth/roles";
import { redis } from "../../redis";
import { teamOptions } from "../accounts";
import { addNote, addTags, cardOf, contactInclude, type findDuplicates, listContacts, phonesIn, updateContact } from "../contacts";
import { getFile, readFileData } from "../files";
import { prefsOf } from "../prefs";
import { addBack, createScan, discardScan, draftFrom, readNow, sameCard, saveScan } from "../scans";
import { contactInput, contactPatch } from "../schemas";
import { createTask, updateTask } from "../tasks";
import { contactCard, sendButtons, sendContactCard, sendText } from "./outbound";
import { ownerOf } from "./shared";

const MENU = `Here is what you can send me:

📇 A photo of a business card, to save a contact
📝 *note* Interested in the annual plan
🏷️ *#expo2026 #hot*, to tag the last contact
⏰ *remind me* to call Priya on Friday at 4 pm
🔎 *find* Priya, or *find* hot leads in Pune
👤 *assign to* Ravi
✅ *tasks*, to see what is open

A voice note works too, where transcription is set up.`;

/** What the last few messages were about. Kept short so an old card never collects a new note. */
type State = {
  scanId?: string;
  contactId?: string;
  at?: number;
  awaitingBack?: string;
  awaitingBackUntil?: number;
  pending?: { kind: "when"; title: string; contactId?: string; options: string[]; key: string } | { kind: "who"; action: Action; choices: { id: string; name: string }[] };
};
type Action = { type: "note"; text: string } | { type: "tag"; tags: string[] } | { type: "assign"; ownerId: string; name: string };
const FRESH_MS = 10 * 60_000;
/** How long a card waits for its back side before the front is read alone. */
const BACK_WAIT_MS = 2 * 60_000;

type Person = { aiAllowed: boolean; orgId: string; userId: string; name: string; zone: string; locale: string; country: string; canWrite: boolean; bulk: boolean };
type Turn = { card: (x: NonNullable<ReturnType<typeof contactCard>>) => Promise<unknown>; p: Person; c: WhatsAppConversation; m: InboundMessage; state: State; say: (t: string) => Promise<unknown>; ask: (t: string, b: { id: string; title: string }[]) => Promise<unknown> };

/** Handles a teammate's messages one at a time and in order, so a note never overtakes its photo. */
export async function runAssistant(conversationId: string) {
  const lock = `assistant:${conversationId}`;
  const mine = randomToken(8);
  if (!(await redis().set(lock, mine, "PX", 120_000, "NX"))) throw new Error("Another message from this person is being handled.");
  try {
    for (let i = 0; i < 50; i++) {
      const m = await db.inboundMessage.findFirst({ where: { conversationId, handledAt: null }, orderBy: [{ sentAt: "asc" }, { createdAt: "asc" }] });
      if (!m || m.mediaStatus === "PENDING") return;
      const claimed = await db.inboundMessage.updateMany({ where: { id: m.id, handledAt: null }, data: { handledAt: new Date() } });
      if (!claimed.count) continue;
      await handle(m);
      await redis().pexpire(lock, 120_000);
    }
  } finally {
    if ((await redis().get(lock)) === mine) await redis().del(lock);
  }
}

async function personFor(c: WhatsAppConversation): Promise<Person | null> {
  // On the company's card number the sender decides, checked again for every message.
  const userId = c.sharedKey ? (await ownerOf(c))?.id : (await db.memberPhoneLink.findFirst({ where: { organisationId: c.organisationId, verifiedAt: { not: null }, OR: [{ waId: c.waId ?? "-" }, { bsuid: c.bsuid ?? "-" }] } }))?.userId;
  if (!userId) return null;
  const member = await db.membership.findUnique({ where: { organisationId_userId: { organisationId: c.organisationId, userId } }, include: { user: true, organisation: true } });
  if (member?.status !== "ACTIVE") return null;
  const { user, organisation: org } = member;
  return { aiAllowed: org.aiAllowed, orgId: org.id, userId, name: user.name, zone: user.timezone, locale: user.locale, country: org.defaultCountry, canWrite: hasRole(member.role, "MEMBER"), bulk: org.bulkScanEnabled };
}

async function handle(m: InboundMessage) {
  const c = await db.whatsAppConversation.findUniqueOrThrow({ where: { id: m.conversationId } });
  const p = await personFor(c);
  if (!p) return;
  const key = { organisationId_userId: { organisationId: p.orgId, userId: p.userId } };
  const saved = await db.assistantState.findUnique({ where: key });
  const state: State = saved && saved.expiresAt > new Date() ? (saved.state as State) : {};
  if (state.at && Date.now() - state.at > FRESH_MS) {
    delete state.scanId;
    delete state.contactId;
  }
  if (state.awaitingBackUntil && state.awaitingBackUntil < Date.now()) {
    delete state.awaitingBack;
    delete state.awaitingBackUntil;
  }
  let n = 0;
  const actor = { orgId: p.orgId, userId: null };
  const t: Turn = {
    p, c, m, state,
    say: (text) => sendText(actor, c.id, text, `reply:${m.id}:${n++}`),
    card: (x) => sendContactCard(actor, c.id, x, `reply:${m.id}:${n++}`),
    ask: (text, buttons) => sendButtons(actor, c.id, text, buttons, `reply:${m.id}:${n++}`),
  };
  try {
    await route(t);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    await t.say(e.message).catch(() => undefined);
  }
  const data = { state: state as object, expiresAt: new Date(Date.now() + 24 * 3600_000) };
  await db.assistantState.upsert({ where: key, create: { organisationId: p.orgId, userId: p.userId, ...data }, update: data });
}

const about = (s: State, x: { scanId?: string; contactId?: string }) => Object.assign(s, { scanId: undefined, contactId: undefined }, x, { at: Date.now() });

async function route(t: Turn) {
  const { p, m } = t;
  if (m.mediaStatus === "FAILED") return t.say(`I could not download that file. ${m.mediaError ?? ""} Please send it again.`);
  const button = (m.payload as { interactive?: { button_reply?: { id: string } } } | null)?.interactive?.button_reply?.id;
  if (button) return pressed(t, button);
  if (!p.canWrite && m.type !== "text") return t.say("Your role can view contacts but not add them.");
  if (m.type === "image" && m.attachmentId) return photo(t, m.attachmentId);
  if (m.type === "audio" && m.attachmentId) {
    if (!transcriptionConfigured()) return t.say("I saved your voice note, but transcription is not set up on this server. Please type it instead.");
    if (!p.aiAllowed) return t.say("I saved your voice note. AI data sharing is off for this workspace, so I cannot turn it into text. Please type it instead.");
    const f = await getFile(p.orgId, m.attachmentId);
    const heard = await transcribe(await readFileData(f), f.fileName, f.mimeType).catch(() => null);
    if (!heard) return t.say("I could not transcribe that voice note. Please try again or type it.");
    await db.inboundMessage.update({ where: { id: m.id }, data: { text: heard } });
    await t.say(`I heard: "${heard}"`);
    return words(t, heard);
  }
  if (m.type === "document" && m.attachmentId) {
    // People also send a card as a file, to keep its quality.
    if ((await getFile(p.orgId, m.attachmentId)).mimeType.startsWith("image/")) return photo(t, m.attachmentId);
    const about = await currentContact(t);
    if (!about) return t.say("Which contact is this file for? Save or find the contact first, then send the file again.");
    await db.attachment.updateMany({ where: { id: m.attachmentId, organisationId: p.orgId }, data: { contactId: about.id } });
    return t.say("Saved the file on that contact.");
  }
  if (m.text) return words(t, m.text);
  return t.say("I can read card photos, text, voice notes and documents. Type menu to see examples.");
}

async function photo(t: Turn, attachmentId: string, again = false) {
  const { p, m, state } = t;
  const actor = { orgId: p.orgId, userId: p.userId };
  const caption = again ? "" : (m.text?.trim() ?? "");
  const target = state.awaitingBack ?? (/^back\b/i.test(caption) ? state.scanId : undefined);
  if (target) {
    delete state.awaitingBack;
    delete state.awaitingBackUntil;
    await addBack(actor, target, attachmentId);
    about(state, { scanId: target });
    return p.bulk ? undefined : t.say("Got the back. Reading both sides now.");
  }
  const prefs = await prefsOf(p.orgId, p.userId);
  if (prefs.duplicates && !again) {
    const same = await sameCard(p.orgId, (await getFile(p.orgId, attachmentId)).sha256);
    if (same) {
      if (same.contactId) about(state, { contactId: same.contactId });
      return t.ask(`You already sent me this photo${same.name ? `: ${same.name}` : ""}. I did not count it as a new scan.\n${env().APP_URL}${same.contactId ? `/contacts/${same.contactId}` : `/scans/${same.scanId}`}`, [{ id: `again:${attachmentId}`, title: "Scan it again" }]);
    }
  }
  const wait = prefs.bothSides && !p.bulk;
  const scan = await createScan(actor, { frontId: attachmentId, note: caption || null, event: eventNow(prefs, p.zone), source: "whatsapp", waitMs: wait ? BACK_WAIT_MS : undefined });
  about(state, { scanId: scan.id });
  if (wait) {
    state.awaitingBack = scan.id;
    state.awaitingBackUntil = Date.now() + BACK_WAIT_MS;
    return t.ask("Got the front. Now send a photo of the back.", [{ id: `noback:${scan.id}`, title: "No back side" }]);
  }
  if (!p.bulk) await t.say("Got it. Reading the card now.");
}

/** Good enough to save without asking: a clear name, and at least one clear number or email with none in doubt. */
export function readsClearly(e: Extraction) {
  const ways = [...e.phones, ...e.emails];
  return (e.fields.name?.confidence ?? 0) >= LOW_CONFIDENCE && ways.length > 0 && ways.every((f) => f.confidence >= LOW_CONFIDENCE);
}

/**
 * Called by the worker when a card sent on WhatsApp has been read. A card that
 * came to the company's card number is saved at once when it reads clearly and
 * is nobody known. The answer goes to the thread the photo came from.
 */
export async function announceScan(scanId: string) {
  const scan = await db.cardScan.findUnique({ where: { id: scanId } });
  if (!scan || scan.source !== "whatsapp" || !scan.createdById) return;
  const photo = scan.frontId ? await db.inboundMessage.findFirst({ where: { organisationId: scan.organisationId, attachmentId: scan.frontId }, include: { conversation: true } }) : null;
  const c = photo?.conversation;
  const p = c?.isAssistant ? await personFor(c) : null;
  if (!c || p?.userId !== scan.createdById) return;
  const actor = { orgId: scan.organisationId, userId: null };
  const key = `scan:${scan.id}:${scan.updatedAt.getTime()}`;
  const link2 = `${env().APP_URL}/scans/${scan.id}`;
  if (scan.status === "FAILED") return sendText(actor, c.id, `I could not read that card. ${scan.error ?? ""}\n\nSend a clearer photo, or enter it here: ${link2}`, key);
  const e = scan.extraction as Extraction;
  const prefs = c.sharedKey ? await prefsOf(p.orgId, p.userId) : null;
  if (prefs?.autoSave && p.canWrite && readsClearly(e)) {
    const r = await trySave(p, scan);
    if ("saved" in r) {
      // A message with a button holds less text than one without. The link and the hint must not be cut off.
      const end = `${warnings(e)}\n\n${env().APP_URL}/contacts/${r.saved}\n\n${HOW_TO_FIX}`;
      const body = `✅ Saved to your account.\n\n${details(e, scan.note).slice(0, 990 - end.length)}${end}`;
      const button = await phoneButton(p, r.saved);
      return button.length ? sendButtons(actor, c.id, body, button, key) : sendText(actor, c.id, body, key);
    }
    if ("same" in r) return sendButtons(actor, c.id, `${details(e, scan.note)}\n\n${sameText(r.same)}`, sameButtons(scan.id, r.same), key);
  }
  if (p.bulk) return sendText(actor, c.id, `Read ${e.fields.name?.value ?? "a card with no clear name"}. Review it here: ${link2}`, key);
  return sendButtons(actor, c.id, summary(e, scan.note), reviewButtons(scan.id, Boolean(e.fields.name), Boolean(scan.backId)), key);
}

const reviewButtons = (id: string, canSave: boolean, hasBack: boolean) => [...(canSave ? [{ id: `save:${id}`, title: "Save contact" }] : []), ...(hasBack ? [] : [{ id: `back:${id}`, title: "Add back side" }]), { id: `drop:${id}`, title: "Discard" }];

/** Offered only where the card can be saved, which takes a number with its country code. */
async function phoneButton(p: Person, contactId: string) {
  const c = await db.contact.findFirst({ where: { id: contactId, organisationId: p.orgId }, include: contactInclude });
  return c && contactCard(await cardOf(p.orgId, p.userId, c)) ? [{ id: `card:${contactId}`, title: "Save to phone" }] : [];
}

const HOW_TO_FIX = "To correct something, reply like this: name: Priya Sharma";
function details(e: Extraction, note?: string | null) {
  const f = e.fields;
  const { mobile, phones } = splitNumbers(e.phones.map((x) => x.value));
  const rows = [["Name", f.name?.value], ["Company", f.company?.value], ["Designation", f.title?.value], ["Mobile", mobile], ["Phone", phones.join(", ")], ["Email", e.emails.map((x) => x.value).join(", ")], ["Website", f.website?.value], ["Address", f.address?.value], ["City", f.city?.value], ["State", f.region?.value], ["Note", note]].filter(([, v]) => v);
  return rows.map(([k, v]) => `*${k}:* ${v}`).join("\n").slice(0, 700);
}
const warnings = (e: Extraction) => (e.issues.length ? `\n\n⚠️ Please check:\n${e.issues.map((i) => `• ${i}`).join("\n")}`.slice(0, 250) : "");
const summary = (e: Extraction, note?: string | null) => `${details(e, note)}${warnings(e)}\n\n${HOW_TO_FIX}`;

async function pressed(t: Turn, id: string) {
  const { p, state } = t;
  const actor = { orgId: p.orgId, userId: p.userId, country: p.country };
  const [verb, a, b] = id.split(":");
  if (verb === "card" && a) {
    const c = await db.contact.findFirst({ where: { id: a, organisationId: p.orgId, archivedAt: null }, include: contactInclude });
    if (!c) return t.say("I can no longer find that contact.");
    const card = contactCard(await cardOf(p.orgId, p.userId, c));
    return card ? t.card(card) : t.say(`This contact has no number that can go on a contact card. Add one, for example mobile: 9876543210\n${env().APP_URL}/contacts/${a}`);
  }
  if (!p.canWrite) return t.say("Your role can view contacts but not change them.");
  if ((verb === "save" || verb === "new") && a) return save(t, a, verb === "new" ? { action: "new" } : { action: "ask" });
  if (verb === "update" && a && b) return save(t, a, { action: "update", contactId: b });
  if (verb === "back" && a) {
    state.awaitingBack = a;
    state.awaitingBackUntil = Date.now() + FRESH_MS;
    return t.say("Send a photo of the back.");
  }
  if (verb === "noback" && a) {
    if (state.awaitingBack === a) delete state.awaitingBack;
    const waiting = await db.cardScan.findFirst({ where: { id: a, organisationId: p.orgId, status: "QUEUED" } });
    if (!waiting) return t.say("This card has already been read.");
    await readNow(actor, a);
    return t.say("Got it. Reading the card now.");
  }
  if (verb === "again" && a) {
    const f = await db.attachment.findFirst({ where: { id: a, organisationId: p.orgId, uploadedById: null } });
    return f ? photo(t, a, true) : t.say("That photo is no longer stored. Please send it again.");
  }
  if (verb === "drop" && a) {
    await discardScan(actor, a);
    about(state, {});
    return t.say("Discarded.");
  }
  if (verb === "done" && a) {
    const task = await updateTask(actor, a, { status: "DONE" });
    return t.say(`Done: ${task.title}`);
  }
  if (verb === "when" && state.pending?.kind === "when") {
    const q = state.pending;
    const at = q.options[Number(a)];
    if (b !== q.key.slice(-8) || !at) return t.say("That choice has expired. Please send the reminder again.");
    delete state.pending;
    return remind(t, q.title, new Date(at), q.contactId, q.key);
  }
  if (verb === "who" && state.pending?.kind === "who") {
    const q = state.pending;
    const pick = q.choices[Number(a)];
    if (pick) return act(t, q.action, pick.id, pick.name);
  }
  return t.say("That choice has expired. Type menu to see what you can do.");
}

async function save(t: Turn, scanId: string, choice: Parameters<typeof saveScan>[3]) {
  const { p, state } = t;
  const scan = await db.cardScan.findFirst({ where: { id: scanId, organisationId: p.orgId } });
  if (!scan) return t.say("I can no longer find that card.");
  const r = await trySave(p, scan, choice);
  if ("problem" in r) return t.say(`I cannot save this yet. ${r.problem} Reply with the correct value, for example name: Priya Sharma`);
  if ("same" in r) return t.ask(sameText(r.same), sameButtons(scanId, r.same));
  about(state, { contactId: r.saved });
  const text = `Saved ${r.name}.\n${env().APP_URL}/contacts/${r.saved}\n\nSend a note, a #tag, or "remind me to call on Friday at 4 pm".`;
  const button = await phoneButton(p, r.saved);
  return button.length ? t.ask(text, button) : t.say(text);
}

type Same = Awaited<ReturnType<typeof findDuplicates>>[number];
const sameText = (d: Same) => `You may already have this person: ${d.name}${d.company ? `, ${d.company}` : ""}. ${d.reason}.`;
const sameButtons = (scanId: string, d: Same) => [{ id: `update:${scanId}:${d.id}`, title: "Update existing" }, { id: `new:${scanId}`, title: "Save as new" }];

async function trySave(p: Person, scan: CardScan, choice: Parameters<typeof saveScan>[3] = { action: "ask" }): Promise<{ saved: string; name: string } | { same: Same } | { problem: string }> {
  const parsed = contactInput.safeParse(clean(draftFrom(scan)));
  if (!parsed.success) return { problem: parsed.error.issues[0]?.message ?? "" };
  try {
    return { saved: await saveScan({ orgId: p.orgId, userId: p.userId, country: p.country }, scan.id, parsed.data, choice, "whatsapp"), name: parsed.data.name };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    return e.code === "duplicates" ? { same: (e.details as { duplicates: Same[] }).duplicates[0]! } : { problem: e.message };
  }
}

/** Leaves out values that would block a save, since the person already saw them flagged. */
const clean = (d: ReturnType<typeof draftFrom>) => ({ ...d, website: d.website && normalizeWebsite(d.website), phones: d.phones.filter((x) => x.replace(/\D/g, "").length >= 5).slice(0, 10), emails: d.emails.filter(normalizeEmail).slice(0, 10), leadStatus: "NEW" });

const NOT_MOBILE = "That is not an Indian mobile number. Send 10 digits, for example mobile: 9876543210. For a landline, write phone: and the number.";
const FIELD = /^\s*(name|company|title|designation|phone|mobile|email|website|address|city|state|country)\s*[:=]\s*(.+)$/i;

async function correct(t: Turn, lines: RegExpExecArray[]) {
  const { p, state } = t;
  const scan = state.scanId ? await db.cardScan.findFirst({ where: { id: state.scanId, organisationId: p.orgId, status: "NEEDS_REVIEW" } }) : null;
  if (!scan) return correctSaved(t, lines);
  const e = structuredClone(scan.extraction) as unknown as Extraction;
  for (const [, rawKey, rawValue] of lines) {
    const value = rawValue!.trim();
    const f = { value, confidence: 1, side: "front" as const };
    const k = rawKey!.toLowerCase();
    if (k === "mobile" && !mobileOf(value)) {
      await t.say(NOT_MOBILE);
      return true;
    }
    if (k === "mobile" || k === "phone") {
      const now = splitNumbers(e.phones.map((x) => x.value)).mobile;
      const isNow = (x: { value: string }) => mobileOf(x.value) === now;
      e.phones = k === "mobile" ? [f, ...e.phones.filter((x) => !(now && isNow(x)))] : [...e.phones.filter((x) => now && isNow(x)).slice(0, 1), f];
    }
    else if (k === "email") e.emails = [f];
    else e.fields[({ designation: "title", state: "region" }[k] ?? k) as keyof Extraction["fields"]] = f;
  }
  const next = finish({ ...e, issues: [] });
  await db.cardScan.update({ where: { id: scan.id }, data: { extraction: next } });
  await t.ask(summary(next, scan.note), reviewButtons(scan.id, Boolean(next.fields.name), Boolean(scan.backId)));
  return true;
}

/** The same corrections for a card that is already a contact. */
async function correctSaved(t: Turn, lines: RegExpExecArray[]) {
  const { p } = t;
  const c = await currentContact(t);
  if (!c) return false;
  const patch: Record<string, unknown> = {};
  for (const [, rawKey, rawValue] of lines) {
    const k = rawKey!.toLowerCase();
    const v = rawValue!.trim();
    if (k === "mobile" && !mobileOf(v)) {
      await t.say(NOT_MOBILE);
      return true;
    }
    if (k === "mobile") patch.mobile = v;
    // With several numbers it is not clear which one is meant, so none is lost.
    else if (k === "phone") patch.phones = phonesIn(c.methods).length > 1 ? [...phonesIn(c.methods).map((m) => m.value), v] : [v];
    else if (k === "email") patch.emails = [v, ...c.methods.filter((m) => m.kind === "EMAIL").slice(1).map((m) => m.value)];
    else patch[{ designation: "title", state: "region" }[k] ?? k] = v;
  }
  const ok = contactPatch.safeParse(patch);
  if (!ok.success) {
    await t.say(ok.error.issues[0]?.message ?? "I cannot use that value.");
    return true;
  }
  await updateContact({ orgId: p.orgId, userId: p.userId, country: p.country }, c.id, ok.data, "whatsapp");
  await t.say(`Corrected ${lines.map((l) => l[1]!.toLowerCase()).join(", ")} for ${ok.data.name ?? c.name}.`);
  return true;
}

/** The contact being talked about: named last, or made from the last card. */
async function currentContact({ p, state }: Turn) {
  const id = state.contactId ?? (state.scanId ? (await db.cardScan.findFirst({ where: { id: state.scanId, organisationId: p.orgId, status: "SAVED" }, select: { contactId: true } }))?.contactId : null);
  return id ? db.contact.findFirst({ where: { id, organisationId: p.orgId, archivedAt: null }, include: contactInclude }) : null;
}

async function words(t: Turn, raw: string) {
  const { p, state } = t;
  const text = raw.trim();
  const low = text.toLowerCase();
  if (/^(menu|main menu|help|hi|hello|hey|start)[!.]?$/.test(low)) return t.say(MENU);

  const find = /^(?:find|search(?: for)?|show(?: me)?|who is|who's)\s+(.+)/i.exec(text);
  if (find) return search(t, find[1]!);
  if (/^(my )?tasks\??$/.test(low)) {
    const open = await db.task.findMany({ where: { organisationId: p.orgId, ownerId: p.userId, status: { in: ["OPEN", "IN_PROGRESS"] } }, orderBy: { dueAt: { sort: "asc", nulls: "last" } }, take: 10 });
    if (!open.length) return t.say("You have no open tasks.");
    return t.ask(`Your open tasks:\n\n${open.map((x, i) => `${i + 1}. ${x.title}${x.dueAt ? ` (${formatWhen(x.dueAt, p.zone, p.locale)})` : ""}`).join("\n")}`, open.slice(0, 3).map((x, i) => ({ id: `done:${x.id}`, title: `Finish number ${i + 1}` })));
  }
  if (!p.canWrite) return t.say("Your role can search contacts but not change them.");

  const fields = text.split("\n").map((l) => FIELD.exec(l));
  if (fields.length && fields.every(Boolean) && (await correct(t, fields as RegExpExecArray[]))) return;
  if (/^save$/.test(low) && state.scanId) return save(t, state.scanId, { action: "ask" });

  if (/^(?:please\s+|can you\s+)?(?:remind me|set (?:a )?reminder|(?:create |add )?(?:a )?(?:follow[- ]?up|task)\b)/i.test(text)) return reminder(t, text);

  const assign = /^assign(?:\s+(?:this|it|him|her|them))?\s+to\s+(.+)/i.exec(text);
  if (assign) {
    const wanted = assign[1]!.trim().toLowerCase();
    const team = (await teamOptions(p.orgId)).filter((u) => (wanted === "me" ? u.id === p.userId : u.name.toLowerCase().includes(wanted)));
    if (team.length !== 1) return t.say(team.length ? `More than one teammate matches: ${team.map((u) => u.name).join(", ")}. Use the full name.` : `No teammate is called "${assign[1]!.trim()}".`);
    return onCurrent(t, { type: "assign", ownerId: team[0]!.id, name: team[0]!.name });
  }
  if (/^(#[\p{L}\p{N}_-]+[\s,]*)+$/u.test(text) || /^tag\s+/i.test(text)) {
    const tags = text.replace(/^tag\s+(with\s+)?/i, "").split(/[\s,]+/).map(normalizeTag).filter(Boolean);
    return onCurrent(t, { type: "tag", tags });
  }
  if (state.pending?.kind === "who") {
    const { rows } = await listContacts(p.orgId, { q: text }, { page: 1, pageSize: 3 });
    if (rows.length === 1) return act(t, state.pending.action, rows[0]!.id, rows[0]!.name);
    if (!rows.length) return t.say(`I found nobody matching "${text}". Try another name, or type menu.`);
    state.pending.choices = rows.map((r) => ({ id: r.id, name: r.name }));
    return t.ask("Which one?", rows.map((r, i) => ({ id: `who:${i}`, title: r.name })));
  }
  const body = text.replace(/^(?:add\s+)?note\b[\s:,-]*/i, "").trim();
  if (!body) return t.say("Write the note after the word note, for example: note Wants a demo in January");
  return onCurrent(t, { type: "note", text: body });
}

/** Applies an action to the record being discussed. With none, or more than one, it asks instead of guessing. */
async function onCurrent(t: Turn, action: Action) {
  const { p, state } = t;
  const c = await currentContact(t);
  if (c) return act(t, action, c.id, c.name);
  if (state.scanId) {
    const waiting = await db.cardScan.findMany({ where: { organisationId: p.orgId, createdById: p.userId, source: "whatsapp", status: { in: ["QUEUED", "PROCESSING", "NEEDS_REVIEW"] }, createdAt: { gt: new Date(Date.now() - FRESH_MS) } } });
    if (waiting.length > 1 && !(waiting.some((s) => s.id === state.scanId) && action.type === "assign")) {
      return t.say(`You have ${waiting.length} cards waiting. Save the right one first, then send this again so it goes to the right person.`);
    }
    const scan = waiting.find((s) => s.id === state.scanId);
    if (scan && action.type === "note") {
      await db.cardScan.update({ where: { id: scan.id }, data: { note: [scan.note, action.text].filter(Boolean).join("\n") } });
      return t.say("Added to the card. It will be saved with the contact.");
    }
    if (scan) return t.say("Save the card first, then send this again.");
  }
  state.pending = { kind: "who", action, choices: [] };
  return t.say(`Who is this ${action.type === "assign" ? "assignment" : action.type} for? Reply with a name.`);
}

async function act(t: Turn, action: Action, contactId: string, name: string) {
  const { p, state } = t;
  const actor = { orgId: p.orgId, userId: p.userId, country: p.country };
  delete state.pending;
  about(state, { contactId });
  if (action.type === "note") {
    await addNote(actor, contactId, action.text, "whatsapp");
    return t.say(`Note added to ${name}.`);
  }
  if (action.type === "tag") {
    await addTags(actor, contactId, action.tags);
    return t.say(`Tagged ${name} with ${action.tags.map((x) => `#${x}`).join(" ")}.`);
  }
  await updateContact(actor, contactId, { ownerId: action.ownerId }, "whatsapp");
  return t.say(`${name} is now assigned to ${action.name}.`);
}

async function search(t: Turn, q: string) {
  const { ask } = await import("../ask");
  const r = await ask(t.p.orgId, q, { page: 1, pageSize: 5 });
  if (!r.total) return t.say(`I found nobody matching "${q}".`);
  if (r.total === 1) about(t.state, { contactId: r.rows[0]!.id });
  const list = r.rows.map((c) => `*${c.name}*${c.company ? `, ${c.company}` : ""}\n${[...c.methods.map((m) => m.value), c.addresses[0]?.city].filter(Boolean).slice(0, 3).join(" · ")}`).join("\n\n");
  return t.say(`${r.total === 1 ? "Found one" : `Found ${r.total}`} (${r.understood.join(", ")}):\n\n${list}${r.total > 5 ? `\n\nSee all: ${env().APP_URL}/contacts?ask=${encodeURIComponent(q)}` : ""}`);
}

async function reminder(t: Turn, text: string) {
  const { p, m, state } = t;
  const r = parseReminder(text, p.zone);
  if (!r.title) return t.say("What should I remind you about? For example: remind me to call Priya on Friday at 4 pm");
  if (!r.dueAt) return t.say("When? Send it again with a day and time, for example: remind me to call Priya on Friday at 4 pm");
  const contactId = await contactIn(p.orgId, r.title, (await currentContact(t))?.id);
  const key = `wa:${m.providerId}`;
  if (!r.unclear.length) return remind(t, r.title, r.dueAt, contactId, key);
  state.pending = { kind: "when", title: r.title, contactId, options: r.options.map((o) => o.toISOString()), key };
  const label = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: p.zone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(d).replace(/, /g, " ");
  return t.ask(`"${r.title}": please confirm the time, because ${r.unclear.join(" and ")}.\n\n${r.options.map((o) => `• ${formatWhen(o, p.zone, p.locale)}`).join("\n")}\n\nIf none is right, send the reminder again with the full date and time.`, r.options.slice(0, 3).map((o, i) => ({ id: `when:${i}:${key.slice(-8)}`, title: label(o) })));
}

/** Links a task to a contact only when exactly one saved contact is named in it. */
export async function contactIn(orgId: string, title: string, fallback?: string) {
  const names = title.match(/\b\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)*/gu)?.filter((w) => !/^(call|email|meet|send|follow|message|ask|check|visit|whatsapp)$/i.test(w)) ?? [];
  for (const n of names) {
    const hits = await db.contact.findMany({ where: { organisationId: orgId, archivedAt: null, OR: [{ name: { equals: n, mode: "insensitive" } }, { name: { startsWith: `${n} `, mode: "insensitive" } }] }, take: 2, select: { id: true } });
    if (hits.length === 1) return hits[0]!.id;
    if (hits.length > 1) return undefined;
  }
  return names.length ? undefined : fallback;
}

async function remind(t: Turn, title: string, at: Date, contactId: string | undefined, dedupeKey: string) {
  const { p } = t;
  const task = await createTask({ orgId: p.orgId, userId: p.userId }, { title, dueAt: at, contactId, dedupeKey });
  const linked = task.contactId ? await db.contact.findUnique({ where: { id: task.contactId }, select: { name: true } }) : null;
  return t.say(`Reminder set: ${task.title}\n${formatWhen(at, p.zone, p.locale)}${linked ? `\nLinked to ${linked.name}` : ""}`);
}
