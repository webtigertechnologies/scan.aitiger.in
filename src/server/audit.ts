import type { Prisma, Tx } from "./db";
import { db } from "./db";

/** The part of a request context that background jobs can also supply. */
export type Actor = { orgId: string; userId: string | null; ip?: string };

export const audit = (a: Actor, action: string, target?: { type: string; id?: string }, detail?: Prisma.InputJsonValue, tx: Tx = db) =>
  tx.auditLog.create({
    data: { organisationId: a.orgId, actorId: a.userId, action, targetType: target?.type, targetId: target?.id, detail, ip: a.ip },
  });

export const activity = (
  a: Actor,
  e: { type: string; summary: string; contactId?: string | null; conversationId?: string | null; detail?: Prisma.InputJsonValue },
  tx: Tx = db,
) =>
  tx.activityEvent.create({
    data: { organisationId: a.orgId, actorId: a.userId, type: e.type, summary: e.summary, contactId: e.contactId, conversationId: e.conversationId, detail: e.detail },
  });
