import { db } from "./db";

export const isSuspended = async (orgId: string) => Boolean((await db.organisation.findUnique({ where: { id: orgId }, select: { suspendedAt: true } }))?.suspendedAt);
