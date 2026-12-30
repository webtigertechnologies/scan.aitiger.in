import { Google } from "@/components/integrations";
import { pageCtx, search } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Google Contacts" };
export default async function Page({ searchParams }: PageProps<"/settings/google-contacts">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  return (
    <SubPage title="Google Contacts" sub="New and changed contacts are saved to one Google account. Nothing you changed there is overwritten without asking.">
      {s.error && <p className="note bad" role="alert">{s.error.slice(0, 300)}</p>}
      {s.connected && <p className="note good" role="status">Google account connected.</p>}
      <Google c={c} provider="google_contacts" />
      <p className="small soft">Names are written in the style that the person who connected it chose under <a href="/settings/names">How names are saved</a>.</p>
    </SubPage>
  );
}
