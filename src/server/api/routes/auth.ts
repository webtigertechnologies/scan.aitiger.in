import { z } from "zod";
import { tenDigits, toE164 } from "@/lib/mobile";
import { validZone } from "@/lib/when";
import { audit } from "../../audit";
import { clientIp, createSession, currentSession, destroySession } from "../../auth/session";
import { hashToken, readState, signState } from "../../crypto";
import { db } from "../../db";
import { AppError, forbidden } from "../../errors";
import { withinLimit } from "../../redis";
import { acceptInvite, confirmPerson, deleteAccount, setPhone, signInAdmin, signInByLink, signInByPhone, signUpByPhone } from "../../services/accounts";
import { sendCode, redeemCode } from "../../services/login-codes";
import { api, open } from "../router";

const zone = z.string().refine(validZone, "Unknown time zone.");

export const mobile = z.string().max(30).transform((v, c) => {
  const ten = tenDigits(v);
  if (ten) return toE164(ten);
  c.addIssue({ code: "custom", message: "Enter a 10-digit Indian mobile number." });
  return z.NEVER;
});
export const typedCode = z.object({ id: z.string().max(60), code: z.string().trim().regex(/^\d{6}$/, "Enter the six digits.") });

/** Limits by address. Each number and each code has limits of its own in login-codes.ts. */
async function guard(action: string, ipLimit = 30) {
  const ip = await clientIp();
  const ok = ip === "direct" || (await withinLimit(`${action}:ip:${ip}`, ipLimit, 600));
  if (!ok) throw new AppError(429, "rate_limited", "Too many attempts. Wait ten minutes and try again.");
}

// Mobile networks put many people behind one address, so these allow more per address. Each number has its own limits.
open.post("auth/code", { body: z.object({ phone: mobile }) }, async ({ body }) => {
  await guard("code", 60);
  return sendCode(body.phone, "SIGN_IN");
});

open.post("auth/code/verify", { body: typedCode }, async ({ body }) => {
  await guard("code-verify", 100);
  const phone = await redeemCode(body.id, body.code, "SIGN_IN");
  const r = await signInByPhone(phone);
  // The number is proven but new. The ticket carries that proof to the next step.
  if (!r) return { ticket: signState({ kind: "mobile-signup", phone }, 900) };
  await createSession(r.userId, r.orgId);
});

open.post("auth/code/signup", { body: z.object({ ticket: z.string().max(1000), name: z.string().trim().min(1, "Enter your name.").max(100), workspace: z.string().trim().max(100).optional(), timezone: zone.catch("Asia/Kolkata"), inviteToken: z.string().max(200).optional(), referralCode: z.string().max(40).optional() }) }, async ({ body }) => {
  await guard("signup");
  const t = readState(body.ticket);
  if (t?.kind !== "mobile-signup" || !t.phone) throw new AppError(400, "ticket_expired", "This took too long. Enter your mobile number again.");
  const r = await signUpByPhone({ ...body, phone: t.phone });
  await createSession(r.userId, r.orgId);
});

// The link itself is made only by a command on the server.
open.post("auth/link", { body: z.object({ token: z.string().max(200) }) }, async ({ body }) => {
  await guard("link");
  const r = await signInByLink(body.token);
  await createSession(r.userId, r.orgId);
});

open.post("auth/admin", { body: z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().min(1, "Enter your password.").max(200) }) }, async ({ body }) => {
  await guard("admin-login", 10);
  if (!(await withinLimit(`admin-login:${hashToken(body.email)}`, 20, 600))) throw new AppError(429, "rate_limited", "Too many attempts. Wait ten minutes and try again.");
  const r = await signInAdmin(body.email, body.password, await clientIp());
  await createSession(r.userId, r.orgId);
});

open.post("auth/signout", {}, async () => {
  await destroySession();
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

api.post("me/delete", { role: "VIEWER", limit: 5 }, async ({ ctx }) => {
  await deleteAccount(ctx);
  await destroySession();
});
api.post("me/phone", { role: "VIEWER", limit: 10, body: z.object({ phone: mobile }) }, async ({ ctx, body }) => {
  // A first number may be added at any time: accounts from before mobile sign-in could not sign in again to prove themselves.
  if (ctx.user.phone) await confirmPerson(ctx);
  return sendCode(body.phone, "LINK", ctx.userId);
});
api.post("me/phone/verify", { role: "VIEWER", limit: 20, body: typedCode }, async ({ ctx, body }) => setPhone(ctx, await redeemCode(body.id, body.code, "LINK", ctx.userId)));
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
