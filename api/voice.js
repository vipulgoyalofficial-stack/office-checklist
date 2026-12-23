// POST /api/voice  { date?, audio: base64, secs }  or  { date?, remove: true }
// Owner only: a voice message about the day's work, one per day. The staff
// hears it next to the rating. Sending again replaces the earlier one.
const { put, del } = require('@vercel/blob');
const { notify } = require('./_push');
const { getRedis, todayIST, oldestKept, isDate, key, ensureDay, log, requireOwner, send, handle } = require('./_lib');

const MAX_BYTES = 3 * 1024 * 1024;

// Phones record either MP4 (iPhone) or WebM (Android).
function audioType(buf) {
  if (buf.length < 200 || buf.length > MAX_BYTES) return null;
  if (buf.readUInt32BE(0) === 0x1a45dfa3) return ['webm', 'audio/webm'];
  if (buf.toString('latin1', 4, 8) === 'ftyp') return ['m4a', 'audio/mp4'];
  return null;
}

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const today = todayIST();
  const date = isDate(body.date) ? body.date : today;
  if (date > today || date < oldestKept(today)) return send(res, 400, { error: 'That day is not open for a voice message' });
  const r = getRedis();
  await requireOwner(r, req);

  let voice = null;
  const at = Date.now();
  if (!body.remove) {
    const buf = Buffer.from(String(body.audio || ''), 'base64');
    const type = audioType(buf);
    if (!type) return send(res, 400, { error: 'The recording could not be read. Please record again.' });
    if (!process.env.BLOB_READ_WRITE_TOKEN) return send(res, 503, { error: 'Storage is not connected.' });
    const blob = await put(`voice/${date}.${type[0]}`, buf, { access: 'public', contentType: type[1], addRandomSuffix: true });
    voice = { url: blob.url, at, secs: Math.min(600, Math.max(1, Math.round(Number(body.secs)) || 1)) };
  }

  const oldRaw = await r.get(key(date, 'voice'));
  if (voice) { await ensureDay(r, date); await r.set(key(date, 'voice'), JSON.stringify(voice)); }
  else await r.del(key(date, 'voice'));
  await log(r, date, { at, action: 'voice', title: voice ? `${voice.secs} seconds` : 'Removed' });
  if (oldRaw) { try { await del(JSON.parse(oldRaw).url); } catch (e) { console.error('old voice not deleted', e); } }
  if (voice) await notify(r, { title: '🎤 Voice message from the owner', body: 'Open the checklist to listen.', tag: `voice-${date}` }, (p) => !p.owner);
  send(res, 200, { ok: true, voice });
});
