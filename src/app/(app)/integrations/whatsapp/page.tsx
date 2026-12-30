import { Card, Head } from "@/components/ui";
import { ConnectWhatsApp } from "@/components/whatsapp";
import { ManualSetup } from "@/components/whatsapp-connect";
import { OwnWebhook } from "@/components/whatsapp-status";
import { NotOpen } from "@/components/settings";
import { metaApp } from "@/server/apps";
import { env } from "@/server/env";
import { pageCtx, search } from "@/server/page";

export const metadata = { title: "Connect WhatsApp" };
/** Reached with a full page load, because only this page may run Meta's script. */
export default async function Page({ searchParams }: PageProps<"/integrations/whatsapp">) {
  const [c, s, m] = [await pageCtx(), await search(searchParams), await metaApp()];
  const manual = s.way === "manual";
  return (
    <div className="narrow stack-l">
      <div className="stack-s"><a className="small back" href="/settings/whatsapp">Back to WhatsApp Business</a><Head title="Connect WhatsApp" sub="Messages go straight between this app and Meta, with no other company in between." /></div>
      {!c.can("ADMIN") ? <p className="note">Only administrators can connect WhatsApp.</p> : (
        <>
          <nav className="tabs" aria-label="Ways to connect"><a href="/integrations/whatsapp" aria-current={manual ? undefined : "page"}>Login with Facebook</a><a href="/integrations/whatsapp?way=manual" aria-current={manual ? "page" : undefined}>Manual setup</a></nav>
          {manual ? (
            <>
              <Card title="1. Enter your account"><ManualSetup /></Card>
              <Card title="2. Receive messages"><OwnWebhook orgId={c.orgId} when={c.when} /></Card>
            </>
          ) : !m ? <NotOpen what="Login with Facebook" tab="whatsapp" admin={c.user.isPlatformAdmin} /> : (
            <Card title="Which number do you want to connect?">
              <ConnectWhatsApp appId={m.appId} configId={m.configId} graphVersion={env().META_GRAPH_API_VERSION} version={m.signupVersion} />
              <ul className="small soft" style={{ margin: 0, paddingLeft: 20 }}>
                <li>Use a Facebook login that can manage your company&apos;s Meta Business portfolio. This app never sees your password.</li>
                <li>Meta asks you to let this app manage your WhatsApp Business account and send messages from it. You can disconnect at any time.</li>
                <li>Meta charges your business directly for messages. Add a payment method in WhatsApp Manager afterwards.</li>
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
