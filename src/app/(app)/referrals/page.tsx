import { ActionButton, Copy } from "@/components/client";
import { Badge, Card, Empty, Head } from "@/components/ui";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { moduleCtx } from "@/server/page";

export const metadata = { title: "Referrals" };
export default async function Page() {
  const c = await moduleCtx("referrals");
  const mine = await db.referral.findUnique({ where: { referrerId: c.userId }, include: { rewards: { orderBy: { createdAt: "desc" } } } });
  const queue = c.user.isPlatformAdmin ? await db.referralReward.findMany({ where: { status: { in: ["PENDING_REVIEW", "APPROVED"] }, referral: { referrerId: { not: c.userId } } }, orderBy: { createdAt: "asc" }, take: 100 }) : [];
  const link = mine ? `${env().APP_URL}/signup?ref=${mine.code}` : "";
  return (
    <>
      <Head title="Referrals" sub="Each sign-up is reviewed by a person. This app records rewards but does not pay them out." />
      <Card title="Your invite link">{mine ? <div className="row"><code>{link}</code><Copy text={link} /></div> : <ActionButton className="btn primary" to="referrals">Create my link</ActionButton>}</Card>
      {mine && <Card flush title="People who joined with it">{mine.rewards.length ? <ul className="plain list">{mine.rewards.map((r) => <li key={r.id}><span className="grow">Joined {c.day(r.createdAt)}</span><Badge s={r.status} /></li>)}</ul> : <Empty>Nobody yet.</Empty>}</Card>}
      {c.user.isPlatformAdmin && <Card flush title="Review queue">{queue.length ? <ul className="plain list">{queue.map((r) => <li key={r.id}><div className="grow">Joined {c.when(r.createdAt)} <Badge s={r.status} />{r.flags.length > 0 && <div className="small" style={{ color: "var(--bad)" }}>Check: {r.flags.join(", ")}</div>}</div><span className="row">{r.status === "PENDING_REVIEW" ? <><ActionButton to={`referrals/rewards/${r.id}`} body={{ status: "APPROVED" }}>Approve</ActionButton><ActionButton className="btn sm danger" to={`referrals/rewards/${r.id}`} body={{ status: "REJECTED" }}>Reject</ActionButton></> : <ActionButton to={`referrals/rewards/${r.id}`} body={{ status: "PAID" }} confirm="Only after you paid it outside this app.">Mark as paid</ActionButton>}</span></li>)}</ul> : <Empty>Nothing to review.</Empty>}</Card>}
    </>
  );
}
