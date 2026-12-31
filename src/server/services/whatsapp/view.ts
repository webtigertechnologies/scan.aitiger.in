import { type TemplateComponent, unsupportedReason } from "@/lib/templates";
import type { MessageTemplate } from "@/generated/prisma/client";
import { db } from "../../db";

/** The part of a template that the browser needs. */
export const tplView = (t: MessageTemplate) => {
  const components = t.components as unknown as TemplateComponent[];
  return { id: t.id, name: t.name, language: t.language, category: t.category, status: t.status, connectionId: t.connectionId, components, unsupported: unsupportedReason({ components, category: t.category }) };
};
export const approvedTemplates = async (orgId: string, connectionId?: string) =>
  (await db.messageTemplate.findMany({ where: { organisationId: orgId, status: "APPROVED", ...(connectionId ? { connectionId } : {}), connection: { status: { not: "DISCONNECTED" } } }, orderBy: [{ name: "asc" }, { language: "asc" }] })).map(tplView);

/** How long the message log keeps a record. */
export const LOG_DAYS = 7;
export const logStart = () => new Date(Date.now() - LOG_DAYS * 86400_000);
