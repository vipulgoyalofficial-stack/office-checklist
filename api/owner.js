// POST /api/owner  { code, pin }
// First-time setup: the owner opens the private setup link and chooses a PIN.
// The code in that link is checked against the fingerprint below. It works
// only while no PIN exists, so the link is useless afterwards.
const crypto = require('crypto');
const { getRedis, OWNER_KEY, hashPin, send, handle } = require('./_lib');

const SETUP_CODE_SHA256 = 'ccfe2688b805ad1a51ba71de9cb93a0d6c1937bea2b2383ec3d31d315e900a7a';

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const given = crypto.createHash('sha256').update(String(body.code || '')).digest();
  if (!crypto.timingSafeEqual(given, Buffer.from(SETUP_CODE_SHA256, 'hex'))) return send(res, 403, { error: 'This setup link is not valid' });
  const pin = String(body.pin || '');
  if (!/^\d{6,12}$/.test(pin)) return send(res, 400, { error: 'The PIN must be 6 to 12 numbers' });
  const used = { error: 'The owner PIN is already set. Use Owner login at the bottom of the page.' };
  if (process.env.OWNER_PIN) return send(res, 409, used);
  const ok = await getRedis().set(OWNER_KEY, JSON.stringify(hashPin(pin)), { nx: true });
  if (!ok) return send(res, 409, used);
  send(res, 200, { ok: true });
});
