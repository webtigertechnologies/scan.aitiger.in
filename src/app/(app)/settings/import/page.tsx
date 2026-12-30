import { ImportWizard } from "@/components/contacts";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { IMPORT_FIELDS } from "@/server/services/csv";

export const metadata = { title: "Import from a file" };
export default async function Page() {
  const c = await pageCtx();
  return <SubPage wide title="Import from a file" sub="Nothing is saved until you have checked the match and pressed Import. Imported people do not count as card scans.">{c.can("MEMBER") ? <ImportWizard fields={IMPORT_FIELDS} /> : <p className="note">Your role can view contacts but not add them.</p>}</SubPage>;
}
