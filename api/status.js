// GET /api/status                 -> today's checklist: what is still not done
// GET /api/status?date=yesterday  -> the previous day (e.g. for an 8:30 am reminder)
// GET /api/status?date=YYYY-MM-DD -> any day
// Add &format=json for JSON instead of plain text.
// Made to be read by a person or by an assistant that sends reminders.
const { KEEP_DAYS, oldestKept, tasksForDate, getRedis, todayIST, calendarDateIST, addDays, isDate, key, parseHash, timeIST, send, handle, TZ } = require('./_lib');

const RATING_TEXT = { good: '😊 Good', average: '😐 Average', bad: '😞 Bad' };

function dueText(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

module.exports = handle(async (req, res) => {
  const q = req.query || {};
  const today = todayIST();
  const date = q.date === 'yesterday' ? addDays(today, -1) : isDate(q.date) ? q.date : today;
  if (date < oldestKept(today)) return send(res, 400, { error: `History is kept for ${KEEP_DAYS} days only` });
  const r = getRedis();
  const [snap, statusRaw, photosRaw, ratingRaw] = await r
    .pipeline()
    .get(key(date, 'tasks'))
    .hgetall(key(date, 'status'))
    .hgetall(key(date, 'photos'))
    .get(key(date, 'rating'))
    .exec();

  let tasks = tasksForDate(date);
  if (date !== today && snap) { try { tasks = JSON.parse(snap); } catch { /* keep current list */ } }
  const status = parseHash(statusRaw);
  const photos = parseHash(photosRaw);
  let rating = null;
  try { rating = ratingRaw ? JSON.parse(ratingRaw) : null; } catch { /* none */ }

  // Minutes past midnight now, India time, to know what is already late.
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const nowMin = (+p.find((x) => x.type === 'hour').value % 24) * 60 + +p.find((x) => x.type === 'minute').value;
  const cal = calendarDateIST();

  let total = 0, done = 0;
  const incomplete = [], photoMissing = [], numbers = [];
  for (const s of tasks.sections) {
    let overdue = false;
    if (date < cal) overdue = !!s.due;                    // a past day: everything with a time is late
    else if (date === cal && s.due) { const [h, m] = s.due.split(':').map(Number); overdue = nowMin > h * 60 + m; }
    for (const t of s.tasks) {
      total++;
      const st = status[t.id];
      if (st && st.done) {
        done++;
        if (t.photo && !(photos[t.id] || []).length) photoMissing.push({ id: t.id, section: s.title, title: t.title });
        if (t.number) numbers.push({ id: t.id, title: t.title, value: st.value });
      } else {
        incomplete.push({ id: t.id, section: s.title, title: t.title, due: s.due || null, dueText: s.due ? dueText(s.due) : 'end of day', overdue });
      }
    }
  }

  const data = {
    date, today, total, done,
    incomplete, photoMissing, numbers,
    rating: rating ? { value: rating.value, text: RATING_TEXT[rating.value] || rating.value, at: rating.at } : null,
    checkedAt: Date.now(),
  };
  if (q.format === 'json') return send(res, 200, data);

  const lines = [];
  const dayName = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(date + 'T00:00:00Z'));
  lines.push(`${tasks.office || 'Office'} checklist: ${dayName}${date === today ? ' (current day)' : ''}`);
  lines.push(`Checked at ${timeIST(Date.now())} India time. ${done} of ${total} tasks done.`);
  lines.push('');
  if (!incomplete.length) lines.push('All tasks are done.');
  else {
    lines.push(`NOT DONE (${incomplete.length}):`);
    for (const t of incomplete) lines.push(`- ${t.title} [${t.section}, due ${t.dueText}]${t.overdue ? ' LATE' : ''}`);
  }
  if (photoMissing.length) {
    lines.push('');
    lines.push(`TICKED BUT NO PHOTO (${photoMissing.length}):`);
    for (const t of photoMissing) lines.push(`- ${t.title} [${t.section}]`);
  }
  if (numbers.length) {
    lines.push('');
    lines.push('COUNTS:');
    for (const t of numbers) lines.push(`- ${t.title}: ${t.value ?? '?'}`);
  }
  lines.push('');
  lines.push(`Owner rating: ${data.rating ? data.rating.text : 'not given yet'}`);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(lines.join('\n') + '\n');
});
