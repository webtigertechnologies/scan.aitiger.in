import Link from "next/link";
import { EventForm } from "@/components/settings-forms";
import { Card } from "@/components/ui";
import { eventNow } from "@/lib/prefs";
import { db } from "@/server/db";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { filterOptions } from "@/server/services/contacts";
import { prefsOf } from "@/server/services/prefs";

export const metadata = { title: "Event tag" };
export default async function Page() {
  const c = await pageCtx();
  const [prefs, options, groups] = await Promise.all([prefsOf(c.orgId, c.userId), filterOptions(c.orgId), db.contact.groupBy({ by: ["event"], where: { organisationId: c.orgId, archivedAt: null, event: { not: null } }, _count: true, orderBy: { _count: { event: "desc" } }, take: 20 })]);
  const now = eventNow(prefs, c.user.timezone);
  return (
    <SubPage title="Event tag" sub="Set the event once. Every card you scan, here or on WhatsApp, is marked with it.">
      {prefs.event && !now && <p className="note">{prefs.event.name} has ended, so new cards are no longer marked with it.</p>}
      {now && <p className="note good">New cards are marked with {now}.</p>}
      <Card title="Where are you now?"><EventForm name={now ?? ""} until={(now && prefs.event?.until) || ""} events={options.events} /></Card>
      {groups.length > 0 && <Card title="Contacts by event"><ul className="plain stack-s">{groups.map((g) => <li key={g.event} className="row between"><Link href={`/contacts?event=${encodeURIComponent(g.event!)}`}>{g.event}</Link><span className="num soft">{g._count}</span></li>)}</ul></Card>}
    </SubPage>
  );
}
