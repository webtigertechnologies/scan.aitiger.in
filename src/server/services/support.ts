import { audit } from "../audit";
import type { Admin, Ctx } from "../auth/session";
import { emailConfigured } from "../apps";
import { db } from "../db";
import { adminPath, env } from "../env";
import { AppError, badRequest, notFound } from "../errors";
import { sendSystemEmail } from "./email";

/** The people who answer: this server's administrators. */
const staff = () => db.user.findMany({ where: { isPlatformAdmin: true, deletedAt: null }, select: { id: true, email: true, memberships: { where: { status: "ACTIVE", organisation: { suspendedAt: null } }, select: { organisationId: true } } } });
export const supportOpen = async () => (await db.user.count({ where: { isPlatformAdmin: true, deletedAt: null } })) > 0;

export const supportThread = (orgId: string, userId: string) => db.supportMessage.findMany({ where: { organisationId: orgId, userId }, orderBy: { createdAt: "asc" }, take: 500 });
/** Marks the other side's messages as read. */
export const readSupport = (orgId: string, userId: string, by: "person" | "staff") => db.supportMessage.updateMany({ where: { organisationId: orgId, userId, readAt: null, staffId: by === "person" ? { not: null } : null }, data: { readAt: new Date() } });

export async function askSupport(ctx: Ctx, body: string) {
  const team = await staff();
  if (!team.length) throw new AppError(409, "no_support", "Nobody answers support messages on this server yet.");
  const waiting = await db.supportMessage.count({ where: { organisationId: ctx.orgId, userId: ctx.userId, staffId: null, readAt: null } });
  await db.supportMessage.create({ data: { organisationId: ctx.orgId, userId: ctx.userId, body } });
  // One alert until someone has looked, however many messages follow.
  if (waiting) return;
  const title = `${ctx.user.name} from ${ctx.org.name} needs help`;
  const href = adminPath(`/support/${ctx.orgId}/${ctx.userId}`);
  await db.notification.createMany({ data: team.flatMap((u) => u.memberships.map((m) => ({ organisationId: m.organisationId, userId: u.id, title, href }))) });
  if ((await emailConfigured())) for (const u of team) if (u.email) await sendSystemEmail(u.email, title, `${body}\n\nAnswer here: ${env().APP_URL}${href}`, "support");
}

export async function answerSupport(a: Admin, orgId: string, userId: string, body: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { email: true, notifyEmail: true } });
  if (!u || !(await db.supportMessage.findFirst({ where: { organisationId: orgId, userId }, select: { id: true } }))) throw notFound("Conversation");
  if (!body) throw badRequest("Write a message.");
  await readSupport(orgId, userId, "staff");
  await db.supportMessage.create({ data: { organisationId: orgId, userId, staffId: a.userId, body } });
  await db.notification.create({ data: { organisationId: orgId, userId, title: "Support answered you", body: body.slice(0, 140), href: "/settings/support" } });
  if ((await emailConfigured()) && u.notifyEmail && u.email) await sendSystemEmail(u.email, `${env().APP_NAME} support answered you`, `${body}\n\nReply here: ${env().APP_URL}/settings/support`, "support", orgId);
}

export const supportWaiting = async () => (await db.supportMessage.groupBy({ by: ["organisationId", "userId"], where: { staffId: null, readAt: null } })).length;
/** Newest first, unanswered ones on top. */
export async function supportList() {
  const [last, unread] = await Promise.all([
    db.supportMessage.findMany({ distinct: ["organisationId", "userId"], orderBy: { createdAt: "desc" }, take: 200, include: { organisation: { select: { name: true } } } }),
    db.supportMessage.groupBy({ by: ["organisationId", "userId"], where: { staffId: null, readAt: null }, _count: true }),
  ]);
  const people = new Map((await db.user.findMany({ where: { id: { in: last.map((m) => m.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return last
    .map((m) => ({ orgId: m.organisationId, userId: m.userId, org: m.organisation.name, name: people.get(m.userId) ?? "Someone", body: m.body, mine: Boolean(m.staffId), at: m.createdAt, unread: unread.find((x) => x.organisationId === m.organisationId && x.userId === m.userId)?._count ?? 0 }))
    .sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.at.getTime() - a.at.getTime());
}

export async function setAi(ctx: Ctx, allowed: boolean) {
  await db.organisation.update({ where: { id: ctx.orgId }, data: { aiAllowed: allowed } });
  await audit(ctx, allowed ? "workspace.ai_allowed" : "workspace.ai_stopped");
}
