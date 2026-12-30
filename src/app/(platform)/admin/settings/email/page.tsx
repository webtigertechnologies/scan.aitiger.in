import Link from "next/link";
import { ActionForm } from "@/components/client";
import { MailAppForm } from "@/components/platform-apps";
import { AppState, SettingsTab } from "@/components/platform-settings";
import { Card, Field } from "@/components/ui";
import { adminPath, env } from "@/server/env";
import { adminCtx } from "@/server/page";
import { getApps } from "@/server/services/platform-apps";

export const metadata = { title: "Company email" };
export default async function Page() {
  const c = await adminCtx();
  const { mail: m } = await getApps();
  return (
    <SettingsTab at="email" sub="Your own address. Invoices, payment messages and notices to customers are sent from it.">
      <AppState app={m} id="mail" title="In use" when={c.when}>
        <dt>Sends as</dt><dd>{m?.address}</dd>{m?.box && <><dt>Mail server</dt><dd>{m.box.host}, port {m.box.port}</dd></>}
      </AppState>
      {m && <Card title="Send a test"><ActionForm to="platform/apps/mail/test" submit="Send test" busy="Sending…" done="Sent. Look in that inbox, and in spam."><Field label="To"><input name="to" type="email" required /></Field></ActionForm></Card>}
      <Card title={m ? "Change it" : "Enter your email (SMTP)"}><MailAppForm key={m?.row?.updatedAt.toISOString()} box={m?.box ?? null} name={env().APP_NAME} /></Card>
      <Card title="What is sent from this address">
        <ul className="steps">
          <li>Invoices, payment messages and other emails you send from a customer&apos;s page under <Link href={adminPath("/workspaces")}>Workspaces</Link>.</li>
          <li>Reminders and support answers, for people who chose email.</li>
        </ul>
        <p className="small soft">The app has no payment provider yet, so it does not make invoices or send them by itself. Emails that customers write to their own contacts never use this address.</p>
      </Card>
    </SettingsTab>
  );
}
