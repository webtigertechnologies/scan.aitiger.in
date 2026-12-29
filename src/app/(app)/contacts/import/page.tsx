import { ImportWizard } from "@/components/contacts";
import { Head } from "@/components/ui";
import { pageCtx } from "@/server/page";
import { IMPORT_FIELDS } from "@/server/services/csv";

export const metadata = { title: "Import contacts" };
export default async function Page() {
  await pageCtx();
  return <><Head title="Import contacts" sub="Nothing is saved until you have checked the match and pressed Import." /><ImportWizard fields={IMPORT_FIELDS} /></>;
}
