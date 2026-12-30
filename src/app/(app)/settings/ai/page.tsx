import { Switch } from "@/components/settings-forms";
import { Card } from "@/components/ui";
import { aiConfigured, transcriptionConfigured } from "@/server/adapters/ai";
import { visionApp } from "@/server/apps";
import { env } from "@/server/env";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "AI data sharing" };
export default async function Page() {
  const c = await pageCtx();
  const azure = Boolean(await visionApp());
  const google = env().OCR_PROVIDER === "google_vision";
  const uses: [string, string, string | null][] = [
    ["Reading cards", "The photo of the card", azure ? "Microsoft Azure" : aiConfigured() ? "Anthropic" : google ? "Google" : null],
    ["Translating cards", "The text of the card", aiConfigured() ? "Anthropic" : null],
    ["Meeting summaries", "The transcript of the meeting", aiConfigured() ? "Anthropic" : null],
    ["Voice notes and recordings", "The recording", transcriptionConfigured() ? "the server's transcription service" : null],
  ];
  return (
    <SubPage title="AI data sharing" sub="Decide for the whole workspace whether outside AI services may be used.">
      <Card title="Allow outside AI services" action={<Switch label="Allow outside AI services" on={c.org.aiAllowed} to="workspace/ai" name="allowed" disabled={!c.can("ADMIN")} />}>
        <p>{c.org.aiAllowed ? "Allowed. Data goes only to the services listed below, and only when you use that function." : "Not allowed. Cards are read on this server only, and summaries, transcripts and translations are off."}</p>
        {!c.can("ADMIN") && <p className="small soft">Only administrators can change this.</p>}
      </Card>
      <Card title="What would be sent"><ul className="plain stack">{uses.map(([name, what, to]) => <li key={name}><strong>{name}</strong><div className="small soft">{to ? `${what} goes to ${to}.` : "Nothing leaves this server, because no outside service is set up."}</div></li>)}</ul></Card>
      <p className="small soft">Searching your contacts in plain words runs on this server and never uses an outside service.</p>
    </SubPage>
  );
}
