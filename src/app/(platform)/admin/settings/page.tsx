import { Group, Row } from "@/components/settings";
import { SettingsTab } from "@/components/platform-settings";
import { Badge } from "@/components/ui";
import { adminCtx } from "@/server/page";
import { codeMode } from "@/server/services/login-codes";
import { getApps } from "@/server/services/platform-apps";

export const metadata = { title: "Settings" };
const State = ({ on, bad, label }: { on: boolean; bad?: boolean; label?: string }) => <Badge s={bad ? "ACTION_NEEDED" : on ? "ACTIVE" : "OFF"} label={bad ? undefined : (label ?? (on ? "Set up" : "Not set up"))} />;
export default async function Page() {
  await adminCtx();
  const [a, codes] = await Promise.all([getApps(), codeMode()]);
  return (
    <SettingsTab at="" sub="Set these up once. Customers then only press a button and sign in.">
      <Group title="Apps your customers connect through">
        <Row icon="chat" title="WhatsApp Business app" sub="Your Meta app, so customers connect their number with Facebook login" href="/admin/settings/whatsapp" status={<State on={Boolean(a.meta)} />} />
        <Row icon="mail" title="Google" sub="Gmail, Google Sheets, Google Calendar and Google Contacts" href="/admin/settings/google" status={<State on={Boolean(a.google)} />} />
        <Row icon="mail" title="Microsoft" sub="Outlook and Microsoft 365 email" href="/admin/settings/microsoft" status={<State on={Boolean(a.microsoft)} />} />
      </Group>
      <Group title="What you send to your customers">
        <Row icon="file" title="Company email" sub="Your address for invoices, payment messages and notices" href="/admin/settings/email" status={<State on={Boolean(a.mail)} bad={Boolean(a.mail?.row?.lastError)} />} />
        <Row icon="lock" title="Sign-in codes (OTP)" sub="Your WhatsApp number that sends the login codes" href="/admin/settings/sign-in" status={<State on={codes === "whatsapp"} label={codes === "test" ? "Test code only" : undefined} />} />
      </Group>
    </SettingsTab>
  );
}
