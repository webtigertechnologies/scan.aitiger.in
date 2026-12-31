import type { Metadata } from "next";
import Link from "next/link";
import { appName, Email, LegalPage } from "@/components/legal";

export const metadata: Metadata = { title: "Delete your data", description: "How to delete your account and data, and how to remove access given with Facebook or Google.", robots: { index: true } };
export default function Page() {
  const app = appName();
  return (
    <LegalPage title="Delete your data" intro={<p>You can delete your {app} data yourself in the app, or ask us to do it by email. Both are free.</p>}>
      <h2>Ask us by email</h2>
      <p>Write to <Email subject="Delete my data" /> with the subject &quot;Delete my data&quot;. Give the mobile number of your account and say whether you want to delete the account, the whole workspace or one contact. We will check that the number is yours, so that nobody else can delete your data. We finish within 30 days and tell you when it is done. Do not send sign-in codes or passwords.</p>

      <h2>Delete everything yourself</h2>
      <p>This is for you if you work alone or own the workspace. It erases the contacts, card photos, notes, messages and files of the workspace, for everyone in it.</p>
      <ol>
        <li><Link href="/signin">Sign in</Link>. If you are already signed in, sign out and in again, because deleting an account needs a sign-in from the last ten minutes.</li>
        <li>Open <strong>Settings</strong>, then <strong>Privacy and security</strong>.</li>
        <li>If you want a copy, choose <strong>Prepare export</strong> and download it first.</li>
        <li>Under <strong>Delete this workspace</strong>, type its name and choose <strong>Request deletion</strong>. Everything is erased after 7 days. You can cancel until then.</li>
        <li>Then choose <strong>Delete my account</strong> on the same page. This works at once and signs you out, so after this step you can no longer cancel the workspace deletion yourself.</li>
      </ol>

      <h2>Delete only your account</h2>
      <p>If you are a member of someone else&apos;s workspace, open <strong>Settings</strong>, <strong>Privacy and security</strong> and choose <strong>Delete my account</strong>. Your name, mobile number, email, sign-ins, digital card and connected mailbox are removed at once. Contacts and notes stay with the workspace. If you are its only owner, hand it over or request its deletion first.</p>

      <h2>Remove access given with Facebook</h2>
      <p>If you connected WhatsApp Business with Facebook login:</p>
      <ol>
        <li>In {app}, open <strong>Settings</strong>, <strong>WhatsApp Business</strong> and disconnect. We erase our access and stop sending. You can choose to erase the message history too.</li>
        <li>You can also remove {app} on Facebook, under <strong>Settings &amp; privacy</strong>, <strong>Settings</strong>, in the list of apps or business integrations. This ends our access, but does not delete what is already saved in {app}. For that, use the steps above or write to us.</li>
      </ol>

      <h2>Remove access given with Google or Microsoft</h2>
      <p>Disconnect the service under <strong>Settings</strong> in {app}. You can also remove access in your <a href="https://myaccount.google.com/connections">Google account</a> or Microsoft account. Contacts, events and rows already copied there stay in that account until you delete them there.</p>

      <h2>Someone saved your business card</h2>
      <p>Ask the person or company who saved it. An administrator there can open the contact and choose <strong>Erase</strong>, which removes the contact with its notes, card photos and messages. If you cannot reach them, write to us with your name and the number or email on the card. We will pass on your request and help.</p>

      <h2>What can remain</h2>
      <ul>
        <li>Erased data can remain in backups until those backups are removed. We do not use it for anything else.</li>
        <li>We may keep a short record that a deletion or an administrator action took place, and what the law obliges us to keep.</li>
        <li>Messages already delivered on WhatsApp or by email stay with the people who received them.</li>
      </ul>
      <p>Our <Link href="/privacy">privacy policy</Link> explains how we handle data.</p>
    </LegalPage>
  );
}
