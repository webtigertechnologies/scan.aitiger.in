import { CardNumberForm, TryCard, VisionForm } from "@/components/card-scanning";
import { AppState, CopyLine, LocalNote, SettingsTab } from "@/components/platform-settings";
import { Badge, Card } from "@/components/ui";
import { adminCtx } from "@/server/page";
import { getSenders } from "@/server/services/login-codes";
import { getApps, webhookState } from "@/server/services/platform-apps";

export const metadata = { title: "Card scanning" };
export default async function Page() {
  const c = await adminCtx();
  const [{ cards, vision }, hook, senders] = await Promise.all([getApps(), webhookState(), getSenders()]);
  const out = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer">{text}</a>;
  const savedFor = [cards?.wabaId, senders.live?.wabaId, senders.draft?.wabaId].filter((x): x is string => Boolean(x));
  return (
    <SettingsTab at="cards" sub="Customers send card photos to one WhatsApp number of yours. Each card is read and saved in the account of the person who sent it.">
      <AppState app={cards} id="cards" title="Your WhatsApp number for cards" when={c.when} problem="Meta reported a problem" used="All customers send their cards to this number. If you remove it, cards sent on WhatsApp are no longer saved.">
        <dt>Number</dt><dd className="num">{cards?.number}{cards?.name && `, ${cards.name}`}</dd><dt>Account</dt><dd className="mono">{cards?.wabaId}</dd>
        <dt>Last message</dt><dd>{hook.last ? c.when(hook.last) : "None yet"}</dd>
      </AppState>
      <Card title="1. Webhook to enter at Meta" action={<Badge s={hook.confirmed ? "ACTIVE" : "PENDING"} label={hook.confirmed ? "Confirmed by Meta" : "Not confirmed yet"} />}>
        <LocalNote />
        {["localhost", "127.0.0.1"].includes(new URL(hook.address).hostname) && <p className="note warn">Meta cannot reach a copy on your computer. Enter the live site&apos;s address at Meta, not this one.</p>}
        <p>In {out("https://developers.facebook.com/apps/", "your Meta app")}, open WhatsApp, Configuration, and enter these two:</p>
        <dl className="facts"><dt>Callback URL</dt><dd><CopyLine text={hook.address} /></dd><dt>Verify token</dt><dd><CopyLine text={hook.token} /></dd></dl>
        <p>Press Verify and save there, then subscribe to <code>messages</code>. The photos your customers send then arrive here.</p>
        {hook.confirmed && <p className="small soft">Meta checked this address {c.when(hook.confirmed)}.</p>}
        {hook.refused && (!hook.last || hook.refused > hook.last) && <p className="note bad">A message arrived {c.when(hook.refused)} but was refused, because its signature does not match the app secret saved here. If it came from Meta, enter the app secret again below.</p>}
      </Card>
      <Card title={cards ? "2. Change the number or its access" : "2. Connect the number"}>
        <CardNumberForm key={cards?.wabaId} wabaId={cards?.wabaId ?? senders.live?.wabaId} savedFor={savedFor} needSecret={!hook.ready} />
        <p className="small soft">This can be the same number that sends your sign-in codes.</p>
      </Card>
      <AppState app={vision} id="vision" title="Azure Vision" when={c.when} problem="The last card could not be read by Azure, so this server read it">
        <dt>Endpoint</dt><dd className="mono">{vision?.endpoint}</dd><dt>Version</dt><dd>{vision?.api === "3.2" ? "Read 3.2" : "Image Analysis 4.0"}</dd>
      </AppState>
      <Card title={vision ? "3. Change the Azure key" : "3. Enter your Azure Vision key"}>
        {!vision && <p className="note">Until you enter a key, this server reads the cards itself. That works, but it makes more mistakes on real photos.</p>}
        <VisionForm key={vision?.endpoint} endpoint={vision?.endpoint} />
        <p className="small soft">In the {out("https://portal.azure.com/", "Azure portal")}, create a resource of the type Computer Vision. The endpoint and the keys are on its page Keys and Endpoint. Microsoft charges for each photo.</p>
      </Card>
      <Card title="4. Try it"><p>Upload a card to see how it is read and which detail goes in which field. Nothing is saved.</p><TryCard /></Card>
    </SettingsTab>
  );
}
