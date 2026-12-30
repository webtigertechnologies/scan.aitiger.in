import Link from "next/link";
import { QuickTask, TaskDone } from "@/components/tasks";
import { Badge, Card, Empty, Head } from "@/components/ui";
import { ago, dayStart } from "@/lib/when";
import { cardNumber } from "@/server/apps";
import { db } from "@/server/db";
import { pageCtx } from "@/server/page";
import { nameMap } from "@/server/services/accounts";

export const metadata = { title: "Today" };
export default async function Page() {
  const c = await pageCtx();
  const o = { organisationId: c.orgId };
  const open = { ...o, status: { in: ["OPEN" as const, "IN_PROGRESS" as const] } };
  const week = ago(7);
  const [due, overdue, fresh, leads, activity, scans, failedSync, failedMsg, conn, anyContact, names, wa] = await Promise.all([
    db.task.findMany({ where: { ...open, ownerId: c.userId, dueAt: { lt: dayStart(c.user.timezone, 1) } }, include: { contact: { select: { id: true, name: true } } }, orderBy: { dueAt: "asc" }, take: 12 }),
    db.task.count({ where: { ...open, dueAt: { lt: new Date() } } }),
    db.contact.findMany({ where: { ...o, archivedAt: null, createdAt: { gt: week } }, orderBy: { createdAt: "desc" }, take: 6 }),
    db.contact.groupBy({ by: ["leadStatus"], where: { ...o, archivedAt: null }, _count: true }),
    db.activityEvent.findMany({ where: { ...o, contactId: { not: null } }, include: { contact: { select: { id: true, name: true } } }, orderBy: { createdAt: "desc" }, take: 10 }),
    db.cardScan.groupBy({ by: ["status"], where: { ...o, status: { in: ["NEEDS_REVIEW", "FAILED"] } }, _count: true }),
    db.syncJob.count({ where: { ...o, status: "FAILED", updatedAt: { gt: week } } }),
    db.outboundMessage.count({ where: { ...o, status: { in: ["FAILED", "UNKNOWN"] }, createdAt: { gt: week } } }),
    db.whatsAppConnection.findFirst({ where: { ...o, status: { not: "DISCONNECTED" } }, orderBy: { createdAt: "desc" } }),
    db.contact.count({ where: o }),
    nameMap(c.orgId),
    cardNumber(),
  ]);
  const n = (s: string) => leads.find((l) => l.leadStatus === s)?._count ?? 0;
  const review = scans.find((s) => s.status === "NEEDS_REVIEW")?._count ?? 0;
  const failedScans = scans.find((s) => s.status === "FAILED")?._count ?? 0;
  const alerts = [
    review && { href: "/scans?status=NEEDS_REVIEW", text: `${review} ${review === 1 ? "card needs" : "cards need"} a quick check before saving` },
    failedScans && { href: "/scans?status=FAILED", text: `${failedScans} ${failedScans === 1 ? "card" : "cards"} could not be read` },
    failedMsg && { href: "/templates?tab=log&status=FAILED", text: `${failedMsg} WhatsApp ${failedMsg === 1 ? "message" : "messages"} did not go through this week` },
    failedSync && { href: "/settings", text: `${failedSync} ${failedSync === 1 ? "sync" : "syncs"} failed this week` },
    conn && conn.status !== "CONNECTED" && { href: "/settings/whatsapp", text: `WhatsApp: ${conn.statusReason ?? "setup is not finished"}` },
    !conn && { href: "/settings/whatsapp", text: "WhatsApp is not connected yet" },
  ].filter((x): x is { href: string; text: string } => Boolean(x));
  return (
    <>
      <Head title={`Hello, ${c.user.name.split(" ")[0]}`} sub={new Intl.DateTimeFormat(c.user.locale, { timeZone: c.user.timezone, weekday: "long", day: "numeric", month: "long" }).format(new Date())}>
        {c.can("MEMBER") && <><Link className="btn primary" href="/scans">Scan a card</Link><Link className="btn" href="/contacts/new">Add a contact</Link></>}
      </Head>
      {!anyContact && <div className="note">Start with one card. Upload a photo, check what was read, and save your first contact.</div>}
      {wa && c.can("MEMBER") && <div className="note row between"><span>Send a photo of a visiting card on WhatsApp to <strong className="num">{wa.displayNumber}</strong> and it is saved here.</span><Link className="btn sm" href="/settings/whatsapp-cards">Cards from WhatsApp</Link></div>}
      <div className="stats">
        <Link className={`stat ${overdue ? "hot" : ""}`} href="/tasks?due=overdue"><b className="num">{overdue}</b><span>Overdue in the workspace</span></Link>
        <Link className="stat" href="/contacts?status=HOT"><b className="num">{n("HOT")}</b><span>Hot leads</span></Link>
        <Link className="stat" href="/contacts?status=WARM"><b className="num">{n("WARM")}</b><span>Warm leads</span></Link>
        <Link className="stat" href="/contacts?status=NEW"><b className="num">{n("NEW")}</b><span>New, not sorted yet</span></Link>
        <Link className="stat" href="/contacts?status=WON"><b className="num">{n("WON")}</b><span>Won</span></Link>
      </div>
      <div className="cols">
        <div className="stack-l">
          <Card flush title="Your follow-ups for today" action={<Link className="small" href="/tasks">See all</Link>}>
            {c.can("MEMBER") && <div style={{ padding: "14px 18px", borderBottom: "1px solid var(--line)" }}><QuickTask zone={c.user.timezone} locale={c.user.locale} /></div>}
            {due.length ? (
              <ul className="plain list">
                {due.map((t) => (
                  <li key={t.id}>
                    {c.can("MEMBER") && <TaskDone id={t.id} title={t.title} />}
                    <div className="grow"><Link href={`/tasks?task=${t.id}`}>{t.title}</Link>{t.contact && <div className="small soft">{t.contact.name}</div>}</div>
                    <span className="small num" style={t.dueAt! < new Date() ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{t.dueAt! < new Date() ? "Overdue: " : ""}{c.when(t.dueAt!)}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty>Nothing is due today.</Empty>}
          </Card>
          <Card title="Recent activity">
            {activity.length ? <ol className="plain time">{activity.map((a) => <li key={a.id}><Link href={`/contacts/${a.contact!.id}`}>{a.contact!.name}</Link>: {a.summary}<div className="small soft">{a.actorId ? `${names.get(a.actorId) ?? "Someone"}, ` : ""}{c.when(a.createdAt)}</div></li>)}</ol> : <p className="soft">Saved cards, notes and messages will show up here.</p>}
          </Card>
        </div>
        <div className="stack-l">
          <Card flush title="Needs attention">{alerts.length ? <ul className="plain list">{alerts.map((a) => <li key={a.text}><Link href={a.href}>{a.text}</Link></li>)}</ul> : <Empty>All clear.</Empty>}</Card>
          <Card flush title="New this week">{fresh.length ? <ul className="plain list">{fresh.map((x) => <li key={x.id}><div className="grow"><Link href={`/contacts/${x.id}`}>{x.name}</Link><div className="small soft">{x.company}</div></div><Badge s={x.leadStatus} /></li>)}</ul> : <Empty>No new contacts in the last seven days.</Empty>}</Card>
        </div>
      </div>
    </>
  );
}
