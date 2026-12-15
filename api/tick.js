// POST /api/tick  { taskId, done: true|false, value? }
// Tasks with "number": true (e.g. members on a floor) need a whole number in value.
// Ticks always go to *today* (India time). Every tick/untick is logged.
const { getRedis, todayIST, key, findTask, ensureDay, log, send, handle, tasksForDate } = require('./_lib');

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { taskId } = body;
  const done = !!body.done;
  const found = findTask(tasksForDate(todayIST()), taskId);
  if (!found) return send(res, 400, { error: 'Unknown task' });

  let value;
  if (found.task.number && done) {
    value = Number(body.value);
    if (body.value === '' || body.value == null || !Number.isInteger(value) || value < 0 || value > 9999) {
      return send(res, 400, { error: 'Write a number (0 or more)' });
    }
  }

  const r = getRedis();
  const date = todayIST();
  const at = Date.now();
  await ensureDay(r, date);
  if (done) {
    await r.hset(key(date, 'status'), { [taskId]: JSON.stringify(value === undefined ? { done: true, at } : { done: true, at, value }) });
  } else {
    await r.hdel(key(date, 'status'), taskId);
  }
  const entry = { at, action: done ? 'tick' : 'untick', taskId, title: found.task.title, section: found.section.title };
  if (value !== undefined) entry.value = value;
  await log(r, date, entry);
  send(res, 200, { ok: true, date, at, value });
});
