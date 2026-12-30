import { OauthAppForm } from "@/components/platform-apps";
import { AppState, CopyLine, LocalNote, SettingsTab } from "@/components/platform-settings";
import { Card } from "@/components/ui";
import { microsoftRedirect } from "@/server/adapters/email/mailbox";
import { adminCtx } from "@/server/page";
import { getApps } from "@/server/services/platform-apps";

export const metadata = { title: "Microsoft" };
export default async function Page() {
  const c = await adminCtx();
  const { microsoft: m } = await getApps();
  return (
    <SettingsTab at="microsoft" sub="One Microsoft app for Outlook and Microsoft 365. Customers press a button and sign in at Microsoft.">
      <AppState app={m} id="microsoft" title="Your Microsoft app" when={c.when} used={m?.used ? `${c.num(m.used)} ${m.used === 1 ? "mailbox uses" : "mailboxes use"} this app. If you change to another client ID or remove it, those people have to connect again.` : undefined}>
        <dt>Client ID</dt><dd className="mono">{m?.clientId}</dd>
      </AppState>
      <Card title={m ? "Change it" : "Enter your Microsoft app"}><OauthAppForm key={m?.clientId} app="microsoft" clientId={m?.clientId} /></Card>
      <Card title="How to make the app at Microsoft">
        <LocalNote />
        <ol className="steps">
          <li>Open <a href="https://entra.microsoft.com/" target="_blank" rel="noreferrer">Microsoft Entra</a>, then App registrations, and choose New registration.</li>
          <li>For supported accounts, choose accounts in any organisation and personal Microsoft accounts.</li>
          <li>Add a redirect address of the type Web:<CopyLine text={microsoftRedirect()} /></li>
          <li>Under API permissions, add these delegated permissions of Microsoft Graph: <code>User.Read</code>, <code>Mail.Send</code> and <code>offline_access</code>.</li>
          <li>Under Certificates and secrets, create a client secret. Copy its Value into the form above, with the Application (client) ID from the overview page.</li>
          <li>The secret expires on the date you choose there. Note it, and enter a new one here before then.</li>
        </ol>
      </Card>
    </SettingsTab>
  );
}
