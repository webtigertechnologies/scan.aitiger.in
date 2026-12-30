import { ActionButton, ActionForm } from "@/components/client";
import { Card, Check, Field } from "@/components/ui";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { db } from "@/server/db";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Workspace" };
export default async function Page() {
  const c = await pageCtx();
  if (!c.can("ADMIN")) return <SubPage title="Workspace"><p className="note">Only administrators can change the workspace.</p></SubPage>;
  const org = await db.organisation.findUniqueOrThrow({ where: { id: c.orgId } });
  return (
    <SubPage title="Workspace" sub="These apply to everyone in it.">
      <Card>
        <ActionForm to="workspace" method="PATCH" done="Saved.">
          <div className="fields">
            <Field label="Name"><input name="name" defaultValue={org.name} required /></Field>
            <Field label="Time zone"><input name="timezone" list="zones" defaultValue={org.timezone} required /></Field>
            <Field label="Country for phone numbers" hint="Two letters, such as IN. Used when a number has no country code."><input name="defaultCountry" defaultValue={org.defaultCountry} pattern="[A-Z]{2}" maxLength={2} required /></Field>
            <Field label="Email for invoices and notices" hint="Optional. The people who run this app write to it about your plan and payments."><input name="billingEmail" type="email" defaultValue={org.billingEmail ?? ""} /></Field>
          </div>
          <datalist id="zones">{Intl.supportedValuesOf("timeZone").map((z) => <option key={z} value={z} />)}</datalist>
          <Check name="bulkScanEnabled" on={org.bulkScanEnabled}>Allow uploading several cards at once</Check>
          <Check name="mapConsent" on={Boolean(org.mapConsentAt)}>Allow looking up contacts&apos; cities with the server&apos;s map service. Only city, state and country are sent.</Check>
        </ActionForm>
      </Card>
      <Card title="Optional modules"><ul className="plain stack">{(Object.keys(MODULES) as ModuleKey[]).map((k) => <li key={k} className="row between"><span className="grow"><strong>{MODULES[k].name}</strong><div className="small soft">{MODULES[k].detail}</div></span><ActionButton to="workspace/modules" method="PATCH" body={{ module: k, enabled: !c.org.features[k] }}>{c.org.features[k] ? "Turn off" : "Turn on"}</ActionButton></li>)}</ul></Card>
    </SubPage>
  );
}
