import { Google } from "@/components/integrations";
import { Card } from "@/components/ui";
import { pageCtx, search } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Google Sheets" };
export default async function Page({ searchParams }: PageProps<"/settings/sheets">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  return (
    <SubPage title="Google Sheets" sub="One row for each contact, kept up to date in a sheet you choose.">
      {s.error && <p className="note bad" role="alert">{s.error.slice(0, 300)}</p>}
      {s.connected && <p className="note good" role="status">Google account connected.</p>}
      <Google c={c} provider="google_sheets" />
      <Card title="Download a list"><p>All contacts as a CSV file, which Excel, Google Sheets and Numbers can open.</p><div><a className="btn" href="/api/v1/contacts/export" download>Download contacts</a></div><p className="small soft">To send only some of them, open Contacts, filter or tick people, and press Export.</p></Card>
    </SubPage>
  );
}
