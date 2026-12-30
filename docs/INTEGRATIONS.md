# Integrations

All server settings are described in [.env.example](../.env.example). After changing `.env`, run `docker compose up -d` (or restart the web app and the worker). **Settings > Services on this server** in the app shows what is set up.

## Set up in the panel

A server administrator enters these in **Super admin > Settings**. They work at once, without a restart, and win over the same values in `.env`. Removing them goes back to `.env`. Customers then only press a button and sign in.

| Tab | What to enter | What it opens for customers |
| --- | --- | --- |
| Card scanning | The WhatsApp number for cards, and the Azure Vision endpoint and key | Sending card photos on WhatsApp, and better card reading |
| WhatsApp Business app | Meta app ID, app secret, Embedded Signup configuration ID and version | **Login with Facebook** under Settings > WhatsApp Business |
| Google | OAuth client ID and secret | **Continue with Google** for Gmail, Sheets, Calendar and Contacts |
| Microsoft | Application (client) ID and secret | **Continue with Microsoft** for Outlook |
| Company email | The SMTP mailbox your own emails come from | Invoices, payment messages, notices, reminders and support answers |
| Sign-in codes (OTP) | The company's WhatsApp number | Signing in |

Each secret is checked with its provider before it is saved, stored encrypted with `ENCRYPTION_KEY`, and never shown again. Each tab lists the addresses to copy to the provider. They differ between a local copy and the live site, and so do the saved settings. AI, maps, storage and new sign-ups are still set in `.env`.

## What needs what

| | Local demo | Live |
| --- | --- | --- |
| Accounts, contacts, card reading, follow-ups, reports, Excel and CSV | Nothing | Nothing |
| WhatsApp | Not possible, shown as not connected | Meta app, Embedded Signup and a public HTTPS address |
| Signing in with a mobile number | A fixed test code | The company's WhatsApp number and an approved template |
| Google Sheets, Contacts, Calendar | A Google OAuth client | The same, plus Google's app verification |
| Sending from a person's own Gmail | A Google OAuth client | The same, plus Google's app verification |
| Sending from an address on their own domain | The mailbox password | The same |
| Sending from Outlook or Microsoft 365 | A Microsoft app registration | The same |
| HubSpot, Zoho CRM, Salesforce | An account at that CRM | The same |
| Invitation and reset emails | Links are shown instead | SMTP account |
| Better extraction, translation and meeting summaries | Optional | Anthropic API key |
| Voice to text | Optional | A transcription service |

## WhatsApp

The app calls Meta's Graph API directly. There is no fallback through another provider. Meta changes its screens and rules often, so check each step against [Meta's documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/) as you go.

### 1. Prepare the Meta app

Reuse your existing Meta app if it is already set up as a Tech Provider.

1. In the [app dashboard](https://developers.facebook.com/apps/), add the **WhatsApp** and **Facebook Login for Business** products.
2. Confirm **business verification** is complete and that you are enrolled as a **Tech Provider**.
3. Being a Tech Provider does not grant permissions by itself. Under **App Review**, request **Advanced Access** for `whatsapp_business_management` and `whatsapp_business_messaging`. Until it is granted, only people with a role on your Meta app can connect.
4. Publish the app (Live mode).

### 2. Settings

Enter them in **Super admin > Settings > WhatsApp Business app**, or in `.env`:

| Setting | Where it is |
| --- | --- |
| `META_APP_ID`, `META_APP_SECRET` | App settings > Basic. Use a newly reset secret if the old one was ever shared. |
| `META_EMBEDDED_SIGNUP_CONFIG_ID` | Facebook Login for Business > Configurations. Create one from the **WhatsApp Embedded Signup** template, with both permissions above. |
| `META_EMBEDDED_SIGNUP_VERSION` | `v4` or `v5`, whichever the configuration uses |
| `META_GRAPH_API_VERSION` | Currently `v26.0`. Change it here only. |
| `META_WEBHOOK_VERIFY_TOKEN` | Already filled with random text by the setup script. The panel shows it. |

Under **Facebook Login for Business > Settings**, turn on login with the JavaScript SDK, add your domain to the **allowed domains** for the SDK, and add your address to the **valid OAuth redirect URIs**.

### 3. Webhook

Under **WhatsApp > Configuration**:

- Callback URL: `https://your-domain/api/v1/webhooks/meta`
- Verify token: shown in the panel after saving
- Subscribe to: `messages`, `message_template_status_update`, `message_template_quality_update`, `template_category_update`, `phone_number_quality_update`, `account_update`, `smb_message_echoes`

Meta calls the address at once, so the app must already be online. Every later call is checked against `X-Hub-Signature-256` using the untouched request body and the app secret. A call with a wrong signature is refused and not stored.

### 4. Connect a customer

There are two ways, both under **Settings > WhatsApp Business** and only for owners and admins.

**Login with Facebook** uses your Meta app. An owner or admin opens **Settings > WhatsApp Business > Connect WhatsApp** and signs in to Meta in its own window. Then the server:

1. exchanges Meta's one-time code for that customer's token (the code is valid for about 30 seconds),
2. asks Meta which permissions and accounts the token really covers,
3. checks that the phone number belongs to that account, and that no other workspace uses it,
4. stores the token encrypted for that workspace only,
5. subscribes the account to webhooks, registers the number and loads the templates.

The person chooses between a new number and the one in their WhatsApp Business app. The second goes on working on the phone, is never registered again, and its replies from the phone appear in the inbox (`smb_message_echoes`). Older chats and phone contacts are not copied. Meta allows that only within 24 hours of connecting, and this app does not ask for it.

**Manual setup** uses the customer's own Meta app and works even while yours is not set up. They enter:

| Field | Where it is |
| --- | --- |
| App ID and app secret | Their Meta app, App settings > Basic |
| WhatsApp Business Account ID | WhatsApp > API setup |
| Access token | A system user's permanent token with `whatsapp_business_messaging` and `whatsapp_business_management` |
| Phone number ID | WhatsApp > API setup, or **Fetch from Meta** |

The app checks all of it with Meta before it stores anything. Then they paste the callback URL and the verify token shown on the page into their app under **WhatsApp > Configuration** and subscribe to the same fields as above. Each workspace has its own address, `/api/v1/webhooks/meta/<workspace>`, and events there must be signed with that customer's app secret. They can change only that workspace's own connections. Disconnecting erases the token and the secret here and changes nothing in the customer's Meta app.

### Account status

**Settings > WhatsApp Business** shows what Meta reports: whether the number, the account, the business and the app can send, with Meta's reason and advice if not, all IDs, quality, limits, reviews and business verification. It is loaded on connecting, with **Refresh from Meta**, and when the page is opened after more than 15 minutes. A value that Meta does not give for an account is left out.

| State | Meaning |
| --- | --- |
| Not connected | Nothing has been set up |
| Pending | Meta approved access and the last steps are running |
| Connected | Every step succeeded |
| Action needed | A step failed or access ended. The reason and a retry button are shown. |
| Restricted | Meta limited the account |
| Disconnected | Sending has stopped and the stored token is erased |

The customer pays Meta directly for messages and adds a payment method in [WhatsApp Manager](https://business.facebook.com/wa/manage/home/). A number used in the ordinary WhatsApp app (not WhatsApp Business) has to be removed from that app first.

### 5. Check that it really works

Do this once with your own test account before inviting customers:

1. Connect, and see **Connected** with the right number.
2. Write to the number from another phone. The message appears in the inbox.
3. Reply, and watch it change from Sent to Delivered to Read.
4. Send a photo to the number. It appears in the thread.
5. Submit a template. It must show **Pending** until Meta decides.
6. Send `STOP` from the phone, and see that sending is refused.
7. Disconnect, and see that sending stops.

### How sends are kept safe

- Each message has its own key, so a double click sends once.
- Temporary errors and rate limits are retried with growing waits, up to five tries. A final refusal is shown with Meta's reason.
- If the connection breaks and it is not known whether Meta accepted a message, it is marked Uncertain. Meta's later status report settles it, or a person confirms sending again.

## Sign-in codes (the company number)

This is the company's own number, separate from every customer's WhatsApp connection. **It is the only way to sign in.** Until it is connected and tested, a server shows "Sign-in is not open yet", and only a link made on the server lets someone in.

1. In Meta, you need a WhatsApp Business Account with a phone number that is registered on the WhatsApp Business Platform.
2. In **WhatsApp Manager > Message templates**, create a template of the category **Authentication** with the **Copy code** button, and wait until Meta approves it. The code is valid for as long as the template says, at most 10 minutes, and 5 minutes if it says nothing. If the template also names a support contact, the app asks for it when you choose the template.
3. In **Business settings > System users**, make a system user with access to the app and the WhatsApp account. Generate a token that does not expire, with `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Sign in as a server administrator, with a link from the server the first time ([ADMIN_GUIDE.md](ADMIN_GUIDE.md)). Open **Super admin > Settings > Sign-in codes (OTP)**. Enter the account ID and the token, choose the number and the template, and save.
5. Send yourself a test code and enter it. Then choose **Start sending codes from it**.
6. Add your own number under **Settings > My account**.

To change the number or the token later, save the new details. The old number goes on sending until the new one has passed its test and you start it.

Meta charges for each code. Only Indian mobile numbers can sign in.

People with an account from the time of email sign-in who are still signed in see a reminder to add their number. The others need a link from the server.

To try it without WhatsApp on your own computer, set `LOGIN_TEST_CODE=123456` in `.env`. The app shows the code on the page. A server ignores this setting unless `LOGIN_TEST_PUBLIC=true`, which is for a test period only: anyone who knows the code can then open any customer's account.

## Card number (one WhatsApp number for all customers)

Customers send card photos to one number of yours. The sender's mobile number decides whose account a card is saved in. Set it up in **Super admin > Settings > Card scanning** on the live site, because Meta cannot reach a local copy.

1. Copy the callback URL and the verify token from that page into your Meta app, under **WhatsApp > Configuration**. Press **Verify and save**, then subscribe to `messages`. The page shows when Meta has confirmed the address.
2. Enter the WhatsApp Business Account ID, a permanent system user token (`whatsapp_business_messaging`, `whatsapp_business_management`) and the app secret, and choose the number. The app switches the number on if needed and tells Meta to send this account's messages here. It can be the number that sends sign-in codes. It cannot be an account that a customer has connected as their own.
3. In the Azure portal, create a **Computer Vision** resource. Copy its endpoint and one key from **Keys and Endpoint**. The app uses Image Analysis 4.0 where the region has it, and Read 3.2 elsewhere. Microsoft retires both on 25 September 2028, so another reader is needed before then.
4. Use **Try it** with a photo of a real card. Nothing is saved.

How a photo finds its account:

- A phone that somebody linked under **Settings > Cards from WhatsApp** comes first, then the mobile number a person signs in with. Administrators sign in by email, so they link a phone.
- The card goes to the workspace the person chose there, or else to the first one they may add contacts to.
- The first Indian mobile number on the card becomes the contact's mobile number. Other numbers go under Phone numbers. In the chat, `mobile: 9876543210` and `phone: 022 2345 6789` correct them.
- From any other number nothing is stored. The sender is told how to sign up, at most twice an hour.
- A card with a clear name and a clear number or email, for somebody not yet known, is saved at once. Every other card waits under **Card scans**. People can turn this off for themselves.
- A reply such as `designation: Sales Head` corrects the last card.
- The **Save to phone** button under a saved card answers with WhatsApp's own contact card. Its **Save contact** button puts the person in the phone's address book. A contact without any number with a country code gets no button.

Replies on this number do not count towards a customer's message limit, but Meta may bill your account for them. If Azure refuses the key or stays unreachable, the card is read on this server and the page shows the problem.

## Google

1. In [Google Cloud](https://console.cloud.google.com/), create a project and turn on the **Gmail**, **Google Sheets**, **People** and **Google Calendar** APIs.
2. Set up the OAuth consent screen with these scopes: `gmail.send`, `spreadsheets`, `contacts`, `calendar.events`, `openid`, `email`.
3. Create an OAuth client of type **Web application** with the redirect address `https://your-domain/api/v1/integrations/google/callback`.
4. Enter the client ID and secret in **Super admin > Settings > Google**, or set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

The scopes are sensitive, so Google has to verify the app before the public can use it without a warning. While the consent screen is in testing, only listed test users can connect and access ends after seven days.

- **Sheets** keeps one row per contact, found again by an ID column. The chosen tab must be empty, so nothing is overwritten.
- **Contacts** creates and updates people. If someone changed the person in Google too, the change waits as a conflict and a manager picks the version to keep.
- **Calendar** creates, moves and removes one event for each follow-up with a due time.

Disconnecting erases the stored tokens. Google ends all access of an account at once, so access is also withdrawn at Google when nothing else here uses that account. What is already in Google stays there.

## Email

This is the company email. Enter it in **Super admin > Settings > Company email**, or set `EMAIL_PROVIDER=smtp`, `EMAIL_FROM` and the `SMTP_*` settings. Any SMTP service works, including Gmail and Outlook accounts that allow SMTP sign-in. Set up SPF, DKIM and DMARC for the sending domain, or messages may go to spam.

This is only for messages from you and from the app itself. Emails to a customer's own contacts always need that person's mailbox. Signing in and inviting people do not need it.

To send an invoice, a payment message or a notice, open the customer under **Super admin > Workspaces** and choose **Send an email**. A PDF can be attached. The customer's admins can give an address for this in **Settings > Workspace**. Nothing is sent by itself, because there is no payment provider yet.

### A person's own mailbox

This is separate from the server's SMTP account. Each person connects their own address in **Settings > Email**, and emails to contacts then come from it. The access is checked first, stored encrypted and used only for sending.

- **Gmail and Google Workspace**: people sign in at Google, through the app described above. Mailboxes connected earlier with an app password go on working.
- **Hostinger, Zoho, GoDaddy or another mail server**: the mailbox password. Only public servers on port 465 or 587 are accepted. The server itself must be allowed to connect to those ports.
- **Outlook and Microsoft 365**: people sign in at Microsoft. In [Microsoft Entra](https://entra.microsoft.com/), register an app for accounts in any organisation and personal accounts, with the web redirect address `https://your-domain/api/v1/mailbox/microsoft/callback` and the delegated permissions `User.Read`, `Mail.Send` and `offline_access`. Create a client secret and enter both in **Super admin > Settings > Microsoft**, or set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`. The secret expires, so note the date.

A person can also turn on an email that follows every saved card. It goes once to each address, carries a link to stop, and never goes to someone who opted out.

## Card reading, AI and voice

- Azure Vision, once entered in the panel, reads every card, before the services below. See [Card number](#card-number-one-whatsapp-number-for-all-customers).
- `OCR_PROVIDER=local` reads cards on your own server. `google_vision` sends the photo to Google Cloud Vision with `OCR_API_KEY`.
- `AI_PROVIDER=anthropic` with `AI_API_KEY` sends the card photos to Anthropic and gets back a fixed set of fields. A value that is not found in the card's own text is marked as uncertain, so it has to be checked. It also writes meeting summaries, and translates cards to English for people who turn that on. The default model, `claude-opus-5-6`, requires 30-day data retention on the Anthropic side. An organisation with a zero-retention agreement should set `AI_MODEL=claude-opus-5-5`.
- `TRANSCRIPTION_API_URL` is the base address of any service with an OpenAI-style `/audio/transcriptions` endpoint, including one you host yourself.

A workspace admin can stop all of this for their workspace in **Settings > AI data sharing**. Cards are then read on this server only.

If an outside service fails, the scan shows the error and can be retried.

## Private files

`local` keeps files in a Docker volume. For S3 or a compatible service, set `OBJECT_STORAGE_PROVIDER=s3` and the `OBJECT_STORAGE_*` settings. Keep the bucket private: the app always serves files itself after checking who is asking.

## HubSpot, Zoho CRM and Salesforce

An admin connects them in **Settings > CRM sync**, where the steps for each are shown. Nothing has to be set on the server.

| CRM | What it needs | Where contacts go |
| --- | --- | --- |
| HubSpot | A service key, or a private app token, that may read and write contacts | Contacts |
| Zoho CRM | A Self Client's ID, secret and a fresh code with the scope `ZohoCRM.modules.leads.ALL` | Leads |
| Salesforce | The My Domain address and the key and secret of an app that uses the client credentials flow | Leads |

Copying is one way, from here to the CRM. Someone with the same email is updated, not added again, and an empty field here never clears a field there. These connections have been tested only against stand-ins, so try each with one contact first.

## CRM webhook

An admin adds an `https://` address in **Settings > CRM sync > Any other system** and picks events: `contact.created`, `contact.updated`, `task.created`, `task.updated`, `task.completed`. The signing secret is shown once. Private and internal addresses are refused.

Each request has these headers:

```
X-Cardloop-Delivery: <id, the same on every retry>
X-Cardloop-Timestamp: <seconds>
X-Cardloop-Signature: v1=<HMAC-SHA256 of "timestamp.body" with the secret, in hex>
```

To check a request in Node.js:

```js
const expected = "v1=" + crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
const ok = signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
```

Refuse timestamps older than five minutes, and ignore a delivery ID you have already handled. Any 2xx answer counts as received. Everything else is retried up to five times, and the log is on the same page.

## Maps and billing

`MAPS_PROVIDER=google` (with `MAPS_API_KEY`) or `nominatim` looks up city positions for **Nearby contacts**. Only a rounded position is stored, and an admin turns the page on first. Nominatim's public server has a strict usage policy.

Billing has no live provider. Plans and usage are recorded, checkout is off, and nothing can be charged. A provider would be added in `src/server/adapters/billing`.
