import { Card, Head } from "@/components/ui";
import { ConnectWhatsApp } from "@/components/whatsapp";
import { NotOpen } from "@/components/settings";
import { metaApp } from "@/server/apps";
import { env } from "@/server/env";
import { pageCtx } from "@/server/page";

export const metadata = { title: "Connect WhatsApp" };
/** Reached with a full page load, because only this page may run Meta's script. */
export default async function Page() {
  const c = await pageCtx();
  const m = await metaApp();
  return (
    <div className="narrow stack-l">
      <Head title="Connect WhatsApp" sub="You sign in to Meta in its own window. This app never sees your Meta password." />
      {!c.can("ADMIN") ? <p className="note">Only administrators can connect WhatsApp.</p> : !m ? <NotOpen what="Connecting WhatsApp" tab="whatsapp" admin={c.user.isPlatformAdmin} /> : (
        <Card title="Before you start">
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            <li>Use a Facebook login that can manage your company&apos;s Meta Business portfolio.</li>
            <li>Have a phone number that can receive a call or SMS. A number in use on the ordinary WhatsApp app has to be removed from it first.</li>
            <li>Meta charges your business directly for messages. Add a payment method in WhatsApp Manager afterwards.</li>
          </ul>
          <p>Meta will ask you to let this app manage your WhatsApp Business account and send messages from it. You can disconnect at any time.</p>
          <ConnectWhatsApp appId={m.appId} configId={m.configId} graphVersion={env().META_GRAPH_API_VERSION} version={m.signupVersion} />
        </Card>
      )}
    </div>
  );
}
