import { hash, verify } from "@node-rs/argon2";
import type { Role } from "@/generated/prisma/enums";
import { audit, type Actor } from "../audit";
import type { Ctx } from "../auth/session";
import { hasRole } from "@/server/auth/roles";
import { hashToken, randomToken } from "../crypto";
import { db, type Tx } from "../db";
import { env } from "../env";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors";
import { checkMemberLimit } from "./usage";
import { sendSystemEmail } from "./email";

// OWASP's argon2id baseline: 19 MiB, two passes.
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
export const hashPassword = (p: string) => hash(p, ARGON);
let dummy: Promise<string> | undefined;

export async function createOrg(tx: Tx, userId: string, name: string, kind: "INDIVIDUAL" | "TEAM", timezone: string) {
  const plan = await tx.plan.findFirst({ where: { isDefault: true } });
  return tx.organisation.create({
    data: {
      name,
      kind,
      timezone,
      memberships: { create: { userId, role: "OWNER" } },
      ...(plan ? { subscription: { create: { planId: plan.id } } } : {}),
    },
  });
}

export async function signUp(i: { name: string; email: string; password: string; workspace?: string; timezone: string; inviteToken?: string; referralCode?: string }) {
  const invite = i.inviteToken ? await findInvite(i.inviteToken) : null;
  if (!env().SIGNUP_ENABLED && !invite) throw forbidden("Sign-up is closed. Ask for an invitation.");
  if (invite && invite.email !== i.email) throw badRequest(`This invitation is for ${invite.email}.`);
  if (await db.user.findUnique({ where: { email: i.email } })) throw conflict("An account with this email already exists. Sign in instead.");
  const passwordHash = await hashPassword(i.password);
  if (invite) await checkMemberLimit(invite.organisationId);
  return db.$transaction(async (tx) => {
    // Platform admin is granted by the server operator (npm run admin:grant), never by signing up with a listed address.
    const user = await tx.user.create({ data: { name: i.name, email: i.email, passwordHash, timezone: i.timezone } });
    let orgId: string;
    if (invite) {
      orgId = await useInvite(tx, invite.id, user.id);
    } else {
      orgId = (await createOrg(tx, user.id, i.workspace || `${i.name}'s workspace`, i.workspace ? "TEAM" : "INDIVIDUAL", i.timezone)).id;
    }
    if (i.referralCode) await attributeReferral(tx, i.referralCode, user);
    return { userId: user.id, orgId };
  });
}

async function attributeReferral(tx: Tx, code: string, user: { id: string; email: string | null }) {
  const referral = await tx.referral.findUnique({ where: { code: code.toUpperCase() } });
  if (!referral) return;
  const referrer = await tx.user.findUnique({ where: { id: referral.referrerId } });
  if (!referrer) return;
  const flags: string[] = [];
  // A mobile number belongs to one account, so only emails can give the same person away.
  const domain = (e: string | null) => e?.split("@")[1];
  if (domain(user.email) && domain(referrer.email) === domain(user.email) && !/gmail|outlook|yahoo|hotmail|icloud/.test(domain(user.email) ?? "")) flags.push("same_email_domain");
  const strip = (e: string | null) => e?.replace(/\+.*@/, "@").replace(/\./g, "");
  if (user.email && strip(referrer.email) === strip(user.email)) flags.push("same_mailbox");
  const recent = await tx.referralReward.count({ where: { referralId: referral.id, createdAt: { gt: new Date(Date.now() - 86400_000) } } });
  if (recent >= 5) flags.push("many_signups_today");
  await tx.referralReward.create({ data: { referralId: referral.id, referredUserId: user.id, flags } });
}

async function firstWorkspace(userId: string) {
  const mine = await db.membership.findMany({ where: { userId, status: "ACTIVE" }, include: { organisation: { select: { suspendedAt: true } } }, orderBy: { createdAt: "asc" } });
  return mine.find((x) => !x.organisation.suspendedAt) ?? mine[0];
}

/** Signs in the owner of a number that was just proven with a code. Null when no account uses it. */
export async function signInByPhone(phone: string) {
  const user = await db.user.findUnique({ where: { phone } });
  if (!user || user.deletedAt) return null;
  const m = await firstWorkspace(user.id);
  if (m) await audit({ orgId: m.organisationId, userId: user.id }, "auth.sign_in", undefined, { with: "mobile" });
  return { userId: user.id, orgId: m?.organisationId ?? null };
}

/** A new account without email or password. The number must already be proven. */
export async function signUpByPhone(i: { name: string; phone: string; workspace?: string; timezone: string; referralCode?: string }) {
  if (!env().SIGNUP_ENABLED) throw forbidden("Sign-up is closed. Ask for an invitation.");
  if (await db.user.findUnique({ where: { phone: i.phone } })) throw conflict("An account with this number already exists. Sign in instead.");
  return db.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { name: i.name, phone: i.phone, timezone: i.timezone } });
    const org = await createOrg(tx, user.id, i.workspace || `${i.name}'s workspace`, i.workspace ? "TEAM" : "INDIVIDUAL", i.timezone);
    if (i.referralCode) await attributeReferral(tx, i.referralCode, user);
    return { userId: user.id, orgId: org.id };
  });
}

export async function signIn(email: string, password: string) {
  const user = await db.user.findUnique({ where: { email } });
  // Always run one hash so response time does not reveal whether the account exists.
  dummy ??= hashPassword("not-a-real-password");
  const ok = await verify(user?.passwordHash ?? (await dummy), password).catch(() => false);
  const m = user ? await firstWorkspace(user.id) : undefined;
  if (!user || !ok || user.deletedAt) {
    if (user && m) await audit({ orgId: m.organisationId, userId: user.id }, "auth.sign_in_failed");
    throw new AppError(401, "bad_credentials", "Email or password is incorrect.");
  }
  if (m) await audit({ orgId: m.organisationId, userId: user.id }, "auth.sign_in");
  return { userId: user.id, orgId: m?.organisationId ?? null };
}

export async function requestReset(email: string) {
  const user = await db.user.findUnique({ where: { email } });
  if (!user || user.deletedAt) return;
  const token = randomToken();
  await db.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) } });
  await sendSystemEmail(email, "Reset your password", `Open this link within one hour to choose a new password:\n\n${env().APP_URL}/reset?token=${token}\n\nIf you did not ask for this, ignore this email.`, "password_reset");
}

export async function resetPassword(token: string, password: string) {
  const row = await db.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.usedAt || row.expiresAt < new Date()) throw badRequest("This reset link has expired or was already used. Request a new one.");
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (!claimed.count) throw badRequest("This reset link was already used.");
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId: row.userId } });
    for (const m of await tx.membership.findMany({ where: { userId: row.userId } })) {
      await audit({ orgId: m.organisationId, userId: row.userId }, "auth.password_reset", undefined, undefined, tx);
    }
  });
}

export async function changePassword(ctx: Ctx, current: string, next: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  if (!user.passwordHash) throw badRequest("This account signs in with a mobile number and has no password.");
  if (!(await verify(user.passwordHash, current))) throw badRequest("Your current password is incorrect.");
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
  await db.session.deleteMany({ where: { userId: user.id, id: { not: ctx.sessionId } } });
  await audit(ctx, "auth.password_change");
}

/** For changes that could lock the owner out: the password, or for accounts without one a recent sign-in. */
export async function confirmPerson(ctx: Ctx, password?: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  if (user.passwordHash) {
    if (!password || !(await verify(user.passwordHash, password).catch(() => false))) throw badRequest("Your password is incorrect.");
  } else if (!(await recentlySignedIn(ctx))) throw new AppError(403, "sign_in_again", "To protect your account, sign out, sign in again and do this within ten minutes.");
  return user;
}
export const recentlySignedIn = async (ctx: Pick<Ctx, "sessionId">) => (await db.session.count({ where: { id: ctx.sessionId, createdAt: { gt: new Date(Date.now() - 600_000) } } })) > 0;

/** Sets the number that signs this person in, or removes it. A new number must already be proven. */
export async function setPhone(ctx: Ctx, phone: string | null) {
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  if (!phone && !user.passwordHash) throw badRequest("This number is the only way into your account. Change it instead.");
  if (phone && (await db.user.findFirst({ where: { phone, id: { not: user.id } } }))) throw conflict("This number already signs in to another account.");
  await db.user.update({ where: { id: user.id }, data: { phone } });
  await audit(ctx, phone ? "auth.mobile_set" : "auth.mobile_removed");
}

// ───────── Invitations and members ─────────

export async function findInvite(token: string) {
  const inv = await db.invitation.findUnique({ where: { tokenHash: hashToken(token) }, include: { organisation: { select: { name: true, suspendedAt: true } } } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw badRequest("This invitation has expired, was revoked or was already used.");
  if (inv.organisation.suspendedAt) throw badRequest("This workspace is suspended, so nobody can join it now.");
  return inv;
}

async function useInvite(tx: Tx, inviteId: string, userId: string) {
  const claimed = await tx.invitation.updateMany({ where: { id: inviteId, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date() } });
  if (!claimed.count) throw badRequest("This invitation was already used.");
  const inv = await tx.invitation.findUniqueOrThrow({ where: { id: inviteId } });
  await tx.membership.upsert({
    where: { organisationId_userId: { organisationId: inv.organisationId, userId } },
    create: { organisationId: inv.organisationId, userId, role: inv.role },
    update: { role: inv.role, status: "ACTIVE" },
  });
  await audit({ orgId: inv.organisationId, userId }, "team.invite_accepted", { type: "user", id: userId }, { role: inv.role }, tx);
  return inv.organisationId;
}

export async function acceptInvite(token: string, user: { id: string; email: string | null }) {
  const inv = await findInvite(token);
  if (inv.email !== user.email) throw forbidden(`This invitation is for ${inv.email}. Sign in with that address.`);
  await checkMemberLimit(inv.organisationId);
  return db.$transaction((tx) => useInvite(tx, inv.id, user.id));
}

const assignable = (actor: Role, target: Role) => (actor === "OWNER" ? true : hasRole(actor, "ADMIN") && !hasRole(target, "ADMIN"));

export async function invite(ctx: Ctx, email: string, role: Role) {
  if (role === "OWNER" || !assignable(ctx.role, role)) throw forbidden("You cannot invite someone with that role.");
  const existing = await db.membership.findFirst({ where: { organisationId: ctx.orgId, status: "ACTIVE", user: { email } } });
  if (existing) throw conflict("That person is already in this workspace.");
  await checkMemberLimit(ctx.orgId);
  await db.invitation.updateMany({ where: { organisationId: ctx.orgId, email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  const token = randomToken();
  const inv = await db.invitation.create({
    data: { organisationId: ctx.orgId, email, role, invitedById: ctx.userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 7 * 86400_000) },
  });
  await audit(ctx, "team.invite", { type: "invitation", id: inv.id }, { email, role });
  const link = `${env().APP_URL}/invite?token=${token}`;
  const mail = await sendSystemEmail(email, `${ctx.user.name} invited you to ${ctx.org.name}`, `Open this link within 7 days to join:\n\n${link}`, "invitation", ctx.orgId);
  // The link is shown once so the inviter can pass it on when email is not set up.
  return { id: inv.id, link, emailed: mail.status !== "NOT_CONFIGURED" };
}

export async function revokeInvite(ctx: Ctx, id: string) {
  const r = await db.invitation.updateMany({ where: { id, organisationId: ctx.orgId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!r.count) throw notFound("Invitation");
  await audit(ctx, "team.invite_revoked", { type: "invitation", id });
}

export async function updateMember(ctx: Ctx, membershipId: string, change: { role?: Role; status?: "ACTIVE" | "DEACTIVATED" }) {
  if (change.status === "ACTIVE") await checkMemberLimit(ctx.orgId);
  await db.$transaction(async (tx) => {
    // Lock the workspace row so two requests cannot both remove the last owner.
    await tx.$queryRaw`SELECT id FROM "Organisation" WHERE id = ${ctx.orgId} FOR UPDATE`;
    const m = await tx.membership.findFirst({ where: { id: membershipId, organisationId: ctx.orgId } });
    if (!m) throw notFound("Teammate");
    if (!assignable(ctx.role, m.role) || (change.role && !assignable(ctx.role, change.role))) throw forbidden("You cannot change this teammate's access.");
    if (m.role === "OWNER" && ((change.role && change.role !== "OWNER") || change.status === "DEACTIVATED")) {
      const others = await tx.membership.count({ where: { organisationId: ctx.orgId, role: "OWNER", status: "ACTIVE", id: { not: m.id } } });
      if (!others) throw conflict("A workspace needs at least one owner. Make someone else an owner first.");
    }
    await tx.membership.update({ where: { id: m.id }, data: change });
    if (change.status === "DEACTIVATED") {
      await tx.memberPhoneLink.deleteMany({ where: { organisationId: ctx.orgId, userId: m.userId } });
      await tx.mailbox.deleteMany({ where: { organisationId: ctx.orgId, userId: m.userId } });
      await tx.reminder.updateMany({ where: { organisationId: ctx.orgId, userId: m.userId, status: "PENDING" }, data: { status: "CANCELLED" } });
    }
    await audit(ctx, change.role ? "team.role_change" : `team.${change.status === "ACTIVE" ? "reactivated" : "deactivated"}`, { type: "user", id: m.userId }, { from: m.role, to: change.role ?? m.role }, tx);
  });
}

/** Rejects ids that are not active teammates here, so nothing can be assigned across workspaces. */
export async function assertMember(a: Pick<Actor, "orgId">, userId: string) {
  const m = await db.membership.findFirst({ where: { organisationId: a.orgId, userId, status: "ACTIVE" }, include: { user: { select: { id: true, name: true } } } });
  if (!m) throw badRequest("That teammate is not active in this workspace.");
  return m.user;
}

export const teamOptions = async (orgId: string) =>
  (await db.membership.findMany({ where: { organisationId: orgId, status: "ACTIVE" }, include: { user: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } })).map((m) => m.user);

/** Names for everyone who ever belonged here, for history views. */
export async function nameMap(orgId: string) {
  const rows = await db.membership.findMany({ where: { organisationId: orgId }, include: { user: { select: { id: true, name: true } } } });
  return new Map(rows.map((m) => [m.user.id, m.user.name]));
}

export async function deleteAccount(ctx: Ctx, password?: string) {
  const user = await confirmPerson(ctx, password);
  const owned = await db.membership.findMany({ where: { userId: user.id, role: "OWNER", status: "ACTIVE", organisation: { deletionRequestedAt: null } }, include: { organisation: { select: { name: true } } } });
  for (const m of owned) {
    const others = await db.membership.count({ where: { organisationId: m.organisationId, role: "OWNER", status: "ACTIVE", userId: { not: user.id } } });
    if (!others) throw conflict(`You are the only owner of ${m.organisation.name}. Transfer ownership or request deletion of that workspace first.`);
  }
  await db.$transaction(async (tx) => {
    for (const m of await tx.membership.findMany({ where: { userId: user.id } })) await audit({ orgId: m.organisationId, userId: user.id }, "account.deleted", { type: "user", id: user.id }, undefined, tx);
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.memberPhoneLink.deleteMany({ where: { userId: user.id } });
    await tx.mailbox.deleteMany({ where: { userId: user.id } });
    await tx.supportMessage.deleteMany({ where: { userId: user.id } });
    await tx.digitalProfile.deleteMany({ where: { userId: user.id } });
    await tx.membership.updateMany({ where: { userId: user.id }, data: { status: "DEACTIVATED", prefs: {} } });
    // Shared records keep an author reference, but the personal details are gone.
    await tx.user.update({ where: { id: user.id }, data: { phone: null, email: `deleted-${user.id}@invalid`, name: "Deleted user", passwordHash: "!", deletedAt: new Date() } });
  });
}

