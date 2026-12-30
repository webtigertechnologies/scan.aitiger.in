import { z } from "zod";
import { db } from "../../db";
import { sha256 } from "../../crypto";
import { AppError, badRequest, notFound } from "../../errors";
import { readUpload, saveFile } from "../../services/files";
import { prefsOf } from "../../services/prefs";
import { addBack, createScan, discardScan, getScan, retryScan, sameCard, saveScan } from "../../services/scans";
import { contactInput } from "../../services/schemas";
import { api, pageOf, paging } from "../router";

api.get("scans", { query: paging.extend({ status: z.enum(["QUEUED", "PROCESSING", "NEEDS_REVIEW", "SAVED", "FAILED", "DISCARDED"]).optional() }) }, async ({ ctx, query }) => {
  const where = { organisationId: ctx.orgId, ...(query.status ? { status: query.status } : {}) };
  const [rows, total] = await Promise.all([db.cardScan.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }), db.cardScan.count({ where })]);
  return pageOf(rows, total, query);
});

api.post("scans", { rawBody: true, limit: 60 }, async ({ ctx, req }) => {
  const { form, get } = await readUpload(req);
  const [front, back] = [await get("front"), await get("back")];
  if (!front) throw badRequest("Choose a photo of the front of the card.");
  if (form.get("again") !== "1" && (await prefsOf(ctx.orgId, ctx.userId)).duplicates) {
    const same = await sameCard(ctx.orgId, sha256(front.data));
    if (same) throw new AppError(409, "already_scanned", `This photo was already scanned${same.name ? ` as ${same.name}` : ""}.`, same);
  }
  const text = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max) || null;
  const store = (f: NonNullable<typeof front>) => saveFile({ orgId: ctx.orgId, userId: ctx.userId, ...f, rule: "image", kind: "card" });
  const a = await store(front);
  const b = back ? await store(back) : null;
  const scan = await createScan(ctx, { frontId: a.id, backId: b?.id, note: text("note", 5000), event: text("event", 200), source: "web" });
  return { id: scan.id };
});

/** Turns an image a customer sent into a card scan. */
api.post("scans/from-message", { body: z.object({ messageId: z.string() }) }, async ({ ctx, body }) => {
  const m = await db.inboundMessage.findFirst({ where: { id: body.messageId, organisationId: ctx.orgId, type: "image", attachmentId: { not: null } } });
  if (!m) throw notFound("Image");
  const scan = await createScan(ctx, { frontId: m.attachmentId!, source: "inbox" });
  return { id: scan.id };
});

api.get("scans/:id", {}, ({ ctx, params }) => getScan(ctx.orgId, params.id!));
api.post("scans/:id/back", { rawBody: true }, async ({ ctx, params, req }) => {
  await getScan(ctx.orgId, params.id!);
  const { file } = await readUpload(req);
  if (!file) throw badRequest("Choose a photo of the back of the card.");
  const f = await saveFile({ orgId: ctx.orgId, userId: ctx.userId, ...file, rule: "image", kind: "card" });
  await addBack(ctx, params.id!, f.id);
});
api.post("scans/:id/retry", {}, ({ ctx, params }) => retryScan(ctx, params.id!));
api.post("scans/:id/discard", {}, ({ ctx, params }) => discardScan(ctx, params.id!));
api.post("scans/:id/save", { body: contactInput.extend({ duplicate: z.discriminatedUnion("action", [z.object({ action: z.literal("ask") }), z.object({ action: z.literal("new") }), z.object({ action: z.literal("update"), contactId: z.string() })]).default({ action: "ask" }) }) }, async ({ ctx, params, body }) => {
  const { duplicate, ...input } = body;
  return { contactId: await saveScan({ ...ctx, country: ctx.org.defaultCountry }, params.id!, input, duplicate, "scan") };
});
