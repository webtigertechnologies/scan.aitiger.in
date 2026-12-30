import { z } from "zod";
import { nameFor } from "@/lib/prefs";
import { vcard } from "@/lib/vcard";
import { activity, audit } from "../../audit";
import { hasRole } from "@/server/auth/roles";
import { db } from "../../db";
import { AppError, badRequest, forbidden, notFound } from "../../errors";
import { ask } from "../../services/ask";
import { addNote, addTags, bulk, createContact, eraseContact, findDuplicates, getContact, listContacts, mergeContacts, recordConsent, setArchived, updateContact, mobileIn, phonesIn } from "../../services/contacts";
import { exportCsv, IMPORT_FIELDS, previewImport, runImport } from "../../services/csv";
import { sendContactEmail } from "../../services/email";
import { getFile, readFileData, readUpload, removeFiles, saveFile } from "../../services/files";
import { prefsOf } from "../../services/prefs";
import { contactFilters, contactInput, contactPatch } from "../../services/schemas";
import { api, pageOf, paging } from "../router";

const download = (body: BodyInit, type: string, name: string, inline = false) =>
  new Response(body, {
    headers: {
      "content-type": type,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=300",
    },
  });
const ids = z.array(z.string()).min(1, "Select at least one contact.").max(500);

api.get("contacts", { query: contactFilters.extend(paging.shape) }, async ({ ctx, query }) => {
  const { rows, total } = await listContacts(ctx.orgId, query, query);
  return pageOf(rows, total, query);
});
api.get("contacts/ask", { limit: 60, query: paging.extend({ q: z.string().trim().min(1).max(300) }) }, async ({ ctx, query }) => {
  const r = await ask(ctx.orgId, query.q, query);
  return { ...pageOf(r.rows, r.total, query), understood: r.understood, filters: r.filters };
});
api.get("contacts/export", { role: "MEMBER", limit: 10, query: contactFilters.extend({ ids: z.string().max(20_000).optional() }) }, async ({ ctx, query }) =>
  download(await exportCsv(ctx, query, query.ids?.split(",")), "text/csv; charset=utf-8", `contacts-${new Date().toISOString().slice(0, 10)}.csv`));

api.post("contacts", { body: contactInput.extend({ allowDuplicate: z.boolean().default(false) }) }, async ({ ctx, body }) => {
  const { allowDuplicate, ...input } = body;
  if (!allowDuplicate) {
    const duplicates = await findDuplicates(ctx.orgId, input, ctx.org.defaultCountry);
    if (duplicates.length) throw new AppError(409, "duplicates", "This looks like someone you already saved.", { duplicates });
  }
  const c = await createContact({ ...ctx, country: ctx.org.defaultCountry }, input, { source: "manual" });
  return { id: c.id };
});

const mapping = z.partialRecord(z.enum(Object.keys(IMPORT_FIELDS) as [keyof typeof IMPORT_FIELDS]), z.number().int().min(0).max(500));
const csv = z.string().min(1, "Choose a file.").max(3_500_000, "That file is too large.");
api.post("contacts/import/preview", { limit: 20, body: z.object({ csv, mapping: mapping.optional() }) }, ({ ctx, body }) => previewImport(ctx, body.csv, body.mapping));
api.post("contacts/import", { limit: 10, body: z.object({ csv, mapping, onDuplicate: z.enum(["skip", "update", "create"]) }) }, ({ ctx, body }) => runImport(ctx, body.csv, body.mapping, body.onDuplicate));

api.post("contacts/bulk", { body: z.object({ ids, tag: z.string().max(40).optional(), ownerId: z.string().optional(), archive: z.boolean().optional() }) }, async ({ ctx, body }) => {
  if ((body.ownerId || body.archive !== undefined) && !hasRole(ctx.role, "MANAGER")) throw forbidden("Only managers can assign or archive several contacts at once.");
  const changed = body.archive !== undefined ? await setArchived(ctx, body.ids, body.archive) : await bulk(ctx, body.ids, body);
  return { changed };
});

api.get("contacts/:id", {}, ({ ctx, params }) => getContact(ctx.orgId, params.id!));
api.patch("contacts/:id", { body: contactPatch }, ({ ctx, params, body }) => updateContact({ ...ctx, country: ctx.org.defaultCountry }, params.id!, body));
api.post("contacts/:id/archive", { body: z.object({ archived: z.boolean() }) }, async ({ ctx, params, body }) => {
  if (!(await setArchived(ctx, [params.id!], body.archived))) throw notFound("Contact");
});
api.del("contacts/:id", { role: "ADMIN" }, ({ ctx, params }) => eraseContact(ctx, params.id!));
api.post("contacts/:id/merge", { body: z.object({ sourceId: z.string().min(1, "Choose a contact to merge.") }) }, ({ ctx, params, body }) => mergeContacts(ctx, params.id!, body.sourceId));
api.post("contacts/:id/notes", { body: z.object({ body: z.string().trim().min(1, "Write a note.").max(5000) }) }, ({ ctx, params, body }) => addNote(ctx, params.id!, body.body));
api.del("contacts/:id/notes/:noteId", {}, async ({ ctx, params }) => {
  // People remove their own notes. Managers can remove anyone's.
  const r = await db.contactNote.updateMany({ where: { id: params.noteId, contactId: params.id, organisationId: ctx.orgId, deletedAt: null, ...(hasRole(ctx.role, "MANAGER") ? {} : { authorId: ctx.userId }) }, data: { deletedAt: new Date() } });
  if (!r.count) throw notFound("Note");
  await activity(ctx, { type: "note", summary: "Note removed", contactId: params.id });
});
api.post("contacts/:id/tags", { body: z.object({ tags: z.array(z.string().min(1).max(40)).min(1).max(10) }) }, ({ ctx, params, body }) => addTags(ctx, params.id!, body.tags));
api.post("contacts/:id/consent", { body: z.object({ granted: z.boolean(), evidence: z.string().trim().max(500).default("") }) }, async ({ ctx, params, body }) => {
  if (body.granted && !body.evidence) throw badRequest("Say how this person agreed, for example: asked at the Expo booth.");
  await recordConsent(ctx, params.id!, body.granted, "web", body.evidence);
});
api.post("contacts/:id/email", { limit: 20, body: z.object({ to: z.email(), subject: z.string().trim().min(1, "Write a subject.").max(200), body: z.string().trim().min(1, "Write a message.").max(20_000), attachmentIds: z.array(z.string()).max(5).default([]) }) }, async ({ ctx, params, body }) => ({ id: (await sendContactEmail(ctx, params.id!, body)).id }));

api.get("contacts/:id/vcard", {}, async ({ ctx, params }) => {
  const c = await getContact(ctx.orgId, params.id!);
  const of = (k: string) => c.methods.filter((m) => m.kind === k).map((m) => m.normalized);
  const name = nameFor((await prefsOf(ctx.orgId, ctx.userId)).nameFormat, c);
  return download(vcard({ ...c, name, mobile: mobileIn(c.methods)?.normalized ?? null, phones: phonesIn(c.methods).map((m) => m.normalized), emails: of("EMAIL"), address: c.addresses[0] }), "text/vcard; charset=utf-8", `${c.name}.vcf`);
});

api.post("contacts/:id/attachments", { rawBody: true }, async ({ ctx, params, req }) => {
  await getContact(ctx.orgId, params.id!);
  const { file } = await readUpload(req);
  if (!file) throw badRequest("Choose a file.");
  const f = await saveFile({ orgId: ctx.orgId, userId: ctx.userId, ...file, rule: "document", contactId: params.id });
  await activity(ctx, { type: "attachment", summary: `File added: ${f.fileName}`, contactId: params.id });
  return { id: f.id };
});

api.post("attachments", { rawBody: true }, async ({ ctx, req }) => {
  const { file } = await readUpload(req);
  if (!file) throw badRequest("Choose a file.");
  const f = await saveFile({ orgId: ctx.orgId, userId: ctx.userId, ...file, rule: "media" });
  return { id: f.id, fileName: f.fileName };
});
api.get("attachments/:id", {}, async ({ ctx, params }) => {
  const f = await getFile(ctx.orgId, params.id!);
  if (f.kind === "export" && !hasRole(ctx.role, "ADMIN")) throw forbidden();
  return download(new Uint8Array(await readFileData(f)), f.mimeType, f.fileName, /^(image|audio|video)\//.test(f.mimeType));
});
api.del("attachments/:id", {}, async ({ ctx, params }) => {
  const f = await getFile(ctx.orgId, params.id!);
  if (f.uploadedById !== ctx.userId && !hasRole(ctx.role, "MANAGER")) throw forbidden("Only the person who added this file, or a manager, can delete it.");
  await removeFiles([f]);
  await activity(ctx, { type: "attachment", summary: `File removed: ${f.fileName}`, contactId: f.contactId });
  await audit(ctx, "attachment.deleted", { type: "attachment", id: f.id });
});
