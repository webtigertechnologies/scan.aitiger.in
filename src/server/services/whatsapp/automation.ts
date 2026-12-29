import type { Mapping } from "@/lib/templates";
import { db } from "../../db";
import { AppError } from "../../errors";
import { log } from "../../logger";
import { activity } from "../../audit";
import { conversationFor, defaultAsset, sendTemplate } from "./outbound";

/**
 * Runs after a scanned card is saved. The key ties one automation to one contact,
 * so a repeated job can never message the same person twice.
 */
export async function runCardAutomations(orgId: string, contactId: string, savedById: string | null) {
  const rules = await db.automation.findMany({ where: { organisationId: orgId, trigger: "CONTACT_SAVED_FROM_SCAN", enabled: true } });
  const actor = { orgId, userId: savedById };
  for (const r of rules) {
    try {
      const asset = await defaultAsset(orgId, r.assetId);
      if (asset.qualityRating === "RED") throw new AppError(409, "quality", "the number's quality rating is low");
      let conversationId: string;
      if (r.recipient === "MEMBER") {
        const link = savedById ? await db.memberPhoneLink.findFirst({ where: { organisationId: orgId, userId: savedById, verifiedAt: { not: null } } }) : null;
        const c = link && (await db.whatsAppConversation.findFirst({ where: { assetId: asset.id, isAssistant: true, OR: [{ waId: link.waId ?? "-" }, { bsuid: link.bsuid ?? "-" }] } }));
        if (!c) throw new AppError(409, "no_link", "the teammate has not linked their WhatsApp");
        conversationId = c.id;
      } else conversationId = (await conversationFor(orgId, contactId, asset.id)).id;
      const sender = savedById ? await db.user.findUnique({ where: { id: savedById }, select: { name: true } }) : null;
      await sendTemplate(actor, { conversationId, templateId: r.templateId, mapping: r.mapping as Mapping, idempotencyKey: `auto:${r.id}:${contactId}`, senderName: sender?.name ?? "", automationId: r.id });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      // A skipped send is shown on the timeline, so nothing fails silently.
      await activity(actor, { type: "automation", summary: `"${r.name}" did not send: ${e.message}`, contactId });
      log.info({ orgId, automationId: r.id, reason: e.code }, "automation skipped");
    }
  }
}
