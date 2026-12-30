import Link from "next/link";
import { Badge, Card, Empty, Head } from "@/components/ui";
import { adminCtx } from "@/server/page";
import { supportList } from "@/server/services/support";
import { adminPath } from "@/server/env";

export default async function Page() {
  const c = await adminCtx();
  const rows = await supportList();
  return (
    <>
      <Head title="Support" sub="Questions people sent from Settings. Unanswered ones come first." />
      <Card flush>{rows.length ? <ul className="plain list">{rows.map((r) => <li key={r.orgId + r.userId}><div className="grow stack-s"><Link className="strong" href={adminPath(`/support/${r.orgId}/${r.userId}`)}>{r.name}, {r.org}</Link><span className="small clip">{r.mine && "You: "}{r.body}</span><span className="small soft">{c.when(r.at)}</span></div>{r.unread > 0 && <Badge s="NEW" label={`${r.unread} new`} />}</li>)}</ul> : <Empty>Nobody has asked for help yet.</Empty>}</Card>
    </>
  );
}
