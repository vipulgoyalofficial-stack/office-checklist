// GET  /api/push                                   -> the public key a phone needs to turn alerts on
// POST /api/push { action: 'on', sub, owner }      -> remember this phone
// POST /api/push { action: 'test', sub }           -> send a test alert to this phone only
const { getRedis, send, handle } = require('./_lib');
const { SUBS_KEY, MAX_PHONES, getVapid, phoneId, validSub, notify } = require('./_push');

module.exports = handle(async (req, res) => {
  const r = getRedis();
  if (req.method === 'GET') return send(res, 200, { publicKey: (await getVapid(r)).publicKey });
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  if (!validSub(body.sub)) return send(res, 400, { error: 'This phone cannot receive alerts' });
  const id = phoneId(body.sub.endpoint);

  if (body.action === 'on') {
    if (!(await r.hexists(SUBS_KEY, id)) && (await r.hlen(SUBS_KEY)) >= MAX_PHONES) return send(res, 409, { error: 'Too many phones have alerts on' });
    const sub = { endpoint: body.sub.endpoint, keys: { p256dh: body.sub.keys.p256dh, auth: body.sub.keys.auth } };
    await r.hset(SUBS_KEY, { [id]: JSON.stringify({ sub, owner: !!body.owner, at: Date.now() }) });
    return send(res, 200, { ok: true });
  }
  if (body.action === 'test') {
    const n = await notify(r, { title: '🔔 WorkBae alerts are working', body: 'You will get a message like this when a task is late.', tag: 'test' }, (p, pid) => pid === id);
    return n ? send(res, 200, { ok: true }) : send(res, 502, { error: 'The test alert could not be sent' });
  }
  send(res, 400, { error: 'Unknown action' });
});
