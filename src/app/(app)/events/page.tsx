import { ActionButton, ActionForm, Modal } from "@/components/client";
import { Empty, Field, Head } from "@/components/ui";
import { db } from "@/server/db";
import { moduleCtx, search } from "@/server/page";

export const metadata = { title: "Event directory" };
export default async function Page({ searchParams }: PageProps<"/events">) {
  const [c, s] = [await moduleCtx("events"), await search(searchParams)];
  const like = (v?: string) => (v ? { contains: v, mode: "insensitive" as const } : undefined);
  const now = new Date();
  const rows = await db.event.findMany({ where: { OR: [{ endsAt: { gte: now } }, { endsAt: null, startsAt: { gte: new Date(now.getTime() - 86400_000) } }], city: like(s.city), category: like(s.category), name: like(s.q) }, orderBy: { startsAt: "asc" }, take: 200 });
  const admin = c.user.isPlatformAdmin;
  return (
    <>
      <Head title="Event directory" sub="Dates can change. Check the organiser's page before you book.">{admin && <Modal className="btn primary" label="Add an event" title="Add an event"><ActionForm to="events" submit="Add event" done="Added." reset><Field label="Name"><input name="name" required /></Field><div className="fields"><Field label="Starts"><input name="startsAt" type="date" required /></Field><Field label="Ends"><input name="endsAt" type="date" /></Field><Field label="Venue"><input name="venue" /></Field><Field label="City"><input name="city" /></Field><Field label="Country"><input name="country" /></Field><Field label="Category"><input name="category" /></Field></div><Field label="Organiser's page"><input name="sourceUrl" type="url" /></Field></ActionForm></Modal>}</Head>
      <form className="card row end"><label className="f">Name<input name="q" defaultValue={s.q} /></label><label className="f">City<input name="city" defaultValue={s.city} /></label><label className="f">Category<input name="category" defaultValue={s.category} /></label><button className="btn">Filter</button></form>
      <div className="card flush">{rows.length ? <ul className="plain list">{rows.map((e) => <li key={e.id}><div className="grow"><strong>{e.name}</strong><div>{c.day(e.startsAt)}{e.endsAt && ` to ${c.day(e.endsAt)}`}{[e.venue, e.city, e.country].filter(Boolean).length > 0 && `, ${[e.venue, e.city, e.country].filter(Boolean).join(", ")}`}</div><div className="small soft">{e.category && `${e.category}. `}Checked {c.day(e.lastVerifiedAt)}. {e.sourceUrl ? <a href={e.sourceUrl} target="_blank" rel="noreferrer noopener">Organiser&apos;s page</a> : "No source link."}</div></div>{admin && <span className="row"><ActionButton to={`events/${e.id}/verify`}>Mark as checked</ActionButton><ActionButton className="btn sm danger" to={`events/${e.id}`} method="DELETE" confirm="Remove this event?">Remove</ActionButton></span>}</li>)}</ul> : <Empty>No upcoming events are listed{s.q || s.city || s.category ? " for these filters" : ". The server's administrators add them"}.</Empty>}</div>
    </>
  );
}
