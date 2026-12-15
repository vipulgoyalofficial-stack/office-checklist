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

## Late-task reminders on the phone

On the staff phone, open the app and tap **Turn on** in the 🔔 box, then **Allow**. When a group of tasks passes its time with something not done, the phone shows a notification (once per group per day, never between midnight and 6 am).
The app checks every minute while it is open or in the background, so keep it open in the background (do not swipe it away). It cannot check when the app is fully closed.

- **Android:** Chrome → ⋮ menu → **Add to Home screen** (or **Install app**), open it from the home screen, tap **Turn on**, **Allow**.
- **iPhone (iOS 16.4 or newer):** open the page in Safari → **Share** → **Add to Home Screen** → **Add**. Open **Checklist** from the Home Screen, tap **Turn on**, **Allow**. (iPhone allows notifications only from the Home Screen app.)

## Owner rating

At the end of the page the owner (logged in with the owner PIN) taps 😊 Good, 😐 Average or 😞 Bad for the day. The staff sees it there; tap the chosen one again to remove it. It also works on past days in History.

## Owner notes

Owners tap **Owner login** at the bottom of the page and enter the owner PIN once (it is remembered on that phone).
They then get a **Note for staff** box: a message and an optional photo. The note shows in yellow at the top of the staff list
until the staff taps **Mark done** or sends a photo back. Done notes turn green and stay visible for that day; History shows them too.

The PIN is the `OWNER_PIN` environment variable in Vercel (Settings → Environment Variables). After changing it, redeploy.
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
- `api/*.js`: small Vercel functions: `state` (read a day), `tick`, `photo`, `days`, `note`, `rating`, `status`.
- Data: Upstash Redis (via Vercel Marketplace). Photos: Vercel Blob.

Needs these environment variables (Vercel adds them when you connect the stores):
`KV_REST_API_URL`, `KV_REST_API_TOKEN` (Upstash Redis) and `BLOB_READ_WRITE_TOKEN` (Vercel Blob).

Note: anyone who has the link can tick tasks, so share it only with your staff.
