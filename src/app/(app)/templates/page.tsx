import Link from "next/link";
import { ActionButton, ActionForm, Modal } from "@/components/client";
import { Badge, Card, Empty, Field, Head, Pager, Tabs, words } from "@/components/ui";
import { AutomationForm, Bubble, RetryMessage, TemplateBuilder, TestTemplate } from "@/components/whatsapp";
import type { OutboundStatus } from "@/generated/prisma/enums";
import { previewTemplate, templateSlots } from "@/lib/templates";
import { VARIABLES } from "@/lib/variables";
import { db } from "@/server/db";
import { pageCtx, pageNo, search } from "@/server/page";
import { nameMap } from "@/server/services/accounts";
import { approvedTemplates, LOG_DAYS, logStart, tplView } from "@/server/services/whatsapp/view";

export const metadata = { title: "Templates" };
const TABS = { "": "WhatsApp templates", automations: "Automations", log: "Message log", optouts: "Opt-outs", email: "Email templates" };
export default async function Page({ searchParams }: PageProps<"/templates">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const tab = (s.tab && s.tab in TABS ? s.tab : "") as keyof typeof TABS;
  const o = { organisationId: c.orgId };
  const conns = await db.whatsAppConnection.findMany({ where: { ...o, status: { not: "DISCONNECTED" } }, include: { assets: true } });
  const names = await nameMap(c.orgId);
  return (
    <>
      <Head title="Templates and messaging" sub="Meta reviews every WhatsApp template. The status shown here always comes from Meta." />
      <Tabs label="Sections" items={Object.entries(TABS).map(([k, label]) => ({ href: k ? `?tab=${k}` : "/templates", label, on: tab === k }))} />
      {!conns.length && tab !== "email" && tab !== "optouts" && <p className="note warn">WhatsApp is not connected. {c.can("ADMIN") ? <Link href="/settings/whatsapp">Connect it in Settings</Link> : "Ask an administrator to connect it."}</p>}
      {tab === "" && <Templates />}
      {tab === "automations" && <Automations />}
      {tab === "log" && <Log />}
      {tab === "optouts" && <OptOuts />}
      {tab === "email" && <Emails />}
    </>
  );

  async function Templates() {
    const [rows, link] = await Promise.all([
      db.messageTemplate.findMany({ where: { ...o, status: { not: "DELETED" }, connection: { status: { not: "DISCONNECTED" } } }, orderBy: [{ name: "asc" }, { language: "asc" }] }),
      db.memberPhoneLink.findFirst({ where: { ...o, userId: c.userId, verifiedAt: { not: null } } }),
    ]);
    return (
      <>
        {conns.length > 0 && (
          <div className="row between">
            <span className="row">{conns.map((x) => <span key={x.id} className="row small soft"><ActionButton to="whatsapp/templates/refresh" body={{ connectionId: x.id }} className="btn">Refresh from Meta{conns.length > 1 ? `: ${x.name ?? x.wabaId}` : ""}</ActionButton>{x.templatesSyncedAt ? `Last refreshed ${c.when(x.templatesSyncedAt)}` : "Not refreshed yet"}</span>)}</span>
            {c.can("MANAGER") && <Modal className="btn primary" label="New template" title="New WhatsApp template"><TemplateBuilder connections={conns.map((x) => ({ id: x.id, name: x.name ?? x.wabaId }))} /></Modal>}
          </div>
        )}
        {rows.length ? (
          <div className="stack">{rows.map((r) => {
            const t = tplView(r);
            const slots = templateSlots(t.components);
            const values = Object.fromEntries(slots.map((x) => [x.key, `{{${x.placeholder}}}`]));
            return (
              <Card key={r.id} title={<span className="mono" style={{ fontSize: "1rem" }}>{r.name}</span>} action={<span className="row"><Badge s={r.status} label={r.status} /><Modal className="btn sm" label="Preview and test" title={r.name}><TestTemplate template={t} linked={Boolean(link)} /></Modal></span>}>
                <div className="half">
                  <dl className="facts">
                    <dt>Language</dt><dd className="mono">{r.language}</dd>
                    <dt>Category</dt><dd>{r.category}</dd>
                    {r.qualityScore && <><dt>Quality</dt><dd>{r.qualityScore}</dd></>}
                    <dt>Parts</dt><dd>{t.components.map((x) => words(x.type) + (x.format ? ` (${x.format.toLowerCase()})` : "")).join(", ")}</dd>
                    <dt>Values needed</dt><dd>{slots.length ? slots.map((x) => x.label).join(", ") : "None"}</dd>
                    {r.rejectedReason && r.rejectedReason !== "NONE" && <><dt>Meta&apos;s reason</dt><dd>{r.rejectedReason}</dd></>}
                    {t.unsupported && <><dt>Sending</dt><dd>{t.unsupported}</dd></>}
                  </dl>
                  <Bubble p={previewTemplate(t.components, values)} />
                </div>
              </Card>
            );
          })}</div>
        ) : conns.length > 0 && <div className="card"><Empty>No templates yet. Create one here, or refresh to load the ones you already have at Meta.</Empty></div>}
      </>
    );
  }

  async function Automations() {
    const [rows, templates] = await Promise.all([db.automation.findMany({ where: o, orderBy: { createdAt: "asc" } }), approvedTemplates(c.orgId)]);
    const all = await db.messageTemplate.findMany({ where: { ...o, id: { in: rows.map((r) => r.templateId) } } });
    const numbers = conns.flatMap((x) => x.assets.map((a) => ({ id: a.id, connectionId: x.id, label: a.displayPhoneNumber ?? a.phoneNumberId })));
    return (
      <>
        <div className="row between"><p className="soft">Send one approved template after a checked card is saved. Each automation starts turned off.</p>{c.can("MANAGER") && numbers.length > 0 && <Modal className="btn primary" label="New automation" title="New automation"><AutomationForm templates={templates} numbers={numbers} /></Modal>}</div>
        <div className="card flush">{rows.length ? <ul className="plain list">{rows.map((r) => {
          const t = all.find((x) => x.id === r.templateId);
          return <li key={r.id}><div className="grow"><strong>{r.name}</strong> <Badge s={r.enabled ? "ACTIVE" : "OFF"} label={r.enabled ? "On" : "Off"} /><div className="small soft">Sends <span className="mono">{t?.name ?? "a removed template"}</span>{t && ` (${t.status.toLowerCase()})`} from {numbers.find((n) => n.id === r.assetId)?.label ?? "a number that is no longer connected"} to {r.recipient === "CONTACT" ? "the person on the card, if they agreed" : "the teammate who saved it"}.</div></div>{c.can("MANAGER") && <span className="row"><ActionButton to={`whatsapp/automations/${r.id}`} method="PATCH" body={{ enabled: !r.enabled }} confirm={r.enabled ? undefined : "Messages will go out by themselves, and Meta may charge for them. Turn on?"}>{r.enabled ? "Turn off" : "Turn on"}</ActionButton><ActionButton className="btn sm danger" to={`whatsapp/automations/${r.id}`} method="DELETE" confirm="Delete this automation?">Delete</ActionButton></span>}</li>;
        })}</ul> : <Empty>No automations.</Empty>}</div>
      </>
    );
  }

  async function Log() {
    const status = ["QUEUED", "SENT", "DELIVERED", "READ", "FAILED", "UNKNOWN"].includes(s.status ?? "") ? (s.status as OutboundStatus) : undefined;
    const where = { ...o, createdAt: { gte: logStart() }, ...(status === "FAILED" ? { status: { in: ["FAILED" as const, "UNKNOWN" as const] } } : status ? { status } : {}) };
    const page = pageNo(s);
    const [rows, total] = await Promise.all([db.outboundMessage.findMany({ where, include: { conversation: { include: { contact: { select: { name: true } } } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * 30, take: 30 }), db.outboundMessage.count({ where })]);
    return (
      <>
        <p className="note warn"><strong>This log is cleared automatically.</strong> Each record is removed after {LOG_DAYS} days and cannot be brought back. Conversations with customers stay in the <Link href="/inbox">WhatsApp inbox</Link>.</p>
        <form className="row"><input type="hidden" name="tab" value="log" /><select name="status" aria-label="Status" defaultValue={status ?? ""} style={{ width: "auto" }}><option value="">Any status</option>{["QUEUED", "SENT", "DELIVERED", "READ", "FAILED"].map((x) => <option key={x} value={x}>{x === "FAILED" ? "Failed or uncertain" : words(x)}</option>)}</select><button className="btn sm">Filter</button></form>
        {rows.length ? <div className="card flush scroll"><table className="cards"><thead><tr><th>To</th><th>Message</th><th>Sent by</th><th>Time</th><th>Status</th></tr></thead><tbody>{rows.map((m) => <tr key={m.id}><td>{m.conversation.isAssistant ? `${m.conversation.profileName ?? "Teammate"} (assistant)` : <Link href={`/inbox?c=${m.conversationId}`}>{m.conversation.contact?.name ?? m.conversation.profileName ?? `+${m.conversation.waId}`}</Link>}</td><td><span className="badge">{words(m.kind)}</span> {m.text?.slice(0, 90)}</td><td>{m.automationId ? "Automation" : m.sentById ? names.get(m.sentById) : "Assistant"}</td><td className="num small">{c.when(m.createdAt)}</td><td><Badge s={m.status} label={m.status === "UNKNOWN" ? "Uncertain" : undefined} />{m.errorMessage && <div className="small soft">{m.errorMessage}</div>}{c.can("MEMBER") && (m.status === "FAILED" || m.status === "UNKNOWN") && <RetryMessage id={m.id} unknown={m.status === "UNKNOWN"} />}</td></tr>)}</tbody></table></div> : <div className="card"><Empty>No messages{status ? " with this status" : " sent"} in the last {LOG_DAYS} days.</Empty></div>}
        <Pager page={page} pages={Math.ceil(total / 30)} total={total} search={s} />
      </>
    );
  }

  async function OptOuts() {
    const page = pageNo(s);
    const [rows, total] = await Promise.all([db.suppressionRecord.findMany({ where: o, orderBy: { createdAt: "desc" }, skip: (page - 1) * 50, take: 50 }), db.suppressionRecord.count({ where: o })]);
    return (
      <div className="cols">
        <div className="card flush">{rows.length ? <ul className="plain list">{rows.map((r) => <li key={r.id}><div className="grow"><span className="num">{/^\d+$/.test(r.address) ? `+${r.address}` : r.address}</span><div className="small soft">{r.reason}, {c.when(r.createdAt)}</div></div>{c.can("ADMIN") && <ActionButton to={`whatsapp/suppressions/${r.id}`} method="DELETE" confirm="Only remove this if the person asked to hear from you again.">Remove</ActionButton>}</li>)}</ul> : <Empty>Nobody has opted out.</Empty>}<Pager page={page} pages={Math.ceil(total / 50)} total={total} search={s} /></div>
        <Card title="Add a number"><p className="small soft">People who reply STOP are added automatically. Nothing is sent to anyone on this list.</p>{c.can("MANAGER") && <ActionForm to="whatsapp/suppressions" submit="Add" reset><Field label="WhatsApp number" hint="With the country code."><input name="phone" inputMode="tel" required /></Field></ActionForm>}</Card>
      </div>
    );
  }

  async function Emails() {
    const rows = await db.emailTemplate.findMany({ where: o, orderBy: { name: "asc" } });
    return (
      <div className="cols">
        <div className="card flush">{rows.length ? <ul className="plain list">{rows.map((r) => <li key={r.id}><div className="grow stack-s"><strong>{r.name}</strong><span>{r.subject}</span><p className="pre small soft">{r.body}</p></div>{c.can("MANAGER") && <ActionButton className="btn sm danger" to={`email-templates/${r.id}`} method="DELETE" confirm="Delete this template?">Delete</ActionButton>}</li>)}</ul> : <Empty>No email templates yet.</Empty>}</div>
        {c.can("MANAGER") && <Card title="New email template"><ActionForm to="email-templates" submit="Save template" reset><Field label="Name"><input name="name" required /></Field><Field label="Subject"><input name="subject" required /></Field><Field label="Message"><textarea name="body" rows={7} required /></Field><details className="small"><summary>Details you can insert</summary><ul>{Object.entries(VARIABLES).map(([k, v]) => <li key={k}><code>{`{{${k}}}`}</code> {v}</li>)}</ul></details></ActionForm></Card>}
      </div>
    );
  }
}
