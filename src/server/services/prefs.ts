import sharp from "sharp";
import { z } from "zod";
import { FRAME_STYLES, NAME_CASES, NAME_FORMATS, type Prefs, readPrefs } from "@/lib/prefs";
import type { Ctx } from "../auth/session";
import { db } from "../db";
import { env } from "../env";
import { AppError, badRequest } from "../errors";
import { aiConfigured } from "../adapters/ai";
import { removeFiles, saveFile } from "./files";

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string];
const line = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`);
export const prefsInput = z.object({
  bothSides: z.boolean(),
  duplicates: z.boolean(),
  autoSave: z.boolean(),
  event: z.object({ name: line(200), until: z.preprocess((v) => v || null, z.iso.date("Choose a date.").nullable()) }).nullable().transform((e) => (e?.name ? e : null)),
  nameFormat: z.enum(keys(NAME_FORMATS)),
  nameCase: z.enum(keys(NAME_CASES)),
  translate: z.boolean(),
  messages: z.array(z.object({ id: z.string().min(1).max(40), name: line(60).min(1, "Give the message a name."), body: line(1000).min(1, "Write the message.") })).max(20, "Keep at most 20 messages."),
}).partial();
export const frameInput = z.object({ style: z.enum(keys(FRAME_STYLES)), color: z.string().regex(/^#[0-9a-f]{6}$/i, "Choose a colour."), line1: line(60), line2: line(60) });

const who = (orgId: string, userId: string) => ({ organisationId_userId: { organisationId: orgId, userId } });
export async function prefsOf(orgId: string, userId: string | null | undefined): Promise<Prefs> {
  const m = userId ? await db.membership.findUnique({ where: who(orgId, userId), select: { prefs: true } }) : null;
  return readPrefs(m?.prefs);
}

/** Merged inside the database, so two switches pressed at once both stay. */
const merge = (ctx: Ctx, change: object) => db.$executeRaw`UPDATE "Membership" SET prefs = prefs || ${JSON.stringify(change)}::jsonb, "updatedAt" = now() WHERE "organisationId" = ${ctx.orgId} AND "userId" = ${ctx.userId}`;
export async function savePrefs(ctx: Ctx, change: z.infer<typeof prefsInput>) {
  if (change.translate) {
    const org = await db.organisation.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { aiAllowed: true } });
    if (!aiConfigured()) throw new AppError(409, "not_configured", "Translating needs an AI service, and none is set up on this server.");
    if (!org.aiAllowed) throw new AppError(409, "ai_off", "AI data sharing is off for this workspace, so cards cannot be translated.");
  }
  await merge(ctx, change);
}

export async function saveFrame(ctx: Ctx, i: z.infer<typeof frameInput>) {
  const { frame } = await prefsOf(ctx.orgId, ctx.userId);
  if (i.style === "own" && !frame.imageId) throw badRequest("Upload your frame picture first.");
  await merge(ctx, { frame: { ...frame, ...i } });
}
/** Drawn over the photo, so it must have see-through parts. Kept at the size selfies are made in. */
export async function saveFrameImage(ctx: Ctx, file: { data: Buffer; fileName: string }) {
  if (file.data.length > 5 * 1024 * 1024) throw new AppError(413, "too_large", "Pictures can be up to 5 MB.");
  const img = sharp(file.data, { limitInputPixels: 50_000_000 });
  const stats = await img.stats().catch(() => {
    throw badRequest("Upload a PNG or WebP picture.");
  });
  if (stats.isOpaque) throw badRequest("This picture has no see-through part, so it would hide the selfie. Upload a PNG with a transparent middle.");
  const data = await img.resize({ width: 1080, height: 1350, fit: "fill" }).png().toBuffer();
  const f = await saveFile({ orgId: ctx.orgId, userId: ctx.userId, data, fileName: file.fileName, rule: "image", kind: "frame" });
  const { frame } = await prefsOf(ctx.orgId, ctx.userId);
  await merge(ctx, { frame: { ...frame, style: "own", imageId: f.id } });
  await removeFiles(await db.attachment.findMany({ where: { organisationId: ctx.orgId, uploadedById: ctx.userId, kind: "frame", id: { not: f.id } } }));
  return { id: f.id };
}

/** The public address of someone's digital card, or nothing while it is not published. */
export async function cardLink(orgId: string, userId: string | null | undefined) {
  const p = userId ? await db.digitalProfile.findUnique({ where: who(orgId, userId), select: { slug: true, published: true } }) : null;
  return p?.published ? `${env().APP_URL}/p/${p.slug}` : undefined;
}
