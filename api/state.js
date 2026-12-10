// GET /api/state?date=YYYY-MM-DD  -> everything needed to draw one day.
const { tasksForDate, RESET, getRedis, todayIST, calendarDateIST, isDate, key, parseHash, send, handle } = require('./_lib');

module.exports = handle(async (req, res) => {
  const today = todayIST();
  const q = req.query || {};
  const date = isDate(q.date) ? q.date : today;
  const r = getRedis();

  const [snap, status, photos, log] = await r
    .pipeline()
    .get(key(date, 'tasks'))
    .hgetall(key(date, 'status'))
    .hgetall(key(date, 'photos'))
    .lrange(key(date, 'log'), 0, -1)
    .exec();

  let tasks = tasksForDate(date);
  if (date !== today && snap) {
    try { tasks = JSON.parse(snap); } catch { /* fall back to current list */ }
  }

  send(res, 200, {
    date,
    today,
    calendarToday: calendarDateIST(),
    resetAt: RESET,
    serverTime: Date.now(),
    tasks,
    status: parseHash(status),
    photos: parseHash(photos),
    log: (log || []).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean),
  });
});
