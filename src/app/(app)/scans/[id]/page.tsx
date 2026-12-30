import { mobileOf } from "@/lib/normalize";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton, ActionForm, AutoRefresh } from "@/components/client";
import { ContactForm } from "@/components/contacts";
import { ScanCard } from "@/components/scans";
import { Card, Field, Head } from "@/components/ui";
import { type Extraction, LOW_CONFIDENCE } from "@/lib/card-parse";
import { pageCtx } from "@/server/page";
import { teamOptions } from "@/server/services/accounts";
import { filterOptions } from "@/server/services/contacts";
import { draftFrom, getScan } from "@/server/services/scans";

export const metadata = { title: "Check a card" };
export default async function Page({ params }: PageProps<"/scans/[id]">) {
  const c = await pageCtx();
  const s = await getScan(c.orgId, (await params).id).catch(() => notFound());
  const e = s.extraction as Extraction | null;
  const low = e ? [...Object.entries(e.fields).filter(([, f]) => f!.confidence < LOW_CONFIDENCE).map(([k]) => k), ...e.phones.filter((p) => p.confidence < LOW_CONFIDENCE).map((p) => (mobileOf(p.value) ? "mobile" : "phones")), ...(e.emails.some((p) => p.confidence < LOW_CONFIDENCE) ? ["emails"] : [])] : [];
  const reading = s.status === "QUEUED" || s.status === "PROCESSING";
  const edit = c.can("MEMBER");
  return (
    <>
      <Head title="Check a card" sub={s.status === "NEEDS_REVIEW" ? "Compare with the photo, fix anything that was misread, then save." : undefined}>
        {edit && ["NEEDS_REVIEW", "FAILED"].includes(s.status) && <><ActionButton className="btn" to={`scans/${s.id}/retry`}>Read again</ActionButton><ActionButton className="btn danger" to={`scans/${s.id}/discard`} next="/scans" confirm="Discard this card?">Discard</ActionButton></>}
      </Head>
      {reading && <AutoRefresh every={2000} />}
      <div className="cols" style={{ gridTemplateColumns: undefined }}>
        <div className="stack">
          {reading && <p className="note" role="status">Reading the card. This usually takes a few seconds.</p>}
          {s.status === "FAILED" && <p className="note bad">This card could not be read: {s.error} Try again, or <Link href="/contacts/new">add the contact by hand</Link>.</p>}
          {s.status === "DISCARDED" && <p className="note">This card was discarded.</p>}
          {s.status === "SAVED" && <p className="note good">Saved as a contact. {s.contactId && <Link href={`/contacts/${s.contactId}`}>Open it</Link>}</p>}
          {s.status === "NEEDS_REVIEW" && (
            <>
              {e && e.issues.length > 0 && <div className="note warn"><ul style={{ margin: 0, paddingLeft: 18 }}>{e.issues.map((i) => <li key={i}>{i}</li>)}</ul></div>}
              {edit ? <div className="card"><ContactForm key={s.updatedAt.toISOString()} mode="scan" id={s.id} low={low} v={{ ...draftFrom(s, c.org.defaultCountry), ownerId: s.createdById ?? c.userId }} team={await teamOptions(c.orgId)} options={await filterOptions(c.orgId)} /></div> : <p className="note">You can view this card but not save it.</p>}
            </>
          )}
        </div>
        <div className="stack">
          <Card title="Photo">
            {s.frontId && <ScanCard src={`/api/v1/attachments/${s.frontId}`} alt="Front of the card" />}
            {s.backId && <ScanCard src={`/api/v1/attachments/${s.backId}`} alt="Back of the card" />}
            {edit && ["NEEDS_REVIEW", "FAILED"].includes(s.status) && <ActionForm files to={`scans/${s.id}/back`} submit={s.backId ? "Replace the back" : "Add the back"} busy="Uploading…"><Field label={s.backId ? "Different photo of the back" : "Back of the card"} hint="The card is read again with both sides."><input type="file" name="file" accept="image/*" required /></Field></ActionForm>}
          </Card>
          {s.rawText && <details className="card"><summary>Text found on the card</summary><p className="pre small" style={{ marginTop: 10 }}>{s.rawText}</p></details>}
        </div>
      </div>
    </>
  );
}
