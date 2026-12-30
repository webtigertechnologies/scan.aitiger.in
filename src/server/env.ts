import { z } from "zod";

const optional = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());
const flag = z.preprocess((v) => v === "true" || v === true, z.boolean());

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  APP_NAME: z.string().default("AITIGER"),
  APP_URL: z.url().transform((u) => u.replace(/\/$/, "")),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32, "use at least 32 characters"),
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64 encoded"),
  ENCRYPTION_KEY_PREVIOUS: optional,
  TRUST_PROXY: flag.default(false),
  LOG_LEVEL: z.string().default("info"),
  SIGNUP_ENABLED: z.preprocess((v) => v !== "false", z.boolean()),

  /** Where the super admin panel is. A private name keeps people from finding it; the sign-in protects it. */
  ADMIN_PATH: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "use small letters, digits and single hyphens").max(100).default("admin")),

  /** A fixed sign-in code for trying the app without WhatsApp. Off localhost it also needs LOGIN_TEST_PUBLIC: see testLoginCode. */
  LOGIN_TEST_CODE: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^\d{6}$/, "must be six digits").optional()),
  /** Accepts the fixed code on a public site too, for a test period. Anyone who knows it can open any account that is not an administrator's. */
  LOGIN_TEST_PUBLIC: flag.default(false),

  /** Meta, Google, Microsoft and SMTP can also be set in the admin panel, which wins. See apps.ts. */
  META_APP_ID: optional,
  META_APP_SECRET: optional,
  META_EMBEDDED_SIGNUP_CONFIG_ID: optional,
  META_EMBEDDED_SIGNUP_VERSION: z.enum(["v4", "v5"]).default("v4"),
  META_GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v26.0"),
  META_WEBHOOK_VERIFY_TOKEN: optional,
  META_WEBHOOK_CALLBACK_URL: optional,

  AI_PROVIDER: z.enum(["none", "anthropic"]).default("none"),
  AI_API_KEY: optional,
  AI_MODEL: z.string().default("claude-opus-5-6"),
  OCR_PROVIDER: z.enum(["local", "google_vision"]).default("local"),
  OCR_API_KEY: optional,
  TRANSCRIPTION_API_URL: optional,
  TRANSCRIPTION_API_KEY: optional,
  TRANSCRIPTION_MODEL: z.string().default("whisper-1"),

  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  GOOGLE_REDIRECT_URI: optional,

  /** Lets people connect Outlook and Microsoft 365 mailboxes. */
  MICROSOFT_CLIENT_ID: optional,
  MICROSOFT_CLIENT_SECRET: optional,

  EMAIL_PROVIDER: z.enum(["none", "smtp"]).default("none"),
  EMAIL_FROM: optional,
  SMTP_HOST: optional,
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: flag.default(false),
  SMTP_USER: optional,
  SMTP_PASSWORD: optional,

  OBJECT_STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
  OBJECT_STORAGE_PATH: z.string().default(".data/uploads"),
  OBJECT_STORAGE_BUCKET: optional,
  OBJECT_STORAGE_REGION: optional,
  OBJECT_STORAGE_ENDPOINT: optional,
  OBJECT_STORAGE_ACCESS_KEY_ID: optional,
  OBJECT_STORAGE_SECRET_ACCESS_KEY: optional,

  MAPS_PROVIDER: z.enum(["none", "google", "nominatim"]).default("none"),
  MAPS_API_KEY: optional,

  /** Checks people's own card domains against this DNS server instead of the system's. */
  DNS_SERVER: optional,

  PAYMENT_PROVIDER: z.enum(["none"]).default("none"),

  /** Lets the automated tests point Meta and Google calls at a local stand-in. The app shows a warning banner while set. */
  TEST_PROVIDER_BASE_URL: optional,
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

/** Read lazily so `next build` can import modules without runtime secrets. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment. Check .env against .env.example:\n${lines.join("\n")}`);
  }
  return (cached = parsed.data);
}

/** Whether the app's own address is this computer. */
export const onLocalhost = (e: Pick<Env, "APP_URL"> = env()) => ["localhost", "127.0.0.1"].includes(new URL(e.APP_URL).hostname);

/**
 * The fixed sign-in code, or null. With a fixed code anyone can open any
 * account by its number, so a public site uses it only while LOGIN_TEST_PUBLIC
 * says so, and never for an administrator (see signInByPhone).
 */
export const testLoginCode = (e: Pick<Env, "APP_URL" | "LOGIN_TEST_CODE" | "LOGIN_TEST_PUBLIC"> = env()) => (onLocalhost(e) || e.LOGIN_TEST_PUBLIC ? (e.LOGIN_TEST_CODE ?? null) : null);

/** A page of the super admin panel, such as adminPath("/settings"). The files are under /admin; proxy.ts maps the address. */
export const adminPath = (page = "") => `/${env().ADMIN_PATH}${page}`;
