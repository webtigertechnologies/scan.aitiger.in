import { Resolver } from "node:dns/promises";
import sharp from "sharp";
import { z } from "zod";
import { cleanHost, type CardData, checkGstin, EMPTY, fullCard, isGoogleReviewUrl, isLocalHost, mediaIds, slugOf, SOCIAL_KEYS, SOCIALS, socialUrl, upiOk, VERIFY_PREFIX, visible } from "@/lib/card";
import { normalizePhone, normalizeWebsite } from "@/lib/normalize";
import { audit } from "../audit";
import type { Ctx } from "../auth/session";
import { randomToken } from "../crypto";
import { db, Prisma } from "../db";
import { env } from "../env";
import { AppError, badRequest, conflict, notFound } from "../errors";
import { addNote, createContact, findDuplicates } from "./contacts";
import { readFileData, saveFile } from "./files";
import { contactInput } from "./schemas";

// ───────── What a card may hold ─────────

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`);
/** Text that must pass `fix`, which returns the cleaned value or null. Empty stays empty. */
const fixed = (max: number, fix: (v: string) => string | null, message: string) =>
  text(max).transform((v, c) => {
    const out = v ? fix(v) : "";
    if (out === null) c.addIssue({ code: "custom", message });
    return out ?? "";
  });
const url = fixed(500, normalizeWebsite, "Enter a valid web address.");
const mail = fixed(254, (v) => (z.email().safeParse(v).success ? v : null), "Enter a valid email address.");
const phone = fixed(30, (v) => (v.replace(/\D/g, "").length >= 5 ? v : null), "Enter a valid phone number.");
const social = (k: (typeof SOCIAL_KEYS)[number]) => fixed(300, (v) => socialUrl(k, v), `Enter your ${SOCIALS[k].name} username or a ${SOCIALS[k].name} link.`);
const id = z.string().max(40);

export const cardInput = z.object({
  name: text(100).min(1, "Enter your name."), title: text(150), about: text(2000), city: text(100), region: text(100), country: text(100),
  media: z.enum(["photo", "video"]), photoId: id, videoId: id,
  business: z.object({ name: text(150), logoId: id, industry: text(100), about: text(2000), phone, email: mail, website: url, address: text(500), hours: text(300) }),
  phone, whatsapp: phone, email: mail, website: url,
  socials: z.object({ linkedin: social("linkedin"), instagram: social("instagram"), facebook: social("facebook"), x: social("x"), youtube: social("youtube"), telegram: social("telegram") }),
  buttons: z.array(z.object({ label: text(40).min(1, "Give the button a name."), url: url.refine(Boolean, "Enter the button's link.") })).max(10, "Use at most 10 buttons."),
  products: z.array(z.object({ name: text(100).min(1, "Give the product a name."), detail: text(500), price: text(40), url, imageId: id })).max(30, "List at most 30 products."),
  gst: z.object({ number: text(20).toUpperCase().superRefine((v, c) => { const r = v ? checkGstin(v) : null; if (r && !r.ok) c.addIssue({ code: "custom", message: r.why }); }), show: z.boolean() }),
  pay: z.object({ upi: fixed(330, (v) => (upiOk(v) ? v : null), "Enter a valid UPI ID, such as name@bank."), name: text(150), bank: text(100), account: fixed(34, (v) => (/^[\dA-Za-z ]{5,34}$/.test(v) ? v : null), "Enter a valid account number."), ifsc: text(11).toUpperCase().refine((v) => !v || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), "Enter a valid IFSC, such as HDFC0001234."), link: url }),
  reviews: z.object({ url: url.refine((v) => !v || isGoogleReviewUrl(v), "Paste the review link from your Google Business Profile.") }),
  inquiry: z.object({ on: z.boolean(), title: text(80), email: z.boolean(), message: z.boolean() }),
}) satisfies z.ZodType<CardData, unknown>;

// ───────── Every person's own card ─────────

/** The person's card in this workspace. Made on first use, unpublished, with an address from their name. */
export async function myCard(ctx: Pick<Ctx, "orgId" | "userId" | "user" | "org">) {
  const where = { organisationId_userId: { organisationId: ctx.orgId, userId: ctx.userId } };
  const include = { domain: true } as const;
  for (let i = 0; i < 6; i++) {
    const p = await db.digitalProfile.findUnique({ where, include });
    if (p) return { ...p, card: fullCard(p.card) };
    const org = await db.organisation.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { kind: true } });
    const card: CardData = { ...EMPTY, name: ctx.user.name, email: ctx.user.email ?? "", phone: ctx.user.phone ?? "", business: { ...EMPTY.business, name: org.kind === "TEAM" ? ctx.org.name : "" } };
    const base = slugOf(ctx.user.name);
    const slug = i === 0 ? base : `${base}-${i < 3 ? i + 1 : randomToken(4).replace(/[^a-z0-9]/gi, "").toLowerCase() || i}`;
    // Fails when the address is taken or another tab was first. Either way, look again.
    await db.digitalProfile.create({ data: { organisationId: ctx.orgId, userId: ctx.userId, slug, card } }).catch((e) => {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    });
  }
  throw new Error("could not choose a card address");
}

export async function saveCard(ctx: Ctx, slug: string, card: CardData) {
  const p = await myCard(ctx);
  const taken = await db.digitalProfile.findUnique({ where: { slug }, select: { id: true } });
  if (taken && taken.id !== p.id) throw conflict("That card address is taken. Choose another.");
  const ids = [...new Set(mediaIds(card))];
  const mine = await db.attachment.count({ where: { id: { in: ids }, organisationId: ctx.orgId, uploadedById: ctx.userId, kind: "profile" } });
  if (mine !== ids.length) throw badRequest("One of the pictures is no longer there. Upload it again.");
  await db.digitalProfile.update({ where: { id: p.id }, data: { slug, card } });
  return card;
}

export async function setPublished(ctx: Ctx, published: boolean) {
  const p = await myCard(ctx);
  await db.digitalProfile.update({ where: { id: p.id }, data: { published } });
  await audit(ctx, published ? "card.published" : "card.unpublished", { type: "card", id: p.id });
}

const SHAPES = { photo: { width: 500, height: 500, fit: "cover", position: "attention" }, product: { width: 800, height: 600, fit: "cover" }, logo: { width: 400, height: 400, fit: "inside", withoutEnlargement: true } } as const;
/** Pictures are redrawn, which crops them and drops hidden details such as where a photo was taken. */
export async function saveCardMedia(ctx: Ctx, file: { data: Buffer; fileName: string }, use: string) {
  const own = { orgId: ctx.orgId, userId: ctx.userId, kind: "profile" };
  if (use === "video") {
    if (file.data.subarray(4, 8).toString("latin1") !== "ftyp" || file.data.subarray(8, 10).toString("latin1") === "qt") throw badRequest("Upload the video as an MP4 file.");
    const f = await saveFile({ ...own, ...file, rule: "media" });
    if (f.mimeType !== "video/mp4") throw badRequest("Upload the video as an MP4 file.");
    return f;
  }
  const shape = SHAPES[use as keyof typeof SHAPES];
  if (!shape) throw badRequest("Unknown kind of picture.");
  if (file.data.length > 5 * 1024 * 1024) throw new AppError(413, "too_large", "Pictures can be up to 5 MB.");
  const data = await sharp(file.data, { limitInputPixels: 50_000_000 }).rotate().resize(shape).webp({ quality: 84 }).toBuffer().catch(() => {
    throw badRequest("Upload a JPG, PNG or WebP image.");
  });
  return saveFile({ ...own, data, fileName: file.fileName, rule: "image" });
}

/** Files uploaded for a card that no card uses any more. Those of the last day may belong to an unsaved edit. */
export async function unusedCardMedia(before: Date) {
  const files = await db.attachment.findMany({ where: { kind: "profile", createdAt: { lt: before } } });
  const used = new Set<string>();
  const people = [...new Set(files.map((f) => f.uploadedById).filter((x): x is string => Boolean(x)))];
  for (const p of await db.digitalProfile.findMany({ where: { userId: { in: people } }, select: { card: true } })) mediaIds(fullCard(p.card)).forEach((x) => used.add(x));
  return files.filter((f) => !used.has(f.id));
}

// ───────── What visitors get ─────────

async function publicBy(where: Prisma.DigitalProfileWhereUniqueInput) {
  const p = await db.digitalProfile.findUnique({ where, include: { domain: true, organisation: { select: { suspendedAt: true, defaultCountry: true, timezone: true } } } });
  if (!p?.published || p.organisation.suspendedAt) return null;
  const m = await db.membership.findUnique({ where: { organisationId_userId: { organisationId: p.organisationId, userId: p.userId } }, select: { status: true } });
  if (m?.status !== "ACTIVE") return null;
  return { ...p, card: visible(fullCard(p.card)) };
}
export const publicCard = (slug: string) => publicBy({ slug });
export async function publicCardByHost(host: string) {
  const d = await db.cardDomain.findUnique({ where: { verifiedHost: host.toLowerCase() } });
  return d && publicBy({ id: d.profileId });
}
export type PublicCard = NonNullable<Awaited<ReturnType<typeof publicCard>>>;

export async function cardMedia(p: PublicCard, fileId: string, range: string | null) {
  // Only files the published card shows. Any other id, even of the same person, does not exist here.
  if (!mediaIds(p.card).includes(fileId)) throw notFound("File");
  const f = await db.attachment.findFirst({ where: { id: fileId, organisationId: p.organisationId, kind: "profile" } });
  if (!f) throw notFound("File");
  const data = new Uint8Array(await readFileData(f));
  const headers: Record<string, string> = { "content-type": f.mimeType, "cache-control": "private, max-age=300", "accept-ranges": "bytes", "content-security-policy": "default-src 'none'" };
  // Safari plays a video only when the server answers in parts.
  const r = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
  if (!r || (!r[1] && !r[2])) return new Response(data, { headers: { ...headers, "content-length": String(data.length) } });
  const start = r[1] ? Number(r[1]) : Math.max(0, data.length - Number(r[2]));
  const end = r[1] && r[2] ? Math.min(Number(r[2]), data.length - 1) : data.length - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${data.length}` } });
  return new Response(data.subarray(start, end + 1), { status: 206, headers: { ...headers, "content-range": `bytes ${start}-${end}/${data.length}`, "content-length": String(end - start + 1) } });
}

export const inquiryInput = z.object({ name: text(100).min(1, "Enter your name."), phone: text(40).min(5, "Enter your mobile number."), email: mail.default(""), message: text(1000).default("") });
/** A visitor's message becomes a contact of the card's owner. A known person gets a note, and nothing saved about them changes. */
export async function receiveInquiry(p: PublicCard, i: z.infer<typeof inquiryInput>, kind: "inquiry" | "visitor" = "inquiry") {
  if (kind === "visitor" ? !p.askVisitors : !p.card.inquiry.on) throw notFound("Form");
  const country = p.organisation.defaultCountry;
  if (!normalizePhone(i.phone, country)?.valid) throw badRequest("Enter a valid mobile number, with the country code if it is from abroad.");
  const a = { orgId: p.organisationId, userId: p.userId, country };
  const said = `${kind === "visitor" ? "Left their details on the digital card." : "Inquiry from the digital card."}${i.message ? `\n\n${i.message}` : ""}`;
  const emails = i.email ? [i.email] : [];
  const known = (await findDuplicates(a.orgId, { name: i.name, phones: [i.phone], emails }, country)).find((d) => d.strong);
  let contactId = known?.id;
  if (contactId) await addNote(a, contactId, `${said}\n\nSent as: ${[i.name, i.phone, i.email].filter(Boolean).join(", ")}`, "digital_card");
  else contactId = (await createContact(a, contactInput.parse({ name: i.name, phones: [i.phone], emails, note: said }), { source: "digital_card" })).id;
  await db.profileInquiry.create({ data: { organisationId: a.orgId, profileId: p.id, contactId, kind, name: i.name, phone: i.phone, email: i.email, message: i.message } });
  await db.notification.create({ data: { organisationId: a.orgId, userId: a.userId, title: kind === "visitor" ? `${i.name} looked at your card` : `New inquiry from ${i.name}`, body: i.message.slice(0, 140) || null, href: `/contacts/${contactId}` } });
}

/** Everything on a card that a visitor can press. A name that is not on the card is not counted. */
const clickable = (c: CardData) => new Set(["save", "call", "whatsapp", "email", "website", "product", "business", "pay", "reviews", ...SOCIAL_KEYS, ...c.buttons.map((b) => `button:${b.label}`)]);
const ROBOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebookcatalog|whatsapp\/|telegram|headless|monitor|uptime|curl|wget|python|go-http/i;
const SOURCES: [RegExp, string][] = [[/(^|\.)(whatsapp\.com|wa\.me)$/, "WhatsApp"], [/(^|\.)google\./, "Google"], [/(^|\.)(linkedin\.com|lnkd\.in)$/, "LinkedIn"], [/(^|\.)instagram\.com$/, "Instagram"], [/(^|\.)facebook\.com$/, "Facebook"], [/(^|\.)(twitter\.com|x\.com|t\.co)$/, "X"], [/(^|\.)youtube\.com$/, "YouTube"]];
function cameFrom(referer: string | null, hint: string | undefined, own: string[]) {
  if (hint === "qr") return "QR code";
  if (hint === "wa") return "WhatsApp";
  const host = referer && URL.canParse(referer) ? new URL(referer).hostname.toLowerCase() : "";
  if (!host || own.includes(host)) return "Opened directly";
  return SOURCES.find(([r]) => r.test(host))?.[1] ?? "Another website";
}
const count = (p: PublicCard, rows: [kind: string, name: string][]) => {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: p.organisation.timezone }).format(new Date());
  return Promise.all(rows.map(([kind, name]) => db.$executeRaw`INSERT INTO "ProfileStat" ("profileId", day, kind, name, count) VALUES (${p.id}, ${day}::date, ${kind}, ${name}, 1) ON CONFLICT ("profileId", day, kind, name) DO UPDATE SET count = "ProfileStat".count + 1`));
};
export type Visit = { agent: string; referer: string | null; hint?: string; viewer: string | null };
const counts = (p: PublicCard, v: Pick<Visit, "agent" | "viewer">) => v.viewer !== p.userId && !ROBOT.test(v.agent);
/** Adds one view to today's totals. The owner's own visits and robots are left out, and nothing about the visitor is kept. */
export async function countVisit(p: PublicCard, v: Visit) {
  if (!counts(p, v)) return;
  await db.digitalProfile.updateMany({ where: { id: p.id }, data: { views: { increment: 1 } } });
  await count(p, [["view", ""], ["device", /iPad|Tablet/i.test(v.agent) ? "Tablet" : /Mobile|Android|iPhone/i.test(v.agent) ? "Phone" : "Computer"], ["from", cameFrom(v.referer, v.hint, [appHost(), p.domain?.verifiedHost ?? ""])]]);
}
export async function countClick(p: PublicCard, name: string, v: Pick<Visit, "agent" | "viewer">) {
  if (counts(p, v) && clickable(p.card).has(name)) await count(p, [["click", name]]);
}

export async function cardStats(ctx: Ctx, days: number) {
  const p = await myCard(ctx);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.org.timezone }).format(new Date());
  const from = new Date(new Date(today).getTime() - (days - 1) * 86400_000);
  const rows = await db.profileStat.findMany({ where: { profileId: p.id, day: { gte: from } } });
  const dates = Array.from({ length: days }, (_, i) => new Date(from.getTime() + i * 86400_000));
  const daily = (kind: string) => dates.map((d) => ({ day: d, value: rows.filter((r) => r.kind === kind && r.day.getTime() === d.getTime()).reduce((n, r) => n + r.count, 0) }));
  const ranked = (kind: string) => {
    const by = new Map<string, number>();
    for (const r of rows) if (r.kind === kind) by.set(r.name, (by.get(r.name) ?? 0) + r.count);
    return [...by].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  };
  return { published: p.published, total: p.views, views: daily("view"), clicks: daily("click"), pressed: ranked("click"), devices: ranked("device"), sources: ranked("from") };
}

// ───────── A person's own domain ─────────

export const appHost = () => new URL(env().APP_URL).hostname;

function resolver() {
  const r = new Resolver({ timeout: 4000, tries: 2 });
  const e = env();
  if (e.DNS_SERVER) r.setServers([e.DNS_SERVER]);
  return r;
}
const NONE = ["ENOTFOUND", "ENODATA"];
/** An empty list means DNS answered that there is none. A server that did not answer is an error. */
const ask = <T>(q: Promise<T[]>) => q.catch((e: { code?: string }) => {
  if (NONE.includes(e.code ?? "")) return [] as T[];
  throw new AppError(503, "dns_unavailable", "The domain name system did not answer. Try again in a few minutes.");
});
const addresses = async (host: string) => {
  const r = resolver();
  return (await Promise.all([ask(r.resolve4(host)), ask(r.resolve6(host))])).flat();
};
const proves = async (host: string, token: string) => (await ask(resolver().resolveTxt(`${VERIFY_PREFIX}.${host}`))).some((parts) => parts.join("").trim() === token);

/** Addresses for an A record. Empty while the server has no public name. */
export const serverAddresses = async () => (isLocalHost(appHost()) ? [] : resolver().resolve4(appHost()).catch(() => []));

export async function setDomain(ctx: Ctx, raw: string) {
  const host = cleanHost(raw);
  if (!host) throw badRequest("Enter a domain such as card.example.com.");
  const own = appHost();
  if (host === own || host.endsWith(`.${own}`)) throw badRequest("That address belongs to this app. Enter a domain you own.");
  const p = await myCard(ctx);
  if (p.domain?.host === host) return;
  const data = { host, token: randomToken(24), verifiedHost: null, pointsHere: false, checkedAt: null, problem: null };
  await db.cardDomain.upsert({ where: { profileId: p.id }, create: { ...data, profileId: p.id, organisationId: ctx.orgId }, update: data });
  await audit(ctx, "card.domain_added", { type: "card", id: p.id }, { host });
}

export async function checkDomain(ctx: Ctx) {
  const d = (await myCard(ctx)).domain;
  if (!d) throw notFound("Domain");
  const done = (data: Prisma.CardDomainUpdateInput) => db.cardDomain.update({ where: { id: d.id }, data: { checkedAt: new Date(), problem: null, ...data } });
  if (!d.verifiedHost) {
    if (!(await proves(d.host, d.token))) return void (await done({ problem: "The TXT record was not found yet. New records can take from a few minutes to a day to appear." }));
    const other = await db.cardDomain.findUnique({ where: { verifiedHost: d.host } });
    if (other) {
      // Whoever runs the domain's DNS decides. An earlier card keeps it only while its own record is still there.
      if (await proves(other.host, other.token)) return void (await done({ problem: `This domain is connected to another card. Remove the older TXT record at ${VERIFY_PREFIX}.${d.host} first.` }));
      await db.cardDomain.update({ where: { id: other.id }, data: { verifiedHost: null, pointsHere: false, problem: "This domain was connected to another card." } });
    }
    await done({ verifiedHost: d.host });
    await audit(ctx, "card.domain_verified", { type: "card", id: d.profileId }, { host: d.host });
  }
  if (isLocalHost(appHost())) return void (await done({ pointsHere: false, problem: "You own this domain. It can open your card once this app runs on a public server." }));
  const [there, here] = await Promise.all([addresses(d.host), addresses(appHost())]);
  const pointsHere = there.some((x) => here.includes(x));
  await done({ pointsHere, problem: pointsHere ? null : there.length ? "The domain leads to another server. If you use a proxy such as Cloudflare, turn it off for this record." : "The record that leads visitors here was not found yet." });
}

export async function removeDomain(ctx: Ctx) {
  const p = await myCard(ctx);
  if (!p.domain) return;
  await db.cardDomain.delete({ where: { id: p.domain.id } });
  await audit(ctx, "card.domain_removed", { type: "card", id: p.id }, { host: p.domain.host });
}
