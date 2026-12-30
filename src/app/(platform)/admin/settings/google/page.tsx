import { OauthAppForm } from "@/components/platform-apps";
import { AppState, CopyLine, LocalNote, SettingsTab } from "@/components/platform-settings";
import { Card } from "@/components/ui";
import { GMAIL_SCOPE, PROVIDERS, redirectUri } from "@/server/adapters/google";
import { adminCtx } from "@/server/page";
import { getApps } from "@/server/services/platform-apps";

export const metadata = { title: "Google" };
export default async function Page() {
  const c = await adminCtx();
  const { google: g } = await getApps();
  const out = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer">{text}</a>;
  return (
    <SettingsTab at="google" sub="One Google app for Gmail, Sheets, Calendar and Contacts. Customers press a button and sign in at Google.">
      <AppState app={g} id="google" title="Your Google app" when={c.when} used={g?.used ? `${c.num(g.used)} ${g.used === 1 ? "connection uses" : "connections use"} this app. If you change to another client ID or remove it, those customers have to connect again. A new secret for the same client ID changes nothing for them.` : undefined}>
        <dt>Client ID</dt><dd className="mono">{g?.clientId}</dd>
      </AppState>
      <Card title={g ? "Change it" : "Enter your Google app"}><OauthAppForm key={g?.clientId} app="google" clientId={g?.clientId} /></Card>
      <Card title="How to make the app at Google">
        <LocalNote />
        <ol className="steps">
          <li>Open {out("https://console.cloud.google.com/apis/library", "Google Cloud")}, create a project, and turn on the Gmail API, Google Sheets API, Google Calendar API and People API.</li>
          <li>Open {out("https://console.cloud.google.com/auth/overview", "Google Auth Platform")}. Enter your app&apos;s name and support email, choose External, and add these permissions under Data access:<ul className="plain stack-s" style={{ marginTop: 6 }}>{[GMAIL_SCOPE, ...Object.values(PROVIDERS).map((p) => p.scope)].map((s) => <li key={s}><code>{s}</code></li>)}</ul></li>
          <li>Under Clients, create a client of the type Web application. Add this authorised redirect address:<CopyLine text={redirectUri()} /></li>
          <li>Copy the client ID and the client secret into the form above.</li>
          <li>While the app is in testing at Google, only the test users you list there can connect, and their access ends after 7 days. For all customers, publish the app and send it to Google for verification.</li>
        </ol>
      </Card>
    </SettingsTab>
  );
}
