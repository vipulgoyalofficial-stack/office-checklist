// GET /api/remind -> sends an alert for groups that have just become late, and
// tidies old days. Called every 15 minutes by .github/workflows/remind.yml.
// Anyone may call it: each late group is alerted only once a day.
const { DAYS_KEY, getRedis, todayIST, send, handle } = require('./_lib');
const { alertLate } = require('./_push');
const { cleanup, CLEANED_KEY } = require('./_cleanup');

module.exports = handle(async (req, res) => {
  const r = getRedis();
  const sent = await alertLate(r);
  if ((await r.get(CLEANED_KEY)) !== todayIST()) await cleanup(r);
  send(res, 200, { ok: true, sent, daysStored: ((await r.smembers(DAYS_KEY)) || []).length });
});
