import { LinkCardPhone } from "@/components/card-scanning";
import { Qr } from "@/components/card-view";
import { ActionButton, ActionForm } from "@/components/client";
import { NotOpen, SubPage } from "@/components/settings";
import { Switch } from "@/components/settings-forms";
import { Badge, Card, Field } from "@/components/ui";
import { prettyMobile } from "@/lib/mobile";
import { cardNumber } from "@/server/apps";
import { db } from "@/server/db";
import { pageCtx } from "@/server/page";
import { prefsOf } from "@/server/services/prefs";
import { chatLink, inboxOf, ownerOf } from "@/server/services/whatsapp/shared";

export const metadata = { title: "Cards from WhatsApp" };
export default async function Page() {
  const c = await pageCtx();
  const [n, box, prefs, user] = await Promise.all([cardNumber(), inboxOf(c.userId), prefsOf(c.orgId, c.userId), db.user.findUniqueOrThrow({ where: { id: c.userId }, select: { phone: true } })]);
  if (!n) return <SubPage title="Cards from WhatsApp" sub="Send a photo of a visiting card on WhatsApp and it is saved in your account."><Card><NotOpen what="Sending cards on WhatsApp" tab="cards" admin={c.user.isPlatformAdmin} /></Card></SubPage>;
  const link = chatLink(n);
  const linked = box.row?.verifiedAt ? box.row.waId : null;
  const mine = user.phone && (await ownerOf({ waId: user.phone.slice(1), bsuid: null }))?.id === c.userId;
  const saveIn = box.options.find((o) => o.id === box.orgId);
  return (
    <SubPage title="Cards from WhatsApp" sub="Send a photo of a visiting card on WhatsApp and it is saved in your account.">
      <Card title="Send your cards to this number">
        <div className="row" style={{ gap: 20 }}>
          <Qr text={link} label="QR code that opens the WhatsApp chat" size={140} />
          <div className="stack grow"><div><strong className="num" style={{ fontSize: "1.35rem" }}>{n.displayNumber}</strong>{n.verifiedName && <div className="soft">{n.verifiedName}</div>}</div><div><a className="btn primary" href={link} target="_blank" rel="noreferrer">Open in WhatsApp</a></div></div>
        </div>
        <ol className="steps">
          <li>Save this number in your phone, or scan the code.</li>
          <li>Send it a photo of the visiting card. One photo for each card.</li>
          <li>The name, designation, company, mobile number, email and address are read and saved with the photo in <strong>{saveIn?.name ?? "your workspace"}</strong>. You get the details back on WhatsApp.</li>
        </ol>
      </Card>
      <Card title="Your WhatsApp numbers">
        <p>Only cards sent from these numbers are saved in your account. Everyone else&apos;s cards go to their own accounts.</p>
        <ul className="plain stack-s">
          {mine && <li className="row between"><span className="num">{prettyMobile(user.phone!)} <span className="small soft">the number you sign in with</span></span><Badge s="ACTIVE" /></li>}
          {user.phone && !mine && <li className="note warn">{prettyMobile(user.phone)} has been linked to another account from that phone, so its cards are saved there.</li>}
          {box.row?.verifiedAt && <li className="row between"><span className="num">{linked ? prettyMobile(`+${linked}`) : "A linked WhatsApp account"} <span className="small soft">linked from that phone</span></span><ActionButton to="me/card-inbox/link" method="DELETE" confirm="Stop saving cards from this number?">Unlink</ActionButton></li>}
          {!mine && !box.row?.verifiedAt && <li className="note warn">No number is linked to you yet, so cards you send cannot be saved.</li>}
        </ul>
        <LinkCardPhone />
      </Card>
      {box.options.length > 1 && <Card title="Where your cards are saved"><ActionForm to="me/card-inbox" method="PUT" done="Saved."><Field label="Workspace"><select name="organisationId" defaultValue={box.orgId ?? undefined}>{box.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field></ActionForm></Card>}
      <Card title="Save clear cards by themselves" action={<Switch label="Save clear cards by themselves" on={prefs.autoSave} to="me/preferences" name="autoSave" />}><p>A card that reads clearly becomes a contact at once. When a name or number is in doubt, or you may already have the person, the card waits under Card scans until you confirm it.</p></Card>
    </SubPage>
  );
}
