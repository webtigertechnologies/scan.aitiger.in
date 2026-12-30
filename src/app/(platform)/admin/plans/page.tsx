import Link from "next/link";
import { ActionButton, Modal } from "@/components/client";
import { PlanForm } from "@/components/platform";
import { Badge, Card, Empty, Head } from "@/components/ui";
import { adminCtx } from "@/server/page";
import { listPlans } from "@/server/services/platform";
import { adminPath } from "@/server/env";

export const metadata = { title: "Plans" };
export default async function Page() {
  const c = await adminCtx();
  const plans = await listPlans();
  const max = (n: number | null) => (n == null ? "No limit" : c.num(n));
  return (
    <>
      <Head title="Plans" sub="Limits you can give to workspaces. Prices and payment are not part of the app yet." />
      <div className="card flush scroll">{plans.length ? <table>
        <thead><tr><th>Plan</th><th className="r">People</th><th className="r">Scans a month</th><th className="r">Messages a month</th><th className="r">Workspaces</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{plans.map((p) => <tr key={p.id}><td><span className="strong">{p.name}</span> {p.isDefault && <Badge s="INFO" label="Default" />}</td><td className="r num">{max(p.maxMembers)}</td><td className="r num">{max(p.maxScans)}</td><td className="r num">{max(p.maxMessages)}</td><td className="r num"><Link href={adminPath(`/workspaces?plan=${p.id}`)}>{p._count.subscriptions}</Link></td><td><div className="row"><Modal className="btn sm" label="Edit" title={`Edit ${p.name}`}><PlanForm plan={p} /></Modal>{p._count.subscriptions === 0 && <ActionButton className="btn sm danger" to={`platform/plans/${p.id}`} method="DELETE" confirm="Delete this plan?">Delete</ActionButton>}</div></td></tr>)}</tbody>
      </table> : <Empty>No plans yet, so no workspace has limits.</Empty>}</div>
      <div className="narrow"><Card title="New plan"><PlanForm /></Card></div>
    </>
  );
}
