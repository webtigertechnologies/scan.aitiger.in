import Link from "next/link";
import { MessagesEditor } from "@/components/settings-forms";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { cardLink, prefsOf } from "@/server/services/prefs";

export const metadata = { title: "WhatsApp messages" };
export default async function Page() {
  const c = await pageCtx();
  const [p, link] = await Promise.all([prefsOf(c.orgId, c.userId), cardLink(c.orgId, c.userId)]);
  return (
    <SubPage title="WhatsApp messages" sub="After you save a card, press Send on WhatsApp on the contact and pick one of these. WhatsApp opens with the text ready, and you press send.">
      {!link && <p className="note warn">Your digital card is not published, so its link stays empty in messages. <Link href="/profile">Publish it</Link></p>}
      <MessagesEditor start={p.messages} sender={c.user.name} link={link ?? ""} />
      <p className="small soft">These use your own WhatsApp, so they work without a business number. Messages that go out by themselves need a template approved by Meta. <Link href="/templates">Open Templates</Link></p>
    </SubPage>
  );
}
