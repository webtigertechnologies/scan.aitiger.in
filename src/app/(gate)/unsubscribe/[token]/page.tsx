import { Unsubscribe } from "@/components/settings-forms";
import { db } from "@/server/db";
import { readOptOut } from "@/server/services/mailbox";

export const metadata = { title: "Stop emails" };
export default async function Page({ params }: PageProps<"/unsubscribe/[token]">) {
  const token = decodeURIComponent((await params).token);
  const o = readOptOut(token);
  const org = o && (await db.organisation.findUnique({ where: { id: o.orgId }, select: { name: true } }));
  if (!o || !org) return <div className="stack"><h1>This link does not work</h1><p>Open the link in the email again, or answer the email and ask the sender to stop.</p></div>;
  return <div className="stack"><h1>Stop emails from {org.name}?</h1><p>People at {org.name} will not be able to email {o.address} through this app any more.</p><Unsubscribe token={token} /></div>;
}
