# WorkBae Office Checklist

A one-page mobile checklist for the WorkBae Coworking (Jaipur) office staff.
Open the link on any phone: no sign-in, no app.

- Staff ticks tasks; every tick/untick is saved on the server with India time.
- Photo tasks have a camera button; photos are shrunk to 1280px JPEG on the phone, then uploaded.
- The owner opens the same link to see live status. The page refreshes every 60 seconds and whenever the tab is reopened.
- Each day starts fresh automatically at **6 am India time** (`"resetAt": "06:00"` in `tasks.json`; change it there). Until 6 am the page still shows the previous day's ticks; after 6 am that day is in **History**. (An evening time such as `"23:00"` also works: then the next day's blank list opens at 11 pm.)

## Status page (for reminders)

`/api/status` shows in plain text what is still not done: tasks not ticked (with LATE after their time), tasks ticked without a photo, the members counts and the owner's rating.

- `/api/status`: the current day (e.g. for a 6:15 pm reminder)
- `/api/status?date=yesterday`: the previous day (e.g. for an 8:30 am reminder)
- `/api/status?date=2026-12-15`: any day. Add `&format=json` for JSON.

## History

History keeps today and the last 7 days (`"keepDays"` in `tasks.json`). With `"deleteOldDays": true`, older days are deleted for good once a day: ticks, log, rating, voice message and photos. Open owner notes are kept. Deleted days cannot be brought back.

## Alerts on the phone

On each phone (staff and owners), open the app, tap **Turn on** in the 🔔 box, then **Allow**. A test alert arrives straight away. Alerts come even when the app is closed:

- when a group of tasks passes its time with something not done (once per group per day; not on the days in `"noAlertsOn"`),
- when the owner rates the day or writes a note (staff phones only).

The server sends the alert when any phone has the app open, or at the 15-minute check in `.github/workflows/remind.yml` (GitHub can start it some minutes late). The sound is the phone's own notification sound.

- **Android:** Chrome → ⋮ menu → **Add to Home screen** (or **Install app**), open it from the home screen, tap **Turn on**, **Allow**.
- **iPhone (iOS 16.4 or newer):** Safari → **Share** → **Add to Home Screen** → **Add**. Open **Checklist** from the Home Screen, tap **Turn on**, **Allow**.

## Owner login and rating

Tap **👤 Owner** at the top and enter the PIN (it is remembered on that phone). Then tap 😞 Bad, 😐 Average or 😊 Good. The staff sees it at the top of the list and gets an alert. Tap the chosen one again to remove it. It also works on past days in History.

The PIN is chosen once with the private setup link; only a scrambled copy is saved. An `OWNER_PIN` environment variable in Vercel, if set, is used instead.

## Voice message

Under the rating, the owner can tap **Record voice message** (up to 2 minutes), listen to it, and send it. There is one per day; a new one replaces it. The staff gets an alert and a play button at the top of the list. It is deleted with the day after 7 days.

## Owner notes

In owner mode there is a **Note for staff** box: a message and an optional photo. The note shows in yellow at the top of the staff list
until the staff taps **Mark done** or sends a photo back. Done notes turn green and stay visible for that day; History shows them too.

After 10 wrong tries in an hour, owner login is blocked for that hour.

## Changing the tasks

Edit **`tasks.json`** (on GitHub: open the file → pencil icon → Commit changes).
Vercel redeploys by itself in about a minute.

- `sections` are the groups (Arrival, Morning cleaning …). `due` is the time in 24-hour format (`"14:00"` = 2 pm); after it, an unfinished group shows "Late". Leave `due` out for no deadline.
- `"from": "10:00"` with `due` shows a time window ("10:00 am to 11:00 am").
- `"onlyOn": { "weekdays": ["sat"], "weeksOfMonth": [2] }` shows a group only on the second Saturday of each month.
- Each task has an `id` (must be unique, never reuse an old one for a different task), a `title`, a `hint`, and `"photo": true` if it needs a photo.
- `"number": true` makes a task a number box (e.g. members on a floor): the staff writes the number and taps Save, which ticks it.
- Add `"screenshots": true` next to `"photo": true` when the staff should upload screenshots from the phone's gallery instead of taking a camera photo (e.g. the daily fast.com speed test for every Wi-Fi). Any photo button can take several pictures at once; they all go into the same task.
- Past days in History keep the task list they had on that day.

## How it is built

- `public/index.html`: the whole page (plain HTML + JavaScript).
- `api/*.js`: small Vercel functions: `state` (read a day), `tick`, `photo`, `days`, `note`, `rating`, `voice`, `status`, `owner` (PIN setup), `push` and `remind` (alerts).
- Data: Upstash Redis (via Vercel Marketplace). Photos: Vercel Blob.

Needs these environment variables (Vercel adds them when you connect the stores):
`KV_REST_API_URL`, `KV_REST_API_TOKEN` (Upstash Redis) and `BLOB_READ_WRITE_TOKEN` (Vercel Blob).

Note: anyone who has the link can tick tasks, so share it only with your staff.
