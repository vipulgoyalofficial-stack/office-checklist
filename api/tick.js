// POST /api/tick  { taskId, done: true|false }
// Ticks always go to *today* (India time). Every tick/untick is logged.
const { getRedis, todayIST, key, findTask, ensureDay, log, send, handle, tasksForDate } = require('./_lib');

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { taskId } = body;
  const done = !!body.done;
  const found = findTask(tasksForDate(todayIST()), taskId);
  if (!found) return send(res, 400, { error: 'Unknown task' });

  const r = getRedis();
  const date = todayIST();
  const at = Date.now();
  await ensureDay(r, date);
  if (done) {
    await r.hset(key(date, 'status'), { [taskId]: JSON.stringify({ done: true, at }) });
  } else {
    await r.hdel(key(date, 'status'), taskId);
  }
  await log(r, date, { at, action: done ? 'tick' : 'untick', taskId, title: found.task.title, section: found.section.title });
  send(res, 200, { ok: true, date, at });
});
