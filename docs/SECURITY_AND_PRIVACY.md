# Security and privacy

This describes what the software does. It is not a certification and not legal advice. The public pages `/privacy`, `/terms` and `/data-deletion` tell customers the same in plain words. The company's name, address and email on them are in `src/lib/company.ts`. When you change what the app collects, shares or keeps, change those pages too. Have a lawyer check them.

## What goes where

| Data | Kept in | Sent to |
| --- | --- | --- |
| Accounts, contacts, notes, tasks, messages | PostgreSQL | |
| Card photos, attachments, received media, recordings, exports | Private file store | |
| Waiting jobs, rate-limit counters | Redis (record IDs, not contact data) | |
| WhatsApp messages and media | PostgreSQL and file store | Meta, for that customer's own account |
| Card photos sent to the company's card number | PostgreSQL and file store, in the sender's workspace only. Nothing from unknown numbers | Meta, through the company's own number |
| Mobile numbers and codes for signing in | PostgreSQL (codes only as a hash) | Meta, through the company's own number |
| Card photos | | Microsoft Azure, Google Cloud Vision or Anthropic, **only if turned on** |
| Voice notes, recordings | | The transcription service, **only if turned on** |
| Contacts and follow-ups | | Google, a CRM, a webhook or a mail server, **only if connected** |

With the default settings, card reading stays on your server.

## Protections

- **Separate workspaces.** Every request is tied to the signed-in workspace, and every record is looked up by both its ID and that workspace. A guessed ID gives "not found". The tests cover this for contacts, notes, tasks, files and conversations.
- **Super admin.** The only code that looks across workspaces for a person is in `src/server/services/platform.ts`. It returns account names and emails, counts and states, never contacts, messages, files or tokens. The right is given only by a command on the server and checked on every request. Everyone else gets the administrators' sign-in page, and the panel's API answers "not found". The support chat (`support.ts`) shows only what people wrote to support. The panel has no way to sign in as a customer. Someone with access to the server could do so with a sign-in link, and that is logged.
- **Sign-in.** Customers sign in only with a code sent to a mobile number, never with a password. Sessions are random, stored only as a hash, last 30 days, and use an `HttpOnly`, `SameSite=Lax`, `Secure` cookie. Changing the number or deleting the account needs a sign-in from the last ten minutes. An account without a number can add its first one at any time while signed in.
- **Sign-in links.** A command on the server makes a link that signs in one person, once, within 15 minutes. Only its hash is stored, and the admin log records it. The app itself has no way to make one.
- **Sign-in codes.** Six digits, valid for 5 tries and for 5 minutes, or as long as the template tells people, at most 10, stored only as a keyed hash. A code belongs to the browser request that asked for it. Each number can get 5 codes an hour and 10 a day. The answer does not reveal whether a number has an account until the code is right. Whoever controls the number controls the account, so a number that a phone company gives to someone else opens the old owner's account until they change it.
- **Fixed test code.** With `LOGIN_TEST_CODE` anyone can open any customer's account by its number. Off localhost the app ignores it unless `LOGIN_TEST_PUBLIC=true`, which is for a test period without real customers. The page then does not show the code. It never opens an administrator's account, and it stops once a company number sends codes. Before real customers arrive, turn it off and delete accounts made with it, because nobody proved those numbers.
- **Administrator sign-in.** Administrators sign in with an email and a password on a page of their own, not with a mobile code. Passwords are stored as scrypt hashes, and the first one is set by a command on the server. Tries are limited by address and by email. `ADMIN_PATH` can give the panel a private address. That only keeps passers-by away: the password is what protects it, so it must be long and not guessable.
- **Company number.** Its access token and app secret are encrypted, never shown again, and used only for sign-in codes.
- **Customers' own Meta apps.** Their app secret and token are stored encrypted. A customer can sign any event with their own secret, so such an event counts only for that workspace's connections of that app.
- **Requests.** Input is checked on the server. A write must come from the app's own address. Pages use a strict content security policy with a new code on every request, and Meta's script is allowed only on the page that connects WhatsApp.
- **Files.** The real type is read from the content, not the name. Sizes are limited. Files are served only after a permission check. The one public kind is a picture or video on a published card, and card pictures are redrawn first, which removes hidden details such as the place.
- **Outgoing webhooks.** Only public `https` addresses. The address is checked again at the moment of connecting, and redirects are not followed.
- **Mail servers and CRMs.** Only public mail servers on two mail ports, checked and connected by the same address. CRM addresses must belong to that CRM, and redirects are not followed.
- **Card domains.** A domain opens a card only after a DNS record proves who controls it. On such a domain visitors reach that card and none of the app's pages.
- **CSV.** Cells that a spreadsheet could run as a formula are neutralised.
- **Containers.** The app runs as a user without special rights. The databases are not reachable from outside.

## Secrets

- **Company apps and email.** What administrators enter in Super admin > Settings is encrypted in the database and never sent back to a browser, except the webhook verify token, which has to be pasted at Meta. Every change is in the admin log.
- The other server secrets are only in `.env`, which git ignores. Give it mode 600.
- Each workspace's Meta token, two-step PIN, Google, CRM and mailbox access and webhook secret are encrypted with AES-256-GCM. Each value is tied to its workspace, so a copied row does not decrypt elsewhere.
- Tokens are never sent to the browser. Logs remove them, along with passwords and cookies.
- Never paste a secret into a chat, ticket or screenshot. If one was ever shared that way, replace it before use.

### Replace secrets

| Secret | How |
| --- | --- |
| `ENCRYPTION_KEY` | Make a backup. Move the current value to `ENCRYPTION_KEY_PREVIOUS`, put `openssl rand -base64 32` in `ENCRYPTION_KEY`, run `docker compose up -d`, then `docker compose exec web node dist/rotate-key.js`. Empty `ENCRYPTION_KEY_PREVIOUS` and run `docker compose up -d` again. Older backups still need the old key. |
| `SESSION_SECRET` | Change it and restart. Everyone signs in again, and open invitations and reset links stop working. |
| `META_APP_SECRET` | Reset it in Meta's dashboard and save it at once in **Super admin > Settings**, or in `.env` with a restart. In between, Meta's calls are refused and Meta tries again later. |
| `POSTGRES_PASSWORD` | `docker compose exec postgres psql -U cardloop -c '\password'`, then update `.env` and restart. |
| Google, SMTP, AI and storage keys | Create the new key, save it in **Super admin > Settings**, or in `.env` with a restart, then delete the old key. |

Replace them once a year, and immediately when someone with access leaves.

## Consent

- **WhatsApp.** Opt-in is recorded with who, when and how. Templates to people who have not written recently need it. `STOP` works at once and overrides an earlier opt-in.
- **Meetings.** A recording or transcript can be added only after someone records that the participants agreed. The meeting can have a deletion date.
- **Digital cards.** Private until the owner publishes. Daily totals are kept (visits, buttons pressed, kind of device, kind of source), never who looked. If the owner turns on "Ask visitors who they are", a visitor may leave their details or skip the form. The inquiry form says who receives the details. An inquiry is not a WhatsApp opt-in.
- **Email after a scan.** Off until a person turns it on. Each address gets it once, with a link to stop that works for the whole workspace.
- **AI data sharing.** An admin can turn it off. Photos and recordings of that workspace then never leave this server for reading or translation.
- **Nearby contacts.** Off until an admin turns it on. Only a rounded city position is stored.

## How long data is kept

| Data | Kept |
| --- | --- |
| Contacts, notes, tasks | Until erased. Archiving hides a contact and can be undone. |
| Messages; card photos and received files | Until erased, or the number of days set in **Settings > Privacy and security** |
| Message log | 7 days. What the assistant sent is then deleted. Messages to customers leave the log but stay in their conversation, as above. |
| Raw events from Meta | 7 days once handled, 30 at most |
| Outgoing webhook log | 30 days |
| Finished sync records | 14 days |
| Workspace export file | 7 days |
| Audit history | As long as the workspace |
| Backups | 14 days by default. Erased data stays in older backups until then. |

Clean-up runs once a day.

## Export and deletion

- **One contact**: an admin uses **Erase** on the contact. The record, notes, files and permission history go. So do that person's WhatsApp threads, card scans and emails. The audit history keeps only that a contact was erased, not who it was.
- **Own account**: **Settings > Privacy and security**. The last owner of a workspace has to hand it over or delete it first.
- **Whole workspace**: **Settings > Privacy and security > Export everything** makes one JSON file with every record and a list of the files. Credentials are left out. **Delete this workspace** erases everything after 7 days and can be cancelled until then. Access at Meta and Google is withdrawn first.
- Data already copied to Google, a CRM, Meta or an email inbox has to be deleted there.

## Audit history

Sign-ins, failed sign-ins, role and team changes, assignments, exports, message sends, connection changes, settings and deletions are recorded with the person, time and address. Admins see the latest in **Settings > Privacy and security**.

What server administrators change is also kept in a separate admin log, which holds the workspace name or account email and outlives a deleted workspace. Suspensions and plan changes appear in the customer's own log too.

## If something goes wrong

1. Stop access: `docker compose stop caddy`.
2. Save the evidence: `docker compose logs > incident.log` and a backup.
3. Replace the secrets above. In Meta and Google, withdraw access if tokens may have leaked.
4. Read the audit history, fix the cause and start again.
5. Tell affected people and authorities where the law requires it.
