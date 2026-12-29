import { randomUUID } from "node:crypto";
import { sniff } from "@/lib/filetype";
import { sha256 } from "../crypto";
import { db } from "../db";
import { AppError, badRequest, notFound } from "../errors";
import { storage } from "../adapters/storage";

const MB = 1024 * 1024;
const RULES = {
  image: { max: 10 * MB, ok: (m: string) => m.startsWith("image/") },
  document: { max: 20 * MB, ok: (m: string) => !m.startsWith("audio/") && !m.startsWith("video/") },
  audio: { max: 25 * MB, ok: (m: string) => m.startsWith("audio/") || m === "video/mp4" },
  media: { max: 20 * MB, ok: () => true },
} as const;
export type FileRule = keyof typeof RULES;

export async function saveFile(a: { orgId: string; userId?: string | null; data: Buffer; fileName: string; rule: FileRule; kind?: string; contactId?: string }) {
  const rule = RULES[a.rule];
  if (a.data.length > rule.max) throw new AppError(413, "too_large", `Files here can be up to ${rule.max / MB} MB.`);
  const type = sniff(a.data);
  if (!type || !rule.ok(type.mime)) throw badRequest(a.rule === "image" ? "Upload a JPG, PNG or WebP image." : "That file type is not supported.");
  const storageKey = `${a.orgId}/${randomUUID()}.${type.ext}`;
  await (await storage()).put(storageKey, a.data, type.mime);
  const base = a.fileName.replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/\.[^.]*$/, "").slice(0, 100) || "file";
  return db.attachment.create({
    data: {
      organisationId: a.orgId,
      contactId: a.contactId,
      uploadedById: a.userId,
      storageKey,
      fileName: `${base}.${type.ext}`,
      mimeType: type.mime,
      size: a.data.length,
      sha256: sha256(a.data),
      kind: a.kind ?? "document",
    },
  });
}

export async function getFile(orgId: string, id: string) {
  const file = await db.attachment.findFirst({ where: { id, organisationId: orgId } });
  if (!file) throw notFound("File");
  return file;
}

export const readFileData = async (f: { storageKey: string }) => (await storage()).get(f.storageKey);

export async function removeFiles(files: { id: string; storageKey: string }[]) {
  const s = await storage();
  for (const f of files) {
    await s.remove(f.storageKey);
    await db.attachment.deleteMany({ where: { id: f.id } });
  }
}

export async function readUpload(req: Request, field = "file") {
  if (Number(req.headers.get("content-length") ?? 0) > 60 * MB) throw new AppError(413, "too_large", "That upload is too large.");
  const form = await req.formData().catch(() => {
    throw badRequest("Send the file as multipart form data.");
  });
  const get = async (name: string) => {
    const f = form.get(name);
    return f instanceof File && f.size > 0 ? { data: Buffer.from(await f.arrayBuffer()), fileName: f.name } : null;
  };
  return { form, file: await get(field), get };
}
