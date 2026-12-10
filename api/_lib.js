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

// Today's date in India, as YYYY-MM-DD.
function todayIST(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function timeIST(ms) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms));
}

function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

const key = (date, part) => `${PREFIX}:${date}:${part}`;
const DAYS_KEY = `${PREFIX}:days`;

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

function parseHash(h) {
  const out = {};
  if (!h) return out;
  for (const [k, v] of Object.entries(h)) {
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

module.exports = { TASKS, tasksForDate, TZ, getRedis, todayIST, timeIST, isDate, key, DAYS_KEY, findTask, ensureDay, log, parseHash, send, handle };
