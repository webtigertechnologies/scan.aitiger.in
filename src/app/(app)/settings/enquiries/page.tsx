import Link from "next/link";
import { ActionButton } from "@/components/client";
import { Badge, Card, Empty, Pager } from "@/components/ui";
import { db } from "@/server/db";
import { pageCtx, pageNo, search } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Enquiries" };
export default async function Page({ searchParams }: PageProps<"/settings/enquiries">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const where = { profile: { organisationId: c.orgId, userId: c.userId } };
  const page = pageNo(s);
  const [rows, total, unread] = await Promise.all([db.profileInquiry.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * 25, take: 25, include: { contact: { select: { id: true, name: true } } } }), db.profileInquiry.count({ where }), db.profileInquiry.count({ where: { ...where, readAt: null } })]);
  return (
    <SubPage title="Enquiries" sub="What people sent through your digital card. Each person is also saved as a contact." action={unread > 0 && <ActionButton className="btn" to="profile/enquiries/read">Mark all as read</ActionButton>}>
      <Card flush>
        {rows.length ? <ul className="plain list">{rows.map((r) => <li key={r.id}><div className="grow stack-s"><span className="row"><strong>{r.contact ? <Link href={`/contacts/${r.contact.id}`}>{r.name}</Link> : r.name}</strong>{!r.readAt && <Badge s="NEW" />}{r.kind === "visitor" && <Badge s="OFF" label="Visitor" />}</span>{r.message && <p className="pre">{r.message}</p>}<span className="small soft"><a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</a>{r.email && <>, <a href={`mailto:${r.email}`}>{r.email}</a></>}, {c.when(r.createdAt)}</span></div>{!r.readAt && <ActionButton to="profile/enquiries/read" body={{ id: r.id }}>Mark as read</ActionButton>}</li>)}</ul> : <Empty action={<Link className="btn" href="/profile">Open my profile</Link>}>Nobody has written yet. The enquiry form is a section of your digital card that you can turn on or off.</Empty>}
      </Card>
      <Pager page={page} pages={Math.ceil(total / 25)} total={total} search={s} />
    </SubPage>
  );
}
