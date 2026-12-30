# Product

## The main path

1. A teammate sends a card photo to the workspace's WhatsApp number, or uploads it in **Card scans**.
2. The worker reads it. Nothing is guessed: a field that was not found stays empty, and an uncertain one is marked.
3. The teammate corrects and saves it. A likely duplicate (same phone, email or name) is shown first, with the choice to update the saved person.
4. Notes, `#tags`, files and a follow-up are added.
5. The reminder arrives in the app, and on WhatsApp or by email if set up. It can be completed from either place.

## Roles

| | Owner | Admin | Manager | Member | Viewer |
| --- | --- | --- | --- | --- | --- |
| Read contacts, tasks, inbox, reports | ✓ | ✓ | ✓ | ✓ | ✓ |
| Scan, edit contacts and tasks, reply, export CSV | ✓ | ✓ | ✓ | ✓ | |
| Templates, automations, opt-outs, sync conflicts | ✓ | ✓ | ✓ | | |
| Connections, team, settings, workspace export, audit, failed jobs, erase a contact | ✓ | ✓ | | | |
| Make someone an admin, delete the workspace | ✓ | | | | |

A person can belong to several workspaces and switch between them. A workspace always keeps at least one owner.

Separate from these roles, a **server administrator** runs the service. They have a super admin panel at `/admin` for workspaces, plans, suspension and accounts, but cannot see customers' contacts or messages. See [ADMIN_GUIDE.md](ADMIN_GUIDE.md#super-admin).

## What is in the app

- **Today**: due and overdue follow-ups, new contacts, recent activity, and anything that needs attention.
- **Card scans**: front and back photos, a confidence mark on each field with the side it came from, read again, correct, save, discard. One card per upload unless the workspace allows several.
- **Contacts**: search, filters, sorting, bulk tag, assign, archive and export. Each contact has notes, files, follow-ups, a timeline, WhatsApp permission, merge, vCard and erase. Excel and CSV import has column mapping and a preview of duplicates. A contact has one **mobile number**, always Indian and saved as `+91` and ten digits without spaces (`+919876543210`), which WhatsApp messages go to. Landlines, foreign numbers and further mobile numbers are kept under **Phone numbers**. A card, an import file or a new entry is sorted by the same rule.
- **Search in plain words**, such as "hot leads I met at Food Expo". It turns the words into the ordinary filters and shows which it used. It only ever looks in the current workspace.
- **Follow-ups**: list and calendar, owners, priorities, history, and sentences such as "remind me to call Priya next Tuesday at 3". An unclear time is asked about, never assumed.
- **WhatsApp inbox**: threads with delivery and read state, assignment, labels, private notes, contact linking, resolve and reopen, replies, approved templates and files. A failed message shows Meta's reason and a **Send again** button.
- **Templates and messaging**: Meta's own names, languages, statuses and reasons, preview, value mapping, sending a test to your own number, submitting new templates, automations, message log (the last 7 days), opt-outs and email templates.
- **My profile**: every person, in every role, has a digital card to build, with a live preview beside the form. It holds personal and business details, a photo or short video, contact and social links, custom buttons, products, a GST number, UPI and bank details, a Google reviews link and an inquiry form. The card is private until its owner chooses **Publish**. It then has a personal link (`/p/name`), a QR code, a contact file and a view count, and can also open at the person's own domain. An inquiry becomes a contact owned by that person, or a note if the phone or email is already known.
- **After a scan**: send a ready-made WhatsApp message (WhatsApp opens with the text, the person presses send), take a selfie with the person's frame, or let an email go out by itself from their own mailbox.
- **Settings** holds everything that can be set up, in groups: Integrations (email, selfie frame, Google, file import, WhatsApp, CRM sync), My profile (card, visits, enquiries, asking visitors), Preferences (front and back, duplicates, event tag, names, translation, light or dark), Sharing (WhatsApp messages), Support (chat, privacy, AI data sharing, fair use), and Account and workspace.
- **Reports and Team.**
- **Optional modules, off until an admin turns them on**: meeting notes, nearby contacts, event directory, referrals.

## The WhatsApp assistant

A teammate links their phone once in **Settings** by sending the code shown there. After that the workspace number answers them:

| Send | Result |
| --- | --- |
| A card photo, with or without a caption | Reads it and asks to save, add the back or discard. Once saved, **Save to phone** sends a contact card that the phone can save |
| `note Wants a demo` | Adds a note to the last contact |
| `#expo2026 #hot` | Tags the last contact |
| `remind me to call Priya on Friday at 4 pm` | Creates a follow-up |
| `find hot leads in Pune` | Lists matches |
| `assign to Ravi` | Assigns the last contact |
| `tasks`, `menu` | Open follow-ups, help |

"The last contact" is forgotten after ten minutes. After that the assistant asks who you mean. Messages from linked teammates never appear in the shared inbox.

## Rules for sending

- One recipient at a time, always from the workspace's own number.
- Ordinary messages only within 24 hours of the person's last message. After that, only an approved template.
- A template to someone who has not written in the last 24 hours needs a recorded opt-in.
- `STOP` and similar words opt a person out at once, and `START` opts them back in.
- An automation sends one template once per saved card. It starts turned off and follows the same rules.
- If the connection breaks while a message is being sent, it is marked **Uncertain** and never repeated by itself.

## Limits

- Bulk WhatsApp campaigns are not included.
- A GST number is checked for how it is written, including its check character, but not against the government's register. Google reviews are linked, not copied onto the card. Payments go directly to the person: the app does not see or confirm them.
- New templates can have a text header, body, footer and buttons. Media-header templates made in WhatsApp Manager can be sent, but not created here. Authentication, carousel, flow and catalogue templates are shown as unsupported.
- Without an AI service, cards are parsed by rules, in English. Decorated or low-contrast cards need more correction.
- Voice notes are stored but only turned into text when a transcription service is set up.
- Email send errors are shown. Bounces that arrive later are not collected.
- Billing has a plan and usage model but no checkout. Two-step sign-in has a place in the data model but no screen.
- Google Sheets, Contacts and Calendar are written to. Calendar changes made in Google are flagged as conflicts, not imported. Meeting bots are not included.
- The interface is in English. Dates follow each person's own format and time zone.
