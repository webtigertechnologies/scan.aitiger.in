/** Mailboxes that work with an address and a password. The host is fixed for the ones we know. */
export const MAIL_PROVIDERS = {
  gmail: { name: "Gmail or Google Workspace", host: "smtp.gmail.com", password: "App password", help: "Google needs an app password here, not your usual one. Turn on 2-Step Verification, then create one.", link: "https://myaccount.google.com/apppasswords" },
  hostinger: { name: "Hostinger email", host: "smtp.hostinger.com", password: "Email password", help: "Use the password of this mailbox, not of your Hostinger account.", link: "" },
  zoho_in: { name: "Zoho Mail (India)", host: "smtp.zoho.in", password: "Password or app password", help: "With two-step sign-in on, create an app password in your Zoho account.", link: "" },
  zoho: { name: "Zoho Mail (other countries)", host: "smtp.zoho.com", password: "Password or app password", help: "With two-step sign-in on, create an app password in your Zoho account.", link: "" },
  godaddy: { name: "GoDaddy Workspace email", host: "smtpout.secureserver.net", password: "Email password", help: "For Microsoft 365 bought at GoDaddy, choose Outlook instead.", link: "" },
  other: { name: "Another mail server", host: "", password: "Password", help: "Your email company calls these the SMTP or outgoing mail settings.", link: "" },
} as const;
export type MailProvider = keyof typeof MAIL_PROVIDERS;
/** People connect Gmail by signing in at Google, so it is not offered with a password. The company's own address may still use one. */
export const OWN_PROVIDERS = Object.fromEntries(Object.entries(MAIL_PROVIDERS).filter(([k]) => k !== "gmail")) as Omit<typeof MAIL_PROVIDERS, "gmail">;
export const DEFAULT_AUTO_EMAIL = {
  subject: "Good to meet you, {{contact.first_name}}",
  body: "Hi {{contact.first_name}},\n\nIt was good to meet you. Here are my contact details: {{card.link}}\n\nBest regards,\n{{sender.name}}",
};
