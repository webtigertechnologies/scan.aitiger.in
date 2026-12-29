import { ContactForm } from "@/components/contacts";
import { Head } from "@/components/ui";
import { pageCtx } from "@/server/page";
import { teamOptions } from "@/server/services/accounts";
import { filterOptions } from "@/server/services/contacts";

export const metadata = { title: "Add a contact" };
export default async function Page() {
  const c = await pageCtx();
  return <><Head title="Add a contact" /><div className="card"><ContactForm mode="new" v={{ ownerId: c.userId }} team={await teamOptions(c.orgId)} options={await filterOptions(c.orgId)} /></div></>;
}
