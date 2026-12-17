# Show Calendar

A calendar for freelance live-event work: holds and confirmed jobs, day rates in Thai baht, warnings about clashes, and reminders. It runs entirely in your browser and works offline. Syncing with Google Calendar is optional.

## Opening it

It needs a web address (not a file opened by double-click) for notifications, offline use and Google sign-in.

- **On your computer:** run `python3 -m http.server 8000` in this folder, then open <http://localhost:8000>.
- **On your phone:** host it for free on GitHub Pages (repo Settings → Pages → deploy from branch) or Netlify, open the address, then use **Add to Home Screen** to install it like an app.

Data is saved in the browser you use. Use **Export backup** now and then, and **Import backup** to move to another device.

## Your brief

The dark card at the top is a short brief for your next job day: call time and venue, whether the day runs long enough for the long-day fee, what kit is still unpacked, and who to call. It is written from the job card by fixed rules, so it is only as complete as the job card.

## Jobs

Each job has a status, a system size and one or more days.

| Status | On the calendar |
|---|---|
| 1st hold (pencil) | Yellow, dashed |
| 2nd hold | Orange |
| Confirmed | Solid green |
| Invoiced | Blue |
| Paid | Grey |

Each day is a show, load-in / rehearsal, travel or dark day, with optional call and wrap times and a tick for the playback system. The job card also holds site contacts (with a Call button), travel and hotel details, tech spec, a packing list with packed and back ticks, and notes.

## Rates

Set under **Rates and reminders**. The defaults:

| Item | Default |
|---|---|
| Small system | ฿5,000 per day + 3% |
| Big system | ฿8,000 per day + 3% |
| Overseas | ฿10,000 per day + 3%, plus ฿2,000 transport once per job |
| Standard day | 12 hours |
| Long day (over 12, up to 14 hours) | + ฿2,000 |
| Longest day | 14 hours (longer days get a warning) |
| Playback system (Mac Studio) | ฿3,500 per day |
| Travel and dark days | 50% of the day rate |

The 3% is added to the whole total: day rate, long-day fee, playback system and transport. Ticks in settings can leave any of the last three out.

A job can carry a **discount**, in baht or as a percentage. It comes off the
subtotal, the 3% is then worked out on what is left, and the quotation and
invoice show it as its own line.

## Warnings

The **Needs attention** panel lists two jobs on one date, the playback system on two jobs at once, less than 10 hours' rest between a wrap and the next call, days over the maximum, holds about to end, overdue invoices and finished jobs not yet invoiced.

## Reminders

- The evening before a job starts (18:00 by default).
- Two hours before each call time.
- When a hold ends.
- The day after a job finishes (send the invoice), when an invoice is due and the day after.

Reminders show inside the app, and as system notifications once you click **Turn on notifications**. A web app can only notify you while it is open or installed and running. For alerts that always arrive, either:

- connect Google Calendar (below), which puts an alert on every job day, or
- use **Add to phone calendar** on a job card, which downloads a calendar file with alarms.

## Google Calendar sync (optional)

Click **Connect Google Calendar** and follow the steps in the dialog to create a free OAuth client ID in Google Cloud Console.

- Every job day becomes a Google Calendar event with venue, details and an alert before the call. Holds are titled "1ST HOLD: …".
- Changes sync every 30 seconds while the app is open.
- Moving a job day in Google Calendar moves it here. Other edits made in Google are overwritten by the app.
- Deleting a job's event in Google does not delete the job; the event is put back. Delete jobs in the app.
- Your other Google events show as grey blocks, and you can turn one into a job from the day view.
- Google sign-in lasts an hour. After that, the first click on the page renews it.

Keyboard: `←` / `→` change month, `n` starts a new job.

## Paperwork

Open a saved job and choose **Create paperwork**. The quotation (or invoice) is
filled in from the job: client, venue, dates, each kind of day, playback,
overtime, transport and the total. Change the job and the document follows.

- Each document gets a number such as `QT-2026-001`; you can change it.
- **Language**: Thai (with small English labels) or English throughout,
  including the terms, dates and the amount in words. English copies are
  named and filed with `EN` so both can be kept.
- **Payment terms** on a quotation: a deposit (any percentage) with the rest
  due a set number of days after the job, or the full amount after the job.
  The payment box and term 5 on page 2 follow the choice.
- **Your details** hold your name in Thai and English, address in both,
  phone and bank account. They print in the From block and the bank line.
- **Share PDF**, **Save PDF** or **Print**. Page 2 carries the terms, the
  sign-off boxes.
- **Save to Drive** files the PDF in Google Drive under
  `Show Calendar / <year>`, and the job card keeps a link to it. Saving the
  same document again replaces the file. See Google Drive below.
- **Issue this copy** keeps the document exactly as it is now, so you can see
  what was sent after the job changes. The first copy issued is the original.
  When the job changes and you issue it again, the document number stays the
  same and the copy becomes revise 1, then revise 2, 3 and so on: the file is
  named `QT-2026-001 revise1 <job>.pdf` and the page carries a small
  "Revise 1" mark. An issued copy can be opened, exported and deleted, but
  not edited; the working copy keeps following the job. With Google Drive
  connected, each issued copy is also filed there as its own PDF.
- Your own details (name, bank, tax ID) are part of your calendar, so they
  follow you to your other device and into the backup file.

## Sync across devices

Open **More** (or the right column on desktop) and sign in with the calendar's
username and password. There is one account, and it can be signed in on two
devices at a time. Signing in on a third asks which of the two to sign out
first; jobs already on that device stay on it.

Jobs, rates, reminder settings, paperwork details and saved document versions
stay the same on both devices and update within a few seconds. Changes made
offline are merged in when you are back online.

## Income tax estimate

Under Money. It forecasts this year's income from the calendar and works out
Thai personal income tax on it, and it recalculates whenever a job is added,
changed, confirmed or paid:

- income = earned so far + booked from this month on + a forecast for the
  months ahead (each is expected to reach your usual month, taken from the
  last 12 finished months, unless more is already booked);
- net income = income less your deductions (100,000 to start with; change it
  in the panel);
- tax = the stepped rates from 0% to 35%, or 0.5% of income if that is larger
  and more than 5,000;
- less what clients withhold (3% to start with), leaving what is still to pay
  or to claim back, and a monthly amount to set aside.

Income counts in the year of a job's last day; holds are left out. It is an
estimate for planning, not a filing.

## Completing a job

A confirmed job has a **Complete job** button. It opens the complete report:
four headings (Setup, Rehearsal, Day, Gears), each with notes and photos as
proof of work. Photos can be added on any day of the job; they are resized
and filed in the job's folder in Google Drive. **Complete job** marks the job
completed and moves its Drive folder to Complete event. **Reopen job** moves
it back. Completing is separate from invoicing and payment.

## Google Drive

Paperwork, job photos and a weekly backup of the whole calendar are filed in
one Google account's Drive. No device signs in to Google: a small Apps Script
(`backend/Code.gs`) runs in that Google account and does the filing, and it
only accepts a device that is signed in to the calendar.

```text
Mah freelance app/
  Show Calendar/
    <year>/<first day and job name>/     open jobs
      Quotation/   Invoice/
      Complete report/Setup | Rehearsal | Day | Gears/
    Backups/                              12 newest weekly backups
  <year>/Complete event/<first day and job name>/   after Complete job
```

A job's folder follows the job: renaming the job renames it, completing moves
it. Photos are viewable by anyone who has their link, so the app can show
them; paperwork is not shared.

Set up once, on a computer signed in to that Google account:

1. Open script.google.com, start a new project, and replace everything in the
   editor with `backend/Code.gs` (the app has a **Copy the script** button
   under More, Google Drive).
2. Deploy, New deployment, Web app. Execute as **Me**, access **Anyone**.
   Allow the permissions Google asks for.
3. Copy the web app link (it ends in `/exec`) and paste it under More,
   Google Drive, then **Connect**. The other device picks the link up by
   itself.

When the script changes, the app says so under Google Drive: copy the new
script over the old one, then Deploy, Manage deployments, edit, **New
version**. The link stays the same.

## Two looks

The app has two looks, and both always carry the latest changes:

- **Demo A**: warm glass look.
- **Demo B**: dusk look with a countdown to the next call.

Open **More** (or the bottom of the right column on desktop) and use **Look** to switch. The `demo-a/` and `demo-b/` links open the app in that look.
