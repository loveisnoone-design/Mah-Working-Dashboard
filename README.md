# Freelance Calendar

A one-page calendar for freelance work: gigs, hours, earnings, deadlines, invoices and availability.

Open `index.html` in a browser. No build step or server needed. Data is saved in your browser's local storage, so use **Export backup** now and then (and **Import backup** to move to another browser or device).

## What it does

- **Month calendar.** Gigs are color-coded by client, deadlines show a ⚑ flag, busy days get an amber edge and days off are striped.
- **Gigs.** Client, date, start and end time, hourly or flat rate, hours worked (worked out from start and end if left empty), deadline, invoice status and invoice due date. Sent invoices with no due date default to net 30.
- **Ledger sidebar.** What's booked this month (paid, invoiced and not yet invoiced), hours, deadlines in the next 30 days, overdue or unbilled invoices, and the year's total per client.
- **Availability.** Click any day to mark it available, busy or off.

Keyboard: `←`/`→` change month, `n` adds a new gig.

## Hosting

It's static, so GitHub Pages (Settings → Pages → deploy from branch) or Netlify works as is.
