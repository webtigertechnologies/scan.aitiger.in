import { ActionButton } from "@/components/client";
import { AutoEmailForm, MailboxForm, SignInButton } from "@/components/settings-forms";
import { Badge, Card } from "@/components/ui";
import { db } from "@/server/db";
import { googleConfigured, microsoftConfigured } from "@/server/apps";
import { env } from "@/server/env";
import { pageCtx, search } from "@/server/page";
import { cardLink } from "@/server/services/prefs";
import { GoogleMark, MicrosoftMark } from "@/components/brand";
import { NotOpen, SubPage } from "@/components/settings";

export const metadata = { title: "Email" };
export default async function Page({ searchParams }: PageProps<"/settings/email">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const [google, microsoft, box, link] = await Promise.all([googleConfigured(), microsoftConfigured(), db.mailbox.findFirst({ where: { organisationId: c.orgId, userId: c.userId } }), cardLink(c.orgId, c.userId)]);
  if (!c.can("MEMBER")) return <SubPage title="Email"><p className="note">Your role can view contacts but not write to them.</p></SubPage>;
  return (
    <SubPage title="Email" sub="Write to contacts from your own address, and let an email follow every scan.">
      {s.error && <p className="note bad" role="alert">{s.error.slice(0, 300)}</p>}
      {s.connected && <p className="note good" role="status">Your mailbox is connected.</p>}
      {box ? (
        <Card title={box.address} action={<Badge s={box.status} />}>
          {box.statusReason && <p className="note warn">{box.statusReason}</p>}
          <p className="small soft">{box.kind === "microsoft" ? "Connected through Microsoft" : box.kind === "google" ? "Connected through Google" : `Sends through ${box.host}`}. People see the name {box.fromName}.</p>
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
          <Card title="Gmail">
            {google ? <><p>You sign in at Google. {env().APP_NAME} may then send as you, and cannot read your mail.</p><div><SignInButton to="mailbox/google/connect"><GoogleMark />Continue with Google</SignInButton></div></> : <NotOpen what="Connecting Gmail" tab="google" admin={c.user.isPlatformAdmin} />}
          </Card>
          <Card title="Outlook and Microsoft 365">
            {microsoft ? <><p>You sign in at Microsoft. {env().APP_NAME} may then send as you, and cannot read your mail.</p><div><SignInButton to="mailbox/microsoft/connect"><MicrosoftMark />Continue with Microsoft</SignInButton></div></> : <NotOpen what="Connecting Outlook" tab="microsoft" admin={c.user.isPlatformAdmin} />}
          </Card>
          <Card title="An address on your own domain"><details open={box?.kind === "smtp"}><summary>Hostinger, Zoho, GoDaddy or another mail server</summary><div style={{ marginTop: 14 }}><MailboxForm address={box?.kind === "smtp" ? box.address : (c.user.email ?? "")} name={box?.fromName ?? c.user.name} /></div></details></Card>
        </>
      )}
    </SubPage>
  );
}
