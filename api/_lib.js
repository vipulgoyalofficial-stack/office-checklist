// Shared helpers for the API functions. Files starting with "_" are not
// turned into URLs by Vercel.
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

// The checklist day starts fresh at "resetAt" in tasks.json (India time,
// default 7 pm). From that time on, ticks belong to the next day's list,
// so the page goes blank at 7 pm and is ready for the next morning.
const RESET = /^\d{1,2}:\d{2}$/.test(TASKS.resetAt || '') ? TASKS.resetAt : '19:00';
const [RESET_H, RESET_M] = RESET.split(':').map(Number);

function calendarDateIST(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// The checklist day (YYYY-MM-DD) that is open right now.
function todayIST(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const mins = (+p.find((x) => x.type === 'hour').value % 24) * 60 + +p.find((x) => x.type === 'minute').value;
  const afterReset = mins >= RESET_H * 60 + RESET_M;
  return calendarDateIST(afterReset ? new Date(d.getTime() + 24 * 3600 * 1000) : d);
}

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

module.exports = { TASKS, tasksForDate, TZ, RESET, getRedis, todayIST, calendarDateIST, timeIST, isDate, key, DAYS_KEY, NOTES_KEY, findTask, ensureDay, log, parseHash, send, handle };
