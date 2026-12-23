// POST /api/note   JSON body, one of:
//   { action: 'check' }                              owner: is the PIN right?
//   { action: 'add', text, photo? }                  owner: new note for staff (photo = base64 JPEG)
//   { action: 'delete', id }                         owner: remove a note
//   { action: 'done', id }                           staff: mark a note done
//   { action: 'photo', id, photo }                   staff: add a photo to a note (also marks it done)
// The owner PIN is sent in the "x-owner-pin" header (see _lib.js).
const crypto = require('crypto');
const { put } = require('@vercel/blob');
const { notify } = require('./_push');
const { getRedis, todayIST, ensureDay, log, send, handle, NOTES_KEY, requireOwner } = require('./_lib');

const MAX_PHOTO = 3 * 1024 * 1024;

async function savePhoto(b64, name) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) { const e = new Error('Photo storage is not connected.'); e.status = 503; throw e; }
  const buf = Buffer.from(String(b64 || ''), 'base64');
  if (buf.length < 100 || buf.length > MAX_PHOTO || buf[0] !== 0xff || buf[1] !== 0xd8) { const e = new Error('Not a JPEG photo'); e.status = 400; throw e; }
  const blob = await put(`notes/${name}.jpg`, buf, { access: 'public', contentType: 'image/jpeg', addRandomSuffix: true });
  return blob.url;
}

async function getNote(r, id) {
  const raw = typeof id === 'string' ? await r.hget(NOTES_KEY, id) : null;
  if (!raw) { const e = new Error('This note no longer exists'); e.status = 404; throw e; }
  return JSON.parse(raw);
}

module.exports = handle(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const r = getRedis();
  const date = todayIST();
  const at = Date.now();

  switch (body.action) {
    case 'check': {
      await requireOwner(r, req);
      return send(res, 200, { ok: true });
    }
    case 'add': {
      await requireOwner(r, req);
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!text && !body.photo) return send(res, 400, { error: 'Write a note or add a photo' });
      const id = at.toString(36) + crypto.randomBytes(3).toString('hex');
      const photo = body.photo ? await savePhoto(body.photo, id) : null;
      const note = { id, at, date, text, photo, done: false, staffPhotos: [] };
      await ensureDay(r, date);
      await r.hset(NOTES_KEY, { [id]: JSON.stringify(note) });
      await log(r, date, { at, action: 'note', title: text || 'Photo note', url: photo || undefined });
      await notify(r, { title: '📌 New note from the owner', body: text.slice(0, 300) || 'Photo note', tag: 'note-' + id }, (p) => !p.owner);
      return send(res, 200, { ok: true, note });
    }
    case 'delete': {
      await requireOwner(r, req);
      const note = await getNote(r, body.id);
      await r.hdel(NOTES_KEY, note.id);
      await log(r, date, { at, action: 'notedelete', title: note.text || 'Photo note' });
      return send(res, 200, { ok: true });
    }
    case 'done':
    case 'photo': {
      const note = await getNote(r, body.id);
      if (body.action === 'photo') {
        const url = await savePhoto(body.photo, note.id + '-staff');
        note.staffPhotos = [...(note.staffPhotos || []), { url, at }];
        await log(r, date, { at, action: 'notephoto', title: note.text || 'Photo note', url });
      }
      if (!note.done) {
        note.done = true; note.doneAt = at; note.doneDate = date;
        await log(r, date, { at, action: 'notedone', title: note.text || 'Photo note' });
      }
      await ensureDay(r, date);
      await r.hset(NOTES_KEY, { [note.id]: JSON.stringify(note) });
      return send(res, 200, { ok: true, note });
    }
    default:
      return send(res, 400, { error: 'Unknown action' });
  }
});
