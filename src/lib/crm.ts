/** What the Settings pages need to know about each CRM. The calls themselves are in server/adapters/crm. */
type Input = { name: string; label: string; hint?: string; secret?: boolean; options?: Record<string, string>; placeholder?: string };
export const CRM_FORMS: Record<"hubspot" | "zoho_crm" | "salesforce", { name: string; saves: string; steps: string[]; inputs: Input[] }> = {
  hubspot: {
    name: "HubSpot",
    saves: "Contacts",
    steps: ["In HubSpot, open Settings, then Integrations, then Service Keys.", "Create a key that may read and write contacts (crm.objects.contacts.read and crm.objects.contacts.write).", "Copy the key and paste it here. The token of an existing private app works too."],
    inputs: [{ name: "token", label: "Service key", secret: true }],
  },
  zoho_crm: {
    name: "Zoho CRM",
    saves: "Leads",
    steps: ["Open the Zoho API console of your country, such as api-console.zoho.in, and add a Self Client.", "Under Generate Code, enter the scope ZohoCRM.modules.leads.ALL and choose 10 minutes.", "Paste the client ID, client secret and the new code here before the 10 minutes are over."],
    inputs: [
      { name: "region", label: "Where you sign in to Zoho", options: { in: "zoho.in (India)", com: "zoho.com", eu: "zoho.eu", "com.au": "zoho.com.au", jp: "zoho.jp", sa: "zoho.sa", ca: "zohocloud.ca" } },
      { name: "clientId", label: "Client ID" },
      { name: "clientSecret", label: "Client secret", secret: true },
      { name: "code", label: "Code", secret: true },
    ],
  },
  salesforce: {
    name: "Salesforce",
    saves: "Leads",
    steps: ["In Salesforce Setup, create an app that uses the OAuth client credentials flow, with the scope \"Manage user data via APIs (api)\".", "Choose the user it runs as. That user must be allowed to create and edit leads.", "Paste your My Domain address, consumer key and consumer secret here."],
    inputs: [
      { name: "domain", label: "My Domain address", placeholder: "yourcompany.my.salesforce.com" },
      { name: "clientId", label: "Consumer key" },
      { name: "clientSecret", label: "Consumer secret", secret: true },
    ],
  },
};
