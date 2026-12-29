import pino from "pino";

export const log = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: process.env.SERVICE_NAME ?? "web" },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: ["*.password", "*.token", "*.accessToken", "*.access_token", "*.authorization", "*.cookie", "*.secret", "*.apiKey", "headers", "*.headers"],
    censor: "[redacted]",
  },
  serializers: {
    // Provider errors can carry request URLs with tokens, so keep only the safe parts.
    err: (e: Error & { code?: string }) => ({ type: e?.name, code: e?.code, message: scrub(e?.message ?? String(e)), stack: scrub(e?.stack ?? "") }),
  },
});

export const scrub = (s: string) =>
  s
    .replace(/(access_token|client_secret|code|token|key|secret|password)=([^&\s"]+)/gi, "$1=[redacted]")
    .replace(/Bearer\s+[\w.~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\bEAA[A-Za-z0-9]{20,}/g, "[redacted]")
    .slice(0, 4000);
