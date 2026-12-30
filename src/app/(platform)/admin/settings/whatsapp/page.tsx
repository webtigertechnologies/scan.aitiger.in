import { MetaAppForm } from "@/components/platform-apps";
import { AppState, CopyLine, LocalNote, SettingsTab } from "@/components/platform-settings";
import { Card } from "@/components/ui";
import { env } from "@/server/env";
import { adminCtx } from "@/server/page";
import { getApps } from "@/server/services/platform-apps";

export const metadata = { title: "WhatsApp Business app" };
export default async function Page() {
  const c = await adminCtx();
  const { meta: m } = await getApps();
  const e = env();
  return (
    <SettingsTab at="whatsapp" sub="Your own Meta app. Customers press Login with Facebook and connect their WhatsApp number.">
      <AppState app={m} id="meta" title="Your Meta app" when={c.when} used={m?.used ? `${c.num(m.used)} ${m.used === 1 ? "customer has" : "customers have"} connected WhatsApp through this app. If you change to another app ID or remove it, their messages stop until they connect again.` : undefined}>
        <dt>App ID</dt><dd className="mono">{m?.appId}</dd><dt>Configuration</dt><dd className="mono">{m?.configId} ({m?.signupVersion})</dd>
      </AppState>
      <Card title={m ? "Change it" : "Enter your Meta app"}>
        <MetaAppForm key={`${m?.appId}${m?.configId}${m?.signupVersion}`} appId={m?.appId} configId={m?.configId} version={m?.signupVersion} />
        <p className="small soft">The app ID and secret are checked with Meta. The configuration ID can only be checked by connecting a number.</p>
      </Card>
      <Card title="What to enter at Meta">
        <LocalNote />
        <ol className="steps">
          <li>Open <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">your Meta app</a>. It needs the products WhatsApp and Facebook Login for Business. The app ID and secret are under App settings, Basic.</li>
          <li>Under Facebook Login for Business, Configurations, make one from the WhatsApp Embedded Signup template. Its ID is the configuration ID.</li>
          <li>Under Facebook Login for Business, Settings, turn on login with the JavaScript SDK. Add this as an allowed domain and as a valid OAuth redirect address:<CopyLine text={`${e.APP_URL}/`} /></li>
          <li>Under WhatsApp, Configuration, enter this callback address:<CopyLine text={e.META_WEBHOOK_CALLBACK_URL ?? `${e.APP_URL}/api/v1/webhooks/meta`} />{m ? <>and this verify token:<CopyLine text={m.verifyToken} /></> : <p className="small soft">The verify token appears here after you save the form above.</p>}</li>
          <li>There, subscribe to <code>messages</code>, <code>message_template_status_update</code>, <code>message_template_quality_update</code>, <code>template_category_update</code>, <code>phone_number_quality_update</code>, <code>account_update</code> and <code>smb_message_echoes</code>. The last one shows replies that a customer writes in the WhatsApp Business app on their phone.</li>
          <li>Until Meta has given your app Advanced Access for <code>whatsapp_business_management</code> and <code>whatsapp_business_messaging</code>, only people with a role in your Meta app can connect.</li>
        </ol>
      </Card>
    </SettingsTab>
  );
}
