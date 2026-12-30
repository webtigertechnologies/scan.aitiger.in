import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton, ActionForm, Modal } from "@/components/client";
import { AdminLog } from "@/components/platform";
import { BillingMailForm } from "@/components/platform-apps";
import { Badge, Card, Field, Head, words } from "@/components/ui";
import { AppError } from "@/server/errors";
import { loginName } from "@/lib/mobile";
import { adminCtx } from "@/server/page";
import { emailConfigured } from "@/server/apps";
import { adminPath, env } from "@/server/env";
import { getWorkspace, listPlans } from "@/server/services/platform";
import { billingMails } from "@/server/services/platform-apps";

export const metadata: Metadata = { title: "Workspace" };
const size = (b: number) => (b < 1048576 ? `${Math.ceil(b / 1024)} KB` : b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(1)} GB`);
export default async function Page({ params }: PageProps<"/admin/workspaces/[id]">) {
  const c = await adminCtx();
  const id = (await params).id;
  const [w, plans, mails, canMail] = await Promise.all([getWorkspace(id).catch((e) => { if (e instanceof AppError) notFound(); throw e; }), listPlans(), billingMails(id), emailConfigured()]);
  const owner = w.memberships.find((m) => m.role === "OWNER" && m.status === "ACTIVE")?.user;
  const fallback = plans.find((p) => p.isDefault);
  const to = `platform/workspaces/${w.id}`;
  return (
    <>
      <p className="small"><Link href={adminPath("/workspaces")}>Workspaces</Link></p>
      <Head title={<>{w.name} <Badge s={w.status} label={w.status === "DELETING" ? "Being deleted" : undefined} /></>} sub={`${words(w.kind)} workspace, joined ${c.day(w.createdAt)}, ${w.timezone}`}>
        {w.suspendedAt ? <ActionButton className="btn primary" to={`${to}/reactivate`} confirm="Everyone gets back in, and reminders and syncs that waited will run. Continue?">Reactivate</ActionButton> : (
          <Modal className="btn danger" label="Suspend" title={`Suspend ${w.name}?`}>
            <p>Everyone in it is locked out at once. Messages, reminders, automations and syncs stop, and messages waiting to be sent are cancelled. Nothing is deleted, incoming WhatsApp messages are still saved, and you can reactivate it at any time.</p>
            <ActionForm to={`${to}/suspend`} submit="Suspend workspace" danger><Field label="Reason" hint="The workspace's people see this when they sign in."><textarea name="reason" required maxLength={300} /></Field></ActionForm>
          </Modal>
        )}
      </Head>
      {w.suspendedAt && <p className="note bad">Suspended {c.when(w.suspendedAt)}. Reason shown to its people: {w.suspendedReason}</p>}
      {w.deletionRequestedAt && <p className="note warn">An owner asked to delete this workspace. It is erased on {c.day(new Date(w.deletionRequestedAt.getTime() + 7 * 86400_000))}{w.suspendedAt ? ", even while it is suspended" : ""}. Only an owner can cancel that, in Settings.</p>}
      <div className="stats">{([["Contacts", w._count.contacts], ["Card scans", w._count.scans], ["Follow-ups", w._count.tasks], ["WhatsApp threads", w._count.conversations]] as const).map(([l, n]) => <div key={l} className="stat"><b className="num">{c.num(n)}</b><span>{l}</span></div>)}<div className="stat"><b className="num">{size(w.storedBytes)}</b><span>Stored files</span></div></div>
      <div className="half">
        <Card title="Plan and use">
          <dl className="facts" style={{ gridTemplateColumns: "minmax(0, 1fr) auto" }}>{w.usage.items.map((u) => <div key={u.label} style={{ display: "contents" }}><dt>{u.label}</dt><dd className="num" style={u.max != null && u.used >= u.max ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{c.num(u.used)}{u.max != null ? ` of ${c.num(u.max)}` : ", no limit"}</dd></div>)}</dl>
          {plans.length ? <ActionForm key={w.subscription?.planId ?? ""} to={`${to}/plan`} method="PUT" submit="Change plan" done="Plan changed."><Field label="Plan" hint="New limits apply at once. Nobody is removed if the workspace is already over them."><select name="planId" defaultValue={w.subscription?.planId ?? ""}><option value="">{fallback ? `Default (${fallback.name})` : "No plan, no limits"}</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field></ActionForm> : <p className="small soft">No plans exist, so nothing is limited. <Link href={adminPath("/plans")}>Create a plan</Link></p>}
        </Card>
        <Card title="Connections">
          {w.waConnections.length + w.integrations.length ? <ul className="plain stack">{w.waConnections.map((x) => <li key={x.id} className="stack-s"><span className="row between">WhatsApp <Badge s={x.status} /></span><span className="small soft">{x.statusReason ? `${x.statusReason} ` : ""}{x.lastWebhookAt ? `Last event from Meta ${c.when(x.lastWebhookAt)}` : "No events from Meta yet"}</span></li>)}{w.integrations.map((x) => <li key={x.id} className="stack-s"><span className="row between">{words(x.provider)} <Badge s={x.status} /></span><span className="small soft">{x.lastSyncAt ? `Last sync ${c.when(x.lastSyncAt)}` : "Not synced yet"}</span></li>)}</ul> : <p className="soft">Nothing is connected.</p>}
        </Card>
      </div>
      <div className="card flush scroll"><div className="card-head"><h2>People</h2></div><table className="cards">
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Access</th></tr></thead>
        <tbody>{w.memberships.map((m) => <tr key={m.id}><td className="strong">{m.user.name}</td><td>{m.user.deletedAt ? "" : <Link href={adminPath(`/people?q=${encodeURIComponent(m.user.email ?? m.user.phone ?? "")}`)}>{loginName(m.user)}</Link>}</td><td>{words(m.role)}</td><td><Badge s={m.status === "ACTIVE" ? "ACTIVE" : "OFF"} label={m.status === "ACTIVE" ? "Active" : "Turned off"} /></td></tr>)}</tbody>
      </table></div>
      <Card title="Invoices, payments and notices" action={canMail && <Modal className="btn sm primary" label="Send an email" title={`Email ${w.name}`}><BillingMailForm org={w.id} to={w.billingEmail ?? owner?.email ?? ""} vars={{ app: env().APP_NAME, workspace: w.name, name: owner?.name ?? w.name, sender: env().APP_NAME }} /></Modal>}>
        <p className="small soft">Sent from the company email. {w.billingEmail ? `They gave ${w.billingEmail} for this.` : "They have not given an address for this yet. Their admins can add one in Settings, Workspace."}</p>
        {!canMail && <p className="note warn">The company email is not set up yet. <Link href={adminPath("/settings/email")}>Set it up</Link></p>}
        {mails.length > 0 && <ul className="plain stack">{mails.map((m) => <li key={m.id} className="row between"><span className="grow"><strong>{m.kind}</strong>: {m.subject}{m.attachmentIds.length > 0 && ", with a file"}<div className="small soft">To {m.toAddress}, {c.when(m.createdAt)}{m.error && `. ${m.error}`}</div></span><Badge s={m.status} /></li>)}</ul>}
      </Card>
      <Card flush title="Admin actions on this workspace"><AdminLog rows={w.log} when={c.when} /></Card>
    </>
  );
}
