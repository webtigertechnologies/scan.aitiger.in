import Link from "next/link";
import { WhatsApp } from "@/components/whatsapp-status";
import { Card } from "@/components/ui";
import { pageCtx, search } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "WhatsApp Business" };
export default async function Page({ searchParams }: PageProps<"/settings/whatsapp">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const more: [string, string, string][] = [["/templates", "Message templates", "Write templates, send them to Meta for approval and test them on your own phone."], ["/templates?tab=automations", "Automatic messages", "Send an approved template after a card is saved, to people who agreed."], ["/inbox", "Team inbox", "Everyone answers customers from one number, with owners and labels."], ["/templates?tab=optouts", "Opt-outs", "People who asked you to stop. They are never messaged."]];
  return (
    <SubPage wide title="WhatsApp Business" sub="Your own business number, connected straight to Meta.">
      {s.whatsapp && <p className={`note ${s.whatsapp === "CONNECTED" ? "good" : "warn"}`} role="status">{s.whatsapp === "CONNECTED" ? "WhatsApp is connected." : "Meta accepted the connection, but one step still needs attention. See below."}</p>}
      <WhatsApp c={c} />
      <Card title="What you can do with it"><ul className="plain stack">{more.map(([href, name, detail]) => <li key={href}><Link className="strong" href={href}>{name}</Link><div className="small soft">{detail}</div></li>)}</ul><p className="small soft">Messages to many people at once, timed message series and chat flows are not part of this app yet.</p></Card>
    </SubPage>
  );
}
