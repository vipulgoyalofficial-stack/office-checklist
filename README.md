# WorkBae Office Checklist

A one-page mobile checklist for the WorkBae Coworking (Jaipur) office staff.
Open the link on any phone: no sign-in, no app.

- Staff ticks tasks; every tick/untick is saved on the server with India time.
- Photo tasks have a camera button; photos are shrunk to 1280px JPEG on the phone, then uploaded.
- The owner opens the same link to see live status. The page refreshes every 60 seconds and whenever the tab is reopened.
- Each day starts fresh automatically at **11 pm India time** (`"resetAt": "23:00"` in `tasks.json`; change it there). After 11 pm the page shows the next day's blank list; that day's ticks stay in **History**.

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
- Add `"screenshots": true` next to `"photo": true` when the staff should upload screenshots from the phone's gallery instead of taking a camera photo (e.g. the daily fast.com speed test for every Wi-Fi). Any photo button can take several pictures at once; they all go into the same task.
- Past days in History keep the task list they had on that day.

## How it is built

- `public/index.html`: the whole page (plain HTML + JavaScript).
- `api/*.js`: small Vercel functions: `state` (read a day), `tick`, `photo`, `days`.
- Data: Upstash Redis (via Vercel Marketplace). Photos: Vercel Blob.

Needs these environment variables (Vercel adds them when you connect the stores):
`KV_REST_API_URL`, `KV_REST_API_TOKEN` (Upstash Redis) and `BLOB_READ_WRITE_TOKEN` (Vercel Blob).

Note: anyone who has the link can tick tasks, so share it only with your staff.
