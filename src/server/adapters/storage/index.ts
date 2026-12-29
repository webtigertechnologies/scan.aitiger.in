import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "../../env";

export interface Storage {
  put(key: string, data: Buffer, mimeType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const local: Storage = {
  async put(key, data) {
    const file = resolve(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data, { mode: 0o600 });
  },
  get: (key) => readFile(resolve(key)),
  remove: (key) => rm(resolve(key), { force: true }),
};

function resolve(key: string) {
  const root = path.resolve(/* turbopackIgnore: true */ env().OBJECT_STORAGE_PATH);
  const file = path.resolve(root, key);
  if (!file.startsWith(root + path.sep)) throw new Error("Bad storage key");
  return file;
}

let s3: Storage | undefined;
async function s3Storage(): Promise<Storage> {
  if (s3) return s3;
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = await import("@aws-sdk/client-s3");
  const e = env();
  if (!e.OBJECT_STORAGE_BUCKET) throw new Error("OBJECT_STORAGE_BUCKET is not set");
  const Bucket = e.OBJECT_STORAGE_BUCKET;
  const c = new S3Client({
    region: e.OBJECT_STORAGE_REGION ?? "auto",
    endpoint: e.OBJECT_STORAGE_ENDPOINT,
    forcePathStyle: Boolean(e.OBJECT_STORAGE_ENDPOINT),
    credentials: e.OBJECT_STORAGE_ACCESS_KEY_ID
      ? { accessKeyId: e.OBJECT_STORAGE_ACCESS_KEY_ID, secretAccessKey: e.OBJECT_STORAGE_SECRET_ACCESS_KEY ?? "" }
      : undefined,
  });
  return (s3 = {
    async put(Key, Body, ContentType) {
      await c.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }));
    },
    async get(Key) {
      const r = await c.send(new GetObjectCommand({ Bucket, Key }));
      return Buffer.from(await r.Body!.transformToByteArray());
    },
    async remove(Key) {
      await c.send(new DeleteObjectCommand({ Bucket, Key }));
    },
  });
}

export const storage = async (): Promise<Storage> => (env().OBJECT_STORAGE_PROVIDER === "s3" ? s3Storage() : local);
