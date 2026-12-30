import { prettyMobile } from "@/lib/mobile";
import type { Role } from "@/generated/prisma/enums";
import { audit, type Actor } from "../audit";
import type { Ctx } from "../auth/session";
import { hasRole } from "@/server/auth/roles";
import { checkPassword, hashPassword, hashToken, randomToken } from "../crypto";
import { db, type Tx } from "../db";
import { env, onLocalhost } from "../env";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors";
import { checkMemberLimit } from "./usage";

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
  // Administrators have a page and a password of their own. A code, above all the fixed test code, must not open the panel.
  if (user.isPlatformAdmin && (user.passwordHash?.startsWith("scrypt.") || !onLocalhost())) throw forbidden("This number cannot sign in here.");
  const m = await firstWorkspace(user.id);
  if (m) await audit({ orgId: m.organisationId, userId: user.id }, "auth.sign_in", undefined, { with: "mobile" });
  return { userId: user.id, orgId: m?.organisationId ?? null };
}

/** The super admin's own way in. The password is set by a command on the server (scripts/admin-password.ts). */
export async function signInAdmin(email: string, password: string, ip: string) {
  const user = await db.user.findUnique({ where: { email } });
  const admin = user?.isPlatformAdmin && !user.deletedAt ? user : null;
  if (!(await checkPassword(password, admin?.passwordHash)) || !admin) throw new AppError(401, "wrong_login", "The email or the password is not right.");
  await db.platformLog.create({ data: { actorId: admin.id, ip, action: "admin.signed_in", targetId: admin.id, label: email } });
  return { userId: admin.id, orgId: (await firstWorkspace(admin.id))?.organisationId ?? null };
}

/** Every other sign-in of this administrator ends, in case someone else knew the old password. */
export async function changeAdminPassword(userId: string, sessionId: string, current: string, next: string, ip?: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.email) throw badRequest("This account has no email address, so it cannot have a password.");
  if (user.passwordHash?.startsWith("scrypt.") && !(await checkPassword(current, user.passwordHash))) throw badRequest("The current password is not right.");
  const passwordHash = await hashPassword(next);
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { passwordHash } }),
    db.session.deleteMany({ where: { userId, id: { not: sessionId } } }),
    db.platformLog.create({ data: { actorId: userId, ip, action: "admin.password_set", targetId: userId, label: user.email } }),
  ]);
}

/** A new account. The number must already be proven. */
export async function signUpByPhone(i: { name: string; phone: string; workspace?: string; timezone: string; inviteToken?: string; referralCode?: string }) {
  const invite = i.inviteToken ? await findInvite(i.inviteToken) : null;
  if (!env().SIGNUP_ENABLED && !invite) throw forbidden("Sign-up is closed. Ask for an invitation.");
  if (invite) assertInvited(invite, { email: null, phone: i.phone });
  if (await db.user.findUnique({ where: { phone: i.phone } })) throw conflict("An account with this number already exists. Sign in instead.");
  if (invite) await checkMemberLimit(invite.organisationId);
  return db.$transaction(async (tx) => {
    // Platform admin is granted by the server operator (npm run admin:grant), never by signing up.
    const user = await tx.user.create({ data: { name: i.name, phone: i.phone, timezone: i.timezone } });
    const orgId = invite ? await useInvite(tx, invite.id, user.id) : (await createOrg(tx, user.id, i.workspace || `${i.name}'s workspace`, i.workspace ? "TEAM" : "INDIVIDUAL", i.timezone)).id;
    if (i.referralCode) await attributeReferral(tx, i.referralCode, user);
    return { userId: user.id, orgId };
  });
}

/**
 * Signs in with a link made on the server (scripts/sign-in-link.ts). This is
 * the way back in for someone who cannot get a code, such as the person who has
 * to connect the company number that sends them.
 */
export async function peekLoginLink(token: string) {
  const row = await db.loginLink.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  return !row || row.usedAt || row.expiresAt < new Date() || row.user.deletedAt ? null : row;
}
export async function signInByLink(token: string) {
  const row = await peekLoginLink(token);
  const claimed = row && (await db.loginLink.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } }));
  if (!claimed?.count) throw badRequest("This link has expired or was already used. Ask for a new one.");
  const m = await firstWorkspace(row!.userId);
  if (m) await audit({ orgId: m.organisationId, userId: row!.userId }, "auth.sign_in", undefined, { with: "server link" });
  return { userId: row!.userId, orgId: m?.organisationId ?? null };
}

/** Changes that could lock the owner out need a sign-in from the last ten minutes. */
export async function confirmPerson(ctx: Pick<Ctx, "sessionId">) {
  if (!(await recentlySignedIn(ctx))) throw new AppError(403, "sign_in_again", "To protect your account, sign out, sign in again and do this within ten minutes.");
}
export const recentlySignedIn = async (ctx: Pick<Ctx, "sessionId">) => (await db.session.count({ where: { id: ctx.sessionId, createdAt: { gt: new Date(Date.now() - 600_000) } } })) > 0;

/** Sets the number that signs this person in. It must already be proven. */
export async function setPhone(ctx: Ctx, phone: string) {
  if (await db.user.findFirst({ where: { phone, id: { not: ctx.userId } } })) throw conflict("This number already signs in to another account.");
  await db.user.update({ where: { id: ctx.userId }, data: { phone } });
  await audit(ctx, "auth.mobile_set");
}

// ───────── Invitations and members ─────────

export async function findInvite(token: string) {
  const inv = await db.invitation.findUnique({ where: { tokenHash: hashToken(token) }, include: { organisation: { select: { name: true, suspendedAt: true } } } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw badRequest("This invitation has expired, was revoked or was already used.");
  if (inv.organisation.suspendedAt) throw badRequest("This workspace is suspended, so nobody can join it now.");
  return inv;
}

/** An invitation is for one number. Older ones are for the email of an account that already exists. */
export const isInvited = (inv: { email: string | null; phone: string | null }, u: { email: string | null; phone: string | null }) => (inv.phone ? inv.phone === u.phone : Boolean(inv.email) && inv.email === u.email);
export function assertInvited(inv: { email: string | null; phone: string | null }, u: { email: string | null; phone: string | null }) {
  if (isInvited(inv, u)) return;
  throw forbidden(inv.phone ? `This invitation is for ${prettyMobile(inv.phone)}. Sign in with that number.` : "This invitation was made for an email address. Ask for a new one for your mobile number.");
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

export async function acceptInvite(token: string, user: { id: string; email: string | null; phone: string | null }) {
  const inv = await findInvite(token);
  assertInvited(inv, user);
  await checkMemberLimit(inv.organisationId);
  return db.$transaction((tx) => useInvite(tx, inv.id, user.id));
}

const assignable = (actor: Role, target: Role) => (actor === "OWNER" ? true : hasRole(actor, "ADMIN") && !hasRole(target, "ADMIN"));

export async function invite(ctx: Ctx, phone: string, role: Role) {
  if (role === "OWNER" || !assignable(ctx.role, role)) throw forbidden("You cannot invite someone with that role.");
  const existing = await db.membership.findFirst({ where: { organisationId: ctx.orgId, status: "ACTIVE", user: { phone } } });
  if (existing) throw conflict("That person is already in this workspace.");
  await checkMemberLimit(ctx.orgId);
  await db.invitation.updateMany({ where: { organisationId: ctx.orgId, phone, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  const token = randomToken();
  const inv = await db.invitation.create({
    data: { organisationId: ctx.orgId, phone, role, invitedById: ctx.userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 7 * 86400_000) },
  });
  await audit(ctx, "team.invite", { type: "invitation", id: inv.id }, { phone, role });
  const link = `${env().APP_URL}/invite?token=${token}`;
  // Shown once. The inviter passes it on, for example on their own WhatsApp.
  const text = `${ctx.user.name} invites you to ${ctx.org.name} on ${env().APP_NAME}. Open this link within 7 days and sign in with this number: ${link}`;
  return { id: inv.id, link, share: `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(text)}` };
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

export async function deleteAccount(ctx: Ctx) {
  await confirmPerson(ctx);
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  const owned = await db.membership.findMany({ where: { userId: user.id, role: "OWNER", status: "ACTIVE", organisation: { deletionRequestedAt: null } }, include: { organisation: { select: { name: true } } } });
  for (const m of owned) {
    const others = await db.membership.count({ where: { organisationId: m.organisationId, role: "OWNER", status: "ACTIVE", userId: { not: user.id } } });
    if (!others) throw conflict(`You are the only owner of ${m.organisation.name}. Transfer ownership or request deletion of that workspace first.`);
  }
  await db.$transaction(async (tx) => {
    for (const m of await tx.membership.findMany({ where: { userId: user.id } })) await audit({ orgId: m.organisationId, userId: user.id }, "account.deleted", { type: "user", id: user.id }, undefined, tx);
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.memberPhoneLink.deleteMany({ where: { userId: user.id } });
    await tx.cardInbox.deleteMany({ where: { userId: user.id } });
    await tx.mailbox.deleteMany({ where: { userId: user.id } });
    await tx.supportMessage.deleteMany({ where: { userId: user.id } });
    await tx.digitalProfile.deleteMany({ where: { userId: user.id } });
    await tx.membership.updateMany({ where: { userId: user.id }, data: { status: "DEACTIVATED", prefs: {} } });
    // Shared records keep an author reference, but the personal details are gone.
    await tx.user.update({ where: { id: user.id }, data: { phone: null, email: `deleted-${user.id}@invalid`, name: "Deleted user", passwordHash: null, deletedAt: new Date() } });
  });
}

