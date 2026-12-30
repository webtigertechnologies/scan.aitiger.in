import Link from "next/link";
import { DisconnectWhatsApp, GoogleConnect, WebhookForm } from "@/components/admin";
import { ActionButton, ActionForm, Modal } from "@/components/client";
import { Badge, Card, Field, words } from "@/components/ui";
import { PROVIDERS } from "@/server/adapters/google";
import { WEBHOOK_EVENTS } from "@/server/api/routes/integrations";
import { db, Prisma } from "@/server/db";
import { googleConfigured, metaConfigured, missingMeta } from "@/server/env";
import type { PageCtx } from "@/server/page";
import { providerName, SHEET_COLUMNS, type SheetConfig } from "@/server/services/integrations";

export async function WhatsApp({ c }: { c: PageCtx }) {
  const [conns, last] = await Promise.all([
    db.whatsAppConnection.findMany({ where: { organisationId: c.orgId, status: { not: "DISCONNECTED" } }, include: { assets: { orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "asc" } }),
    db.whatsAppOnboarding.findFirst({ where: { organisationId: c.orgId }, orderBy: { createdAt: "desc" } }),
  ]);
  const admin = c.can("ADMIN");
  const detail = last?.detail as { error?: string; step?: string } | null;
  const connect = admin && metaConfigured() ? <a className={`btn ${conns.length ? "" : "primary"}`} href="/integrations/whatsapp">{conns.length ? "Connect another account" : "Connect WhatsApp"}</a> : null;
  return (
    <Card title="WhatsApp Business" action={conns.length ? connect : <Badge s="OFF" label="Not connected" />}>
      {!conns.length && (
        <>
          <p>Connect your own WhatsApp Business number through Meta. Messages then go from this app straight to Meta, with no other company in between.</p>
          {!metaConfigured() ? <div className="note warn stack-s"><span>This server is not ready for WhatsApp yet. {admin ? "Its administrator still has to set:" : "Ask the person who runs it."}</span>{admin && <span className="mono">{missingMeta().join(", ")}</span>}{admin && <span className="small">The steps are in docs/INTEGRATIONS.md.</span>}</div> : connect ? <div>{connect}</div> : <p className="soft">Ask an administrator to connect it.</p>}
          {last && ["CANCELLED", "ERROR"].includes(last.status) && <p className="small soft">Last attempt, {c.when(last.createdAt)}: {last.status === "CANCELLED" ? "closed before it was finished" : "failed"}{detail?.error ? `. ${detail.error}` : detail?.step ? ` at ${words(detail.step).toLowerCase()}` : ""}.</p>}
        </>
      )}
      {conns.map((x) => (
        <div key={x.id} className="stack">
          <div className="row between"><div><strong>{x.name ?? "WhatsApp Business Account"}</strong> <Badge s={x.status} /><div className="small soft mono">Account {x.wabaId}</div></div>
            <div className="row">{c.can("MANAGER") && <ActionButton to={`whatsapp/connections/${x.id}/check`} done="Checked.">Check now</ActionButton>}{admin && <Modal className="btn sm danger" label="Disconnect" title="Disconnect WhatsApp"><DisconnectWhatsApp id={x.id} /></Modal>}</div></div>
          {x.statusReason && <p className="note warn">{x.statusReason}</p>}
          {admin && x.status !== "CONNECTED" && x.status !== "RESTRICTED" && <ActionForm to={`whatsapp/connections/${x.id}/activate`} submit="Try the remaining steps again" className="row end"><Field label="Two-step PIN" hint="Only if the number already has one."><input name="pin" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="off" /></Field></ActionForm>}
          <div className="scroll"><table><thead><tr><th>Number</th><th>Display name</th><th>Quality</th><th>Daily limit</th><th>Registered</th><th>Default</th></tr></thead><tbody>{x.assets.map((a) => <tr key={a.id}><td className="num">{a.displayPhoneNumber ?? a.phoneNumberId}</td><td>{a.verifiedName}</td><td>{a.qualityRating ? <Badge s={a.qualityRating} /> : "Not rated"}</td><td>{a.messagingLimit ? words(a.messagingLimit) : "Not reported"}</td><td>{a.registeredAt ? "Yes" : "No"}</td><td>{a.isDefault ? "Yes" : admin ? <ActionButton to={`whatsapp/numbers/${a.id}/default`}>Make default</ActionButton> : "No"}</td></tr>)}</tbody></table></div>
          <p className="small soft">Webhooks {x.webhookSubscribedAt ? "subscribed" : "not subscribed"}. Last event from Meta: {x.lastWebhookAt ? c.when(x.lastWebhookAt) : "none yet"}. Last checked: {x.lastCheckedAt ? c.when(x.lastCheckedAt) : "never"}.{x.tokenExpiresAt && ` Access expires ${c.day(x.tokenExpiresAt)}.`} Meta bills you directly and needs a payment method in <a href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noreferrer">WhatsApp Manager</a>.</p>
        </div>
      ))}
    </Card>
  );
}

export async function Google({ c, provider: p }: { c: PageCtx; provider: keyof typeof PROVIDERS }) {
  const r = await db.integrationConnection.findFirst({ where: { organisationId: c.orgId, provider: p, status: { not: "DISCONNECTED" } } });
  const admin = c.can("ADMIN");
  const cfg = (r?.config ?? {}) as Partial<SheetConfig>;
  return (
    <>
      <Card title={PROVIDERS[p].name} action={<Badge s={r ? r.status : "OFF"} label={r ? undefined : "Not connected"} />}>
        {!r && !googleConfigured() && <p className="note warn">This server has no Google sign-in set up yet{admin ? <>, so this cannot be connected. It needs <span className="mono">GOOGLE_CLIENT_ID</span> and <span className="mono">GOOGLE_CLIENT_SECRET</span>. The steps are in docs/INTEGRATIONS.md.</> : "."}</p>}
        {r && <p className="small soft">{r.accountEmail ?? "Google account"}. Last sync: {r.lastSyncAt ? c.when(r.lastSyncAt) : "none yet"}.</p>}
        {r?.statusReason && <p className="note warn">{r.statusReason}</p>}
        {p === "google_sheets" && r?.status === "CONNECTED" && (cfg.spreadsheetId ? <p>Writing to <a href={cfg.url} target="_blank" rel="noreferrer">{cfg.title}</a>, tab {cfg.tab}.</p> : <p className="note">Choose where the rows should go.</p>)}
        <div className="row">
          {!r && admin && googleConfigured() && <GoogleConnect provider={p} label="Connect" />}
          {!r && !admin && <p className="soft">Ask an administrator to connect it.</p>}
          {p === "google_sheets" && r?.status === "CONNECTED" && admin && <Modal className={`btn ${cfg.spreadsheetId ? "" : "primary"}`} label={cfg.spreadsheetId ? "Change sheet or columns" : "Choose a sheet"} title="Google Sheets"><ActionForm to="integrations/sheets/config" submit="Save" done="Saved. Press Sync everything now to fill the sheet."><Field label="Sheet link" hint={cfg.spreadsheetId ? "Leave empty to keep the current sheet." : "Leave empty to create a new sheet."}><input name="sheet" type="url" /></Field><Field label="Tab" hint="Must be empty, so nothing is overwritten."><input name="tab" /></Field><fieldset style={{ border: 0, padding: 0, margin: 0 }} className="half"><legend className="strong small">Columns</legend>{Object.entries(SHEET_COLUMNS).map(([k, v]) => <label key={k} className="check"><input type="checkbox" name="columns[]" value={k} defaultChecked={cfg.columns ? cfg.columns.includes(k) : k !== "website" && k !== "country"} />{v.label}</label>)}</fieldset></ActionForm></Modal>}
          {r?.status === "CONNECTED" && c.can("MANAGER") && (p !== "google_sheets" || cfg.spreadsheetId) && <ActionButton className="btn" to={`integrations/google/${p}/sync`} done="Sync queued.">Sync everything now</ActionButton>}
          {r && r.status !== "CONNECTED" && admin && <GoogleConnect provider={p} label="Reconnect" />}
          {r && admin && <ActionButton className="btn danger" to={`integrations/google/${p}/disconnect`} confirm="Stop syncing and erase the stored access? What is already in Google stays there.">Disconnect</ActionButton>}
        </div>
      </Card>
      <SyncProblems c={c} providers={[p]} />
    </>
  );
}

/** Conflicts and failures of the given services. Shows nothing while all is well. */
export async function SyncProblems({ c, providers }: { c: PageCtx; providers: string[] }) {
  const w = { organisationId: c.orgId, connection: { provider: { in: providers } } };
  const [failed, conflicts] = await Promise.all([
    db.syncJob.findMany({ where: { ...w, status: "FAILED" }, include: { connection: { select: { provider: true } } }, orderBy: { updatedAt: "desc" }, take: 20 }),
    db.externalLink.findMany({ where: { ...w, conflict: { not: Prisma.DbNull } }, include: { contact: { select: { id: true, name: true } }, task: { select: { id: true, title: true } }, connection: { select: { provider: true } } }, take: 50 }),
  ]);
  return (
    <>
      {conflicts.length > 0 && <Card title="Changed in both places"><ul className="plain stack">{conflicts.map((l) => <li key={l.id} className="note warn row between"><span>{l.contact ? <Link href={`/contacts/${l.contact.id}`}>{l.contact.name}</Link> : l.task ? <Link href={`/tasks?task=${l.task.id}`}>{l.task.title}</Link> : "Record"} was edited here and in {providerName(l.connection.provider)}.</span>{c.can("MANAGER") && <span className="row"><ActionButton to={`integrations/conflicts/${l.id}`} body={{ keep: "ours" }}>Keep this version</ActionButton><ActionButton to={`integrations/conflicts/${l.id}`} body={{ keep: "theirs" }}>Keep Google&apos;s</ActionButton></span>}</li>)}</ul></Card>}
      {failed.length > 0 && <Card title="Failed syncs"><ul className="plain stack">{failed.map((j) => <li key={j.id} className="row between"><span className="small">{providerName(j.connection.provider)}, {j.entityType === "task" ? "follow-up" : "contact"}: {j.error} <span className="soft">{c.when(j.updatedAt)}</span></span>{c.can("MANAGER") && <ActionButton to={`integrations/sync-jobs/${j.id}/retry`}>Try again</ActionButton>}</li>)}</ul></Card>}
    </>
  );
}

export async function Webhooks({ c }: { c: PageCtx }) {
  if (!c.can("ADMIN")) return null;
  const o = { organisationId: c.orgId };
  const [rows, log] = await Promise.all([db.webhookEndpoint.findMany({ where: o, orderBy: { createdAt: "asc" } }), db.webhookDelivery.findMany({ where: o, orderBy: { createdAt: "desc" }, take: 15 })]);
  return (
    <Card title="Any other system" action={<Modal className="btn sm" label="Add endpoint" title="Add a webhook endpoint"><WebhookForm events={WEBHOOK_EVENTS} /></Modal>}>
      {rows.length ? <ul className="plain stack">{rows.map((r) => <li key={r.id} className="row between"><span className="grow"><code>{r.url}</code> <Badge s={r.enabled ? "ACTIVE" : "OFF"} label={r.enabled ? "On" : "Off"} /><div className="small soft">{r.events.join(", ")}</div></span><span className="row"><ActionButton to={`webhook-endpoints/${r.id}`} method="PATCH" body={{ enabled: !r.enabled }}>{r.enabled ? "Turn off" : "Turn on"}</ActionButton><ActionButton className="btn sm danger" to={`webhook-endpoints/${r.id}`} method="DELETE" confirm="Delete this endpoint and its log?">Delete</ActionButton></span></li>)}</ul> : <p className="soft">Send contacts and follow-ups to another system as they change. Each request is signed.</p>}
      {log.length > 0 && <details><summary>Recent deliveries</summary><div className="scroll"><table><thead><tr><th>Event</th><th>Time</th><th>Status</th><th>Reply</th><th /></tr></thead><tbody>{log.map((d) => <tr key={d.id}><td className="mono">{d.event}</td><td className="small num">{c.when(d.createdAt)}</td><td><Badge s={d.status} /></td><td className="small">{d.responseStatus} {d.error}</td><td>{d.status === "FAILED" && <ActionButton to={`webhook-deliveries/${d.id}/retry`}>Send again</ActionButton>}</td></tr>)}</tbody></table></div></details>}
    </Card>
  );
}
