// POST /api/rating  { date?, rating: 'good' | 'average' | 'bad' | null }
// Owner only (owner PIN in the "x-owner-pin" header): the owner's rating of
// the staff's work for a day. The staff sees it on the page. null removes it.
const { notify } = require('./_push');
const { oldestKept, getRedis, todayIST, isDate, key, ensureDay, log, requireOwner, send, handle } = require('./_lib');

const FACES = { good: '😊', average: '😐', bad: '😞' };
const RATINGS = { good: 'Good', average: 'Average', bad: 'Bad' };

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const today = todayIST();
  const date = isDate(body.date) ? body.date : today;
  if (date > today) return send(res, 400, { error: 'That day has not started yet' });
  if (date < oldestKept(today)) return send(res, 400, { error: 'That day is no longer in History' });
  const value = body.rating == null ? null : String(body.rating);
  if (value !== null && !RATINGS[value]) return send(res, 400, { error: 'Rating must be Good, Average or Bad' });

  const r = getRedis();
  await requireOwner(r, req);
  const at = Date.now();
  if (date === today) await ensureDay(r, date);
  if (value) await r.set(key(date, 'rating'), JSON.stringify({ value, at }));
  else await r.del(key(date, 'rating'));
  await log(r, date, { at, action: 'rating', title: value ? RATINGS[value] : 'Rating removed' });
  if (value) await notify(r, { title: `${FACES[value]} Owner's rating: ${RATINGS[value]}`, body: date === today ? "The owner has checked today's work." : `The owner has checked the work of ${date.slice(8)}/${date.slice(5, 7)}.`, tag: `rating-${date}` }, (p) => !p.owner);
  send(res, 200, { ok: true, rating: value ? { value, at } : null });
});
