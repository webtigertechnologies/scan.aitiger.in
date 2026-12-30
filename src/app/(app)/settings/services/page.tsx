import { Badge, Card } from "@/components/ui";
import { aiConfigured, transcriptionConfigured } from "@/server/adapters/ai";
import { mapsConfigured } from "@/server/adapters/maps";
import { cardNumber, googleConfigured, mailApp, metaConfigured, microsoftConfigured, visionApp } from "@/server/apps";
import { env } from "@/server/env";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Services on this server" };
export default async function Page() {
  await pageCtx();
  const [meta, google, microsoft, mail, vision, cards] = await Promise.all([metaConfigured(), googleConfigured(), microsoftConfigured(), mailApp(), visionApp(), cardNumber()]);
  const services: [string, boolean, string, string][] = [
    ["Card reading", true, vision ? "Microsoft Azure Vision reads the text" : env().OCR_PROVIDER === "google_vision" ? "Google Vision reads the text" : "Runs on this server, no outside service", ""],
    ["Cards from WhatsApp", Boolean(cards), `Send card photos to ${cards?.displayNumber}`, "Off. Cards cannot be sent on WhatsApp yet."],
    ["AI extraction, translation and summaries", aiConfigured(), `Anthropic, ${env().AI_MODEL}`, "Off. Cards are parsed with built-in rules, and meeting summaries are typed by hand."],
    ["Voice notes and transcripts", transcriptionConfigured(), "Set up", "Off. Voice notes are stored but not turned into text."],
    ["WhatsApp sign-up through Meta", meta, "Set up", "Off. Business numbers cannot be connected yet."],
    ["Google sign-in", google, "Set up", "Off. Gmail, Sheets, Calendar and Contacts cannot be connected yet."],
    ["Microsoft sign-in", microsoft, "Set up", "Off. Outlook cannot be connected yet."],
    ["Email from the app itself", Boolean(mail), `Sends as ${mail?.from === "env" ? mail.address : mail?.fromAddress}`, "Off. Your own mailbox under Email still works."],
    ["Maps", mapsConfigured(), env().MAPS_PROVIDER, "Off. Nearby search is unavailable."],
    ["Billing", false, "", "Off. No payment provider is set up, so nobody is charged."],
  ];
  return <SubPage title="Services on this server" sub="Set up once by the server's administrator, for everyone."><Card><ul className="plain stack">{services.map(([n, on, yes, no]) => <li key={n} className="row between"><span className="grow"><strong>{n}</strong><span className="small soft" style={{ display: "block" }}>{on ? yes : no}</span></span><Badge s={on ? "ACTIVE" : "OFF"} label={on ? "On" : "Off"} /></li>)}</ul><p className="small soft">These are set by the people who run this app.</p></Card></SubPage>;
}
