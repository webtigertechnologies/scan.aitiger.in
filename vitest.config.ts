import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };
const env = {
  APP_URL: "http://localhost:3100",
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://cardloop:cardloop@localhost:5432/cardloop_test",
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/5",
  SESSION_SECRET: "test-only-session-secret-0123456789abcdef",
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  LOG_LEVEL: "warn",
};
export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.ts"], env } },
      { resolve: { alias }, test: { name: "integration", include: ["tests/integration/**/*.test.ts"], env, globalSetup: "tests/support/start.ts", testTimeout: 30_000, hookTimeout: 60_000 } },
    ],
  },
});
