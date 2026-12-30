import { CardEditor } from "@/components/card-editor";
import { isLocalHost } from "@/lib/card";
import { env } from "@/server/env";
import { pageCtx } from "@/server/page";
import { appHost, myCard, serverAddresses } from "@/server/services/cards";

export const metadata = { title: "My profile" };
export default async function Page() {
  const c = await pageCtx();
  const p = await myCard(c);
  const d = p.domain;
  return (
    <CardEditor
      start={p.card}
      slug={p.slug}
      published={p.published}
      views={p.views}
      base={`${env().APP_URL}/p/`}
      domain={d && { host: d.host, token: d.token, verified: Boolean(d.verifiedHost), pointsHere: d.pointsHere, problem: d.problem, checked: d.checkedAt ? c.when(d.checkedAt) : null }}
      server={{ host: appHost(), addresses: d ? await serverAddresses() : [], local: isLocalHost(appHost()) }}
    />
  );
}
