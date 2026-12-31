import type { Metadata } from "next";
import Link from "next/link";
import { appName, CompanyName, Email, LegalPage } from "@/components/legal";

export const metadata: Metadata = { title: "Privacy policy", description: "What data the app collects, why, who receives it and how to delete it.", robots: { index: true } };
export default function Page() {
  const app = appName();
  return (
    <LegalPage title="Privacy policy" intro={<p>{app} saves contacts from business cards, keeps notes and follow-ups, and works with WhatsApp. It is run by <CompanyName /> (&quot;we&quot;). This policy says what data we handle, why, who receives it, and how you can have it deleted.</p>}>
      <h2>Whose data this covers</h2>
      <ul>
        <li><strong>People with an account.</strong> We decide how your account details are used, as described here.</li>
        <li><strong>People saved as contacts.</strong> When a customer saves your business card or messages you, that customer decides why and how your details are used. We store and process them for that customer. To have them corrected or deleted, ask the customer, or write to us and we will help.</li>
        <li><strong>Visitors to a digital card.</strong> What you type in a form on a card goes to the owner of that card.</li>
      </ul>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account:</strong> your name, mobile number, company or team name, time zone and settings, and an email address if you gave one. Sign-in codes are stored only in scrambled form.</li>
        <li><strong>Cards and contacts:</strong> card photos and the details on them, such as name, company, job title, phone numbers, email, address and website. Also the notes, tags, follow-ups, selfies, files, voice notes and meeting recordings you add.</li>
        <li><strong>WhatsApp:</strong> messages, photos and files you send to our WhatsApp number from a number linked to an account. If you connect your own WhatsApp Business account, also its messages, templates, phone numbers, account IDs and status.</li>
        <li><strong>Connected accounts:</strong> the access you grant at Meta, Google, Microsoft or a CRM, and the name or email address of that account. We never receive your password for Facebook, Google or Microsoft. If you connect a mailbox of another provider, you give us its password, which we store encrypted.</li>
        <li><strong>Digital card:</strong> what you publish on it, and daily totals of visits and button presses. The totals do not say who visited.</li>
        <li><strong>Security records:</strong> IP address, browser type, sign-in times, and a history of important actions in a workspace.</li>
        <li><strong>Support:</strong> what you write to us.</li>
      </ul>
      <p>We do not ask for your phone&apos;s location. If your workspace turns on Nearby contacts, the city in a contact&apos;s address is turned into a rounded position on the map.</p>

      <h2>Why we use it</h2>
      <ul>
        <li>To run the app: read cards, save contacts, send your messages and reminders, and copy data to the services you connect.</li>
        <li>To sign you in and keep accounts safe, and to find and fix faults.</li>
        <li>To answer you and to tell you about important changes.</li>
        <li>To meet legal duties.</li>
      </ul>
      <p>We use your data because you asked for the service and agreed to this use, or because the law requires it. You can withdraw your agreement at any time by disconnecting a service or deleting your account. <strong>We do not sell personal data, show advertising, or use your data to train AI models.</strong></p>

      <h2>Who receives it</h2>
      <p>We share data only with the services needed to do what you ask:</p>
      <div className="scroll"><table>
        <thead><tr><th>Service</th><th>What it receives</th><th>When</th></tr></thead>
        <tbody>
          <tr><td>Meta (WhatsApp)</td><td>Mobile numbers, messages, templates and files</td><td>For sign-in codes, cards sent on WhatsApp, reminders, and messages from your connected number</td></tr>
          <tr><td>Microsoft Azure</td><td>Card photos, to read the text on them</td><td>When you scan a card, unless your workspace turns AI data sharing off</td></tr>
          <tr><td>Other AI, transcription and map services</td><td>The card, transcript, recording or city concerned</td><td>Only for optional functions, when they are available and used. An administrator sees which AI services are in use under Settings, AI data sharing</td></tr>
          <tr><td>Google</td><td>Contacts, follow-ups or emails you choose to send there</td><td>Only if you connect Google</td></tr>
          <tr><td>Microsoft 365 or Outlook, or your mail provider</td><td>Emails you send from the app</td><td>Only if you connect a mailbox</td></tr>
          <tr><td>HubSpot, Salesforce, Zoho CRM or your own web address</td><td>Contacts, and follow-ups where supported</td><td>Only if you connect it</td></tr>
          <tr><td>Hosting and network providers</td><td>Data stored on or passing through our servers</td><td>Always, to keep the app running</td></tr>
        </tbody>
      </table></div>
      <p>People in your workspace see its contacts, notes and messages according to their role. The administrators&apos; panel we use shows account names, numbers, counts and status, not your contacts or messages. We may also give data to an authority when the law requires it, or to a new owner if the business is transferred, who must keep to this policy.</p>
      <p>Some of these services process data outside India. Card photos are read by Microsoft Azure in Singapore.</p>

      <h2>Facebook and WhatsApp data</h2>
      <p>If you connect WhatsApp Business with Facebook login, we receive the WhatsApp Business account and phone numbers you choose, and permission to manage and message with them. We use this only to show their status, send and receive your messages, and manage your templates. You can end it under Settings, WhatsApp Business, or in your Facebook settings.</p>

      <h2>Google data</h2>
      <p>Each Google service is connected separately and used only for this:</p>
      <ul>
        <li><strong>Gmail:</strong> to send emails from your address. We cannot read your mailbox.</li>
        <li><strong>Google Sheets:</strong> to write your contacts to the sheet you chose for this. We read that sheet only to find the right rows.</li>
        <li><strong>Google Contacts:</strong> to save and update the contacts you make in {app}.</li>
        <li><strong>Google Calendar:</strong> to add and update your follow-ups as events.</li>
      </ul>
      <p>{app}&apos;s use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. We do not use Google data for advertising or to train AI models, and no person reads it unless you ask us to, it is needed for security, or the law requires it.</p>

      <h2>How long we keep it</h2>
      <ul>
        <li>Contacts, notes, card photos and messages stay until you delete them, or until the number of days your administrator sets under Settings, Privacy and security.</li>
        <li>What our WhatsApp assistant sends to your team is deleted after 7 days. The message log shows the last 7 days only.</li>
        <li>The security history stays as long as the workspace.</li>
        <li>Raw notices from Meta are removed within 30 days, and workspace export files after 7 days.</li>
        <li>Our own log of administrator actions, such as suspending a workspace, can stay after a workspace is deleted.</li>
        <li>Deleted data can remain in backups until those backups are removed. We use backups only to repair the service.</li>
      </ul>

      <h2>Your choices and rights</h2>
      <p>You can see and correct your data in the app. An administrator can export the whole workspace, turn off AI data sharing and disconnect services. The page <Link href="/data-deletion">Delete your data</Link> explains deletion step by step. You can also write to <Email subject="Privacy request" /> to ask for access, correction or deletion, or to complain. We answer within 30 days. If you are not satisfied, you can go to the data protection authority where you live. In India this is the Data Protection Board.</p>

      <h2>Cookies</h2>
      <p>We use one cookie to keep you signed in, for up to 30 days, and one that remembers a light or dark theme. A digital card may remember in your browser that it already asked for your details. We use no advertising or tracking cookies. The page that connects WhatsApp loads a script from Meta, which may set Meta&apos;s own cookies.</p>

      <h2>Security</h2>
      <p>Connections to the app are encrypted. Access to connected services is stored encrypted, and each workspace is kept separate from the others. No system is completely safe. If a breach affects your data, we will tell you and the authorities as the law requires.</p>

      <h2>Children</h2>
      <p>{app} is for business use by people aged 18 or over.</p>

      <h2>Changes</h2>
      <p>We will change this page when our practices change, and update the date at the top. We will tell you in the app or on WhatsApp about important changes.</p>
    </LegalPage>
  );
}
