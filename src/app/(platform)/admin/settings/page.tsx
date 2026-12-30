import { Group, Row } from "@/components/settings";
import { SettingsTab } from "@/components/platform-settings";
import { ActionForm } from "@/components/client";
import { Badge, Card, Field } from "@/components/ui";
import { adminCtx } from "@/server/page";
import { codeMode } from "@/server/services/login-codes";
import { getApps } from "@/server/services/platform-apps";
import { adminPath } from "@/server/env";

export const metadata = { title: "Settings" };
const State = ({ on, bad, label }: { on: boolean; bad?: boolean; label?: string }) => <Badge s={bad ? "ACTION_NEEDED" : on ? "ACTIVE" : "OFF"} label={bad ? undefined : (label ?? (on ? "Set up" : "Not set up"))} />;
export default async function Page() {
  await adminCtx();
  const [a, codes] = await Promise.all([getApps(), codeMode()]);
  return (
    <SettingsTab at="" sub="Set these up once. Customers then only press a button and sign in.">
      <Group title="Cards your customers send on WhatsApp">
        <Row icon="card" title="WhatsApp number and webhook" sub="One number for all customers. Each card is saved in the sender's account" href={adminPath("/settings/cards")} status={<State on={Boolean(a.cards)} bad={Boolean(a.cards?.row?.lastError)} />} />
        <Row icon="spark" title="Azure Vision" sub="Reads the name, mobile, email, designation and address from the photo" href={adminPath("/settings/cards")} status={<State on={Boolean(a.vision)} bad={Boolean(a.vision?.row?.lastError)} />} />
      </Group>
      <Group title="Apps your customers connect through">
        <Row icon="chat" title="WhatsApp Business app" sub="Your Meta app, so customers connect their number with Facebook login" href={adminPath("/settings/whatsapp")} status={<State on={Boolean(a.meta)} />} />
        <Row icon="mail" title="Google" sub="Gmail, Google Sheets, Google Calendar and Google Contacts" href={adminPath("/settings/google")} status={<State on={Boolean(a.google)} />} />
        <Row icon="mail" title="Microsoft" sub="Outlook and Microsoft 365 email" href={adminPath("/settings/microsoft")} status={<State on={Boolean(a.microsoft)} />} />
      </Group>
      <Group title="What you send to your customers">
        <Row icon="file" title="Company email" sub="Your address for invoices, payment messages and notices" href={adminPath("/settings/email")} status={<State on={Boolean(a.mail)} bad={Boolean(a.mail?.row?.lastError)} />} />
        <Row icon="lock" title="Sign-in codes (OTP)" sub="Your WhatsApp number that sends the login codes" href={adminPath("/settings/sign-in")} status={<State on={codes === "whatsapp"} label={codes === "test" ? "Test code only" : undefined} />} />
      </Group>
      <Card title="Your admin password">
        <ActionForm to="platform/password" method="PUT" submit="Change password" done="Password changed. Other devices are signed out." reset>
          <Field label="Current password"><input name="current" type="password" autoComplete="current-password" required maxLength={200} /></Field>
          <Field label="New password" hint="At least 12 characters. Do not use your email address or a password from another site."><input name="next" type="password" autoComplete="new-password" required minLength={12} maxLength={200} /></Field>
        </ActionForm>
      </Card>
    </SettingsTab>
  );
}
