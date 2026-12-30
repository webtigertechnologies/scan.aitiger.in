import Link from "next/link";
import { AutoRefresh } from "@/components/client";
import { ScanUploader } from "@/components/scans";
import { Badge, Empty, Head, Pager, qs, Tabs, words } from "@/components/ui";
import type { Extraction } from "@/lib/card-parse";
import type { ScanStatus } from "@/generated/prisma/enums";
import { cardNumber } from "@/server/apps";
import { db } from "@/server/db";
import { chatLink } from "@/server/services/whatsapp/shared";
import { pageCtx, pageNo, search } from "@/server/page";
import { nameMap } from "@/server/services/accounts";
import { prefsOf } from "@/server/services/prefs";
import { eventNow } from "@/lib/prefs";

export const metadata = { title: "Card scans" };
const VIEWS: [string, string][] = [["", "All"], ["NEEDS_REVIEW", "To check"], ["FAILED", "Failed"], ["SAVED", "Saved"], ["DISCARDED", "Discarded"]];
export default async function Page({ searchParams }: PageProps<"/scans">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const status = VIEWS.some(([v]) => v && v === s.status) ? (s.status as ScanStatus) : undefined;
  const where = { organisationId: c.orgId, ...(status ? { status } : {}) };
  const page = pageNo(s);
  const [prefs, rows, total, org, names, wa] = await Promise.all([prefsOf(c.orgId, c.userId), db.cardScan.findMany({ where, include: { contact: { select: { id: true, name: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * 25, take: 25 }), db.cardScan.count({ where }), db.organisation.findUniqueOrThrow({ where: { id: c.orgId } }), nameMap(c.orgId), cardNumber()]);
  return (
    <>
      <Head title="Card scans" sub={prefs.autoSave && wa ? "Clear cards from WhatsApp are saved at once. Every other card waits for your check." : "Every card waits for your check before it becomes a contact."} />
      {rows.some((r) => r.status === "QUEUED" || r.status === "PROCESSING") && <AutoRefresh />}
      {c.can("MEMBER") && <ScanUploader bulk={org.bulkScanEnabled} bothSides={prefs.bothSides} event={eventNow(prefs, c.user.timezone) ?? ""} />}
      {wa && c.can("MEMBER") && <div className="note row between"><span>Or send the photo on WhatsApp to <strong className="num">{wa.displayNumber}</strong>. It is saved here, in your account. <Link href="/settings/whatsapp-cards">How it works</Link></span><a className="btn sm" href={chatLink(wa)} target="_blank" rel="noreferrer">Open in WhatsApp</a></div>}
      <Tabs label="Filter scans" items={VIEWS.map(([v, label]) => ({ href: qs({}, { status: v }), label, on: (status ?? "") === v }))} />
      {rows.length ? (
        <div className="card flush scroll"><table className="cards">
          <thead><tr><th>Card</th><th>Added</th><th>By</th><th>From</th><th>Status</th></tr></thead>
          <tbody>{rows.map((r) => {
            const f = (r.extraction as Extraction | null)?.fields;
            const label = r.contact?.name ?? f?.name?.value ?? f?.company?.value ?? "Card";
            return <tr key={r.id}><td><div className="row" style={{ flexWrap: "nowrap" }}>{r.frontId && <img className="thumb" src={`/api/v1/attachments/${r.frontId}`} alt="" loading="lazy" />}<div><Link href={r.contact ? `/contacts/${r.contact.id}` : `/scans/${r.id}`}>{label}</Link>{f?.company && <div className="small soft">{f.company.value}</div>}</div></div></td><td className="num">{c.when(r.createdAt)}</td><td>{r.createdById && names.get(r.createdById)}</td><td>{r.source === "web" ? "Upload" : r.source === "whatsapp" ? "WhatsApp" : words(r.source)}</td><td><Badge s={r.status} label={{ QUEUED: "Waiting", PROCESSING: "Reading", NEEDS_REVIEW: "To check" }[r.status as string]} />{r.error && <div className="small soft">{r.error}</div>}</td></tr>;
          })}</tbody>
        </table></div>
      ) : <div className="card"><Empty>{status ? "No cards here." : "No cards yet. Upload your first photo above."}</Empty></div>}
      <Pager page={page} pages={Math.ceil(total / 25)} total={total} search={s} />
    </>
  );
}
