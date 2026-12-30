import { Google } from "@/components/integrations";
import { pageCtx, search } from "@/server/page";
import { SubPage } from "@/components/settings";

export const metadata = { title: "Google Calendar" };
export default async function Page({ searchParams }: PageProps<"/settings/calendar">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  return (
    <SubPage title="Google Calendar" sub="Each follow-up with a due time becomes an event. Move the event and you are asked which time to keep.">
      {s.error && <p className="note bad" role="alert">{s.error.slice(0, 300)}</p>}
      {s.connected && <p className="note good" role="status">Google account connected.</p>}
      <Google c={c} provider="google_calendar" />
    </SubPage>
  );
}
