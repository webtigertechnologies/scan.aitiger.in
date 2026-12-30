import { ActionForm } from "./client";
import { Check, Empty, Field, words } from "./ui";

type LogRow = { id: string; createdAt: Date; actor: string; action: string; label: string; detail: unknown };
const ACTION: Record<string, string> = { "workspace.suspended": "Suspended", "workspace.reactivated": "Reactivated", "workspace.plan_changed": "Changed the plan of", "person.signed_out": "Signed out", "plan.created": "Created plan", "plan.updated": "Changed plan", "plan.deleted": "Deleted plan", "login_sender.saved": "Saved the sign-in number", "login_sender.tested": "Tested the sign-in number with", "login_sender.on": "Now sending sign-in codes from", "person.link_made": "Made a sign-in link for", "login_sender.removed": "Removed the sign-in number", "app.saved": "Saved the settings of", "app.removed": "Removed the settings of", "app.tested": "Sent a test of the company email to", "workspace.emailed": "Sent an email to", "admin.signed_in": "Signed in to the panel:", "admin.password_set": "Set the password of", "admin.granted": "Made a server administrator:", "admin.revoked": "Removed as server administrator:" };
const more = (r: LogRow) => {
  const d = (r.detail ?? {}) as Record<string, unknown>;
  if (r.action === "workspace.suspended") return String(d.reason);
  if (r.action === "workspace.plan_changed") return `${d.from ?? "Default"} to ${d.to ?? "Default"}`;
  if (r.action === "workspace.emailed") return `${d.kind}, ${d.to}`;
  if (r.action === "app.saved") return String(d.clientId ?? d.address ?? `App ${d.appId}, configuration ${d.configId}`);
  if (r.action === "plan.created" || r.action === "plan.updated") return `People ${d.maxMembers ?? "no limit"}, scans ${d.maxScans ?? "no limit"}, messages ${d.maxMessages ?? "no limit"}${d.isDefault ? ", default" : ""}`;
  return null;
};
export function AdminLog({ rows, when }: { rows: LogRow[]; when: (d: Date) => string }) {
  if (!rows.length) return <Empty>Nothing yet.</Empty>;
  return <div className="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td className="num small">{when(r.createdAt)}</td><td>{r.actor}</td><td>{ACTION[r.action] ?? words(r.action.replace(/\./g, " "))} <strong>{r.label}</strong>{more(r) && <div className="small soft">{more(r)}</div>}</td></tr>)}</tbody></table></div>;
}

type Plan = { id: string; name: string; maxMembers: number | null; maxScans: number | null; maxMessages: number | null; isDefault: boolean };
export function PlanForm({ plan }: { plan?: Plan }) {
  return (
    <ActionForm to={plan ? `platform/plans/${plan.id}` : "platform/plans"} method={plan ? "PUT" : "POST"} submit={plan ? "Save plan" : "Create plan"} done={plan ? "Saved." : "Created."} reset={!plan}>
      <Field label="Name"><input name="name" defaultValue={plan?.name} required maxLength={60} /></Field>
      <div className="fields">
        <Field label="People" hint="Empty means no limit."><input name="maxMembers" type="number" min={1} step={1} defaultValue={plan?.maxMembers ?? ""} /></Field>
        <Field label="Card scans a month"><input name="maxScans" type="number" min={0} step={1} defaultValue={plan?.maxScans ?? ""} /></Field>
        <Field label="WhatsApp messages a month"><input name="maxMessages" type="number" min={0} step={1} defaultValue={plan?.maxMessages ?? ""} /></Field>
      </div>
      <Check name="isDefault" on={plan?.isDefault}>Default plan. New workspaces start on it, and its limits also apply to every workspace without a plan of its own.</Check>
    </ActionForm>
  );
}
