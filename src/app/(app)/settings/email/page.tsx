import { ActionButton } from "@/components/client";
import { AutoEmailForm, MailboxForm, SignInButton } from "@/components/settings-forms";
import { Badge, Card } from "@/components/ui";
import { db } from "@/server/db";
import { env, microsoftConfigured } from "@/server/env";
import { pageCtx, search } from "@/server/page";
import { cardLink } from "@/server/services/prefs";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Email" };
export default async function Page({ searchParams }: PageProps<"/settings/email">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const [box, link] = await Promise.all([db.mailbox.findFirst({ where: { organisationId: c.orgId, userId: c.userId } }), cardLink(c.orgId, c.userId)]);
  if (!c.can("MEMBER")) return <SubPage title="Email"><p className="note">Your role can view contacts but not write to them.</p></SubPage>;
  return (
    <SubPage title="Email" sub="Write to contacts from your own address, and let an email follow every scan.">
      {s.error && <p className="note bad" role="alert">{s.error.slice(0, 300)}</p>}
      {s.connected && <p className="note good" role="status">Your mailbox is connected.</p>}
      {box ? (
        <Card title={box.address} action={<Badge s={box.status} />}>
          {box.statusReason && <p className="note warn">{box.statusReason}</p>}
          <p className="small soft">{box.kind === "microsoft" ? "Connected through Microsoft" : `Sends through ${box.host}`}. People see the name {box.fromName}.</p>
          <div className="row">{box.status === "CONNECTED" && <ActionButton className="btn" to="mailbox/test" done={`Sent to ${box.address}.`}>Send me a test</ActionButton>}<ActionButton className="btn danger" to="mailbox" method="DELETE" confirm="Disconnect and erase the stored access?">Disconnect</ActionButton></div>
        </Card>
      ) : null}
      {box?.status === "CONNECTED" ? (
        <Card title="Email after a scan">
          {!link && <p className="note warn">Your digital card is not published, so the link to it stays empty. <a href="/profile">Publish it</a></p>}
          <AutoEmailForm key={box.updatedAt.toISOString()} on={box.autoOn} subject={box.autoSubject} body={box.autoBody} sender={c.user.name} link={link ?? ""} />
        </Card>
      ) : (
        <>
          <Card title="Gmail, or an address on your own domain"><MailboxForm address={box?.kind === "smtp" ? box.address : (c.user.email ?? "")} name={box?.fromName ?? c.user.name} /></Card>
          <Card title="Outlook and Microsoft 365">
            {microsoftConfigured() ? <><p>You sign in at Microsoft. {env().APP_NAME} may then send as you, and cannot read your mail.</p><div><SignInButton to="mailbox/microsoft/connect">Sign in with Microsoft</SignInButton></div></> : <p className="note warn">This server has no Microsoft sign-in set up yet, so Outlook cannot be connected.{c.can("ADMIN") && <> It needs <span className="mono">MICROSOFT_CLIENT_ID</span> and <span className="mono">MICROSOFT_CLIENT_SECRET</span>. The steps are in docs/INTEGRATIONS.md.</>}</p>}
          </Card>
        </>
      )}
    </SubPage>
  );
}
