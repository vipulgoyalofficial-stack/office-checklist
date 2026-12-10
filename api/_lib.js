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

function findTask(tasks, taskId) {
  for (const s of tasks.sections) {
    for (const t of s.tasks) if (t.id === taskId) return { section: s, task: t };
  }
  return null;
}

// Save today's task list the first time anything happens today, so History
// keeps showing the right task names even after tasks.json is edited later.
async function ensureDay(r, date) {
  await r.set(key(date, 'tasks'), JSON.stringify(TASKS), { nx: true });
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

module.exports = { TASKS, TZ, getRedis, todayIST, timeIST, isDate, key, DAYS_KEY, findTask, ensureDay, log, parseHash, send, handle };
