import { ActionButton } from "@/components/client";
import { SubPage } from "@/components/settings";
import { Card, Empty, words } from "@/components/ui";
import { pageCtx } from "@/server/page";
import { jobOverview } from "@/server/services/maintenance";

export const metadata = { title: "Background jobs" };
export default async function Page() {
  const c = await pageCtx();
  if (!c.can("ADMIN")) return <SubPage title="Background jobs"><p className="note">Only administrators can see this page.</p></SubPage>;
  const j = await jobOverview(c.orgId).catch(() => null);
  if (!j) return <SubPage title="Background jobs"><p className="note bad">The job queue cannot be reached. New work is saved and runs once the queue is back.</p></SubPage>;
  return (
    <SubPage wide title="Background jobs" sub="Work that failed after several automatic tries. Trying again never sends a message twice.">
      <div className="stats">{Object.entries(j.waiting).map(([q, n]) => <div key={q} className="stat"><b className="num">{n}</b><span>{{ "webhook-in": "Events from Meta", "webhook-out": "Webhooks", sync: "Google and CRM sync", scan: "Card reading", whatsapp: "WhatsApp", email: "Email" }[q] ?? words(q)} waiting</span></div>)}</div>
      <Card flush title="Failed">{j.failed.length ? <ul className="plain list">{j.failed.map((f) => <li key={`${f.queue}-${f.id}`}><div className="grow"><strong>{f.label}</strong><div className="small">{f.error}</div><div className="small soft">{f.attempts} {f.attempts === 1 ? "try" : "tries"}, last {c.when(new Date(f.at))}</div></div><ActionButton to={`jobs/${f.queue}/${encodeURIComponent(f.id)}/retry`}>Try again</ActionButton></li>)}</ul> : <Empty>Nothing has failed.</Empty>}</Card>
    </SubPage>
  );
}
