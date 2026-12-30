import { ActionForm } from "@/components/client";
import { MyMobile } from "@/components/mobile";
import { Card, Check, Field } from "@/components/ui";
import { db } from "@/server/db";
import { loginName } from "@/lib/mobile";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { recentlySignedIn } from "@/server/services/accounts";
import { codeMode } from "@/server/services/login-codes";
import { adminPath, onLocalhost } from "@/server/env";

export const metadata = { title: "My account" };
const LOCALES = { "en-IN": "English (India)", "en-GB": "English (UK)", "en-US": "English (US)", "hi-IN": "Hindi", "de-DE": "German", "fr-FR": "French" };
export default async function Page() {
  const c = await pageCtx();
  const user = await db.user.findUniqueOrThrow({ where: { id: c.userId } });
  const [mode, fresh] = [await codeMode(), await recentlySignedIn(c)];
  return (
    <SubPage title="My account" sub={`Signed in as ${loginName(user)}`}>
      <Card>
        <ActionForm to="me" method="PATCH" done="Saved.">
          <div className="fields"><Field label="Name"><input name="name" defaultValue={user.name} required /></Field><Field label="Time zone"><input name="timezone" list="zones" defaultValue={user.timezone} required /></Field><Field label="Date format"><select name="locale" defaultValue={user.locale}>{Object.entries(LOCALES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
          <datalist id="zones">{Intl.supportedValuesOf("timeZone").map((z) => <option key={z} value={z} />)}</datalist>
          <h2>Tell me about reminders</h2>
          <Check name="notifyInApp" on={user.notifyInApp}>In the app</Check>
          <Check name="notifyWhatsApp" on={user.notifyWhatsApp}>On WhatsApp, once my number is linked</Check>
          {user.email && <Check name="notifyEmail" on={user.notifyEmail}>By email</Check>}
        </ActionForm>
      </Card>
      <Card title="Mobile number for signing in">{user.isPlatformAdmin && (user.passwordHash?.startsWith("scrypt.") || !onLocalhost()) ? <p>You are an administrator, so you sign in with your email and password on the <a href={adminPath("/login")}>administrators&apos; page</a>, not with a mobile number.</p> : mode === "off" ? <p className="note warn">Codes cannot be sent yet, because no company WhatsApp number is connected.{user.isPlatformAdmin && <> <a href={adminPath("/settings/sign-in")}>Connect it</a></>}</p> : <MyMobile current={user.phone} fresh={fresh} />}</Card>
      <Card title="Another workspace"><p className="small soft">For a second company or team. You can switch between them at the top of the page.</p><ActionForm to="workspaces" submit="Create workspace" next="/"><Field label="Name"><input name="name" required maxLength={100} /></Field></ActionForm></Card>
    </SubPage>
  );
}
