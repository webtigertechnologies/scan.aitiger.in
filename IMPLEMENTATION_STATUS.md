# Implementation status

Last updated: 30 December 2026

**No outside service is connected.** Meta, Google, SMTP, AI and S3 code has been tested only against stand-ins or not at all, as listed below. Nothing here has exchanged a message with real WhatsApp.

## Plan

1. ✓ Project, data model, accounts, roles, audit
2. ✓ Contacts, notes, tags, duplicates, CSV, vCard
3. ✓ Card scanning, checking and saving
4. ✓ Follow-ups, reminders, calendar, plain-language dates
5. ✓ Meta onboarding, webhooks, templates, inbox, automations, assistant
6. ✓ Google, email, CRM webhooks, storage, maps, billing model
7. ✓ Dashboard, reports, team, settings, failed jobs, optional modules
8. ✓ Docker, HTTPS, backup, restore, documentation
9. ✓ Super admin panel: workspaces, plans, suspension, accounts, admin log
10. ✓ Everything under Settings: own mailbox, selfie frame, CRM sync, preferences, analytics, enquiries, support
11. ✓ Signing in with a mobile number and a code, and the company number that sends it
12. Waiting: real credentials, then a live check of each service

## How each part was checked

| Part | Checked by |
| --- | --- |
| Accounts, roles, separate workspaces, contacts, import, export, merge, tasks, reminders | Automated tests against the production build, and by hand in a browser |
| Super admin panel, suspension, plan limits | Automated tests against the production build, and by hand in a browser. The password reset email was **not** sent, because no mail service is connected. |
| Card photo to saved contact | Real reading on this server with generated card images. **Not tried on photos of real cards.** |
| WhatsApp connection, webhooks, templates, sending, statuses, media, opt-out, assistant, automation | Automated tests against a **local stand-in** for Meta. Meta's own window was never opened. |
| Google Sheets, Contacts, Calendar | Automated tests against a **local stand-in** |
| CRM webhook | Address checks and signing are tested. No delivery to a public endpoint was made. |
| Docker Compose with HTTPS, migrations, health checks, non-root user | Run in full with a local certificate. **Not run on a public server or domain.** |
| Backup, restore, key rotation | Run on real data. After deliberate damage the restore matched the original. |
| My profile: digital card, public page, inquiries | Automated tests, and by hand in a browser at desktop and phone size |
| Own domain for a card | Tested with a **stand-in for DNS** and with Caddy using a local certificate. **No real domain has been connected.** |
| Own mailbox (password and Microsoft sign-in), email after a scan, HubSpot, Zoho CRM, Salesforce | Automated tests against **local stand-ins**. No real mailbox or CRM has been connected. |
| Mobile sign-in, company number for codes | Automated tests with the fixed test code and against a **local stand-in** for Meta, and by hand in a browser. **No code was ever sent on real WhatsApp.** |
| Preferences, selfie frame, Excel import, visits, enquiries, support chat, light and dark | Automated tests, and by hand in a browser at desktop and phone size |
| Translating cards | One test against a **stand-in** for Anthropic. Never run on a real card. |
| Server SMTP, Anthropic, Google Vision, transcription, S3, maps | Written, but **never run** against a real or stand-in service |

Test totals: 91 unit tests and 93 full-app tests.

## Needed from the owner

| For | Needed |
| --- | --- |
| Going online | A VPS, a domain, privacy notice and terms |
| WhatsApp | Meta app ID, a **newly reset** app secret, Embedded Signup configuration ID, Advanced Access for `whatsapp_business_management` and `whatsapp_business_messaging`, a test number, payment method |
| Mobile sign-in | The company's own WhatsApp Business Platform number, a permanent access token and an approved authentication template |
| Google | OAuth client ID and secret, then Google's verification |
| Email | SMTP account and DNS records |
| Outlook mailboxes | A Microsoft app registration |
| HubSpot, Zoho CRM, Salesforce | An account at each one you want to offer, to try it for real |
| Support chat | Someone who is super admin and answers |
| Fair use | Your own limits and terms. The page shows only the plan and use the app already counts. |
| AI, voice, Vision (optional) | API keys |
| S3 storage, maps (optional) | Bucket and keys, map key |
| Billing | A provider, prices and terms. The checkout then has to be built. |

Steps for each are in [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md). Do not reuse any credential that was ever pasted into a chat or shown in a screenshot.

## Not built

- Checking a GST number against the government's register (needs a paid service)
- Showing Google ratings on a card (needs a Google Places key)
- WhatsApp campaigns to many people, message sequences and flows
- Checkout and payments
- Inviting a teammate by mobile number. Invitations go to an email address, and the invited person makes an account with it.
- Signing in with numbers from outside India
- Two-step sign-in (only prepared in the data model)
- Collecting email bounces that arrive later
- Creating templates with media headers, and carousel, authentication, flow or catalogue templates
- Reading changes back from Google Sheets or importing events from Google Calendar
- Reading changes back from HubSpot, Zoho CRM or Salesforce
- A public or shared link to a contact list. Google Sheets sharing or a download does this.

## Decisions made on the way

- The product is called AITIGER. `APP_NAME` changes the name in the app. Internal names (database, containers, folders, webhook headers) still say `cardloop`, so that running copies and connected services keep working.
- Mobile sign-in stays hidden until a super admin has connected and tested the company number. Email and password always keep working, so nobody is locked out before that.
- Codes have six digits. The fixed test code works only when the app's address is localhost.
- PostgreSQL holds the truth and Redis only the queue, so losing Redis loses no work.
- A message whose result is unknown is never sent again without a person's decision.
- Every card is checked by a person before it becomes a contact.
- One Docker image runs the web app, the worker and the migrations.
