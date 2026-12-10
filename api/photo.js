// POST /api/photo?taskId=...   body: the JPEG bytes (already shrunk in the browser)
// Saves the photo to Vercel Blob, attaches it to today's task, and ticks the task.
const { put } = require('@vercel/blob');
const { getRedis, todayIST, key, findTask, ensureDay, log, send, handle, tasksForDate } = require('./_lib');

const MAX_BYTES = 4 * 1024 * 1024;

async function readBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES) { const e = new Error('Photo is too big'); e.status = 413; throw e; }
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const taskId = (req.query || {}).taskId;
  const found = findTask(tasksForDate(todayIST()), taskId);
  if (!found || !found.task.photo) return send(res, 400, { error: 'This task does not take a photo' });
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return send(res, 503, { error: 'Photo storage is not connected yet. In Vercel, add a Blob store to this project and redeploy.' });
  }

  const buf = await readBody(req);
  if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) return send(res, 400, { error: 'Not a JPEG photo' });

  const r = getRedis();
  const date = todayIST();
  const at = Date.now();
  const blob = await put(`photos/${date}/${taskId}.jpg`, buf, {
    access: 'public',
    contentType: 'image/jpeg',
    addRandomSuffix: true,
  });

  await ensureDay(r, date);
  const raw = await r.hget(key(date, 'photos'), taskId);
  let list = [];
  try { list = raw ? JSON.parse(raw) : []; } catch { list = []; }
  list.push({ url: blob.url, at });
  await r.hset(key(date, 'photos'), { [taskId]: JSON.stringify(list) });
  await log(r, date, { at, action: 'photo', taskId, title: found.task.title, section: found.section.title, url: blob.url });

  // A photo also ticks the task, if it isn't ticked yet.
  const cur = await r.hget(key(date, 'status'), taskId);
  if (!cur) {
    await r.hset(key(date, 'status'), { [taskId]: JSON.stringify({ done: true, at }) });
    await log(r, date, { at, action: 'tick', taskId, title: found.task.title, section: found.section.title });
  }
  send(res, 200, { ok: true, url: blob.url, at });
});
