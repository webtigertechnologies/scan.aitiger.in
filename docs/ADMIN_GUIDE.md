# Admin guide

This guide is for the people who run a workspace. If you run the whole service, start with **Super admin** at the end.

## First day

1. Create your account. You own the workspace.
2. **Settings > Workspace**: set the time zone and the country for phone numbers without a country code. **Settings > Privacy and security**: set how long to keep messages and photos.
3. **Team**: invite people. Without email set up, copy the link and send it yourself. It works once, only for that address.
4. **Settings > Integrations**: connect WhatsApp, Google, email and your CRM when the server is ready for them.
5. Each teammate links their own phone in **Settings > WhatsApp follow-ups**.

## Team

- Change a role or turn off access in **Team**. Turning off access signs the person out at once. Their contacts and tasks stay.
- Only an owner can make someone an admin or owner.
- **Settings > Privacy and security** has the security log, which shows who changed what.

## Templates

- **Refresh from Meta** loads the current list. Names, languages and statuses are Meta's own.
- **New template** submits to Meta. It shows **Pending** until Meta decides, and a rejection shows Meta's reason.
- **Preview and test** shows the filled message and sends it to your own linked number.
- Values are set by position, such as "Header {{1}}" or "Body {{2}}". Each can be fixed text or a field such as the contact's first name.

## Automations

1. **Templates > Automations > New automation**: pick an approved template, the sending number, who receives it and the values.
2. It starts turned off. Turn it on when you are ready.
3. After a card is saved, it sends once if the person agreed to WhatsApp messages. If it does not send, the contact's timeline says why.

Follow-up reminders on WhatsApp need an approved **reminder template** for teammates who have not written in the last 24 hours. Choose it in **Settings > WhatsApp follow-ups**.

## Opt-outs

**Templates > Opt-outs** lists everyone who sent STOP and anyone you add. Removing someone needs an admin. Do it only if they asked.

## Connections

| What you see | What to do |
| --- | --- |
| Action needed, permission missing or access ended | **Connect WhatsApp** again and allow everything Meta asks for |
| Action needed, number could not be registered | Enter the number's two-step PIN and **Try the remaining steps again** |
| Restricted | Open WhatsApp Manager and follow Meta's steps |
| Google needs reconnecting | **Reconnect**. If it ends every week, the Google app is still in testing. |
| A Google conflict | Compare the two versions and choose one |
| A CRM needs attention | Open **Settings > CRM sync**, read the reason and **Connect again** |
| Someone's email needs to be connected again | They open **Settings > Email**. The password or access was changed at their provider. |
| A CRM webhook failed | Read the error, fix the endpoint, then **Retry** |

**Disconnect** stops sending, withdraws access at Meta and erases the stored token. You choose whether to keep the message history.

## What is personal and what is shared

In **Settings**, these belong to each person: email, selfie frame, front and back, duplicates, event tag, names, translation, appearance, WhatsApp messages, digital card and enquiries. The Google and CRM connections, the WhatsApp number, AI data sharing, retention and modules belong to the workspace, and an admin manages them.

## Failed work

**Settings > Background jobs** shows what is waiting and what failed after all automatic tries. **Try again** is safe: work that already finished is not repeated. A WhatsApp message marked **Uncertain** may have arrived. Check with the person before you send it again.

## Digital cards

Everyone builds their own card in **My profile**. To use their own domain, a person opens **Profile link and domain**, adds the domain, creates the two DNS records shown there and chooses **Check now**. The server gets the HTTPS certificate on the first visit. Taking away someone's access to the workspace closes their card at once.

| What you see | What to do |
| --- | --- |
| Waiting for DNS | The TXT record is missing or not visible yet. It can take up to a day. |
| Ownership confirmed | The CNAME or A record is missing or leads to another server. With Cloudflare, set it to "DNS only". |
| Connected to another card | Remove the older TXT record from the domain |

## Optional modules

**Settings > Workspace** turns on meeting notes, nearby contacts, the event directory and referrals. Events and referral rewards are managed by a server administrator (see **Super admin** below).

Only list events you are allowed to publish, in your own words, with the source and the date you checked it. The app records referral rewards but does not pay them.

## Someone cannot sign in

Everyone signs in with a mobile number and a code on WhatsApp. There is no email or password sign-in. Someone who lost their number, or whose account is from the time of email sign-in and has no number, needs a link made on the server:

```bash
docker compose exec web node dist/sign-in-link.js person@example.com
docker compose exec web node dist/sign-in-link.js 9876543210
```

The link signs that person in once, within 15 minutes. Whoever opens it is signed in as them, so first be sure who is asking, and send it to nobody else. They then set their number under **Settings > My account**. The admin log records every link.

Someone with an old account must use this link before they type their number on the sign-in page. Otherwise they get a second, empty account, and the number stays with it until that account is deleted.

## Super admin

For the owner of the service, to manage every customer's workspace. The account must exist and have an email address. Make it a server administrator on the server, then set its password:

```bash
docker compose exec web node dist/admin-grant.js person@example.com
read -rs P; printf %s "$P" | docker compose exec -T web node dist/admin-password.js person@example.com; unset P
docker compose exec web node dist/admin-grant.js person@example.com --revoke
```

Then sign in at `/admin` with the email and password. An administrator cannot sign in with a mobile code. To use another address than `/admin`, set `ADMIN_PATH` in `.env`, for example `ADMIN_PATH=our-own-name`; `/admin` is then not found. Change the password in the panel under **Settings**. Nobody can get this right from inside the app. Give it to very few people. Two-step sign-in is not built yet. The same right covers the event directory and referral rewards.

| Page | Use |
| --- | --- |
| **Overview** | Totals, WhatsApp connection states, which services have settings, and waiting or failed background work |
| **Workspaces** | Find a customer by workspace, person, mobile number or email. See its people, use, plan and connection states. Change its plan, suspend it or reactivate it, or send it an invoice, payment message or notice from the company email. |
| **People** | Find an account, or sign it out everywhere |
| **Settings** | The WhatsApp number for cards with its webhook, Azure Vision, the company's Meta, Google and Microsoft apps, the company email, and the WhatsApp number that sends sign-in codes. Steps: [INTEGRATIONS.md](INTEGRATIONS.md). |
| **Support** | Questions people sent from **Settings > Chat with support**. Your answer appears there and as an alert. The chat stays closed until the server has at least one administrator. |
| **Plans** | Limits on people, card scans and WhatsApp messages. The default plan also applies to workspaces without a plan of their own. |
| **Admin log** | Every change made here or with the command above. It stays after a workspace is deleted. |

You cannot open a customer's contacts, notes, messages or files here, and cannot sign in as them. Someone with access to the server itself can make a sign-in link for any account, as described above.

**Suspending a workspace** locks everyone in it out at once and shows them your reason. Its public profiles are hidden. Messages waiting to be sent are cancelled. Reminders, card reading and syncs wait. Incoming WhatsApp messages are still saved. Data retention and a deletion that an owner already asked for carry on.

**Reactivating** lets everyone back in and runs the reminders, card reading and syncs that waited. Cancelled messages are not sent, but can be sent again by hand. A workspace that a server administrator belongs to cannot be suspended.

The customer's own **Security log** shows a suspension, a reactivation or a plan change as made by "System".
