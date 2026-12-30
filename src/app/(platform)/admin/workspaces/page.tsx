import Link from "next/link";
import { Badge, Empty, Head, Pager } from "@/components/ui";
import { loginName } from "@/lib/mobile";
import { adminCtx, pageNo, search } from "@/server/page";
import { listPlans, listWorkspaces } from "@/server/services/platform";
import { adminPath } from "@/server/env";

export const metadata = { title: "Workspaces" };
export default async function Page({ searchParams }: PageProps<"/admin/workspaces">) {
  const [c, s] = [await adminCtx(), await search(searchParams)];
  const page = pageNo(s);
  const [{ rows, total }, plans] = await Promise.all([listWorkspaces({ q: s.q?.slice(0, 200), status: s.status, plan: s.plan }, { page, pageSize: 25 }), listPlans()]);
  const filtered = Boolean(s.q || s.status || s.plan);
  return (
    <>
      <Head title="Workspaces" sub={`${c.num(total)} ${total === 1 ? "workspace" : "workspaces"}`} />
      <form className="card row end" key={JSON.stringify(s)}>
        <label className="f grow" style={{ minWidth: 180 }}>Search<input name="q" type="search" defaultValue={s.q} placeholder="Workspace, person or email" /></label>
        <label className="f">Status<select name="status" defaultValue={s.status ?? ""}><option value="">Any</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="deleting">Being deleted</option></select></label>
        <label className="f">Plan<select name="plan" defaultValue={s.plan ?? ""}><option value="">Any</option><option value="none">No plan chosen</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <button className="btn">Apply</button>
        {filtered && <Link className="btn bare" href={adminPath("/workspaces")}>Clear</Link>}
      </form>
      <div className="card flush scroll">{rows.length ? <table>
        <thead><tr><th>Workspace</th><th>Owner</th><th>Status</th><th>Plan</th><th className="r">People</th><th className="r">Scans this month</th><th className="r">Messages this month</th><th>Last activity</th></tr></thead>
        <tbody>{rows.map((w) => <tr key={w.id}><td><Link className="strong" href={adminPath(`/workspaces/${w.id}`)}>{w.name}</Link><div className="small soft">Joined {c.day(w.createdAt)}</div></td><td>{w.owner ? <>{w.owner.name}<div className="small soft">{loginName(w.owner)}</div></> : "No owner"}</td><td><Badge s={w.status} label={w.status === "DELETING" ? "Being deleted" : undefined} /></td><td>{w.plan ?? <span className="soft">Default</span>}</td><td className="r num">{w.members}</td><td className="r num">{c.num(w.scans)}</td><td className="r num">{c.num(w.messages)}</td><td className="small">{w.lastActivity ? c.day(w.lastActivity) : "None yet"}</td></tr>)}</tbody>
      </table> : <Empty>{filtered ? "No workspaces match. Try fewer filters." : "No workspaces yet."}</Empty>}</div>
      <Pager page={page} pages={Math.ceil(total / 25)} total={total} search={s} />
    </>
  );
}
