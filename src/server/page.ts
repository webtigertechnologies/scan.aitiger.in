import { notFound, redirect } from "next/navigation";
import type { ModuleKey } from "@/lib/modules";
import type { Role } from "@/generated/prisma/enums";
import { formatWhen } from "@/lib/when";
import { hasRole } from "./auth/roles";
import { currentAdmin, currentCtx, currentSession } from "./auth/session";
import { adminPath } from "./env";
import type { Search } from "@/components/ui";

/** Every signed-in page starts here. */
export async function pageCtx() {
  const ctx = await currentCtx();
  if (!ctx) redirect((await currentSession()) ? "/no-workspace" : "/signin");
  const { timezone, locale } = ctx.user;
  return {
    ...ctx,
    can: (r: Role) => hasRole(ctx.role, r),
    when: (d: Date) => formatWhen(d, timezone, locale),
    day: (d: Date) => new Intl.DateTimeFormat(locale, { timeZone: timezone, day: "numeric", month: "short", year: "numeric" }).format(d),
  };
}
export type PageCtx = Awaited<ReturnType<typeof pageCtx>>;

/** Repeated query values are reduced to the first one. */
export async function search(p: Promise<Record<string, string | string[] | undefined>>): Promise<Search> {
  return Object.fromEntries(Object.entries(await p).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
}
export const pageNo = (s: Search) => Math.min(10_000, Math.max(1, Number.parseInt(s.page ?? "1", 10) || 1));

/** Pages of optional modules are missing, not empty, while the module is off. */
export async function moduleCtx(key: ModuleKey) {
  const c = await pageCtx();
  if (!c.org.features[key]) notFound();
  return c;
}

/** Every super admin page starts here. Anyone else gets the administrators' sign-in. */
export async function adminCtx() {
  const u = await currentAdmin();
  if (!u) redirect(adminPath("/login"));
  return {
    userId: u.id,
    name: u.name,
    when: (d: Date) => formatWhen(d, u.timezone, u.locale),
    day: (d: Date) => new Intl.DateTimeFormat(u.locale, { timeZone: u.timezone, day: "numeric", month: "short", year: "numeric" }).format(d),
    num: (n: number) => new Intl.NumberFormat(u.locale).format(n),
  };
}
