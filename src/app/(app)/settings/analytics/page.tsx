import Link from "next/link";
import { DayBars } from "@/components/chart";
import { Card, Tabs } from "@/components/ui";
import { SOCIAL_KEYS, SOCIALS } from "@/lib/card";
import { pageCtx, search } from "@/server/page";
import { SubPage } from "@/components/settings";
import { cardStats } from "@/server/services/cards";

export const metadata = { title: "Profile visits" };
const PRESSED: Record<string, string> = { save: "Save contact", call: "Call", whatsapp: "WhatsApp", email: "Email", website: "Website", product: "A product", business: "Business details", pay: "Payment", reviews: "Google reviews", ...Object.fromEntries(SOCIAL_KEYS.map((k) => [k, SOCIALS[k].name])) };
const List = ({ title, rows, none }: { title: string; rows: { name: string; value: number }[]; none: string }) => { const top = Math.max(1, ...rows.map((x) => x.value)); return <Card title={title}>{rows.length ? <ul className="plain stack-s">{rows.map((x) => <li key={x.name} className="meter"><span className="row between"><span>{x.name}</span><span className="num">{x.value}</span></span><span className="track"><span style={{ width: `${(x.value / top) * 100}%` }} /></span></li>)}</ul> : <p className="soft">{none}</p>}</Card>; };

export default async function Page({ searchParams }: PageProps<"/settings/analytics">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const days = s.days === "90" ? 90 : s.days === "7" ? 7 : 30;
  const r = await cardStats(c, days);
  const label = (rows: typeof r.views) => rows.map((x) => ({ label: new Intl.DateTimeFormat(c.user.locale, { timeZone: "UTC", day: "numeric", month: "short" }).format(x.day), value: x.value }));
  return (
    <SubPage wide title="Profile visits" sub={`Your card was opened ${r.total} ${r.total === 1 ? "time" : "times"} since you made it.`}>
      {!r.published && <p className="note warn">Your card is not published, so nobody can open it yet. <Link href="/profile">Publish it</Link></p>}
      <Tabs label="Period" items={[7, 30, 90].map((d) => ({ href: `?days=${d}`, label: `${d} days`, on: d === days }))} />
      <div className="half two"><Card><DayBars title="Times opened" data={label(r.views)} /></Card><Card><DayBars title="Buttons pressed" data={label(r.clicks)} /></Card></div>
      <div className="half"><List title="What people pressed" rows={r.pressed.map((x) => ({ ...x, name: PRESSED[x.name] ?? x.name.replace(/^button:/, "") }))} none="Nothing pressed in this period." /><List title="Where they came from" rows={r.sources} none="No visits in this period." /><List title="On which device" rows={r.devices} none="No visits in this period." /></div>
      <p className="small soft">Daily details are counted from the day this page was added. Your own visits and known robots are left out. Visitors are counted, never identified. To see who they are, turn on <Link href="/settings">Ask visitors who they are</Link>.</p>
    </SubPage>
  );
}
