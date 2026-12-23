// Deletes days older than "keepDays" (ticks, log, rating, voice message and photos), once a day.
// Runs only when "deleteOldDays" is true in tasks.json. Deleted days cannot be brought back.
const { del } = require('@vercel/blob');
const { PREFIX, TASKS, DAYS_KEY, NOTES_KEY, todayIST, oldestKept, isDate, key, parseHash } = require('./_lib');

const CLEANED_KEY = `${PREFIX}:cleaned`;
const PARTS = ['tasks', 'status', 'photos', 'log', 'rating', 'late', 'voice'];
const DAYS_PER_RUN = 5;
const isBlob = (u) => typeof u === 'string' && /^https:\/\/[a-z0-9.-]+\.blob\.vercel-storage\.com\//i.test(u);
const notePhotos = (n) => [n.photo, ...(n.staffPhotos || []).map((p) => p.url)];

async function cleanup(r, enabled = TASKS.deleteOldDays === true) {
  if (!enabled) return 0;
  const today = todayIST(), oldest = oldestKept(today);
  if (!(await r.set(`${PREFIX}:cleaning`, '1', { nx: true, ex: 600 }))) return 0;   // already running, or just failed

  const old = ((await r.smembers(DAYS_KEY)) || []).filter((d) => isDate(d) && d < oldest).sort();
  const notes = Object.values(parseHash(await r.hgetall(NOTES_KEY))).filter((n) => n && n.id);
  const oldNotes = notes.filter((n) => n.done && n.doneDate < oldest);
  const inUse = new Set(notes.filter((n) => !oldNotes.includes(n)).flatMap(notePhotos));   // open notes keep their photos

  const batch = old.slice(0, DAYS_PER_RUN);
  for (const d of batch) {
    const [photos, log, voice] = await r.pipeline().hgetall(key(d, 'photos')).lrange(key(d, 'log'), 0, -1).get(key(d, 'voice')).exec();
    const urls = new Set(Object.values(parseHash(photos)).flat().map((p) => p && p.url));
    for (const l of log || []) { try { urls.add(JSON.parse(l).url); } catch { /* skip */ } }
    try { if (voice) urls.add(JSON.parse(voice).url); } catch { /* skip */ }
    const gone = [...urls].filter((u) => isBlob(u) && !inUse.has(u));
    if (gone.length) await del(gone);            // photos first: if this fails, the day is kept and tried again
    await r.del(...PARTS.map((p) => key(d, p)));
    await r.srem(DAYS_KEY, d);
  }
  const noteUrls = oldNotes.flatMap(notePhotos).filter((u) => isBlob(u) && !inUse.has(u));
  if (noteUrls.length) await del(noteUrls);
  if (oldNotes.length) await r.hdel(NOTES_KEY, ...oldNotes.map((n) => n.id));

  if (old.length <= DAYS_PER_RUN) await r.set(CLEANED_KEY, today);
  await r.del(`${PREFIX}:cleaning`);
  return batch.length;
}

module.exports = { cleanup, CLEANED_KEY };
