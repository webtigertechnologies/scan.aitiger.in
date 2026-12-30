import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton, ActionForm, Modal } from "@/components/client";
import { EmailForm, MergeForm, StartChat } from "@/components/contacts";
import { SelfieMaker } from "@/components/selfie";
import { ReadyMessages } from "@/components/settings-forms";
import { TaskDone, TaskForm } from "@/components/tasks";
import { Badge, Card, Empty, Field, Head, words } from "@/components/ui";
import { db } from "@/server/db";
import { pageCtx, search } from "@/server/page";
import { nameMap, teamOptions } from "@/server/services/accounts";
import { contactVars, getContact } from "@/server/services/contacts";
import { providerName } from "@/server/services/integrations";
import { mailboxOf } from "@/server/services/mailbox";
import { cardLink, prefsOf } from "@/server/services/prefs";

export const metadata = { title: "Contact" };
const SOURCE: Record<string, string> = { manual: "Added by hand", scan: "Card scan", import: "Imported from a file", whatsapp: "WhatsApp", digital_card: "Digital card" };
export default async function Page({ params, searchParams }: PageProps<"/contacts/[id]">) {
  const c = await pageCtx();
  const x = await getContact(c.orgId, (await params).id).catch(() => notFound());
  const s = await search(searchParams);
  const w = { organisationId: c.orgId, contactId: x.id };
  const [prefs, link, mailbox, notes, files, tasks, activity, consent, emails, chats, scan, templates, links, assigned, team, names] = await Promise.all([
    prefsOf(c.orgId, c.userId),
    cardLink(c.orgId, c.userId),
    mailboxOf(c.orgId, c.userId),
    db.contactNote.findMany({ where: { ...w, deletedAt: null }, orderBy: { createdAt: "desc" } }),
    db.attachment.findMany({ where: w, orderBy: { createdAt: "desc" } }),
    db.task.findMany({ where: w, orderBy: [{ status: "asc" }, { dueAt: { sort: "asc", nulls: "last" } }], take: 50 }),
    db.activityEvent.findMany({ where: w, orderBy: { createdAt: "desc" }, take: 60 }),
    db.consentRecord.findFirst({ where: { ...w, channel: "WHATSAPP" }, orderBy: { createdAt: "desc" } }),
    db.emailMessage.findMany({ where: w, orderBy: { createdAt: "desc" }, take: 10 }),
    db.whatsAppConversation.findMany({ where: { ...w, isAssistant: false }, orderBy: { lastMessageAt: "desc" }, take: 3 }),
    db.cardScan.findFirst({ where: w, orderBy: { createdAt: "desc" } }),
    db.emailTemplate.findMany({ where: { organisationId: c.orgId }, orderBy: { name: "asc" } }),
    db.externalLink.findMany({ where: w, include: { connection: { select: { provider: true } } } }),
    db.leadAssignment.findMany({ where: w, orderBy: { createdAt: "desc" }, take: 5 }),
    teamOptions(c.orgId),
    nameMap(c.orgId),
  ]);
  const edit = c.can("MEMBER") && !x.mergedIntoId;
  const a = x.addresses[0];
  const place = [a?.line, ...[a?.city, a?.region, a?.country].filter((v) => v && !a?.line?.toLowerCase().includes(v.toLowerCase()))].filter(Boolean).join(", ");
  const src = (x.fieldSources ?? {}) as Record<string, string | string[]>;
  const side = (k: string) => (typeof src[k] === "string" ? <span className="small soft"> (card {src[k] as string})</span> : null);
  const phones = x.methods.filter((m) => m.kind === "PHONE");
  const mails = x.methods.filter((m) => m.kind === "EMAIL");
  const vars = contactVars(x, c.user.name);
  const share = edit && !x.archivedAt && (
    <>
      {phones.length > 0 && <Modal label="Send on WhatsApp" title={`Send to ${x.name}`}><ReadyMessages messages={prefs.messages} vars={{ ...vars, "card.link": link }} phones={phones.map((m) => ({ value: m.value, digits: m.normalized.replace(/\D/g, "") }))} /></Modal>}
      <Modal label="Take a selfie" title={`Selfie with ${x.name}`}><SelfieMaker contactId={x.id} name={x.name} frame={{ ...prefs.frame, line1: prefs.frame.line1 || c.user.name }} /></Modal>
    </>
  );
  return (
    <>
      <Head title={x.name} sub={[x.title, x.company].filter(Boolean).join(", ")}>
        <Badge s={x.leadStatus} />
        {edit && <Link className="btn primary" href={`/contacts/${x.id}/edit`}>Edit</Link>}
        {edit && (phones.length > 0 || chats.length > 0) && (chats[0] ? <Link className="btn" href={`/inbox?c=${chats[0].id}`}>Open WhatsApp chat</Link> : <StartChat contactId={x.id} />)}
        {edit && mails.length > 0 && !mailbox && <Link className="btn" href="/settings/email">Connect your email</Link>}
        {edit && mails.length > 0 && mailbox && <Modal label="Email" title={`Email ${x.name}`}><EmailForm id={x.id} emails={mails.map((m) => m.normalized)} templates={templates} files={files.filter((f) => f.kind !== "card")} vars={vars as Record<string, string>} /></Modal>}
        <a className="btn" href={`/api/v1/contacts/${x.id}/vcard`} download>Save to phone</a>
      </Head>
      {s.saved ? <div className="note good row between"><span role="status">Contact saved. Stay in touch:</span><span className="row">{share}</span></div> : share && <div className="row">{share}</div>}
      {x.archivedAt && <div className="note warn row between"><span>{x.mergedIntoId ? <>This record was merged into <Link href={`/contacts/${x.mergedIntoId}`}>another contact</Link>.</> : `Archived on ${c.day(x.archivedAt)}.`}</span>{edit && <ActionButton to={`contacts/${x.id}/archive`} body={{ archived: false }}>Restore</ActionButton>}</div>}
      <div className="cols">
        <div className="stack-l">
          <Card title="Notes">
            {edit && <ActionForm to={`contacts/${x.id}/notes`} submit="Add note" reset><label><span className="sr">New note</span><textarea name="body" required placeholder="What matters about this person? Hashtags such as #distributor become tags." /></label></ActionForm>}
            {notes.length ? <ul className="plain stack">{notes.map((n) => <li key={n.id} className="stack-s" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}><p className="pre">{n.body}</p><div className="row between small soft"><span>{n.authorId ? (names.get(n.authorId) ?? "Someone") : "Imported"}, {c.when(n.createdAt)}{n.source !== "web" && `, from ${words(n.source).toLowerCase()}`}</span>{(c.can("MANAGER") || n.authorId === c.userId) && edit && <ActionButton to={`contacts/${x.id}/notes/${n.id}`} method="DELETE" confirm="Remove this note?" className="btn sm bare">Remove</ActionButton>}</div></li>)}</ul> : <p className="soft">No notes yet.</p>}
          </Card>
          <Card title="Follow-ups" action={edit && <Modal className="btn sm" label="Add" title="New follow-up"><TaskForm team={team} me={c.userId} v={{ contactId: x.id, contactName: x.name }} /></Modal>}>
            {tasks.length ? <ul className="plain stack">{tasks.map((t) => { const live = t.status === "OPEN" || t.status === "IN_PROGRESS"; return <li key={t.id} className="row">{live && edit && <TaskDone id={t.id} title={t.title} />}<span className="grow"><Link href={`/tasks?status=all&task=${t.id}`}>{t.title}</Link><span className="small soft"> {t.ownerId && names.get(t.ownerId)}{t.dueAt && `, ${c.when(t.dueAt)}`}</span></span><Badge s={live && t.dueAt && t.dueAt < new Date() ? "OVERDUE" : t.status} /></li>; })}</ul> : <p className="soft">Nothing planned.</p>}
          </Card>
          <Card title="Timeline">
            {activity.length ? <ol className="plain time">{activity.map((e) => <li key={e.id}>{e.summary}<div className="small soft">{e.actorId && `${names.get(e.actorId) ?? "Someone"}, `}{c.when(e.createdAt)}</div></li>)}</ol> : <Empty>Nothing has happened yet.</Empty>}
          </Card>
        </div>
        <div className="stack-l">
          {scan?.frontId && files.some((f) => f.id === scan.frontId) && <Card title="Visiting card">{[scan.frontId, scan.backId].map((id, i) => id && files.some((f) => f.id === id) && <a key={id} href={`/api/v1/attachments/${id}`} target="_blank"><img className="shot" src={`/api/v1/attachments/${id}`} alt={i ? "Visiting card, back" : "Visiting card, front"} loading="lazy" /></a>)}</Card>}
          <Card title="Details">
            <dl className="facts">
              <dt>Name</dt><dd>{x.name}</dd>
              {x.title && <><dt>Designation</dt><dd>{x.title}</dd></>}
              {x.company && <><dt>Company</dt><dd>{x.company}</dd></>}
              {phones.map((m) => <PhoneRow key={m.id} v={m.value} n={m.normalized} mobile={m.isPrimary} />)}
              {mails.map((m) => <MailRow key={m.id} v={m.value} />)}
              {x.website && <><dt>Website</dt><dd><a href={x.website} rel="noreferrer noopener nofollow" target="_blank">{x.website.replace(/^https?:\/\//, "")}</a>{side("website")}</dd></>}
              {place && <><dt>Address</dt><dd>{place}{side("address")}</dd></>}
              {x.industry && <><dt>Industry</dt><dd>{x.industry}</dd></>}
              {x.event && <><dt>Met at</dt><dd>{x.event}</dd></>}
              <dt>Owner</dt><dd>{x.ownerId ? names.get(x.ownerId) : "Nobody"}{assigned.length > 1 && <span className="small soft"> (changed {assigned.length - 1} {assigned.length === 2 ? "time" : "times"})</span>}</dd>
              <dt>Source</dt><dd>{SOURCE[x.source] ?? words(x.source)}, {c.day(x.createdAt)}</dd>
              {x.tags.length > 0 && <><dt>Tags</dt><dd className="row" style={{ gap: 5 }}>{x.tags.map((t) => <Link key={t.tagId} className="tag" href={`/contacts?tag=${encodeURIComponent(t.tag.name)}`}>#{t.tag.name}</Link>)}</dd></>}
              {links.length > 0 && <><dt>Synced to</dt><dd>{links.map((l) => providerName(l.connection.provider)).join(", ")}</dd></>}
            </dl>
          </Card>
          <Card title="WhatsApp permission">
            <div className="stack-s"><span><Badge s={consent?.granted ? "ACTIVE" : consent ? "REJECTED" : "PENDING"} label={consent?.granted ? "Agreed" : consent ? "Opted out" : "Not recorded"} /></span>{consent && <span className="small soft">{consent.evidence || words(consent.source)}, {c.when(consent.createdAt)}</span>}</div>
            {edit && (consent?.granted ? <ActionButton to={`contacts/${x.id}/consent`} body={{ granted: false, evidence: "" }} confirm="Stop WhatsApp messages to this person?">Record opt-out</ActionButton> : <ActionForm to={`contacts/${x.id}/consent`} extra={{ granted: true }} submit="Record permission"><Field label="How did they agree?"><input name="evidence" required placeholder="Asked at the booth" /></Field></ActionForm>)}
          </Card>
          <Card title="Files">
            {files.length > 0 && <ul className="plain stack-s">{files.map((f) => <li key={f.id} className="row between"><a href={`/api/v1/attachments/${f.id}`} target="_blank" className="grow clip">{f.kind === "card" ? "Card photo" : f.fileName}</a>{(c.can("MANAGER") || f.uploadedById === c.userId) && edit && <ActionButton to={`attachments/${f.id}`} method="DELETE" confirm="Delete this file?" className="btn sm bare">Delete</ActionButton>}</li>)}</ul>}
            {edit && <ActionForm files to={`contacts/${x.id}/attachments`} submit="Add file" busy="Uploading…" reset><Field label="Add a file" hint="PDF, Office document or image, up to 20 MB."><input type="file" name="file" required /></Field></ActionForm>}
          </Card>
          {emails.length > 0 && <Card title="Emails sent"><ul className="plain stack-s small">{emails.map((e) => <li key={e.id}><Badge s={e.status} /> {e.subject}<div className="soft">{c.when(e.createdAt)}{e.error && `. ${e.error}`}</div></li>)}</ul></Card>}
          {edit && (
            <Card title="More">
              <div className="row">
                <Modal className="btn sm" label="Merge a duplicate" title="Merge a duplicate"><MergeForm id={x.id} name={x.name} /></Modal>
                {!x.archivedAt && <ActionButton to={`contacts/${x.id}/archive`} body={{ archived: true }} confirm="Archive this contact?">Archive</ActionButton>}
                {c.can("ADMIN") && <ActionButton className="btn sm danger" to={`contacts/${x.id}`} method="DELETE" confirm="Erase this person, their notes, files and messages for good?" next="/contacts">Erase</ActionButton>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
const PhoneRow = ({ v, n, mobile }: { v: string; n: string; mobile: boolean }) => <><dt>{mobile ? "Mobile" : "Phone"}</dt><dd><a href={`tel:${n}`}>{v}</a></dd></>;
const MailRow = ({ v }: { v: string }) => <><dt>Email</dt><dd><a href={`mailto:${v}`}>{v}</a></dd></>;
