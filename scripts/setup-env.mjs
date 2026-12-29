// Writes .env from .env.example with fresh random secrets. Never overwrites an existing file.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env")) {
  console.error(".env already exists, so it was left alone.");
  process.exit(1);
}
const pg = randomBytes(24).toString("hex");
const fresh = {
  SESSION_SECRET: randomBytes(32).toString("hex"),
  ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  META_WEBHOOK_VERIFY_TOKEN: randomBytes(24).toString("hex"),
  POSTGRES_PASSWORD: pg,
  DATABASE_URL: `postgresql://cardloop:${pg}@localhost:5432/cardloop`,
};
const text = readFileSync(".env.example", "utf8").replace(/^([A-Z_]+)=.*$/gm, (line, k) => (k in fresh ? `${k}=${fresh[k]}` : line));
writeFileSync(".env", text, { mode: 0o600 });
console.log("Wrote .env with new random secrets. Keep a safe copy of ENCRYPTION_KEY: without it, stored connections cannot be read.");
