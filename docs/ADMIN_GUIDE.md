# Admin guide

## First day

1. Create your account. You own the workspace.
2. **Settings > Workspace**: set the time zone, the country for phone numbers without a country code, and how long to keep messages and photos.
3. **Team**: invite people. Without email set up, copy the link and send it yourself. It works once, only for that address.
4. **Integrations**: connect WhatsApp and Google when the server is ready for them.
5. Each teammate links their own phone in **Settings > WhatsApp assistant**.

## Team

- Change a role or turn off access in **Team**. Turning off access signs the person out at once. Their contacts and tasks stay.
- Only an owner can make someone an admin or owner.
- **Security log** in Settings shows who changed what.

## Templates

- **Refresh from Meta** loads the current list. Names, languages and statuses are Meta's own.
- **New template** submits to Meta. It shows **Pending** until Meta decides, and a rejection shows Meta's reason.
- **Preview and test** shows the filled message and sends it to your own linked number.
- Values are set by position, such as "Header {{1}}" or "Body {{2}}". Each can be fixed text or a field such as the contact's first name.

## Automations

1. **Templates > Automations > New automation**: pick an approved template, the sending number, who receives it and the values.
2. It starts turned off. Turn it on when you are ready.
3. After a card is saved, it sends once if the person agreed to WhatsApp messages. If it does not send, the contact's timeline says why.

Follow-up reminders on WhatsApp need an approved **reminder template** for teammates who have not written in the last 24 hours. Choose it in **Settings > Reminders on WhatsApp**.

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
| A CRM webhook failed | Read the error, fix the endpoint, then **Retry** |

**Disconnect** stops sending, withdraws access at Meta and erases the stored token. You choose whether to keep the message history.

## Failed work

**Background jobs** shows what is waiting and what failed after all automatic tries. **Try again** is safe: work that already finished is not repeated. A WhatsApp message marked **Uncertain** may have arrived. Check with the person before you send it again.

## Optional modules

**Settings > Optional modules** turns on meeting notes, nearby contacts, the digital profile, the event directory and referrals. Events and referral rewards are managed by a server administrator:

```bash
docker compose exec web node dist/admin-grant.js person@example.com
docker compose exec web node dist/admin-grant.js person@example.com --revoke
```

Only list events you are allowed to publish, in your own words, with the source and the date you checked it. The app records referral rewards but does not pay them.

## Someone forgot their password

With email set up, they use **Forgot your password?**. Without email there is no reset, so set up email before you invite many people.
