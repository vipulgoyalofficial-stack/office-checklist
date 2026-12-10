// TEMPORARY: one-time wipe of all checklist data. Removed right after use.
// Only a request carrying the secret whose SHA-256 is below can run it.
const crypto = require('crypto');
const { list, del } = require('@vercel/blob');
const { getRedis, send, handle } = require('./_lib');

const HASH = 'e66678690a5232916f584f1f853b6a72b46c5d58204beab7d806cacd1f94b9b2';

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const k = String(req.headers['x-reset-key'] || '');
  if (crypto.createHash('sha256').update(k).digest('hex') !== HASH) return send(res, 403, { error: 'Not allowed' });

  const r = getRedis();
  let cursor = '0', keys = 0;
  do {
    const [next, found] = await r.scan(cursor, { match: 'wb:*', count: 500 });
    cursor = String(next);
    if (found && found.length) { await r.del(...found); keys += found.length; }
  } while (cursor !== '0');

  let photos = 0;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    let c;
    do {
      const out = await list({ prefix: 'photos/', cursor: c, limit: 1000 });
      if (out.blobs.length) { await del(out.blobs.map((b) => b.url)); photos += out.blobs.length; }
      c = out.hasMore ? out.cursor : undefined;
    } while (c);
  }
  send(res, 200, { ok: true, keysDeleted: keys, photosDeleted: photos });
});
