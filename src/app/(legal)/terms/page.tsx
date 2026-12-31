import type { Metadata } from "next";
import Link from "next/link";
import { appName, CompanyName, Court, LegalPage } from "@/components/legal";

export const metadata: Metadata = { title: "Terms of service", description: "The rules for using the app.", robots: { index: true } };
export default function Page() {
  const app = appName();
  return (
    <LegalPage title="Terms of service" intro={<p>These terms are an agreement between you and <CompanyName /> (&quot;we&quot;), who run {app}. By using {app} you accept them. If you use it for a company, you confirm that you may accept them for that company.</p>}>
      <h2>The service</h2>
      <p>{app} saves contacts from business cards, keeps notes and follow-ups, publishes digital cards and connects to WhatsApp and other services. We may improve, change or remove functions. We will tell you beforehand if we remove something important, where we can.</p>

      <h2>Your account</h2>
      <ul>
        <li>You must be at least 18 and give correct details.</li>
        <li>You sign in with a code sent to your mobile number. Whoever controls that number controls the account, so do not share codes, and change the number in the app before you give it up.</li>
        <li>Workspace owners and administrators decide who joins and what they may do. You are responsible for what happens in your account and workspace.</li>
        <li>Tell us at once if you think someone else has used your account.</li>
      </ul>

      <h2>Your data</h2>
      <p>What you put into {app} stays yours. You allow us to store, process and pass it on as far as this is needed to provide the service. You are responsible for having the right to save the contact details, photos and recordings you add, and for answering those people if they ask about their data. Our <Link href="/privacy">privacy policy</Link> explains how we handle data.</p>

      <h2>Messages</h2>
      <ul>
        <li>Message only people who agreed to hear from you, and stop when they ask you to.</li>
        <li>Follow the WhatsApp Business terms and policies, and the rules of any other service you connect.</li>
        <li>You are the sender of messages from your own WhatsApp number or mailbox. Meta or your mail provider may limit, charge for or block them. We do not control that.</li>
      </ul>

      <h2>What is not allowed</h2>
      <ul>
        <li>Spam, fraud, harassment, or pretending to be someone else.</li>
        <li>Anything unlawful, or content that violates other people&apos;s rights.</li>
        <li>Trying to reach other people&apos;s data, get around limits, or damage or overload the service.</li>
        <li>Reselling or copying the service without our written agreement.</li>
      </ul>

      <h2>Card reading and AI</h2>
      <p>Card details, translations and summaries are produced automatically and can be wrong. Check them before you rely on them.</p>

      <h2>Services of others</h2>
      <p>WhatsApp, Google, Microsoft and the CRMs you connect have their own terms. We are not responsible for their services, and a function may stop if they change or refuse access.</p>

      <h2>Prices</h2>
      <p>If we introduce or change prices, we will tell you beforehand, and you will not be charged unless you agree. Plans can have limits, which are shown in the app.</p>

      <h2>Suspending and ending</h2>
      <p>You can stop at any time and delete your data as described on <Link href="/data-deletion">Delete your data</Link>. We may suspend an account that breaks these terms, puts others at risk or must be suspended by law. We will give the reason and, where we can, a warning and time to export your data.</p>

      <h2>Our responsibility</h2>
      <p>We take care to keep {app} working and safe, but we provide it as it is and cannot promise that it is always available or free of errors. Keep your own copy of important data. As far as the law allows, we are not liable for indirect losses, such as lost profit, business or data, and our total liability is limited to what you paid us in the 12 months before the claim. Nothing here limits liability that the law does not allow us to limit.</p>

      <h2>Law and disputes</h2>
      <p>The laws of India apply. Please write to us first, so that we can try to solve the problem. Otherwise the courts of <Court /> decide.</p>

      <h2>Changes</h2>
      <p>We may change these terms and will update the date at the top. We will tell you in the app or on WhatsApp about important changes before they apply. If you go on using {app} after that, you accept them.</p>
    </LegalPage>
  );
}
