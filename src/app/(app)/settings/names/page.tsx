import { NameForm } from "@/components/settings-forms";
import { Card } from "@/components/ui";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { prefsOf } from "@/server/services/prefs";

export const metadata = { title: "How names are saved" };
export default async function Page() {
  const c = await pageCtx();
  const p = await prefsOf(c.orgId, c.userId);
  return <SubPage title="How names are saved" sub="Spelling applies to cards you scan from now on. Here in the app the name always stays on its own, so search and messages keep working."><Card><NameForm format={p.nameFormat} spelling={p.nameCase} /></Card></SubPage>;
}
