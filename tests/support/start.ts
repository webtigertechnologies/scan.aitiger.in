import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMock } from "./mock";

export const TEST_META = { META_APP_ID: "111222333", META_APP_SECRET: "test-app-secret", META_EMBEDDED_SIGNUP_CONFIG_ID: "444555666", META_WEBHOOK_VERIFY_TOKEN: "test-verify-token" };

/** Runs the real web app and worker from the production build, on a test database, against the local stand-in. */
export default async function setup() {
  if (!existsSync(".next/BUILD_ID") || !existsSync("dist/worker.js")) throw new Error("Run `npm run build` first. These tests use the production build.");
  const mock = await startMock(3190);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    APP_URL: "http://localhost:3100",
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://cardloop:cardloop@localhost:5432/cardloop_test",
    REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/5",
    SESSION_SECRET: "test-only-session-secret-0123456789abcdef",
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    ...TEST_META,
    LOGIN_TEST_CODE: "123456",
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-secret",
    MICROSOFT_CLIENT_ID: "test-ms-client",
    MICROSOFT_CLIENT_SECRET: "test-ms-secret",
    TEST_PROVIDER_BASE_URL: mock.base,
    DNS_SERVER: "127.0.0.1:3191",
    OBJECT_STORAGE_PATH: mkdtempSync(join(tmpdir(), "cardloop-test-")),
    WORKER_HEALTH_PORT: "3101",
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? "error",
  };
  if (!/test/.test(new URL(env.DATABASE_URL!).pathname)) throw new Error("The test database name must contain 'test', because its tables are cleared.");
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env, stdio: "pipe" });
  const { Client } = await import("pg");
  const pg = new Client({ connectionString: env.DATABASE_URL });
  await pg.connect();
  await pg.query('TRUNCATE "User", "Organisation", "WebhookEvent", "Event", "Referral", "Plan", "LoginCode", "LoginSender", "PlatformApp" CASCADE');
  await pg.end();
  const { Redis } = await import("ioredis");
  const r = new Redis(env.REDIS_URL!);
  await r.flushdb();
  r.disconnect();
  const kids = [spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", "3100"], { env, stdio: "inherit" }), spawn("node", ["dist/worker.js"], { env, stdio: "inherit" })];
  process.once("exit", () => kids.forEach((k) => k.kill()));
  for (const [i, url] of ["http://localhost:3100/api/v1/health/ready", "http://localhost:3101"].entries()) {
    for (let t = 0; ; t++) {
      if (await fetch(url).then((x) => x.ok, () => false)) break;
      if (t > 100 || kids[i]!.exitCode !== null) throw new Error(`${url} did not start`);
      await new Promise((ok) => setTimeout(ok, 200));
    }
  }
  return async () => {
    const gone = kids.map((k) => new Promise((ok) => k.once("exit", ok)));
    kids.forEach((k) => k.kill("SIGTERM"));
    await Promise.race([Promise.all(gone), new Promise((ok) => setTimeout(ok, 5000))]);
    mock.close();
  };
}
