// Shared helpers for the API functions. Files starting with "_" are not
// turned into URLs by Vercel.
const crypto = require('crypto');
const { Redis } = require('@upstash/redis');
const TASKS = require('../tasks.json');

const TZ = 'Asia/Kolkata';
const PREFIX = 'wb';

let redis = null;
function getRedis() {
  if (redis) return redis;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    const err = new Error('Database is not connected yet. In Vercel, add an Upstash Redis database to this project and redeploy.');
    err.status = 503;
    throw err;
  }
  redis = new Redis({ url, token, automaticDeserialization: false });
  return redis;
}

// The checklist day starts fresh at "resetAt" in tasks.json (India time).
// A morning time such as "06:00": until 6 am the page still shows the
// previous day's list, so the day's ticks stay visible overnight.
// An evening time such as "23:00": from 11 pm the page shows the next day's list.
const RESET = /^\d{1,2}:\d{2}$/.test(TASKS.resetAt || '') ? TASKS.resetAt : '06:00';
const [RESET_H, RESET_M] = RESET.split(':').map(Number);

function calendarDateIST(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// The checklist day (YYYY-MM-DD) that is open right now.
function todayIST(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const mins = (+p.find((x) => x.type === 'hour').value % 24) * 60 + +p.find((x) => x.type === 'minute').value;
  const reset = RESET_H * 60 + RESET_M;
  if (reset >= 12 * 60) return calendarDateIST(mins >= reset ? new Date(d.getTime() + 24 * 3600 * 1000) : d);
  return calendarDateIST(mins < reset ? new Date(d.getTime() - 24 * 3600 * 1000) : d);
}

// YYYY-MM-DD plus/minus whole days.
function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// History keeps today plus the last "keepDays" days. Older days are not shown.
const KEEP_DAYS = Number.isInteger(TASKS.keepDays) && TASKS.keepDays > 0 ? TASKS.keepDays : 7;
const oldestKept = (today = todayIST()) => addDays(today, -KEEP_DAYS);

function timeIST(ms) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms));
}

function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

const key = (date, part) => `${PREFIX}:${date}:${part}`;
const DAYS_KEY = `${PREFIX}:days`;
const NOTES_KEY = `${PREFIX}:notes`; // owner notes for staff, by id

// Some sections only appear on certain days, e.g. the second Saturday:
//   "onlyOn": { "weekdays": ["sat"], "weeksOfMonth": [2] }
const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function activeOn(rule, date) {
  if (!rule) return true;
  const d = new Date(date + 'T00:00:00Z');
  const wd = WD[d.getUTCDay()];
  const weekOfMonth = Math.ceil(d.getUTCDate() / 7);
  if (rule.weekdays && !rule.weekdays.map((x) => String(x).toLowerCase().slice(0, 3)).includes(wd)) return false;
  if (rule.weeksOfMonth && !rule.weeksOfMonth.includes(weekOfMonth)) return false;
  return true;
}

// The task list for one date, without sections or tasks that don't apply that day.
// "onlyOn" works on a whole section or on a single task.
function tasksForDate(date, base = TASKS) {
  const sections = base.sections
    .filter((s) => activeOn(s.onlyOn, date))
    .map((s) => ({ ...s, tasks: s.tasks.filter((t) => activeOn(t.onlyOn, date)) }))
    .filter((s) => s.tasks.length);
  return { ...base, sections };
}

function findTask(tasks, taskId) {
  for (const s of tasks.sections) {
    for (const t of s.tasks) if (t.id === taskId) return { section: s, task: t };
  }
  return null;
}

// Save today's task list the first time anything happens today, so History
// keeps showing the right task names even after tasks.json is edited later.
async function ensureDay(r, date) {
  await r.set(key(date, 'tasks'), JSON.stringify(tasksForDate(date)), { nx: true });
  await r.sadd(DAYS_KEY, date);
}

async function log(r, date, entry) {
  await r.rpush(key(date, 'log'), JSON.stringify(entry));
}

// Redis HGETALL answers as an object or, with automatic parsing off (as here),
// as a flat list: [field1, value1, field2, value2, ...]. Handle both, so the
// task ids come out as keys and not the list positions.
function parseHash(h) {
  const out = {};
  if (!h) return out;
  let pairs;
  if (Array.isArray(h)) {
    pairs = [];
    for (let i = 0; i + 1 < h.length; i += 2) pairs.push([String(h[i]), h[i + 1]]);
  } else {
    pairs = Object.entries(h);
  }
  for (const [k, v] of pairs) {
    try { out[k] = typeof v === 'string' ? JSON.parse(v) : v; } catch { /* skip bad entry */ }
  }
  return out;
}

// ---- owner PIN ----
// The owner chooses the PIN once with the private setup link (api/owner.js);
// only a scrambled (scrypt) copy is saved. If the OWNER_PIN environment
// variable is set in Vercel, that one is used instead. The page sends the PIN
// in the "x-owner-pin" header. 10 wrong tries in an hour block owner login.
const OWNER_KEY = `${PREFIX}:ownerpin`;

function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pin, salt, 32).toString('hex') };
}

function pinMatches(given, saved) {
  if (typeof given !== 'string' || !given || given.length > 64) return false;
  const want = process.env.OWNER_PIN;
  if (want) {
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(want).digest();
    return crypto.timingSafeEqual(a, b);
  }
  return crypto.timingSafeEqual(Buffer.from(hashPin(given, saved.salt).hash, 'hex'), Buffer.from(saved.hash, 'hex'));
}

async function requireOwner(r, req) {
  const savedRaw = process.env.OWNER_PIN ? null : await r.get(OWNER_KEY);
  if (!process.env.OWNER_PIN && !savedRaw) {
    const e = new Error('The owner PIN is not set yet. Open the private owner setup link first.');
    e.status = 503; throw e;
  }
  const failKey = `${PREFIX}:pinfail`;
  const fails = Number(await r.get(failKey)) || 0;
  if (fails >= 10) { const e = new Error('Too many wrong PIN tries. Please wait an hour.'); e.status = 429; throw e; }
  if (!pinMatches(req.headers['x-owner-pin'], savedRaw && JSON.parse(savedRaw))) {
    await r.incr(failKey);
    await r.expire(failKey, 3600);
    const e = new Error('Wrong owner PIN'); e.status = 401; throw e;
  }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      console.error(e);
      send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong on the server. Please try again.' });
    }
  };
}

module.exports = { PREFIX, OWNER_KEY, hashPin, KEEP_DAYS, oldestKept, TASKS, tasksForDate, TZ, RESET, getRedis, todayIST, calendarDateIST, addDays, timeIST, isDate, key, requireOwner, DAYS_KEY, NOTES_KEY, findTask, ensureDay, log, parseHash, send, handle };
