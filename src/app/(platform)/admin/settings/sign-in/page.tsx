import type { ReactNode } from "react";
import { ActionButton } from "@/components/client";
import { SenderForm, SenderTest } from "@/components/login-sender";
import { SettingsTab } from "@/components/platform-settings";
import { Badge, Card } from "@/components/ui";
import { cardNumber } from "@/server/apps";
import { onLocalhost, testLoginCode } from "@/server/env";
import { adminCtx } from "@/server/page";
import { codeMode, getSenders } from "@/server/services/login-codes";

export const metadata = { title: "Sign-in codes" };
type Sender = NonNullable<Awaited<ReturnType<typeof getSenders>>["live"]>;
const Facts = ({ s, children }: { s: Sender; children?: ReactNode }) => <dl className="facts"><dt>Number</dt><dd className="num">{s.displayNumber}{s.verifiedName && `, ${s.verifiedName}`}</dd><dt>Template</dt><dd>{s.templateName} ({s.templateLanguage})</dd>{s.supportContact && <><dt>Customer care</dt><dd>{s.supportContact}</dd></>}{children}</dl>;

export default async function Page() {
  const c = await adminCtx();
  const [{ live, draft }, mode, card] = await Promise.all([getSenders(), codeMode(), cardNumber()]);
  const savedFor = [draft?.wabaId, live?.wabaId, card?.wabaId].filter((x): x is string => Boolean(x));
  return (
    <SettingsTab at="sign-in" sub="Your company's WhatsApp number, which sends the codes (OTP) people sign in with">
        {mode === "test" && <p className="note warn">{onLocalhost() ? "This is a test copy. Nothing is sent on WhatsApp, and everyone signs in with the fixed test code." : "Test period: nothing is sent on WhatsApp, and everyone signs in with the fixed test code. Anyone who knows it can open any customer's account, so do not let real customers in yet. The test code stops as soon as you start a company number here."}</p>}
        {mode === "off" && <p className="note bad">Nobody can sign in yet, because codes cannot be sent. Stay signed in until you have connected the company number here.</p>}
        {live && (
          <Card title="In use" action={<Badge s="ACTIVE" label="Sending codes" />}>
            <Facts s={live}><dt>Tested</dt><dd>{live.testedAt && c.when(live.testedAt)}</dd></Facts>
            {live.lastError && <p className="note bad">The last code could not be sent, {live.lastErrorAt && c.when(live.lastErrorAt)}. Meta said: {live.lastError}</p>}
            {mode === "whatsapp" && <LocalRemove />}
          </Card>
        )}
        {draft && (
          <Card title={live ? "New number, not in use yet" : "Company number, not in use yet"}>
            <Facts s={draft} />
            {draft.lastError && !draft.testedAt && <p className="note bad">The last test code could not be sent. Meta said: {draft.lastError}</p>}
            {draft.testedAt ? <p className="note good">The test code arrived. The number is ready.</p> : <><p>Send yourself a code and enter it. After that you can start using the number.</p><SenderTest /></>}
            <div className="row">
              {draft.testedAt && <ActionButton className="btn primary" to="platform/login-sender/start">Start sending codes from it</ActionButton>}
              <ActionButton className="btn danger" to="platform/login-sender/draft" method="DELETE" confirm="Erase these settings?">Discard</ActionButton>
            </div>
          </Card>
        )}
        <Card title={live ? "Replace the number or its access" : draft ? "Enter other settings" : "Connect the company number"}>
          {live && <p className="note">The number in use goes on sending codes until the new one has passed its test and you start it.</p>}
          <SenderForm key={`${draft?.phoneNumberId}${draft?.testedAt}`} wabaId={savedFor[0]} savedFor={savedFor} contact={(draft ?? live)?.supportContact} />
        </Card>
        <p className="small soft">You need a number on the WhatsApp Business Platform and an approved template of the category Authentication with a copy-code button. Meta charges the company for each code.</p>
    </SettingsTab>
  );
}

/** Codes are the only way in, so only a test copy, which has its own code, may let go of the number. */
function LocalRemove() {
  if (!testLoginCode()) return null;
  return <div><ActionButton className="btn danger" to="platform/login-sender/company" method="DELETE" confirm="Erase it and go back to the test code?">Remove</ActionButton></div>;
}
