import Link from "next/link";
import { ActionButton, AutoRefresh } from "@/components/client";
import { Badge, Empty, Head, qs, Tabs, words } from "@/components/ui";
import { Composer, ConversationSettings, RetryMessage, ThreadEffects } from "@/components/whatsapp";
import { inboxFilters, inboxWhere } from "@/server/api/routes/whatsapp";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { type PageCtx, pageCtx, search } from "@/server/page";
import { nameMap, teamOptions } from "@/server/services/accounts";
import { contactVars } from "@/server/services/contacts";
import { hasOptIn, isSuppressed, windowOpen } from "@/server/services/whatsapp/outbound";
import { approvedTemplates } from "@/server/services/whatsapp/view";

export const metadata = { title: "WhatsApp inbox" };
const who = (t: { contact: { name: string } | null; profileName: string | null; username: string | null; waId: string | null }) => t.contact?.name ?? t.profileName ?? t.username ?? (t.waId ? `+${t.waId}` : "Unknown person");
export default async function Page({ searchParams }: PageProps<"/inbox">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const parsed = inboxFilters.safeParse(s);
  const f = parsed.success ? parsed.data : inboxFilters.parse({});
  const [threads, conn, labels] = await Promise.all([
    db.whatsAppConversation.findMany({ where: inboxWhere(c.orgId, c.userId, f), include: { contact: { select: { name: true } } }, orderBy: { lastMessageAt: "desc" }, take: 100 }),
    db.whatsAppConnection.findFirst({ where: { organisationId: c.orgId, status: { not: "DISCONNECTED" } }, orderBy: { createdAt: "desc" } }),
    db.$queryRaw<{ l: string }[]>`SELECT DISTINCT unnest(labels) AS l FROM "WhatsAppConversation" WHERE "organisationId" = ${c.orgId} ORDER BY 1`,
  ]);
  const base = { q: f.q, label: f.label, unread: f.unread };
  const total = await db.whatsAppConversation.count({ where: { organisationId: c.orgId, isAssistant: false } });
  return (
    <>
      <Head title="WhatsApp inbox" />
      {!conn && <div className="note warn">WhatsApp is not connected, so messages cannot be sent or received. {c.can("ADMIN") ? <Link href="/settings/whatsapp">Connect it in Settings</Link> : "Ask an administrator to connect it."}</div>}
      {conn && conn.status !== "CONNECTED" && <div className="note warn"><strong>{words(conn.status)}.</strong> {conn.statusReason} <Link href="/settings/whatsapp">Open its settings</Link></div>}
      {!total && !s.c ? <div className="card"><Empty>Conversations with customers appear here when they message your WhatsApp Business number, or when you message a contact.</Empty></div> : (
        <>
          <AutoRefresh every={5000} />
          <div className="row between">
            <Tabs label="Filter conversations" items={(["all", "mine", "unassigned", "resolved"] as const).map((v) => ({ href: `/inbox${qs(base, { view: v })}`, label: { all: "Open", mine: "Mine", unassigned: "Unassigned", resolved: "Resolved" }[v], on: f.view === v }))} />
            <form className="row"><input type="hidden" name="view" value={f.view} /><input name="q" type="search" aria-label="Search conversations" placeholder="Name, number or message" defaultValue={f.q} style={{ width: 210 }} />{labels.length > 0 && <select name="label" aria-label="Label" defaultValue={f.label ?? ""} style={{ width: "auto" }}><option value="">Any label</option>{labels.map((l) => <option key={l.l}>{l.l}</option>)}</select>}<label className="check small"><input type="checkbox" name="unread" value="1" defaultChecked={Boolean(f.unread)} />Unread</label><button className="btn sm">Search</button></form>
          </div>
          <div className={`inbox ${s.c ? "has" : ""}`}>
            <nav className="threads" aria-label="Conversations">
              {threads.length ? threads.map((t) => (
                <Link key={t.id} className="t" href={`/inbox${qs({ ...base, view: f.view }, { c: t.id })}`} aria-current={t.id === s.c ? "true" : undefined}>
                  <span className="row between"><span className="strong clip grow">{who(t)}</span>{t.unreadCount > 0 && <span className="count" aria-label={`${t.unreadCount} unread`}>{t.unreadCount}</span>}</span>
                  <span className="small soft clip">{t.lastPreview}</span>
                  <span className="small soft">{c.when(t.lastMessageAt)}</span>
                </Link>
              )) : <Empty>No conversations match.</Empty>}
            </nav>
            {s.c ? <Thread c={c} id={s.c} connected={Boolean(conn)} back={`/inbox${qs({ ...base, view: f.view }, {})}`} /> : <div className="thread"><Empty>Choose a conversation.</Empty></div>}
          </div>
        </>
      )}
    </>
  );
}

const REPLACED: Record<string, string> = { location: "Location", contacts: "Contact card", reaction: "Reaction", sticker: "Sticker", unsupported: "A message type WhatsApp does not share with businesses" };
async function Thread({ c, id, connected, back }: { c: PageCtx; id: string; connected: boolean; back: string }) {
  const t = await db.whatsAppConversation.findFirst({ where: { id, organisationId: c.orgId, isAssistant: false }, include: { contact: { include: { addresses: true } }, asset: { include: { connection: true } } } });
  // Only the assistant's chats run on the shared number, and those are not shown here.
  if (!t?.asset) return <div className="thread"><Empty>This conversation was not found.</Empty></div>;
  const [inbound, outbound, notes, events, team, names, templates, stopped, optedIn] = await Promise.all([
    db.inboundMessage.findMany({ where: { conversationId: id }, orderBy: { sentAt: "desc" }, take: 100 }),
    db.outboundMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.conversationNote.findMany({ where: { conversationId: id }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.activityEvent.findMany({ where: { conversationId: id, type: "conversation" }, orderBy: { createdAt: "desc" }, take: 50 }),
    teamOptions(c.orgId), nameMap(c.orgId), approvedTemplates(c.orgId, t.asset.connectionId), isSuppressed(c.orgId, t), hasOptIn(t.contactId),
  ]);
  const files = new Map((await db.attachment.findMany({ where: { organisationId: c.orgId, id: { in: [...inbound, ...outbound].map((m) => m.attachmentId).filter((x): x is string => Boolean(x)) } } })).map((f) => [f.id, f]));
  const media = (fid: string | null) => { const f = fid ? files.get(fid) : null; if (!f) return null; const src = `/api/v1/attachments/${f.id}`; return f.mimeType.startsWith("image/") ? <a href={src} target="_blank"><img src={src} alt={f.fileName} loading="lazy" /></a> : f.mimeType.startsWith("audio/") ? <audio controls src={src} preload="none" /> : f.mimeType.startsWith("video/") ? <video controls src={src} preload="none" style={{ maxWidth: 260 }} /> : <a href={src}>{f.fileName}</a>; };
  const edit = c.can("MEMBER");
  const items = [
    ...inbound.map((m) => ({ at: m.sentAt, id: m.id, el: (
      <div className="msg">
        {media(m.attachmentId)}
        {m.mediaStatus === "PENDING" && <span className="soft">Downloading the {m.type}…</span>}
        {m.mediaStatus === "FAILED" && <span className="soft">The {m.type} could not be downloaded. {m.mediaError}</span>}
        {m.text ? <div className="pre">{m.text}</div> : !m.mediaStatus && <span className="soft">{REPLACED[m.type] ?? words(m.type)}</span>}
        <div className="meta">{c.when(m.sentAt)}{m.type === "image" && m.attachmentId && edit && <ActionButton className="btn sm bare" to="scans/from-message" body={{ messageId: m.id }} next="/scans/{id}">Read as a business card</ActionButton>}</div>
      </div>
    ) })),
    ...outbound.map((m) => ({ at: m.createdAt, id: m.id, el: (
      <div className={`msg out ${m.status === "FAILED" || m.status === "UNKNOWN" ? "failed" : ""}`}>
        {media(m.attachmentId)}
        {m.text && <div className="pre">{m.text}</div>}
        <div className="meta"><span>{m.automationId ? "Automation" : m.sentById ? names.get(m.sentById) : env().APP_NAME}, {c.when(m.createdAt)}</span><span title={m.readAt ? `Read ${c.when(m.readAt)}` : m.deliveredAt ? `Delivered ${c.when(m.deliveredAt)}` : undefined}>{m.status === "UNKNOWN" ? "Not sure it was sent" : words(m.status)}</span></div>
        {m.errorMessage && <div className="small">{m.errorMessage}</div>}
        {edit && (m.status === "FAILED" || m.status === "UNKNOWN") && <RetryMessage id={m.id} unknown={m.status === "UNKNOWN"} />}
      </div>
    ) })),
    ...notes.map((n) => ({ at: n.createdAt, id: n.id, el: <div className="msg memo"><div className="pre">{n.body}</div><div className="meta">Private note by {names.get(n.authorId)}, {c.when(n.createdAt)}</div></div> })),
    ...events.map((e) => ({ at: e.createdAt, id: e.id, el: <div className="evt">{e.summary}{e.actorId && ` by ${names.get(e.actorId)}`}, {c.when(e.createdAt)}</div> })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const blocked = t.asset.connection.status === "DISCONNECTED" || !connected ? "This number is not connected, so nothing can be sent." : stopped ? "This person opted out of WhatsApp messages, so sending is blocked." : null;
  return (
    <>
      <section className="thread" aria-label={`Conversation with ${who(t)}`}>
        <header className="row between" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
          <div className="grow"><Link className="small menu-btn" href={back}>Back to all</Link><h2>{t.contact ? <Link href={`/contacts/${t.contact.id}`}>{who(t)}</Link> : who(t)}</h2><span className="small soft">{t.waId ? `+${t.waId}` : t.username ? `@${t.username}` : ""} to {t.asset.displayPhoneNumber ?? "your number"}</span></div>
          {edit && <><ActionButton to={`conversations/${id}`} method="PATCH" body={{ read: false }} next={back}>Mark unread</ActionButton><ActionButton to={`conversations/${id}`} method="PATCH" body={{ resolved: !t.resolvedAt }}>{t.resolvedAt ? "Reopen" : "Resolve"}</ActionButton></>}
        </header>
        <div className="msgs">
          {items.map((i) => <div key={i.id} style={{ display: "contents" }}>{i.el}</div>)}
          <ThreadEffects id={id} unread={t.unreadCount > 0 && edit} last={items.at(-1)?.id ?? ""} />
        </div>
        {edit ? <Composer key={id} id={id} open={windowOpen(t.lastInboundAt)} blocked={blocked} templates={templates} vars={t.contact ? contactVars(t.contact, c.user.name) : { "sender.name": c.user.name }} /> : <p className="composer soft">You can read this conversation but not reply.</p>}
      </section>
      <aside className="aside stack">
        <div className="row" style={{ gap: 6 }}>{stopped ? <Badge s="REJECTED" label="Opted out" /> : optedIn ? <Badge s="ACTIVE" label="Agreed to messages" /> : <Badge s="PENDING" label="No permission recorded" />}</div>
        {edit && <ConversationSettings id={id} assigneeId={t.assigneeId} labels={t.labels} contact={t.contact ? { id: t.contact.id, name: t.contact.name } : null} team={team} />}
        {t.contact && <p className="small soft">{[t.contact.title, t.contact.company, t.contact.event].filter(Boolean).join(" · ")}</p>}
      </aside>
    </>
  );
}
