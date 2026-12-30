import { ActionButton, Modal } from "@/components/client";
import { SyncProblems, Webhooks } from "@/components/integrations";
import { CrmForm } from "@/components/settings-forms";
import { Badge, Card } from "@/components/ui";
import { CRM_FORMS } from "@/lib/crm";
import { db } from "@/server/db";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "CRM sync" };
type Key = keyof typeof CRM_FORMS;
export default async function Page() {
  const c = await pageCtx();
  const admin = c.can("ADMIN");
  const keys = Object.keys(CRM_FORMS) as Key[];
  const rows = await db.integrationConnection.findMany({ where: { organisationId: c.orgId, provider: { in: keys }, status: { not: "DISCONNECTED" } } });
  return (
    <SubPage title="CRM sync" sub="Contacts you save or change here are copied to your CRM. Changes made there do not come back.">
      {keys.map((k) => {
        const [f, r] = [CRM_FORMS[k], rows.find((x) => x.provider === k)];
        const form = <Modal className={`btn ${r ? "" : "primary"}`} label={r ? "Connect again" : "Connect"} title={`Connect ${f.name}`}><CrmForm provider={k} /></Modal>;
        return (
          <Card key={k} title={f.name} action={<Badge s={r ? r.status : "OFF"} label={r ? undefined : "Not connected"} />}>
            <p className="small soft">{r ? `${r.accountEmail}. Last sync: ${r.lastSyncAt ? c.when(r.lastSyncAt) : "none yet"}.` : `Saved there as ${f.saves}. Someone with the same email is updated, not added again.`}</p>
            {r?.statusReason && <p className="note warn">{r.statusReason}</p>}
            <div className="row">
              {r?.status === "CONNECTED" && c.can("MANAGER") && <ActionButton className="btn" to={`integrations/crm/${k}/sync`} done="Sync queued.">Copy all contacts now</ActionButton>}
              {admin ? (!r || r.status !== "CONNECTED") && form : !r && <span className="soft">Ask an administrator to connect it.</span>}
              {r && admin && <ActionButton className="btn danger" to={`integrations/crm/${k}/disconnect`} confirm="Stop copying and erase the stored access? What is already there stays.">Disconnect</ActionButton>}
            </div>
          </Card>
        );
      })}
      <SyncProblems c={c} providers={keys} />
      <Webhooks c={c} />
    </SubPage>
  );
}
