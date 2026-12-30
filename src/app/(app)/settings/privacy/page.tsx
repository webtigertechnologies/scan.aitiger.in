import { ActionButton, ActionForm } from "@/components/client";
import { Badge, Card, Field, Pager, words } from "@/components/ui";
import { db } from "@/server/db";
import { pageCtx, pageNo, search } from "@/server/page";
import { SubPage } from "@/components/settings";
import { nameMap, recentlySignedIn } from "@/server/services/accounts";

export const metadata = { title: "Privacy and security" };
export default async function Page({ searchParams }: PageProps<"/settings/privacy">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const o = { organisationId: c.orgId };
  const admin = c.can("ADMIN");
  const page = pageNo(s);
  const { passwordHash } = await db.user.findUniqueOrThrow({ where: { id: c.userId }, select: { passwordHash: true } });
  const fresh = await recentlySignedIn(c);
  const [org, sessions, exports, logs, logTotal, names] = await Promise.all([
    db.organisation.findUniqueOrThrow({ where: { id: c.orgId } }),
    db.session.findMany({ where: { userId: c.userId, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" } }),
    admin ? db.exportJob.findMany({ where: o, orderBy: { createdAt: "desc" }, take: 5 }) : [],
    admin ? db.auditLog.findMany({ where: o, orderBy: { createdAt: "desc" }, skip: (page - 1) * 25, take: 25 }) : [],
    admin ? db.auditLog.count({ where: o }) : 0,
    nameMap(c.orgId),
  ]);
  return (
    <SubPage wide title="Privacy and security">
      <div className="half two">
        <Card title="Password">{!passwordHash ? <p>You sign in with a code sent to your mobile number, so there is no password. You can change the number under <a href="/settings/account">My account</a>.</p> : <ActionForm to="me/password" submit="Change password" done="Changed. Other devices were signed out." reset><Field label="Current password"><input name="current" type="password" autoComplete="current-password" required /></Field><Field label="New password" hint="At least 10 characters."><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field></ActionForm>}</Card>
        <Card title="Devices">
          <p>Signed in on {sessions.length} {sessions.length === 1 ? "device" : "devices"}.</p>
          <ul className="plain small stack-s">{sessions.slice(0, 5).map((x) => <li key={x.id}>{/Mobile|Android|iPhone/.test(x.userAgent ?? "") ? "Phone" : "Computer"}, last used {c.when(x.lastSeenAt)}{x.id === c.sessionId && " (this one)"}</li>)}</ul>
          {sessions.length > 1 && <ActionButton to="me/signout-others" confirm="Sign out everywhere else?">Sign out other devices</ActionButton>}
        </Card>
        <Card title="Who can see what">
          <ul style={{ margin: 0, paddingLeft: 20 }}><li>Contacts, notes and messages are visible to your workspace only.</li><li>The people who run the server see names, counts and status in their panel, not your contacts or messages.</li><li>Passwords for connected services are stored encrypted and are never shown again.</li><li>Your digital card is public only while it is published.</li></ul>
          <p className="small soft"><a href="/settings/ai">AI data sharing</a> has its own page.</p>
        </Card>
        {admin && <Card title="How long data is kept"><ActionForm to="workspace" method="PATCH" done="Saved."><Field label="Delete messages after (days)" hint="Leave empty to keep them."><input name="messageRetentionDays" type="number" min={7} max={3650} defaultValue={org.messageRetentionDays ?? ""} /></Field><Field label="Delete card photos and received files after (days)" hint="Leave empty to keep them."><input name="mediaRetentionDays" type="number" min={7} max={3650} defaultValue={org.mediaRetentionDays ?? ""} /></Field></ActionForm></Card>}
        {admin && (
          <Card title="Export everything">
            <p>Prepares one file with contacts, notes, follow-ups and messages. The link works for 7 days.</p>
            <ActionButton className="btn" to="workspace/export" done="Preparing. You will get an alert when it is ready.">Prepare export</ActionButton>
            {exports.length > 0 && <ul className="plain small stack-s">{exports.map((e) => <li key={e.id} className="row"><Badge s={e.status} /> {c.when(e.createdAt)} {e.status === "READY" && e.attachmentId && <a href={`/api/v1/attachments/${e.attachmentId}`}>Download</a>} {e.error}</li>)}</ul>}
          </Card>
        )}
        <Card title="Delete my account">
          <p>This removes your name, email, mobile number, sign-in, digital card and connected mailbox. Contacts and notes stay with the workspace.</p>
          {passwordHash ? <ActionForm to="me/delete" submit="Delete my account" danger next="/signin"><Field label="Your password"><input name="password" type="password" autoComplete="current-password" required /></Field></ActionForm> : fresh ? <ActionButton className="btn danger" to="me/delete" next="/signin" confirm="Delete your account for good?">Delete my account</ActionButton> : <p className="note">To protect your account, sign out, sign in again and come back here within ten minutes.</p>}
        </Card>
        {c.role === "OWNER" && (
          <Card title="Delete this workspace">
            {org.deletionRequestedAt ? <><p className="note bad">Requested {c.when(org.deletionRequestedAt)}. Everything is erased 7 days later.</p><ActionButton className="btn" to="workspace/delete/cancel">Cancel deletion</ActionButton></> : <><p>Everything in {org.name} is erased after 7 days. You can cancel until then.</p><ActionForm to="workspace/delete" submit="Request deletion" danger><Field label={`Type ${org.name} to confirm`}><input name="confirm" required autoComplete="off" /></Field></ActionForm></>}
          </Card>
        )}
      </div>
      {admin && <Card flush title="Security log"><div className="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>{logs.map((l) => <tr key={l.id}><td className="num small">{c.when(l.createdAt)}</td><td>{l.actorId ? (names.get(l.actorId) ?? "Someone") : "System"}</td><td>{words(l.action.replace(/\./g, " "))}</td></tr>)}</tbody></table></div><div style={{ padding: 12 }}><Pager page={page} pages={Math.ceil(logTotal / 25)} total={logTotal} search={s} /></div></Card>}
    </SubPage>
  );
}
