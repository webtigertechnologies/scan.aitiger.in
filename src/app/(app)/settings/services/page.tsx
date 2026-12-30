import { Badge, Card } from "@/components/ui";
import { aiConfigured, transcriptionConfigured } from "@/server/adapters/ai";
import { emailConfigured } from "@/server/adapters/email";
import { mapsConfigured } from "@/server/adapters/maps";
import { env, googleConfigured, metaConfigured, microsoftConfigured } from "@/server/env";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Services on this server" };
export default async function Page() {
  await pageCtx();
  const services: [string, boolean, string, string][] = [
    ["Card reading", true, env().OCR_PROVIDER === "google_vision" ? "Google Vision reads the text" : "Runs on this server, no outside service", ""],
    ["AI extraction, translation and summaries", aiConfigured(), `Anthropic, ${env().AI_MODEL}`, "Off. Cards are parsed with built-in rules, and meeting summaries are typed by hand."],
    ["Voice notes and transcripts", transcriptionConfigured(), "Set up", "Off. Voice notes are stored but not turned into text."],
    ["WhatsApp sign-up through Meta", metaConfigured(), "Set up", "Off. Business numbers cannot be connected yet."],
    ["Google sign-in", googleConfigured(), "Set up", "Off. Sheets, Calendar and Contacts cannot be connected yet."],
    ["Microsoft sign-in", microsoftConfigured(), "Set up", "Off. Outlook cannot be connected yet."],
    ["Email from the app itself", emailConfigured(), `Sends as ${env().EMAIL_FROM}`, "Off. Invitations are shared as links, and password resets cannot be emailed. Your own mailbox under Email still works."],
    ["Maps", mapsConfigured(), env().MAPS_PROVIDER, "Off. Nearby search is unavailable."],
    ["Billing", false, "", "Off. No payment provider is set up, so nobody is charged."],
  ];
  return <SubPage title="Services on this server" sub="Set up once by the server's administrator, for everyone."><Card><ul className="plain stack">{services.map(([n, on, yes, no]) => <li key={n} className="row between"><span className="grow"><strong>{n}</strong><span className="small soft" style={{ display: "block" }}>{on ? yes : no}</span></span><Badge s={on ? "ACTIVE" : "OFF"} label={on ? "On" : "Off"} /></li>)}</ul><p className="small soft">These come from the server&apos;s settings file. The file format is described in .env.example.</p></Card></SubPage>;
}
