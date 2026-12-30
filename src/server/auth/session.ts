import { cookies, headers } from "next/headers";
import { cache } from "react";
import type { Role } from "@/generated/prisma/enums";
import { hashToken, randomToken } from "../crypto";
import { db } from "../db";
import { env } from "../env";

const DAYS = 30;
/** The __Host- prefix needs HTTPS, so plain-HTTP localhost uses a different name. */
const cookieName = () => (env().APP_URL.startsWith("https://") ? "__Host-session" : "session");

export type Ctx = {
  userId: string;
  orgId: string;
  role: Role;
  user: { id: string; name: string; email: string | null; phone: string | null; timezone: string; locale: string; isPlatformAdmin: boolean };
  org: { id: string; name: string; timezone: string; defaultCountry: string; aiAllowed: boolean; features: Record<string, boolean> };
  sessionId: string;
  ip?: string;
};


export async function clientIp() {
  const h = await headers();
  // Take the last hop: our own proxy appends it, and earlier entries can be forged.
  return env().TRUST_PROXY ? (h.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "unknown") : "direct";
}

export async function createSession(userId: string, orgId: string | null) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + DAYS * 86400_000);
  const h = await headers();
  await db.session.create({
    data: { tokenHash: hashToken(token), userId, activeOrgId: orgId, expiresAt, userAgent: h.get("user-agent")?.slice(0, 250), ip: await clientIp() },
  });
  (await cookies()).set(cookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env().APP_URL.startsWith("https://"),
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(cookieName())?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.delete({ name: cookieName(), path: "/", secure: env().APP_URL.startsWith("https://") });
}

/** Signed-in user, even when they have no active workspace. */
export const currentSession = cache(async () => {
  const token = (await cookies()).get(cookieName())?.value;
  if (!token) return null;
  const s = await db.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!s || s.expiresAt < new Date() || s.user.deletedAt) return null;
  if (Date.now() - s.lastSeenAt.getTime() > 3600_000) {
    await db.session.updateMany({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
  }
  return s;
});

/** Membership is re-read on every request, so deactivation and role changes apply at once. */
export const currentCtx = cache(async (): Promise<Ctx | null> => {
  const s = await currentSession();
  if (!s) return null;
  const memberships = await db.membership.findMany({
    where: { userId: s.userId, status: "ACTIVE" },
    include: { organisation: true },
    orderBy: { createdAt: "asc" },
  });
  // A suspended workspace never falls through to another one: an open tab would save its work in the wrong place.
  const m = memberships.find((x) => x.organisationId === s.activeOrgId) ?? memberships.find((x) => !x.organisation.suspendedAt);
  if (!m || m.organisation.suspendedAt) return null;
  const { id, name, email, phone, timezone, locale, isPlatformAdmin } = s.user;
  return {
    userId: id,
    orgId: m.organisationId,
    role: m.role,
    user: { id, name, email, phone, timezone, locale, isPlatformAdmin },
    org: {
      id: m.organisation.id,
      name: m.organisation.name,
      timezone: m.organisation.timezone,
      defaultCountry: m.organisation.defaultCountry,
      aiAllowed: m.organisation.aiAllowed,
      features: (m.organisation.features ?? {}) as Record<string, boolean>,
    },
    sessionId: s.id,
  };
});

/** The signed-in person's workspaces, including suspended ones, for when `currentCtx` finds none to open. */
export const myWorkspaces = cache(async () => {
  const s = await currentSession();
  if (!s) return [];
  const rows = await db.membership.findMany({ where: { userId: s.userId, status: "ACTIVE" }, include: { organisation: { select: { id: true, name: true, suspendedAt: true, suspendedReason: true } } }, orderBy: { createdAt: "asc" } });
  return rows.map((r) => r.organisation);
});

export type Admin = { userId: string; ip?: string };
/** A server administrator. Read from the database on every request, so taking the right away applies at once. */
export const currentAdmin = cache(async () => {
  const s = await currentSession();
  return s?.user.isPlatformAdmin ? s.user : null;
});
