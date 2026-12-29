import { DateTime } from "luxon";
import Link from "next/link";
import { ActionButton, Modal } from "@/components/client";
import { QuickTask, TaskDone, TaskForm } from "@/components/tasks";
import { Badge, Card, Empty, Head, Pager, qs, Tabs, words } from "@/components/ui";
import { dayStart, toLocalInput } from "@/lib/when";
import { db } from "@/server/db";
import { pageCtx, pageNo, search } from "@/server/page";
import { nameMap, teamOptions } from "@/server/services/accounts";
import { type TaskFilters, taskWhere } from "@/server/services/tasks";

export const metadata = { title: "Follow-ups" };
export default async function Page({ searchParams }: PageProps<"/tasks">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const zone = c.user.timezone;
  const f = { status: (["done", "all"].includes(s.status ?? "") ? s.status : "open") as TaskFilters["status"], owner: s.owner === "me" ? c.userId : s.owner, due: (["overdue", "today", "week"].includes(s.due ?? "") ? s.due : undefined) as TaskFilters["due"], q: s.q };
  const [team, names] = [await teamOptions(c.orgId), await nameMap(c.orgId)];
  const selected = s.task ? await db.task.findFirst({ where: { id: s.task, organisationId: c.orgId }, include: { contact: { select: { id: true, name: true } }, history: { orderBy: { createdAt: "desc" } }, reminders: { orderBy: { remindAt: "desc" } } } }) : null;
  const calendar = s.view === "calendar";
  return (
    <>
      <Head title="Follow-ups" sub={`Times are shown in ${zone.replace("_", " ")}.`}>
        {c.can("MEMBER") && <Modal className="btn primary" label="New follow-up" title="New follow-up"><TaskForm team={team} me={c.userId} /></Modal>}
      </Head>
      {c.can("MEMBER") && <div className="card"><QuickTask zone={zone} locale={c.user.locale} /></div>}
      {selected && (
        <Card title={selected.title} action={<Link className="btn sm" href={qs(s, { task: undefined })}>Close</Link>}>
          <div className="row"><Badge s={selected.status} />{selected.priority === "HIGH" && <Badge s="HIGH" label="High priority" />}{selected.dueAt && <span>Due {c.when(selected.dueAt)}</span>}{selected.contact && <Link href={`/contacts/${selected.contact.id}`}>{selected.contact.name}</Link>}</div>
          {c.can("MEMBER") && (
            <div className="row">
              {selected.status !== "DONE" && <ActionButton className="btn sm primary" to={`tasks/${selected.id}`} method="PATCH" body={{ status: "DONE" }}>Mark as done</ActionButton>}
              {selected.status === "OPEN" && <ActionButton to={`tasks/${selected.id}`} method="PATCH" body={{ status: "IN_PROGRESS" }}>Start</ActionButton>}
              {["DONE", "CANCELLED"].includes(selected.status) && <ActionButton to={`tasks/${selected.id}`} method="PATCH" body={{ status: "OPEN" }}>Reopen</ActionButton>}
              {!["DONE", "CANCELLED"].includes(selected.status) && <ActionButton className="btn sm danger" to={`tasks/${selected.id}`} method="PATCH" body={{ status: "CANCELLED" }} confirm="Cancel this follow-up and its reminder?">Cancel follow-up</ActionButton>}
              {c.can("MANAGER") && selected.ownerId !== c.userId && !["DONE", "CANCELLED"].includes(selected.status) && <ActionButton to={`tasks/${selected.id}/request-status`} done="Asked.">Ask for an update</ActionButton>}
              <Modal className="btn sm" label="Edit" title="Edit follow-up"><TaskForm team={team} me={c.userId} v={{ id: selected.id, title: selected.title, dueAt: selected.dueAt ? toLocalInput(selected.dueAt, zone) : "", ownerId: selected.ownerId, priority: selected.priority, contactId: selected.contactId, contactName: selected.contact?.name }} /></Modal>
            </div>
          )}
          <div className="half">
            <div className="stack-s"><h3>History</h3><ul className="plain stack-s small">{selected.history.map((h) => <li key={h.id}>{h.change}<span className="soft">, {h.actorId ? `${names.get(h.actorId) ?? "Someone"}, ` : ""}{c.when(h.createdAt)}</span></li>)}</ul></div>
            <div className="stack-s"><h3>Reminders</h3>{selected.reminders.length ? <ul className="plain stack-s small">{selected.reminders.map((r) => <li key={r.id}>{c.when(r.remindAt)} <Badge s={r.status} />{r.result && typeof r.result === "object" && <div className="soft">{Object.entries(r.result as Record<string, string>).map(([k, v]) => `${{ inApp: "In the app", whatsapp: "WhatsApp", email: "Email" }[k] ?? k}: ${v}`).join(" · ")}</div>}</li>)}</ul> : <p className="small soft">None set.</p>}</div>
          </div>
        </Card>
      )}
      <Tabs label="View" items={[{ href: qs(s, { view: undefined }), label: "List", on: !calendar }, { href: qs(s, { view: "calendar", page: undefined }), label: "Calendar", on: calendar }]} />
      <form className="row end">
        {calendar && <input type="hidden" name="view" value="calendar" />}
        <label className="f">Owner<select name="owner" defaultValue={s.owner ?? ""}><option value="">Everyone</option><option value="me">Me</option>{team.filter((t) => t.id !== c.userId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="f">Status<select name="status" defaultValue={f.status}><option value="open">Open</option><option value="done">Done</option><option value="all">All</option></select></label>
        {!calendar && <label className="f">Due<select name="due" defaultValue={f.due ?? ""}><option value="">Any time</option><option value="overdue">Overdue</option><option value="today">Today</option><option value="week">Next 7 days</option></select></label>}
        <label className="f">Text<input name="q" defaultValue={s.q} /></label>
        <button className="btn">Filter</button>
      </form>
      {calendar ? <Calendar c={c} f={f} s={s} /> : <List c={c} f={f} s={s} names={names} />}
    </>
  );
}

type P = { c: Awaited<ReturnType<typeof pageCtx>>; f: TaskFilters; s: Record<string, string | undefined> };
async function List({ c, f, s, names }: P & { names: Map<string, string> }) {
  const z = c.user.timezone;
  const where = taskWhere(c.orgId, f, { start: dayStart(z), end: dayStart(z, 1), week: dayStart(z, 7) });
  const page = pageNo(s);
  const [rows, total] = await Promise.all([db.task.findMany({ where, include: { contact: { select: { id: true, name: true } } }, orderBy: f.status === "done" ? { completedAt: "desc" } : { dueAt: { sort: "asc", nulls: "last" } }, skip: (page - 1) * 30, take: 30 }), db.task.count({ where })]);
  if (!rows.length) return <div className="card"><Empty>No follow-ups match these filters.</Empty></div>;
  return (
    <>
      <div className="card flush scroll">
        <table className="cards">
          <thead><tr><th><span className="sr">Done</span></th><th>Follow-up</th><th>Contact</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((t) => {
              const live = t.status === "OPEN" || t.status === "IN_PROGRESS";
              const late = live && t.dueAt && t.dueAt < new Date();
              return (
                <tr key={t.id}>
                  <td>{live && c.can("MEMBER") ? <TaskDone id={t.id} title={t.title} /> : null}</td>
                  <td><Link href={qs(s, { task: t.id })}>{t.title}</Link>{t.priority === "HIGH" && <> <Badge s="HIGH" label="High" /></>}</td>
                  <td>{t.contact && <Link href={`/contacts/${t.contact.id}`}>{t.contact.name}</Link>}</td>
                  <td>{t.ownerId ? names.get(t.ownerId) : "Nobody"}</td>
                  <td className="num">{t.dueAt ? c.when(t.dueAt) : "No date"}</td>
                  <td>{late ? <Badge s="OVERDUE" /> : <Badge s={t.status} label={words(t.status)} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={Math.ceil(total / 30)} total={total} search={s} />
    </>
  );
}

async function Calendar({ c, f, s }: P) {
  const zone = c.user.timezone;
  const now = DateTime.now().setZone(zone);
  const asked = s.month ? DateTime.fromFormat(s.month, "yyyy-MM", { zone }) : now;
  const month = (asked.isValid ? asked : now).startOf("month");
  const first = month.startOf("week");
  const weeks = Math.ceil(month.endOf("month").diff(first, "days").days / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => first.plus({ days: i }));
  const rows = await db.task.findMany({ where: { ...taskWhere(c.orgId, { ...f, due: undefined }, { start: new Date(), end: new Date(), week: new Date() }), dueAt: { gte: first.toJSDate(), lt: first.plus({ days: days.length }).toJSDate() } }, orderBy: { dueAt: "asc" }, take: 1000 });
  return (
    <div className="stack">
      <div className="row between"><Link className="btn sm" href={qs(s, { month: month.minus({ months: 1 }).toFormat("yyyy-MM") })}>Previous</Link><h2>{month.toFormat("LLLL yyyy")}</h2><Link className="btn sm" href={qs(s, { month: month.plus({ months: 1 }).toFormat("yyyy-MM") })}>Next</Link></div>
      <div className="cal">
        {days.slice(0, 7).map((d) => <div key={d.weekday} className="dow">{d.toFormat("ccc")}</div>)}
        {days.map((d) => {
          const mine = rows.filter((t) => DateTime.fromJSDate(t.dueAt!, { zone }).hasSame(d, "day"));
          return (
            <div key={d.toISODate()} className={`${d.month !== month.month ? "out" : ""} ${d.hasSame(now, "day") ? "today" : ""} ${mine.length ? "" : "free"}`}>
              <b>{d.day}</b>
              {mine.slice(0, 4).map((t) => <Link key={t.id} className="clip" href={qs(s, { task: t.id })} title={t.title}>{DateTime.fromJSDate(t.dueAt!, { zone }).toFormat("h:mm a")} {t.title}</Link>)}
              {mine.length > 4 && <span className="soft">and {mine.length - 4} more</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
