// Runs the real API code against an in-memory database, photo store and push service.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const crypto = require('crypto');

const db = new Map(); const deleted = []; const pushed = []; let pushError = null;
const flat = (o) => Object.entries(o || {}).flat();
class Redis {
  async get(k) { return db.get(k) ?? null; }
  async set(k, v, o = {}) { if (o.nx && db.has(k)) return null; db.set(k, v); return 'OK'; }
  async del(...ks) { ks.forEach((k) => db.delete(k)); }
  async incr(k) { db.set(k, String(Number(db.get(k) || 0) + 1)); }
  async expire() {}
  async hgetall(k) { return db.has(k) ? flat(db.get(k)) : null; }
  async hget(k, f) { return (db.get(k) || {})[f] ?? null; }
  async hset(k, o) { db.set(k, { ...(db.get(k) || {}), ...o }); }
  async hsetnx(k, f, v) { if ((db.get(k) || {})[f]) return 0; await this.hset(k, { [f]: v }); return 1; }
  async hdel(k, ...fs) { const h = db.get(k); if (h) fs.forEach((f) => delete h[f]); }
  async hlen(k) { return Object.keys(db.get(k) || {}).length; }
  async hexists(k, f) { return f in (db.get(k) || {}) ? 1 : 0; }
  async rpush(k, v) { db.set(k, [...(db.get(k) || []), v]); }
  async lrange(k) { return db.get(k) || []; }
  async sadd(k, v) { db.set(k, [...new Set([...(db.get(k) || []), v])]); }
  async srem(k, v) { db.set(k, (db.get(k) || []).filter((x) => x !== v)); }
  async smembers(k) { return [...(db.get(k) || [])]; }
  pipeline() {
    const calls = []; const self = this;
    const p = new Proxy({}, { get: (_, m) => m === 'exec' ? async () => { const o = []; for (const [n, a] of calls) o.push(await self[n](...a)); return o; } : (...a) => { calls.push([m, a]); return p; } });
    return p;
  }
}
const realPush = require('web-push');
const mocks = {
  '@upstash/redis': { Redis },
  '@vercel/blob': { put: async (n) => ({ url: `https://x.public.blob.vercel-storage.com/${n}` }), del: async (u) => { deleted.push(...[].concat(u)); } },
  'web-push': { generateVAPIDKeys: realPush.generateVAPIDKeys, sendNotification: async (s, b) => { if (pushError) throw pushError; pushed.push([s.endpoint, JSON.parse(b)]); } },
};
const orig = Module._load;
Module._load = function (id, ...rest) { return mocks[id] || orig.call(this, id, ...rest); };
process.env.KV_REST_API_URL = 'x'; process.env.KV_REST_API_TOKEN = 'x'; process.env.BLOB_READ_WRITE_TOKEN = 'x';

const lib = require('../api/_lib');
const { validSub, lateGroups, alertLate } = require('../api/_push');
const { cleanup } = require('../api/_cleanup');
async function call(name, { method = 'POST', body, query, pin } = {}) {
  let out; const res = { setHeader() {}, end(s) { out = s; } };
  await require('../api/' + name)({ method, body, query, headers: pin ? { 'x-owner-pin': pin } : {} }, res);
  let json; try { json = JSON.parse(out); } catch { json = out; }
  return { status: res.statusCode, body: json };
}
const sub = (n) => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: { p256dh: 'a', auth: 'b' } });
const at = (t) => new Date(`2026-12-23T${t}:00+05:30`);   // a Wednesday
const ids = (now, status = {}, alerted = {}) => lateGroups(lib.tasksForDate('2026-12-23'), status, alerted, now).map((g) => g.id);
test.beforeEach(() => { db.clear(); deleted.length = 0; pushed.length = 0; pushError = null; });

test('washroom tasks take photos', () => {
  for (const id of ['m-washroom', 'a-washroom', 'e-washroom']) assert.equal(lib.findTask(lib.TASKS, id).task.photo, true);
});

test('late groups: only after their time, only if unfinished, once, never on Sunday or at night', () => {
  assert.deepEqual(ids(at('08:00')), []);
  assert.deepEqual(ids(at('08:01')), ['arrival']);
  assert.deepEqual(ids(at('08:01'), { arrived: { done: true } }), []);
  assert.deepEqual(ids(at('08:01'), {}, { arrival: 1 }), []);
  assert.deepEqual(ids(at('02:00')), []);
  assert.deepEqual(lateGroups(lib.tasksForDate('2026-12-20'), {}, {}, new Date('2026-12-20T12:00:00+05:30')), []);
});

test('late alert goes to every phone, once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('08:05') });
  const r = new Redis();
  assert.equal(await alertLate(r), 0);                       // no phones yet: nothing is marked as alerted
  await call('push', { body: { action: 'on', sub: sub(1) } });
  await call('push', { body: { action: 'on', sub: sub(2), owner: true } });
  const both = await Promise.all([alertLate(r), alertLate(r)]);
  assert.equal(both[0] + both[1], 2);
  assert.match(pushed[0][1].title, /Late: Arrival \(by 8:00 am\)/);
  assert.equal((await call('state', { method: 'GET' })).status, 200);
  assert.equal((await call('remind', { method: 'GET' })).body.sent, 0);
  assert.equal(pushed.length, 2);
});

test('phones: strangers refused, dead ones forgotten, test alert reaches one phone', async () => {
  for (const e of ['http://fcm.googleapis.com/x', 'https://evil.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://localhost/x', 'nope']) assert.equal(validSub({ ...sub(1), endpoint: e }), false);
  await call('push', { body: { action: 'on', sub: sub(1) } });
  await call('push', { body: { action: 'on', sub: sub(2) } });
  assert.equal((await call('push', { body: { action: 'test', sub: sub(2) } })).status, 200);
  assert.deepEqual(pushed.map((p) => p[0]), [sub(2).endpoint]);
  pushError = Object.assign(new Error('gone'), { statusCode: 410 });
  assert.equal((await call('push', { body: { action: 'test', sub: sub(2) } })).status, 502);
  assert.equal(await new Redis().hlen('wb:push'), 1);
  const key = (await call('push', { method: 'GET' })).body.publicKey;
  assert.equal(Buffer.from(key, 'base64url').length, 65);
  assert.equal((await call('push', { method: 'GET' })).body.publicKey, key);
});

test('owner PIN: wrong setup code refused, no login before setup, right and wrong PIN', async () => {
  assert.equal((await call('owner', { body: { code: 'guess', pin: '123456' } })).status, 403);
  assert.equal((await call('rating', { body: { rating: 'good' }, pin: '123456' })).status, 503);
  db.set(lib.OWNER_KEY, JSON.stringify(lib.hashPin('482913')));
  assert.ok(!db.get(lib.OWNER_KEY).includes('482913'));
  assert.equal((await call('note', { body: { action: 'check' }, pin: '000000' })).status, 401);
  assert.equal((await call('note', { body: { action: 'check' } })).status, 401);
  assert.equal((await call('note', { body: { action: 'check' }, pin: '482913' })).status, 200);
});

test('rating is saved, shown and sent to staff phones only', async () => {
  db.set(lib.OWNER_KEY, JSON.stringify(lib.hashPin('482913')));
  await call('push', { body: { action: 'on', sub: sub('staff') } });
  await call('push', { body: { action: 'on', sub: sub('owner'), owner: true } });
  assert.equal((await call('rating', { body: { rating: 'average' }, pin: '482913' })).status, 200);
  assert.deepEqual(pushed.filter((p) => /rating/.test(p[1].title)).map((p) => p[0]), [sub('staff').endpoint]);
  assert.equal((await call('state', { method: 'GET' })).body.rating.value, 'average');
});

test('voice message: owner only, replaced, heard by staff, deleted with the day', async () => {
  db.set(lib.OWNER_KEY, JSON.stringify(lib.hashPin('482913')));
  await call('push', { body: { action: 'on', sub: sub('staff') } });
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(300)]).toString('base64');
  const mp4 = Buffer.concat([Buffer.from('0000ftypmp42'), Buffer.alloc(300)]).toString('base64');
  assert.equal((await call('voice', { body: { audio: webm, secs: 5 } })).status, 401);
  assert.equal((await call('voice', { body: { audio: Buffer.alloc(300).toString('base64') }, pin: '482913' })).status, 400);
  assert.equal((await call('voice', { body: { audio: webm, secs: 5 }, pin: '482913' })).status, 200);
  assert.ok(pushed.some((p) => /Voice message/.test(p[1].title)));
  const first = (await call('state', { method: 'GET' })).body.voice;
  assert.equal(first.secs, 5);
  await call('voice', { body: { audio: mp4, secs: 9 }, pin: '482913' });
  assert.deepEqual(deleted, [first.url]);
  assert.match((await call('state', { method: 'GET' })).body.voice.url, /m4a$/);
  const r = new Redis(), old = lib.addDays(lib.todayIST(), -9), url = 'https://x.public.blob.vercel-storage.com/voice/old.webm';
  await r.sadd(lib.DAYS_KEY, old); await r.set(lib.key(old, 'voice'), JSON.stringify({ url }));
  await cleanup(r, true);
  assert.ok(deleted.includes(url) && !db.has(lib.key(old, 'voice')));
});

test('history: older than 7 days is hidden, and deleted only when switched on', async () => {
  const r = new Redis(), today = lib.todayIST();
  const u = (n) => `https://x.public.blob.vercel-storage.com/${n}.jpg`;
  const old = lib.addDays(today, -8), edge = lib.addDays(today, -7);
  for (const d of [today, edge, old]) {
    await r.sadd(lib.DAYS_KEY, d);
    await r.hset(lib.key(d, 'photos'), { a: JSON.stringify([{ url: u(d) }]) });
    await r.rpush(lib.key(d, 'log'), JSON.stringify({ action: 'note', url: u('open') }));
  }
  await r.hset(lib.NOTES_KEY, { n1: JSON.stringify({ id: 'n1', date: old, done: false, photo: u('open') }), n2: JSON.stringify({ id: 'n2', date: old, done: true, doneDate: old, photo: u('closed') }) });
  assert.deepEqual((await call('days', { method: 'GET' })).body.days, [today, edge]);
  assert.equal((await call('state', { method: 'GET', query: { date: old } })).status, 400);
  assert.equal((await call('state', { method: 'GET', query: { date: edge } })).status, 200);

  await cleanup(r, false);
  assert.equal(deleted.length, 0);
  await cleanup(r, true);
  assert.deepEqual(deleted.sort(), [u(old), u('closed')].sort());
  assert.ok(!db.has(lib.key(old, 'photos')) && db.has(lib.key(edge, 'photos')) && db.has(lib.key(today, 'photos')));
  assert.deepEqual(Object.keys(db.get(lib.NOTES_KEY)), ['n1']);
});
