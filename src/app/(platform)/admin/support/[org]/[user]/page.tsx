import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, AutoRefresh } from "@/components/client";
import { ChatEnd } from "@/components/settings-forms";
import { Card, Head } from "@/components/ui";
import { loginName } from "@/lib/mobile";
import { db } from "@/server/db";
import { adminCtx } from "@/server/page";
import { supportThread } from "@/server/services/support";
import { adminPath } from "@/server/env";

export default async function Page({ params }: PageProps<"/admin/support/[org]/[user]">) {
  const c = await adminCtx();
  const { org, user } = await params;
  const rows = await supportThread(org, user);
  if (!rows.length) notFound();
  const [o, u] = await Promise.all([db.organisation.findUnique({ where: { id: org }, select: { name: true } }), db.user.findUnique({ where: { id: user }, select: { name: true, email: true, phone: true } })]);
  return (
    <div className="stack-l narrow">
      <div className="stack-s"><Link className="small back" href={adminPath("/support")}>Back to Support</Link><Head title={u?.name ?? "Someone"} sub={<><Link href={adminPath(`/workspaces/${org}`)}>{o?.name}</Link>, {u && loginName(u)}</>} /></div>
      <AutoRefresh every={10_000} />
      <Card>
        <div className="msgs chat">{rows.map((m) => <div key={m.id} className={`msg ${m.staffId ? "out" : ""}`}><div className="pre">{m.body}</div><div className="meta">{m.staffId ? "Support" : (u?.name ?? "They")}, {c.when(m.createdAt)}</div></div>)}<ChatEnd last={rows.at(-1)!.id} /></div>
        <ActionForm to={`platform/support/${org}/${user}`} submit="Send answer" reset><label><span className="sr">Answer</span><textarea name="body" required maxLength={4000} placeholder="Write an answer" /></label></ActionForm>
      </Card>
    </div>
  );
}
