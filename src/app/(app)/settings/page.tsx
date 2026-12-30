import Link from "next/link";
import { ActionButton, ActionForm } from "@/components/client";
import { Badge, Card, Check, Field, Head, Pager, words } from "@/components/ui";
import { LinkPhone, ReminderTemplate } from "@/components/whatsapp";
import type { Mapping } from "@/lib/templates";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { db } from "@/server/db";
import { pageCtx, pageNo, search } from "@/server/page";
import { nameMap } from "@/server/services/accounts";
import { usageSummary } from "@/server/services/usage";
import { approvedTemplates } from "@/server/services/whatsapp/view";

export const metadata = { title: "Settings" };
const LOCALES = { "en-IN": "English (India)", "en-GB": "English (UK)", "en-US": "English (US)", "hi-IN": "Hindi", "de-DE": "German", "fr-FR": "French" };
export default async function Page({ searchParams }: PageProps<"/settings">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const o = { organisationId: c.orgId };
  const admin = c.can("ADMIN");
  const page = pageNo(s);
  const [user, org, usage, sessions, link, asset, exports, templates, logs, logTotal, names] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: c.userId } }),
    db.organisation.findUniqueOrThrow({ where: { id: c.orgId } }),
    usageSummary(c.orgId),
    db.session.findMany({ where: { userId: c.userId, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" } }),
    db.memberPhoneLink.findFirst({ where: { ...o, userId: c.userId, verifiedAt: { not: null } } }),
    db.whatsAppAsset.findFirst({ where: { ...o, connection: { status: "CONNECTED" } }, orderBy: { isDefault: "desc" } }),
    admin ? db.exportJob.findMany({ where: o, orderBy: { createdAt: "desc" }, take: 5 }) : [],
    admin ? approvedTemplates(c.orgId) : [],
    admin ? db.auditLog.findMany({ where: o, orderBy: { createdAt: "desc" }, skip: (page - 1) * 25, take: 25 }) : [],
    admin ? db.auditLog.count({ where: o }) : 0,
    nameMap(c.orgId),
  ]);
  const zones = Intl.supportedValuesOf("timeZone");
  const zone = (v: string) => <Field label="Time zone"><input name="timezone" list="zones" defaultValue={v} required /></Field>;
  return (
    <>
      <Head title="Settings" />
      <datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
      <div className="half two">
        <Card title="Your account">
          <ActionForm to="me" method="PATCH" done="Saved.">
            <div className="fields"><Field label="Name"><input name="name" defaultValue={user.name} required /></Field>{zone(user.timezone)}<Field label="Date format"><select name="locale" defaultValue={user.locale}>{Object.entries(LOCALES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
            <h3>Tell me about reminders</h3>
            <Check name="notifyInApp" on={user.notifyInApp}>In the app</Check>
            <Check name="notifyWhatsApp" on={user.notifyWhatsApp}>On WhatsApp, once my number is linked</Check>
            <Check name="notifyEmail" on={user.notifyEmail}>By email</Check>
          </ActionForm>
          <p className="small soft">Signed in as {user.email}</p>
        </Card>
        <Card title="Password and devices">
          <ActionForm to="me/password" submit="Change password" done="Changed. Other devices were signed out." reset><Field label="Current password"><input name="current" type="password" autoComplete="current-password" required /></Field><Field label="New password" hint="At least 10 characters."><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field></ActionForm>
          <hr />
          <p>Signed in on {sessions.length} {sessions.length === 1 ? "device" : "devices"}.</p>
          <ul className="plain small stack-s">{sessions.slice(0, 5).map((x) => <li key={x.id}>{/Mobile|Android|iPhone/.test(x.userAgent ?? "") ? "Phone" : "Computer"}, last used {c.when(x.lastSeenAt)}{x.id === c.sessionId && " (this one)"}</li>)}</ul>
          {sessions.length > 1 && <ActionButton to="me/signout-others" confirm="Sign out everywhere else?">Sign out other devices</ActionButton>}
        </Card>
        <Card title={<span id="whatsapp">WhatsApp assistant</span>}>
          <p>Link your own phone to send card photos, voice notes and reminders to the workspace&apos;s WhatsApp number. Messages from linked teammates are never shown in the shared inbox.</p>
          {link ? <div className="row between"><span><Badge s="ACTIVE" label="Linked" /> {link.waId && `number ending ${link.waId.slice(-4)}`}</span><ActionButton to="whatsapp/link" method="DELETE" confirm="Unlink your phone?">Unlink</ActionButton></div> : <LinkPhone number={asset?.displayPhoneNumber ?? null} />}
        </Card>
        <Card title="Plan and usage">
          <p>{usage.plan}</p>
          <dl className="facts" style={{ gridTemplateColumns: "1fr auto" }}>{usage.items.map((i) => <div key={i.label} style={{ display: "contents" }}><dt>{i.label}</dt><dd className="num">{i.used}{i.max !== null ? ` of ${i.max}` : ""}</dd></div>)}</dl>
          <p className="small soft">Online payment is turned off on this server. Meta bills WhatsApp messages to you directly.</p>
        </Card>
      </div>
      {admin && (
        <>
          <Card title="Workspace">
            <ActionForm to="workspace" method="PATCH" done="Saved.">
              <div className="fields">
                <Field label="Name"><input name="name" defaultValue={org.name} required /></Field>{zone(org.timezone)}
                <Field label="Country for phone numbers" hint="Two letters, such as IN. Used when a number has no country code."><input name="defaultCountry" defaultValue={org.defaultCountry} pattern="[A-Z]{2}" maxLength={2} required /></Field>
                <Field label="Delete messages after (days)" hint="Leave empty to keep them."><input name="messageRetentionDays" type="number" min={7} max={3650} defaultValue={org.messageRetentionDays ?? ""} /></Field>
                <Field label="Delete card photos and received files after (days)" hint="Leave empty to keep them."><input name="mediaRetentionDays" type="number" min={7} max={3650} defaultValue={org.mediaRetentionDays ?? ""} /></Field>
                <Field label="Tell managers when a follow-up is overdue by (hours)" hint="Leave empty for never."><input name="escalateOverdueHours" type="number" min={1} max={720} defaultValue={org.escalateOverdueHours ?? ""} /></Field>
              </div>
              <Check name="bulkScanEnabled" on={org.bulkScanEnabled}>Allow uploading several cards at once</Check>
              <Check name="mapConsent" on={Boolean(org.mapConsentAt)}>Allow looking up contacts&apos; cities with the server&apos;s map service. Only city, state and country are sent.</Check>
            </ActionForm>
          </Card>
          <div className="half">
            <Card title="Reminders on WhatsApp"><p className="small soft">WhatsApp needs an approved template when a teammate has not written to the assistant in the last 24 hours.</p>{templates.length ? <ReminderTemplate templates={templates} current={org.reminderTemplateId ? { id: org.reminderTemplateId, mapping: (org.reminderTemplateMap ?? {}) as Mapping } : null} /> : <p>No approved templates yet. <Link href="/templates">Open Templates</Link></p>}</Card>
            <Card title="Optional modules"><ul className="plain stack">{(Object.keys(MODULES) as ModuleKey[]).map((k) => <li key={k} className="row between"><span className="grow"><strong>{MODULES[k].name}</strong><div className="small soft">{MODULES[k].detail}</div></span><ActionButton to="workspace/modules" method="PATCH" body={{ module: k, enabled: !c.org.features[k] }}>{c.org.features[k] ? "Turn off" : "Turn on"}</ActionButton></li>)}</ul></Card>
          </div>
        </>
      )}
      <div id="data" className="half">
        {admin && (
          <Card title="Export everything">
            <p>Prepares a ZIP file with contacts, notes, follow-ups, messages and files. The link works for 7 days.</p>
            <ActionButton className="btn" to="workspace/export" done="Preparing. You will get an alert when it is ready.">Prepare export</ActionButton>
            {exports.length > 0 && <ul className="plain small stack-s">{exports.map((e) => <li key={e.id} className="row"><Badge s={e.status} /> {c.when(e.createdAt)} {e.status === "READY" && e.attachmentId && <a href={`/api/v1/attachments/${e.attachmentId}`}>Download</a>} {e.error}</li>)}</ul>}
          </Card>
        )}
        <Card title="Your account">
          <p>Deleting your account removes your name, email and sign-in. Contacts and notes stay with the workspace.</p>
          <ActionForm to="me/delete" submit="Delete my account" danger next="/signin"><Field label="Your password"><input name="password" type="password" autoComplete="current-password" required /></Field></ActionForm>
        </Card>
        {c.role === "OWNER" && (
          <Card title="Delete this workspace">
            {org.deletionRequestedAt ? <><p className="note bad">Requested {c.when(org.deletionRequestedAt)}. Everything is erased 7 days later.</p><ActionButton className="btn" to="workspace/delete/cancel">Cancel deletion</ActionButton></> : <><p>Everything in {org.name} is erased after 7 days. You can cancel until then.</p><ActionForm to="workspace/delete" submit="Request deletion" danger><Field label={`Type ${org.name} to confirm`}><input name="confirm" required autoComplete="off" /></Field></ActionForm></>}
          </Card>
        )}
        <Card title="Another workspace"><ActionForm to="workspaces" submit="Create workspace" next="/"><Field label="Name"><input name="name" required maxLength={100} /></Field></ActionForm></Card>
      </div>
      {admin && <Card flush title="Security log"><div className="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>{logs.map((l) => <tr key={l.id}><td className="num small">{c.when(l.createdAt)}</td><td>{l.actorId ? (names.get(l.actorId) ?? "Someone") : "System"}</td><td>{words(l.action.replace(/\./g, " "))}</td></tr>)}</tbody></table></div><div style={{ padding: 12 }}><Pager page={page} pages={Math.ceil(logTotal / 25)} total={logTotal} search={s} /></div></Card>}
    </>
  );
}
