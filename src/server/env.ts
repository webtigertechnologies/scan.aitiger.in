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

  /** A fixed sign-in code for trying the app without WhatsApp. Only a copy on localhost uses it: see testLoginCode. */
  LOGIN_TEST_CODE: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^\d{6}$/, "must be six digits").optional()),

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

export const metaConfigured = () => {
  const e = env();
  return Boolean(e.META_APP_ID && e.META_APP_SECRET && e.META_EMBEDDED_SIGNUP_CONFIG_ID && e.META_WEBHOOK_VERIFY_TOKEN);
};

/**
 * The fixed sign-in code, or null. With a fixed code anyone could open any
 * account, so the setting is ignored unless the app's own address is localhost.
 * A public site cannot work around that: every write must come from APP_URL.
 */
export const testLoginCode = (e: Pick<Env, "APP_URL" | "LOGIN_TEST_CODE"> = env()) => (["localhost", "127.0.0.1"].includes(new URL(e.APP_URL).hostname) ? (e.LOGIN_TEST_CODE ?? null) : null);

/** Names only, so a setup screen can say exactly what is missing. */
export const missingMeta = () => {
  const e = env();
  return (["META_APP_ID", "META_APP_SECRET", "META_EMBEDDED_SIGNUP_CONFIG_ID", "META_WEBHOOK_VERIFY_TOKEN"] as const).filter((k) => !e[k]);
};
export const microsoftConfigured = () => Boolean(env().MICROSOFT_CLIENT_ID && env().MICROSOFT_CLIENT_SECRET);
export const googleConfigured = () => Boolean(env().GOOGLE_CLIENT_ID && env().GOOGLE_CLIENT_SECRET);
