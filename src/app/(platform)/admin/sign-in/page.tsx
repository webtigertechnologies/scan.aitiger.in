import { ActionButton } from "@/components/client";
import { SenderForm, SenderTest } from "@/components/login-sender";
import { Badge, Card, Head } from "@/components/ui";
import { adminCtx } from "@/server/page";
import { codeMode, getSender, mobileOnly } from "@/server/services/login-codes";

export const metadata = { title: "Mobile sign-in" };
export default async function Page() {
  const c = await adminCtx();
  const [s, mode, only] = await Promise.all([getSender(), codeMode(), mobileOnly()]);
  const locked = only ? `${c.num(only)} ${only === 1 ? "person signs" : "people sign"} in only with a mobile number and cannot get in while this is off. ` : "";
  return (
    <>
      <Head title="Mobile sign-in" sub="Your company's WhatsApp number, which sends the sign-in codes" />
      <div className="stack-l narrow">
        {mode === "test" && <p className="note warn">This is a test copy. Nothing is sent on WhatsApp, and everyone signs in with the fixed test code. The live site ignores the test code.</p>}
        {mode === "off" && <p className="note">Mobile sign-in is off, so people see only email and password. {s ? "Finish the steps below to turn it on." : "Connect the company number to turn it on."}</p>}
        {s && (
          <Card title="Company number" action={<Badge s={s.enabled ? "ACTIVE" : "OFF"} label={s.enabled ? "On" : "Off"} />}>
            <dl className="facts"><dt>Number</dt><dd className="num">{s.displayNumber}{s.verifiedName && `, ${s.verifiedName}`}</dd><dt>Template</dt><dd>{s.templateName} ({s.templateLanguage})</dd><dt>Tested</dt><dd>{s.testedAt ? c.when(s.testedAt) : "Not yet"}</dd></dl>
            {s.lastError && <p className="note bad">The last code could not be sent, {s.lastErrorAt && c.when(s.lastErrorAt)}. Meta said: {s.lastError}</p>}
            <div className="row">
              {s.enabled ? <ActionButton className="btn danger" to="platform/login-sender/on" method="PUT" body={{ on: false }} confirm={`${locked}Turn off?`}>Turn off</ActionButton> : s.testedAt && <ActionButton className="btn primary" to="platform/login-sender/on" method="PUT" body={{ on: true }}>Turn on mobile sign-in</ActionButton>}
              <ActionButton className="btn danger" to="platform/login-sender" method="DELETE" confirm={`${locked}The stored access is erased. Remove?`}>Remove</ActionButton>
            </div>
          </Card>
        )}
        {s && <Card title={s.testedAt ? "Test again" : "Test it"}><p>{s.testedAt ? "The number works." : "Send yourself a code and enter it. After that you can turn on mobile sign-in."}</p><SenderTest /></Card>}
        <Card title={s ? "Replace the number or its access" : "Connect the company number"}>
          {s && <p className="note">New settings start turned off until you have tested them. {locked}</p>}
          <SenderForm key={s?.phoneNumberId} wabaId={s?.wabaId} />
        </Card>
        <p className="small soft">You need a number on the WhatsApp Business Platform and an approved template of the category Authentication with a copy-code button. Meta charges the company for each code. Signing in with email and password always stays possible.</p>
      </div>
    </>
  );
}
