import { ActionForm, AutoRefresh } from "@/components/client";
import { ChatEnd } from "@/components/settings-forms";
import { Card } from "@/components/ui";
import { env } from "@/server/env";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { readSupport, supportOpen, supportThread } from "@/server/services/support";

export const metadata = { title: "Chat with support" };
export default async function Page() {
  const c = await pageCtx();
  const [on, rows] = await Promise.all([supportOpen(), supportThread(c.orgId, c.userId)]);
  if (rows.some((m) => m.staffId && !m.readAt)) await readSupport(c.orgId, c.userId, "person");
  return (
    <SubPage title="Chat with support" sub={`Write to the people who run ${env().APP_NAME}. You get an alert here when they answer.`}>
      {on && <AutoRefresh every={10_000} />}
      <Card>
        {rows.length > 0 && <div className="msgs chat">{rows.map((m) => <div key={m.id} className={`msg ${m.staffId ? "" : "out"}`}><div className="pre">{m.body}</div><div className="meta">{m.staffId ? "Support" : "You"}, {c.when(m.createdAt)}</div></div>)}<ChatEnd last={rows.at(-1)!.id} /></div>}
        {on ? <ActionForm to="support" submit="Send" reset><label><span className="sr">Message</span><textarea name="body" required maxLength={4000} placeholder="What do you need help with?" /></label></ActionForm> : <p className="note warn">Nobody answers support messages on this server yet, so the chat is closed. It opens as soon as the server has a super admin.</p>}
        <p className="small soft">Support sees only what you write here, your name and your workspace&apos;s name. Do not send passwords.</p>
      </Card>
    </SubPage>
  );
}
