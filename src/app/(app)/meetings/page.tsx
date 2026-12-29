import Link from "next/link";
import { ActionForm, Modal } from "@/components/client";
import { Badge, Empty, Field, Head, Pager } from "@/components/ui";
import { toLocalInput } from "@/lib/when";
import { db } from "@/server/db";
import { moduleCtx, pageNo, search } from "@/server/page";

export const metadata = { title: "Meeting notes" };
export default async function Page({ searchParams }: PageProps<"/meetings">) {
  const [c, s] = [await moduleCtx("meetings"), await search(searchParams)];
  const page = pageNo(s);
  const where = { organisationId: c.orgId };
  const [rows, total] = await Promise.all([db.meeting.findMany({ where, include: { contact: { select: { name: true } } }, orderBy: { heldAt: "desc" }, skip: (page - 1) * 25, take: 25 }), db.meeting.count({ where })]);
  return (
    <>
      <Head title="Meeting notes" sub="A recording or transcript can be added only after everyone agreed.">{c.can("MEMBER") && <Modal className="btn primary" label="New meeting" title="New meeting"><ActionForm to="meetings" submit="Create" next="/meetings/{id}"><Field label="Title"><input name="title" required /></Field><div className="fields"><Field label="When"><input name="heldAt" type="datetime-local" defaultValue={toLocalInput(new Date(), c.user.timezone)} required /></Field><Field label="Delete after (days)"><input name="deleteAfterDays" type="number" min={1} max={3650} defaultValue={90} required /></Field></div><Field label="Participants" hint="One per line."><textarea name="participants" /></Field></ActionForm></Modal>}</Head>
      <div className="card flush">{rows.length ? <ul className="plain list">{rows.map((m) => <li key={m.id}><div className="grow"><Link href={`/meetings/${m.id}`}>{m.title}</Link><div className="small soft">{c.when(m.heldAt)}{m.contact && `, ${m.contact.name}`}</div></div><Badge s={m.status} /></li>)}</ul> : <Empty>No meetings yet.</Empty>}</div>
      <Pager page={page} pages={Math.ceil(total / 25)} total={total} search={s} />
    </>
  );
}
