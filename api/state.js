// GET /api/state?date=YYYY-MM-DD  -> everything needed to draw one day.
const { alertLate } = require('./_push');
const { cleanup, CLEANED_KEY } = require('./_cleanup');
const { KEEP_DAYS, oldestKept, tasksForDate, RESET, getRedis, todayIST, calendarDateIST, isDate, key, NOTES_KEY, parseHash, send, handle } = require('./_lib');

module.exports = handle(async (req, res) => {
  const today = todayIST();
  const q = req.query || {};
  const date = isDate(q.date) ? q.date : today;
  if (date < oldestKept(today)) return send(res, 400, { error: `History is kept for ${KEEP_DAYS} days only` });
  const r = getRedis();

  const [snap, status, photos, log, notesRaw, ratingRaw, lateRaw, cleaned, voiceRaw] = await r
    .pipeline()
    .get(key(date, 'tasks'))
    .hgetall(key(date, 'status'))
    .hgetall(key(date, 'photos'))
    .lrange(key(date, 'log'), 0, -1)
    .hgetall(NOTES_KEY)
    .get(key(date, 'rating'))
    .hgetall(key(date, 'late'))
    .get(CLEANED_KEY)
    .get(key(date, 'voice'))
    .exec();

  // Owner notes: today shows every open note plus those finished today;
  // a past day shows the notes written or finished that day.
  const notes = Object.values(parseHash(notesRaw))
    .filter((n) => n && n.id && (date === today ? (!n.done || n.doneDate === date || n.date === date) : (n.date === date || n.doneDate === date)))
    .sort((a, b) => (a.done - b.done) || (b.at - a.at));

  let tasks = tasksForDate(date);
  if (date !== today && snap) {
    try { tasks = JSON.parse(snap); } catch { /* fall back to current list */ }
  }

  // An open phone also triggers the late alert and the daily tidy-up.
  if (date === today) {
    try {
      await alertLate(r, { status: parseHash(status), alerted: parseHash(lateRaw) });
      if (cleaned !== today) await cleanup(r);
    } catch (e) { console.error('background work', e); }
  }

  send(res, 200, {
    date,
    today,
    calendarToday: calendarDateIST(),
    resetAt: RESET,
    oldest: oldestKept(today),
    serverTime: Date.now(),
    tasks,
    status: parseHash(status),
    photos: parseHash(photos),
    notes,
    voice: (() => { try { return voiceRaw ? JSON.parse(voiceRaw) : null; } catch { return null; } })(),
    rating: (() => { try { return ratingRaw ? JSON.parse(ratingRaw) : null; } catch { return null; } })(),
    log: (log || []).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean),
  });
});
