import { notFound } from "next/navigation";
import { ContactForm } from "@/components/contacts";
import { Head } from "@/components/ui";
import { pageCtx } from "@/server/page";
import { teamOptions } from "@/server/services/accounts";
import { filterOptions, getContact, mobileIn, phonesIn } from "@/server/services/contacts";

export const metadata = { title: "Edit contact" };
export default async function Page({ params }: PageProps<"/contacts/[id]/edit">) {
  const c = await pageCtx();
  const x = await getContact(c.orgId, (await params).id).catch(() => notFound());
  const a = x.addresses[0];
  const of = (k: string) => x.methods.filter((m) => m.kind === k).map((m) => m.value);
  return <><Head title={`Edit ${x.name}`} /><div className="card"><ContactForm mode="edit" id={x.id} team={await teamOptions(c.orgId)} options={await filterOptions(c.orgId)} v={{ ...x, address: a?.line, city: a?.city, region: a?.region, country: a?.country, mobile: mobileIn(x.methods)?.value, phones: phonesIn(x.methods).map((m) => m.value), emails: of("EMAIL"), tags: x.tags.map((t) => t.tag.name) }} /></div></>;
}
