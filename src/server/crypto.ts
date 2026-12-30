import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { env } from "./env";

const keyId = (k: Buffer) => createHash("sha256").update(k).digest("hex").slice(0, 8);

function keys(): Buffer[] {
  const e = env();
  return [e.ENCRYPTION_KEY, e.ENCRYPTION_KEY_PREVIOUS].filter((k): k is string => Boolean(k)).map((k) => Buffer.from(k, "base64"));
}

/** AES-256-GCM. `context` binds the ciphertext to its owner, so a copied row will not decrypt elsewhere. */
export function encrypt(plain: string, context: string): string {
  const key = keys()[0]!;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", keyId(key), iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function decrypt(value: string, context: string): string {
  const [v, id, iv, tag, body] = value.split(".");
  const key = keys().find((k) => keyId(k) === id);
  if (v !== "v1" || !key || !iv || !tag || body === undefined) throw new Error("Cannot decrypt: unknown key or format");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url")).setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

export const sha256 = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const hashToken = (t: string) => createHmac("sha256", env().SESSION_SECRET).update(t).digest("hex");
export const sixDigits = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// OWASP's scrypt baseline: 128 MiB.
const stretch = (password: string, salt: string) => new Promise<string>((ok, no) => scrypt(password.normalize("NFKC"), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 }, (e, k) => (e ? no(e) : ok(k.toString("base64url")))));
export async function hashPassword(password: string) {
  const salt = randomToken(16);
  return `scrypt.${salt}.${await stretch(password, salt)}`;
}
/** Also does the work when there is no hash, so the time it takes does not tell who has an account. */
export async function checkPassword(password: string, stored: string | null | undefined) {
  const [kind, salt, want] = stored?.split(".") ?? [];
  const known = kind === "scrypt" && Boolean(salt) && Boolean(want);
  const got = await stretch(password, known ? salt! : "nobody");
  return known && safeEqual(got, want!);
}

/** Checks Meta's X-Hub-Signature-256 header against the untouched request body. */
export function verifyMetaSignature(raw: Buffer, header: string | null, appSecret: string) {
  if (!header?.startsWith("sha256=")) return false;
  return safeEqual(header.slice(7), createHmac("sha256", appSecret).update(raw).digest("hex"));
}

/** Short signed value for OAuth `state`. */
export function signState(data: Record<string, string>, ttlSec = 600) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Math.floor(Date.now() / 1000) + ttlSec })).toString("base64url");
  return `${body}.${hashToken(`state:${body}`)}`;
}
export function readState(state: string): Record<string, string> | null {
  const [body, sig] = state.split(".");
  if (!body || !sig || !safeEqual(sig, hashToken(`state:${body}`))) return null;
  const data = JSON.parse(Buffer.from(body, "base64url").toString());
  return data.exp > Date.now() / 1000 ? data : null;
}
