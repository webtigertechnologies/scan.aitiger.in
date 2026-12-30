import { cookies } from "next/headers";
import { Group, Row } from "@/components/settings";
import { Switch, type Theme, ThemePicker } from "@/components/settings-forms";
import { Badge, Head } from "@/components/ui";
import { CRM_FORMS } from "@/lib/crm";
import { eventNow, FRAME_STYLES, NAME_CASES, NAME_FORMATS } from "@/lib/prefs";
import { aiConfigured } from "@/server/adapters/ai";
import { cardNumber } from "@/server/apps";
import { db } from "@/server/db";
import { loginName } from "@/lib/mobile";
import { pageCtx, search } from "@/server/page";
import { myCard } from "@/server/services/cards";
import { prefsOf } from "@/server/services/prefs";

export const metadata = { title: "Settings" };
const Off = () => <span className="small soft">Not connected</span>;
export default async function Page({ searchParams }: PageProps<"/settings">) {
  const [c, s] = [await pageCtx(), await search(searchParams)];
  const o = { organisationId: c.orgId };
  const me = { ...o, userId: c.userId };
  const admin = c.can("ADMIN");
  const [prefs, card, jar, mailbox, conns, wa, link, unread, answers, failed, cards] = await Promise.all([
    prefsOf(c.orgId, c.userId),
    myCard(c),
    cookies(),
    db.mailbox.findFirst({ where: me }),
    db.integrationConnection.findMany({ where: { ...o, status: { not: "DISCONNECTED" } }, select: { provider: true, status: true } }),
    db.whatsAppConnection.findFirst({ where: { ...o, status: { not: "DISCONNECTED" } }, orderBy: { createdAt: "asc" } }),
    db.memberPhoneLink.findFirst({ where: { ...me, verifiedAt: { not: null } } }),
    db.profileInquiry.count({ where: { readAt: null, profile: me } }),
    db.supportMessage.count({ where: { ...me, staffId: { not: null }, readAt: null } }),
    db.syncJob.groupBy({ by: ["connectionId"], where: { ...o, status: "FAILED" }, _count: true }),
    cardNumber(),
  ]);
  const state = (p: string) => { const x = conns.find((r) => r.provider === p); return x ? <Badge s={x.status} /> : <Off />; };
  const crm = conns.filter((x) => x.provider in CRM_FORMS);
  const event = eventNow(prefs, c.user.timezone);
  const theme = jar.get("theme")?.value;
  const translate = !aiConfigured() ? "Needs an AI service, and none is set up on this server" : !c.org.aiAllowed ? "AI data sharing is off, so cards cannot be translated" : "Write details in English when a card is in another language";
  const problems = failed.reduce((n, f) => n + f._count, 0);
  return (
    <>
      <Head title="Settings" sub="Everything you can set up, in one place." />
      {s.error && <p className="note bad" role="alert">{s.error.slice(0, 300)}</p>}
      {problems > 0 && <p className="note warn">{problems} {problems === 1 ? "record" : "records"} could not be copied to a connected service. Open that service below to see why.</p>}
      <div className="half two">
        <div className="stack-l">
          <Group title="Integrations">
            <Row icon="card" title="Cards from WhatsApp" sub="Send a card photo on WhatsApp and it is saved in your account" href="/settings/whatsapp-cards" status={cards ? <span className="small soft num">{cards.displayNumber}</span> : <span className="small soft">Not open yet</span>} />
            {c.can("MEMBER") && <Row icon="mail" title="Email" sub="Gmail, Outlook or your own domain. Can write to people after a scan" href="/settings/email" status={mailbox ? mailbox.status !== "CONNECTED" ? <Badge s={mailbox.status} /> : <Badge s="CONNECTED" label={mailbox.autoOn ? "Sends after a scan" : undefined} /> : <Off />} />}
            <Row icon="selfie" title="Selfie frame" sub="Your name and colours around selfies with new contacts" href="/settings/selfie" status={<span className="small soft">{FRAME_STYLES[prefs.frame.style]}</span>} />
            <Row icon="sheet" title="Google Sheets" sub="Keep a live list of contacts in a sheet, or download one" href="/settings/sheets" status={state("google_sheets")} />
            <Row icon="calendar" title="Google Calendar" sub="Follow-ups appear in your calendar" href="/settings/calendar" status={state("google_calendar")} />
            <Row icon="people" title="Google Contacts" sub="New contacts are saved to a Google account" href="/settings/google-contacts" status={state("google_contacts")} />
            {c.can("MEMBER") && <Row icon="file" title="Import from a file" sub="Excel or CSV. Does not use up card scans" href="/settings/import" />}
            <Row icon="chat" title="WhatsApp Business" sub="Your business number, templates, automatic messages and team inbox" href="/settings/whatsapp" status={wa ? <Badge s={wa.status} /> : <Off />} />
            <Row icon="bell" title="WhatsApp follow-ups" sub="Reminders for you and your team, answered from WhatsApp" href="/settings/whatsapp-follow-ups" status={link ? <Badge s="ACTIVE" label="Phone linked" /> : <span className="small soft">Phone not linked</span>} />
            <Row icon="link" title="CRM sync" sub="HubSpot, Salesforce, Zoho CRM or any other system" href="/settings/crm" status={crm.length ? crm.some((x) => x.status !== "CONNECTED") ? <Badge s="ACTION_NEEDED" /> : <Badge s="CONNECTED" label={crm.map((x) => CRM_FORMS[x.provider as keyof typeof CRM_FORMS].name).join(", ")} /> : <Off />} />
          </Group>
          <Group title="My profile">
            <Row icon="card" title="Edit my profile" sub="Your digital card, its link and QR code" href="/profile" status={<Badge s={card.published ? "ACTIVE" : "OFF"} label={card.published ? "Published" : "Not published"} />} />
            <Row icon="chart" title="Profile visits" sub="How often your card is opened and what people press" href="/settings/analytics" status={<span className="small soft num">{card.views} {card.views === 1 ? "visit" : "visits"}</span>} />
            <Row icon="inbox" title="Enquiries" sub="What people sent you through your card" href="/settings/enquiries" status={unread > 0 && <span className="count">{unread}</span>} />
            <Row icon="hand" title="Ask visitors who they are" sub="Your card offers a short form for name and number. Visitors can skip it"><Switch label="Ask visitors who they are" on={card.askVisitors} to="profile/ask-visitors" method="POST" name="on" /></Row>
          </Group>
        </div>
        <div className="stack-l">
          <Group title="Preferences">
            <Row icon="copies" title="Scan front and back" sub="Ask for the back of every card, here and on WhatsApp"><Switch label="Scan front and back" on={prefs.bothSides} to="me/preferences" name="bothSides" /></Row>
            <Row icon="card" title="Stop duplicates" sub="Skip a photo you already scanned, and ask before saving someone twice"><Switch label="Stop duplicates" on={prefs.duplicates} to="me/preferences" name="duplicates" /></Row>
            <Row icon="tag" title="Event tag" sub="Mark every card with the event you are at" href="/settings/event" status={<span className="small soft clip">{event ?? "None"}</span>} />
            <Row icon="text" title="How names are saved" sub="Spelling, and the name in your phone" href="/settings/names" status={<span className="small soft">{prefs.nameCase !== "printed" ? { title: "Capital first letters", upper: NAME_CASES.upper }[prefs.nameCase] : NAME_FORMATS[prefs.nameFormat].label}</span>} />
            <Row icon="globe" title="Translate cards to English" sub={translate}><Switch label="Translate cards to English" on={prefs.translate && aiConfigured() && c.org.aiAllowed} to="me/preferences" name="translate" disabled={!aiConfigured() || !c.org.aiAllowed} /></Row>
            <Row icon="sun" title="Appearance" sub="On this device only"><ThemePicker now={(theme === "light" || theme === "dark" ? theme : "system") satisfies Theme} /></Row>
          </Group>
          <Group title="Sharing">
            <Row icon="chat" title="WhatsApp messages" sub="Ready-made texts to send right after a scan" href="/settings/messages" status={<span className="small soft num">{prefs.messages.length}</span>} />
          </Group>
          <Group title="Support">
            <Row icon="chat" title="Chat with support" sub="Ask the people who run this app" href="/settings/support" status={answers > 0 && <span className="count">{answers}</span>} />
            <Row icon="lock" title="Privacy and security" sub="Signing in, devices, how long data is kept, export and deletion" href="/settings/privacy" />
            <Row icon="spark" title="AI data sharing" sub="Whether photos and recordings may go to outside AI services" href="/settings/ai" status={<Badge s={c.org.aiAllowed ? "ACTIVE" : "OFF"} label={c.org.aiAllowed ? "Allowed" : "Not allowed"} />} />
            <Row icon="gauge" title="Fair use" sub="Your plan, what you have used and what counts as a scan" href="/settings/fair-usage" />
          </Group>
          <Group title="Account and workspace">
            <Row icon="user" title="My account" sub={loginName(c.user)} href="/settings/account" />
            <Row icon="team" title="Team" sub="Invite people and choose what they may do" href="/team" />
            {admin && <Row icon="gear" title="Workspace" sub={`${c.org.name}: name, time zone, scanning rules and optional modules`} href="/settings/workspace" />}
            {admin && <Row icon="gauge" title="Background jobs" sub="Work that failed and can be tried again" href="/settings/jobs" />}
            <Row icon="globe" title="Services on this server" sub="What the server's administrator has set up" href="/settings/services" />
          </Group>
        </div>
      </div>
    </>
  );
}
