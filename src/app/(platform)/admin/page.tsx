import Link from "next/link";
import { Badge, Card, Empty, Head, words } from "@/components/ui";
import { aiConfigured } from "@/server/adapters/ai";
import { adminPath, env } from "@/server/env";
import { loginName } from "@/lib/mobile";
import { adminCtx } from "@/server/page";
import { codeMode } from "@/server/services/login-codes";
import { getApps } from "@/server/services/platform-apps";
import { listWorkspaces, overview, queueHealth } from "@/server/services/platform";

const QUEUE: Record<string, string> = { "webhook-in": "Events from Meta", "webhook-out": "CRM webhooks", sync: "Google sync", scan: "Card reading", whatsapp: "WhatsApp", email: "Email", maintenance: "Clean-up and exports" };
export default async function Page() {
  const c = await adminCtx();
  const [o, queues, recent] = await Promise.all([overview(), queueHealth(), listWorkspaces({}, { page: 1, pageSize: 5 })]);
  const [codes, apps] = await Promise.all([codeMode(), getApps()]);
  const setup: [string, boolean, string, string][] = [
    ["WhatsApp Business app", Boolean(apps.meta), "Settings present", "Not set up"],
    ["Sign-in codes", codes !== "off", codes === "test" ? "Test code only" : "Sent on WhatsApp", "Not connected, nobody can sign in"],
    ["Google", Boolean(apps.google), "Settings present", "Not set up"],
    ["Microsoft", Boolean(apps.microsoft), "Settings present", "Not set up"],
    ["Company email", Boolean(apps.mail), "Settings present", "Not set up"],
    ["AI card reading", aiConfigured(), "Settings present", "Off, basic reading is used"],
    ["New sign-ups", env().SIGNUP_ENABLED, "Open to anyone", "Closed, invitations only"],
  ];
  return (
    <>
      <Head title="Overview" sub="Every workspace on this server" />
      <div className="stats">
        <Link className="stat" href={adminPath("/workspaces")}><b className="num">{c.num(o.workspaces)}</b><span>Workspaces, {c.num(o.joined)} new this week</span></Link>
        <Link className="stat" href={adminPath("/people")}><b className="num">{c.num(o.people)}</b><span>People</span></Link>
        <div className="stat"><b className="num">{c.num(o.scans)}</b><span>Card scans this month</span></div>
        <div className="stat"><b className="num">{c.num(o.messages)}</b><span>WhatsApp messages this month</span></div>
        <Link className={`stat ${o.suspended ? "hot" : ""}`} href={adminPath("/workspaces?status=suspended")}><b className="num">{c.num(o.suspended)}</b><span>Suspended</span></Link>
        <Link className="stat" href={adminPath("/workspaces?status=deleting")}><b className="num">{c.num(o.deleting)}</b><span>Being deleted</span></Link>
      </div>
      <Card flush title="Newest workspaces" action={<Link className="btn sm" href={adminPath("/workspaces")}>See all</Link>}>
        {recent.rows.length ? <ul className="plain list">{recent.rows.map((w) => <li key={w.id}><div className="grow"><Link className="strong" href={adminPath(`/workspaces/${w.id}`)}>{w.name}</Link><div className="small soft">{w.owner ? loginName(w.owner) : "No owner"}, joined {c.day(w.createdAt)}</div></div><Badge s={w.status} /></li>)}</ul> : <Empty>No workspaces yet.</Empty>}
      </Card>
      <div className="half">
        <Card title="Customers' WhatsApp connections">
          {Object.keys(o.whatsapp).length ? <ul className="plain stack-s">{Object.entries(o.whatsapp).map(([s, n]) => <li key={s} className="row between"><Badge s={s} /><span className="num">{c.num(n)}</span></li>)}</ul> : <p className="soft">No customer has connected WhatsApp yet.</p>}
        </Card>
        <Card title="Setup" action={<Link className="btn sm" href={adminPath("/settings")}>Settings</Link>}>
          <ul className="plain stack-s">{setup.map(([name, on, yes, no]) => <li key={name} className="row between"><span>{name}</span><span className="small soft">{on ? yes : no}</span></li>)}</ul>
          <p className="small soft">AI card reading and new sign-ups are set in the server&apos;s .env file, the rest under Settings. &quot;Present&quot; does not mean the connection was tested.</p>
        </Card>
        <Card title="Background work">
          {queues ? <table><thead><tr><th>Queue</th><th className="r">Waiting</th><th className="r">Failed</th></tr></thead><tbody>{queues.map((q) => <tr key={q.name}><td>{QUEUE[q.name] ?? words(q.name)}</td><td className="r num">{q.waiting}</td><td className="r num" style={q.failed ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{q.failed}</td></tr>)}</tbody></table> : <p className="note bad">The job queue cannot be reached. New work is saved and runs once the queue is back.</p>}
          <p className="small soft">Each workspace&apos;s own admins see the reasons and can try again in Background jobs.</p>
        </Card>
      </div>
    </>
  );
}
