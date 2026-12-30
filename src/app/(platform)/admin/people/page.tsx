import Link from "next/link";
import { ActionButton } from "@/components/client";
import { Badge, Empty, Head, Pager, words } from "@/components/ui";
import { emailConfigured } from "@/server/adapters/email";
import { prettyMobile } from "@/lib/mobile";
import { adminCtx, pageNo, search } from "@/server/page";
import { listPeople } from "@/server/services/platform";

export const metadata = { title: "People" };
export default async function Page({ searchParams }: PageProps<"/admin/people">) {
  const [c, s] = [await adminCtx(), await search(searchParams)];
  const page = pageNo(s);
  const { rows, total } = await listPeople(s.q?.slice(0, 200), { page, pageSize: 25 });
  const mail = emailConfigured();
  return (
    <>
      <Head title="People" sub={`${c.num(total)} ${total === 1 ? "account" : "accounts"}`} />
      <form className="card row end" key={s.q ?? ""}>
        <label className="f grow" style={{ minWidth: 180 }}>Search<input name="q" type="search" defaultValue={s.q} placeholder="Name, email or mobile number" /></label>
        <button className="btn">Apply</button>
        {s.q && <Link className="btn bare" href="/admin/people">Clear</Link>}
      </form>
      {!mail && <p className="note">Email is not set up on this server, so password reset links cannot be sent.</p>}
      <div className="card flush scroll">{rows.length ? <table className="cards">
        <thead><tr><th>Person</th><th>Workspaces</th><th>Signed in</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{rows.map((u) => <tr key={u.id}><td><span className="strong">{u.name}</span>{u.id === c.userId && <span className="soft"> (you)</span>} {u.isPlatformAdmin && <Badge s="INFO" label="Server administrator" />}<div className="small soft">{[u.email, u.phone && prettyMobile(u.phone)].filter(Boolean).join(", ")}, joined {c.day(u.createdAt)}</div></td><td>{u.memberships.length ? u.memberships.map((m) => <div key={m.organisation.id}><Link href={`/admin/workspaces/${m.organisation.id}`}>{m.organisation.name}</Link> <span className="small soft">{words(m.role).toLowerCase()}</span></div>) : <span className="soft">None</span>}</td><td className="small">{u.lastSeen ? <>On {u.sessions} {u.sessions === 1 ? "device" : "devices"}<div className="soft">Last seen {c.when(u.lastSeen)}</div></> : <span className="soft">No</span>}</td><td><div className="row">{mail && u.email && <ActionButton to={`platform/people/${u.id}/reset`} done="Sent.">Send password reset</ActionButton>}{u.sessions > 0 && u.id !== c.userId && <ActionButton className="btn sm danger" to={`platform/people/${u.id}/signout`} confirm="Signs them out on every device. Continue?">Sign out everywhere</ActionButton>}</div></td></tr>)}</tbody>
      </table> : <Empty>Nobody matches.</Empty>}</div>
      <Pager page={page} pages={Math.ceil(total / 25)} total={total} search={s} />
    </>
  );
}
