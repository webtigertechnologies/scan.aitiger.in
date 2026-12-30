import { z } from "zod";
import { vcard } from "@/lib/vcard";
import { fromLocalInput } from "@/lib/when";
import { randomInt } from "node:crypto";
import { audit } from "../../audit";
import type { Ctx } from "../../auth/session";
import { db } from "../../db";
import { badRequest, conflict, forbidden, notFound } from "../../errors";
import { getContact } from "../../services/contacts";
import { readUpload, removeFiles, saveFile } from "../../services/files";
import { attachRecording, getMeeting, requestSummary, saveSummary, setTranscript } from "../../services/meetings";
import { nearby } from "../../services/nearby";
import { createTask } from "../../services/tasks";
import { api, open } from "../router";

const text = (max: number) => z.string().trim().max(max);
const lines = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.split("\n").map((s) => s.trim()).filter(Boolean) : v), z.array(text(max)).max(50));

// ───────── Meetings ─────────
const M = { feature: "meetings" };
api.post("meetings", { ...M, body: z.object({ title: text(200).min(1, "Enter a title."), heldAt: z.string(), participants: lines(100), contactId: z.string().optional(), deleteAfterDays: z.coerce.number().int().min(1).max(3650).default(90) }) }, async ({ ctx, body }) => {
  const heldAt = fromLocalInput(body.heldAt, ctx.user.timezone);
  if (!heldAt) throw badRequest("Enter a valid date.");
  if (body.contactId) await getContact(ctx.orgId, body.contactId);
  const m = await db.meeting.create({ data: { organisationId: ctx.orgId, createdById: ctx.userId, title: body.title, heldAt, participants: body.participants, contactId: body.contactId || null, deleteAfter: new Date(Date.now() + body.deleteAfterDays * 86400_000) } });
  return { id: m.id };
});
api.post("meetings/:id/consent", { ...M, body: z.object({ note: text(500).min(1, "Say how consent was given.") }) }, async ({ ctx, params, body }) => {
  await getMeeting(ctx.orgId, params.id!);
  await db.meeting.update({ where: { id: params.id }, data: { consentAt: new Date(), consentNote: body.note } });
  await audit(ctx, "meeting.consent", { type: "meeting", id: params.id }, { note: body.note });
});
api.post("meetings/:id/recording", { ...M, rawBody: true }, async ({ ctx, params, req }) => {
  if (!(await getMeeting(ctx.orgId, params.id!)).consentAt) throw badRequest("Confirm consent before adding a recording.");
  const { file } = await readUpload(req);
  if (!file) throw badRequest("Choose an audio file.");
  const f = await saveFile({ orgId: ctx.orgId, userId: ctx.userId, ...file, rule: "audio", kind: "recording" });
  await attachRecording(ctx, params.id!, f.id);
});
api.put("meetings/:id/transcript", { ...M, body: z.object({ text: text(200_000).min(1, "Paste the transcript.") }) }, ({ ctx, params, body }) => setTranscript(ctx, params.id!, body.text));
api.post("meetings/:id/summarise", { ...M, limit: 10 }, ({ ctx, params }) => requestSummary(ctx, params.id!));
api.put("meetings/:id/summary", { ...M, body: z.object({ summary: text(20_000).min(1, "Write a summary."), decisions: lines(500), actions: lines(500) }) }, async ({ ctx, params, body }) => {
  await getMeeting(ctx.orgId, params.id!);
  await saveSummary(params.id!, body, "typed");
});
api.post("meetings/:id/actions/:actionId/task", M, async ({ ctx, params }) => {
  const m = await getMeeting(ctx.orgId, params.id!);
  const a = m.actions.find((x) => x.id === params.actionId);
  if (!a) throw notFound("Action");
  const t = await createTask(ctx, { title: a.title, contactId: m.contactId, dedupeKey: `meeting-action:${a.id}` });
  await db.meetingAction.update({ where: { id: a.id }, data: { taskId: t.id } });
});
api.del("meetings/:id", M, async ({ ctx, params }) => {
  const m = await getMeeting(ctx.orgId, params.id!);
  if (m.recordingId) await removeFiles(await db.attachment.findMany({ where: { id: m.recordingId, organisationId: ctx.orgId } }));
  await db.meeting.delete({ where: { id: m.id } });
  await audit(ctx, "meeting.deleted", { type: "meeting", id: m.id });
});

// ───────── Nearby ─────────
api.get("nearby", { feature: "nearby", limit: 20, query: z.object({ place: text(200).min(1, "Enter a place."), km: z.coerce.number().min(1).max(500).default(50) }) }, ({ ctx, query }) => nearby(ctx.orgId, query.place, query.km));

// ───────── Digital profile ─────────
const url = z.preprocess((v) => (v === "" ? null : v), z.string().max(500).refine((v) => /^https:\/\/[^\s]+\.[^\s]+/.test(v), "Links must start with https://.").nullish());
api.put("profile", { feature: "profile", body: z.object({ slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,40}$/, "Use 3 to 40 letters, numbers or hyphens."), published: z.boolean().default(false), headline: text(150).default(""), bio: text(2000).default(""), phone: text(30).default(""), email: z.preprocess((v) => (v === "" ? null : v), z.email("Enter a valid email address.").nullish()), website: url, videoUrl: url, services: lines(150), links: lines(500) }) }, async ({ ctx, body }) => {
  const links = body.links.map((l) => {
    const m = /^(.+?)\s*\|\s*(https:\/\/\S+)$/.exec(l);
    if (!m) throw badRequest(`Write each link as: Label | https://address. Check "${l}".`);
    return { label: m[1]!, url: m[2]! };
  });
  const data = { ...body, links };
  const taken = await db.digitalProfile.findUnique({ where: { slug: body.slug } });
  if (taken && (taken.userId !== ctx.userId || taken.organisationId !== ctx.orgId)) throw conflict("That address is taken. Choose another.");
  await db.digitalProfile.upsert({ where: { organisationId_userId: { organisationId: ctx.orgId, userId: ctx.userId } }, create: { ...data, organisationId: ctx.orgId, userId: ctx.userId }, update: data });
});
open.get("public/profiles/:slug/vcard", {}, async ({ params }) => {
  const p = await publicProfile(params.slug!);
  if (!p) throw notFound("Profile");
  return new Response(vcard({ name: p.name, company: p.company, title: p.headline, website: p.website, phones: p.phone ? [p.phone] : [], emails: p.email ? [p.email] : [] }), { headers: { "content-type": "text/vcard; charset=utf-8", "content-disposition": `attachment; filename="${params.slug!.replace(/[^\w-]/g, "")}.vcf"` } });
});
export async function publicProfile(slug: string) {
  const p = await db.digitalProfile.findUnique({ where: { slug }, include: { organisation: { select: { name: true, features: true, suspendedAt: true } } } });
  if (!p?.published || p.organisation.suspendedAt || !(p.organisation.features as Record<string, boolean>).profile) return null;
  const m = await db.membership.findUnique({ where: { organisationId_userId: { organisationId: p.organisationId, userId: p.userId } }, include: { user: { select: { name: true } } } });
  if (m?.status !== "ACTIVE") return null;
  return { ...p, name: m.user.name, company: p.organisation.name };
}

// ───────── Events: listed for everyone, edited only by the server's administrators ─────────
const admin = (ctx: Ctx) => {
  if (!ctx.user.isPlatformAdmin) throw forbidden("Only the server's administrators can manage events.");
};
api.post("events", { feature: "events", body: z.object({ name: text(200).min(1, "Enter a name."), startsAt: z.coerce.date(), endsAt: z.preprocess((v) => v || undefined, z.coerce.date().optional()), venue: text(200).default(""), city: text(100).default(""), country: text(100).default(""), category: text(100).default(""), sourceUrl: url }) }, async ({ ctx, body }) => {
  admin(ctx);
  await db.event.create({ data: { ...body, lastVerifiedAt: new Date() } });
});
api.post("events/:id/verify", { feature: "events" }, async ({ ctx, params }) => {
  admin(ctx);
  await db.event.update({ where: { id: params.id }, data: { lastVerifiedAt: new Date() } });
});
api.del("events/:id", { feature: "events" }, async ({ ctx, params }) => {
  admin(ctx);
  await db.event.deleteMany({ where: { id: params.id } });
});

// ───────── Referrals ─────────
api.post("referrals", { feature: "referrals" }, async ({ ctx }) => {
  const old = await db.referral.findUnique({ where: { referrerId: ctx.userId } });
  if (old) return { code: old.code };
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const code = Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join("");
  return { code: (await db.referral.create({ data: { referrerId: ctx.userId, code } })).code };
});
api.post("referrals/rewards/:id", { feature: "referrals", body: z.object({ status: z.enum(["APPROVED", "REJECTED", "PAID"]) }) }, async ({ ctx, params, body }) => {
  if (!ctx.user.isPlatformAdmin) throw forbidden("Only the server's administrators can review rewards.");
  const from = body.status === "PAID" ? "APPROVED" : "PENDING_REVIEW";
  const r = await db.referralReward.updateMany({ where: { id: params.id, status: from, referral: { referrerId: { not: ctx.userId } } }, data: { status: body.status, reviewedById: ctx.userId, reviewedAt: new Date() } });
  if (!r.count) throw badRequest("This reward was already reviewed, or it is your own.");
  await audit(ctx, "referral.reviewed", { type: "referral_reward", id: params.id }, { status: body.status });
});
