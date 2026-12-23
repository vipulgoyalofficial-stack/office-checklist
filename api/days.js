// GET /api/days -> list of dates that have any activity (newest first).
const { oldestKept, getRedis, DAYS_KEY, send, handle } = require('./_lib');

module.exports = handle(async (req, res) => {
  const oldest = oldestKept();
  const days = ((await getRedis().smembers(DAYS_KEY)) || []).filter((d) => d >= oldest);
  days.sort().reverse();
  send(res, 200, { days });
});
