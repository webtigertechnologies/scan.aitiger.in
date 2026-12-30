import { z } from "zod";
import { validZone } from "@/lib/when";
import { audit } from "../../audit";
import { clientIp, createSession, currentSession, destroySession } from "../../auth/session";
import { hashToken } from "../../crypto";
import { db } from "../../db";
import { AppError, forbidden } from "../../errors";
import { withinLimit } from "../../redis";
import { acceptInvite, changePassword, deleteAccount, requestReset, resetPassword, signIn, signUp } from "../../services/accounts";
import { api, open } from "../router";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.").max(254));
export const password = z.string().min(10, "Use at least 10 characters.").max(200);
const zone = z.string().refine(validZone, "Unknown time zone.");

/** Limits by address and by account, so one person cannot be locked out from everywhere by a single attacker's network. */
async function guard(action: string, account?: string) {
  const ip = await clientIp();
  const perIp = ip === "direct" || (await withinLimit(`${action}:ip:${ip}`, 30, 600));
  const perAccount = !account || (await withinLimit(`${action}:acct:${hashToken(account)}`, 10, 600));
  if (!perIp || !perAccount) throw new AppError(429, "rate_limited", "Too many attempts. Wait ten minutes and try again.");
}

open.post("auth/signup", { body: z.object({ name: z.string().trim().min(1, "Enter your name.").max(100), email, password, workspace: z.string().trim().max(100).optional(), timezone: zone.catch("Asia/Kolkata"), inviteToken: z.string().max(200).optional(), referralCode: z.string().max(40).optional() }) }, async ({ body }) => {
  await guard("signup", body.email);
  const r = await signUp(body);
  await createSession(r.userId, r.orgId);
});

open.post("auth/signin", { body: z.object({ email, password: z.string().min(1, "Enter your password.").max(200) }) }, async ({ body }) => {
  await guard("signin", body.email);
  const r = await signIn(body.email, body.password);
  await createSession(r.userId, r.orgId);
});

open.post("auth/signout", {}, async () => {
  await destroySession();
});

open.post("auth/forgot", { body: z.object({ email }) }, async ({ body }) => {
  await guard("forgot", body.email);
  await requestReset(body.email);
});

open.post("auth/reset", { body: z.object({ token: z.string().max(200), password }) }, async ({ body }) => {
  await guard("reset");
  await resetPassword(body.token, body.password);
});

// Signed in, but possibly without a workspace yet, so this does its own session check.
open.post("auth/accept-invite", { body: z.object({ token: z.string().max(200) }) }, async ({ body }) => {
  const s = await currentSession();
  if (!s) throw new AppError(401, "unauthenticated", "Sign in to continue.");
  const orgId = await acceptInvite(body.token, s.user);
  await db.session.update({ where: { id: s.id }, data: { activeOrgId: orgId } });
});

api.get("me", {}, async ({ ctx }) => ({ user: ctx.user, organisation: ctx.org, role: ctx.role }));

api.patch("me", { role: "VIEWER", body: z.object({ name: z.string().trim().min(1).max(100), timezone: zone, locale: z.enum(["en-IN", "en-GB", "en-US", "hi-IN", "de-DE", "fr-FR"]), notifyInApp: z.boolean(), notifyEmail: z.boolean(), notifyWhatsApp: z.boolean() }).partial() }, async ({ ctx, body }) => {
  await db.user.update({ where: { id: ctx.userId }, data: body });
});

api.post("me/password", { role: "VIEWER", limit: 10, body: z.object({ current: z.string().max(200), password }) }, ({ ctx, body }) => changePassword(ctx, body.current, body.password));
api.post("me/delete", { role: "VIEWER", limit: 5, body: z.object({ password: z.string().max(200) }) }, async ({ ctx, body }) => {
  await deleteAccount(ctx, body.password);
  await destroySession();
});
api.post("me/signout-others", { role: "VIEWER" }, async ({ ctx }) => {
  const r = await db.session.deleteMany({ where: { userId: ctx.userId, id: { not: ctx.sessionId } } });
  await audit(ctx, "auth.sign_out_others", undefined, { sessions: r.count });
});

// Also used to leave a suspended workspace, so this does its own session check.
open.post("me/workspace", { body: z.object({ organisationId: z.string() }) }, async ({ body }) => {
  const s = await currentSession();
  if (!s) throw new AppError(401, "unauthenticated", "Sign in to continue.");
  const m = await db.membership.findFirst({ where: { userId: s.userId, organisationId: body.organisationId, status: "ACTIVE", organisation: { suspendedAt: null } } });
  if (!m) throw forbidden("You are not a member of that workspace.");
  await db.session.update({ where: { id: s.id }, data: { activeOrgId: m.organisationId } });
});

api.post("me/notifications/read", { role: "VIEWER", body: z.object({ id: z.string().optional() }) }, async ({ ctx, body }) => {
  await db.notification.updateMany({ where: { userId: ctx.userId, organisationId: ctx.orgId, readAt: null, ...(body.id ? { id: body.id } : {}) }, data: { readAt: new Date() } });
});
