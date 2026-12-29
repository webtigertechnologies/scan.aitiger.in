import { DayBars } from "@/components/chart";
import { Card, Head } from "@/components/ui";
import { ago } from "@/lib/when";
import { db } from "@/server/db";
import { pageCtx, search } from "@/server/page";
import { type DayMetrics, dailyMetrics, teamReport } from "@/server/services/reports";

export const metadata = { title: "Reports" };
const SHOWN: [keyof DayMetrics, string][] = [["scans", "Cards scanned"], ["saved", "Contacts saved"], ["tasksCreated", "Follow-ups created"], ["tasksDone", "Follow-ups completed"], ["messagesReceived", "Messages received"], ["messagesSent", "Messages sent"], ["messagesDelivered", "Messages delivered"], ["messagesFailed", "Messages that failed"], ["syncFailed", "Google syncs that failed"]];
export default async function Page({ searchParams }: PageProps<"/reports">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const days = [7, 30, 90].includes(Number(s.days)) ? Number(s.days) : 30;
  const org = await db.organisation.findUniqueOrThrow({ where: { id: c.orgId }, select: { timezone: true } });
  const [rows, team] = await Promise.all([dailyMetrics(c.orgId, org.timezone, days), teamReport(c.orgId, ago(days))]);
  const label = (d: string) => new Intl.DateTimeFormat(c.user.locale, { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${d}T00:00:00Z`));
  const minutes = (m: number) => (m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 6) / 10} h` : `${Math.round(m / 1440)} days`);
  return (
    <>
      <Head title="Reports" sub={`Days follow the workspace time zone, ${org.timezone.replace("_", " ")}.`}>
        <form className="row"><select name="days" aria-label="Period" defaultValue={days} style={{ width: "auto" }}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select><button className="btn">Show</button></form>
      </Head>
      <Card title="Activity by day">
        <div className="half" style={{ gap: 30 }}>{SHOWN.slice(0, 8).map(([k, t]) => <DayBars key={k} title={t} data={rows.map((r) => ({ label: label(r.day), value: r.m[k] }))} />)}</div>
        <details><summary>Show the numbers as a table</summary><div className="scroll" style={{ marginTop: 10 }}><table><thead><tr><th>Day</th>{SHOWN.map(([k, t]) => <th key={k} className="r">{t}</th>)}</tr></thead><tbody>{[...rows].reverse().map((r) => <tr key={r.day}><td>{label(r.day)}</td>{SHOWN.map(([k]) => <td key={k} className="r num">{r.m[k]}</td>)}</tr>)}</tbody></table></div></details>
      </Card>
      <Card flush title="By teammate">
        <div className="scroll"><table><thead><tr><th>Name</th><th className="r">Contacts owned</th><th className="r">Open follow-ups</th><th className="r">Overdue</th><th className="r">Completed</th><th className="r">Usual reply time</th></tr></thead><tbody>{team.map((t) => <tr key={t.id}><td>{t.name}</td><td className="r num">{t.contacts}</td><td className="r num">{t.open}</td><td className="r num">{t.overdue}</td><td className="r num">{t.done}</td><td className="r num">{t.replyMinutes === null ? "No replies" : `${minutes(t.replyMinutes)} (${t.replies})`}</td></tr>)}</tbody></table></div>
      </Card>
      <p className="small soft">Usual reply time is the middle value of how long customers waited for a person to answer in the inbox. The number of replies is in brackets.</p>
    </>
  );
}
