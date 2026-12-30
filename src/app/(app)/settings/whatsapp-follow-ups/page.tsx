import Link from "next/link";
import { ActionButton, ActionForm } from "@/components/client";
import { Badge, Card, Field } from "@/components/ui";
import { LinkPhone, ReminderTemplate } from "@/components/whatsapp";
import type { Mapping } from "@/lib/templates";
import { db } from "@/server/db";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { nameMap } from "@/server/services/accounts";
import { approvedTemplates } from "@/server/services/whatsapp/view";

export const metadata = { title: "WhatsApp follow-ups" };
export default async function Page() {
  const c = await pageCtx();
  const o = { organisationId: c.orgId };
  const admin = c.can("ADMIN");
  const [link, asset, org, templates, linked, team] = await Promise.all([
    db.memberPhoneLink.findFirst({ where: { ...o, userId: c.userId, verifiedAt: { not: null } } }),
    db.whatsAppAsset.findFirst({ where: { ...o, connection: { status: "CONNECTED" } }, orderBy: { isDefault: "desc" } }),
    db.organisation.findUniqueOrThrow({ where: { id: c.orgId } }),
    admin ? approvedTemplates(c.orgId) : [],
    db.memberPhoneLink.findMany({ where: { ...o, verifiedAt: { not: null } }, select: { userId: true } }),
    nameMap(c.orgId),
  ]);
  return (
    <SubPage title="WhatsApp follow-ups" sub="Give someone a follow-up, and the assistant reminds them on WhatsApp when it is due.">
      <Card title="Your phone">
        <p>Link your own phone to send card photos, voice notes and reminders to the workspace&apos;s WhatsApp number. Messages from linked teammates are never shown in the shared inbox.</p>
        {link ? <div className="row between"><span><Badge s="ACTIVE" label="Linked" /> {link.waId && `number ending ${link.waId.slice(-4)}`}</span><ActionButton to="whatsapp/link" method="DELETE" confirm="Unlink your phone?">Unlink</ActionButton></div> : <LinkPhone number={asset?.displayPhoneNumber ?? null} />}
      </Card>
      <Card title="How it works">
        <ol style={{ margin: 0, paddingLeft: 20 }}><li>Add a follow-up under <Link href="/tasks">Follow-ups</Link>, choose a teammate and a time. On WhatsApp you can write: remind me to call Priya on Friday at 4 pm.</li><li>At that time the assistant writes to them. They press Mark done, or it stays on their list.</li><li>If it stays open too long, managers are told.</li></ol>
        <p className="small soft">Phones linked so far: {linked.length ? linked.map((l) => team.get(l.userId)).filter(Boolean).join(", ") : "none"}. Each person links their own phone on this page.</p>
      </Card>
      {admin && <Card title="When a follow-up is late"><ActionForm to="workspace" method="PATCH" done="Saved."><Field label="Tell managers after (hours)" hint="Leave empty for never."><input name="escalateOverdueHours" type="number" min={1} max={720} defaultValue={org.escalateOverdueHours ?? ""} style={{ maxWidth: 160 }} /></Field></ActionForm></Card>}
      {admin && <Card title="Template for reminders"><p className="small soft">WhatsApp needs an approved template when a teammate has not written to the assistant in the last 24 hours.</p>{templates.length ? <ReminderTemplate templates={templates} current={org.reminderTemplateId ? { id: org.reminderTemplateId, mapping: (org.reminderTemplateMap ?? {}) as Mapping } : null} /> : <p>No approved templates yet. <Link href="/templates">Open Templates</Link></p>}</Card>}
      <p className="small soft">You can also get reminders in the app or by email. Choose that under <Link href="/settings/account">My account</Link>.</p>
    </SubPage>
  );
}
