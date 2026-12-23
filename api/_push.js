// Phone notifications (Web Push): they arrive even when the app is closed.
const crypto = require('crypto');
const webpush = require('web-push');
const { PREFIX, TASKS, TZ, calendarDateIST, todayIST, key, parseHash, tasksForDate } = require('./_lib');

const SUBS_KEY = `${PREFIX}:push`;    // phone id -> { sub, owner, at }
const VAPID_KEY = `${PREFIX}:vapid`;  // this app's own signing keys, made once
const MAX_PHONES = 30;

async function getVapid(r) {
  let raw = await r.get(VAPID_KEY);
  if (!raw) {
    await r.set(VAPID_KEY, JSON.stringify(webpush.generateVAPIDKeys()), { nx: true });
    raw = await r.get(VAPID_KEY);
  }
  return JSON.parse(raw);
}

const phoneId = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 32);

// Only the browsers' real push services, so the server can't be pointed elsewhere.
function validSub(sub) {
  if (!sub || typeof sub.endpoint !== 'string' || sub.endpoint.length > 1000) return false;
  if (!sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return false;
  let u;
  try { u = new URL(sub.endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.port
    && /^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(u.hostname);
}

// Sends one message to all phones (or those chosen by "only"). Phones that
// removed the app are forgotten. Never throws: a failed alert must not stop the app.
async function notify(r, message, only = () => true) {
  try {
    const all = Object.entries(parseHash(await r.hgetall(SUBS_KEY))).filter(([id, p]) => p && p.sub && only(p, id));
    if (!all.length) return 0;
    const v = await getVapid(r);
    const vapidDetails = { subject: 'https://workbae-checklist.vercel.app', publicKey: v.publicKey, privateKey: v.privateKey };
    const results = await Promise.all(all.map(async ([id, p]) => {
      try {
        await webpush.sendNotification(p.sub, JSON.stringify(message), { vapidDetails, TTL: 3 * 3600, urgency: 'high', timeout: 8000 });
        return 1;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) await r.hdel(SUBS_KEY, id);
        else console.error('push failed', e.statusCode || e.message);
        return 0;
      }
    }));
    return results.reduce((a, b) => a + b, 0);
  } catch (e) { console.error('notify', e); return 0; }
}

function dueText(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

// Groups past their time with something not done, leaving out those already alerted.
function lateGroups(tasks, status, alerted, now = new Date()) {
  const date = todayIST(now);
  if (date !== calendarDateIST(now)) return [];   // between midnight and the new list
  const wd = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(date + 'T00:00:00Z').getUTCDay()];
  if ((TASKS.noAlertsOn || []).includes(wd)) return [];
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  const nowMin = (+p.find((x) => x.type === 'hour').value % 24) * 60 + +p.find((x) => x.type === 'minute').value;
  const out = [];
  for (const s of tasks.sections) {
    if (!s.due || alerted[s.id]) continue;
    const [h, m] = s.due.split(':').map(Number);
    if (nowMin <= h * 60 + m) continue;
    const left = s.tasks.filter((t) => !(status[t.id] && status[t.id].done)).map((t) => t.title);
    if (left.length) out.push({ id: s.id, title: s.title, due: s.due, left });
  }
  return out;
}

// Sends one alert per late group per day. Safe to call as often as you like.
async function alertLate(r, known) {
  const date = todayIST();
  let status = known && known.status, alerted = known && known.alerted;
  if (!known) {
    const [a, b] = await r.pipeline().hgetall(key(date, 'status')).hgetall(key(date, 'late')).exec();
    status = parseHash(a); alerted = parseHash(b);
  }
  const late = lateGroups(tasksForDate(date), status, alerted);
  if (!late.length || !(await r.hlen(SUBS_KEY))) return 0;
  const mine = [];
  for (const g of late) if (await r.hsetnx(key(date, 'late'), g.id, '1')) mine.push(g);   // two calls at once: only one sends
  if (!mine.length) return 0;
  return notify(r, {
    title: mine.length === 1 ? `⏰ Late: ${mine[0].title} (by ${dueText(mine[0].due)})` : `⏰ ${mine.length} groups of tasks are late`,
    body: ('Not done: ' + mine.flatMap((g) => g.left).join(', ')).slice(0, 400),
    tag: `late-${date}-${mine[0].id}`,
  });
}

module.exports = { SUBS_KEY, MAX_PHONES, getVapid, phoneId, validSub, notify, lateGroups, alertLate };
