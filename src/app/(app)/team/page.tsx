import { ActionButton } from "@/components/client";
import { InviteForm, RoleSelect } from "@/components/admin";
import { Badge, Card, Head, words } from "@/components/ui";
import { db } from "@/server/db";
import { loginName, prettyMobile } from "@/lib/mobile";
import { pageCtx } from "@/server/page";

export const metadata = { title: "Team" };
const ROLES = [["OWNER", "Everything, including deleting the workspace."], ["ADMIN", "Connections, team, settings, exports and background jobs."], ["MANAGER", "Assign work, create templates and automations, archive in bulk."], ["MEMBER", "Scan cards, edit contacts, manage follow-ups and reply in the inbox."], ["VIEWER", "Read only."]] as const;
export default async function Page() {
  const c = await pageCtx();
  const admin = c.can("ADMIN");
  const [members, invites] = await Promise.all([
    db.membership.findMany({ where: { organisationId: c.orgId }, include: { user: { select: { name: true, email: true, phone: true, deletedAt: true } } }, orderBy: [{ status: "asc" }, { createdAt: "asc" }] }),
    admin ? db.invitation.findMany({ where: { organisationId: c.orgId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } }) : [],
  ]);
  const roles = ROLES.map((r) => r[0] as string).filter((r) => c.role === "OWNER" || (r !== "OWNER" && r !== "ADMIN"));
  return (
    <>
      <Head title="Team" sub={c.org.name} />
      <div className="card flush scroll"><table className="cards">
        <thead><tr><th>Name</th><th>Signs in with</th><th>Role</th><th>Access</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{members.map((m) => {
          const me = m.userId === c.userId;
          const mayEdit = admin && !me && (c.role === "OWNER" || (m.role !== "OWNER" && m.role !== "ADMIN"));
          return <tr key={m.id}><td className="strong">{m.user.name}{me && <span className="soft"> (you)</span>}</td><td>{m.user.deletedAt ? "" : m.user.phone ? prettyMobile(m.user.phone) : loginName(m.user)}</td><td>{mayEdit && m.status === "ACTIVE" ? <RoleSelect id={m.id} role={m.role} roles={roles} /> : words(m.role)}</td><td><Badge s={m.status === "ACTIVE" ? "ACTIVE" : "OFF"} label={m.status === "ACTIVE" ? "Active" : "Turned off"} /></td><td>{mayEdit && (m.status === "ACTIVE" ? <ActionButton className="btn sm danger" to={`team/${m.id}`} method="PATCH" body={{ status: "DEACTIVATED" }} confirm="They are signed out of this workspace at once. Continue?">Turn off access</ActionButton> : <ActionButton to={`team/${m.id}`} method="PATCH" body={{ status: "ACTIVE" }}>Turn on access</ActionButton>)}</td></tr>;
        })}</tbody>
      </table></div>
      <div className="half">
        {admin && <Card title="Invite a teammate"><InviteForm roles={roles.filter((r) => r !== "OWNER")} />{invites.length > 0 && <><h3>Waiting for an answer</h3><ul className="plain stack">{invites.map((i) => <li key={i.id} className="row between"><span>{loginName(i)}<span className="small soft">, {words(i.role).toLowerCase()}, until {c.day(i.expiresAt)}</span></span><ActionButton to={`team/invitations/${i.id}`} method="DELETE" confirm="Cancel this invitation?">Cancel</ActionButton></li>)}</ul></>}</Card>}
        <Card title="What each role can do"><dl className="facts">{ROLES.map(([r, d]) => <div key={r} style={{ display: "contents" }}><dt>{words(r)}</dt><dd>{d}</dd></div>)}</dl></Card>
      </div>
    </>
  );
}
