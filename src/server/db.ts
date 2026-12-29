import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { env } from "./env";

const g = globalThis as unknown as { __prisma?: PrismaClient };

function client() {
  return (g.__prisma ??= new PrismaClient({ adapter: new PrismaPg({ connectionString: env().DATABASE_URL }) }));
}

/** Connects on first use, not on import, so the build needs no database. */
export const db = new Proxy({} as PrismaClient, {
  get(_t, key) {
    const c = client();
    const v = Reflect.get(c, key);
    return typeof v === "function" ? v.bind(c) : v;
  },
});

export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
export { Prisma } from "@/generated/prisma/client";
