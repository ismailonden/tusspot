import { checkAuth, redis, uid } from './_lib.js';

// Leitner kutuları: kutu -> kaç gün sonra tekrar sorulsun
const INTERVAL = [0, 1, 3, 7, 16, 35];
const DAY = 86400000;

export default async function handler(req, res) {
  if (!checkAuth(req, res)) return;
  try {
    if (req.method === 'GET') {
      const [cards, notes] = await redis([['HVALS', 'cards'], ['HVALS', 'notes']]);
      return res.json({
        cards: (cards || []).map((c) => JSON.parse(c)),
        notes: (notes || []).map((n) => JSON.parse(n)),
      });
    }
    if (req.method !== 'POST') return res.status(405).end();
    const b = req.body || {};

    if (b.action === 'save') {
      const now = Date.now();
      const noteId = uid();
      const note = { id: noteId, ders: b.ders || 'Diğer', konu: b.konu || '', not: b.not || '', created: now };
      const cmds = [['HSET', 'notes', noteId, JSON.stringify(note)]];
      for (const s of b.sorular || []) {
        const card = {
          ...s,
          id: uid(),
          noteId,
          ders: note.ders,
          konu: note.konu,
          box: 0,
          due: now,
          seen: 0,
          right: 0,
          created: now,
        };
        cmds.push(['HSET', 'cards', card.id, JSON.stringify(card)]);
      }
      await redis(cmds);
      return res.json({ ok: true, added: cmds.length - 1 });
    }

    if (b.action === 'review' || b.action === 'update') {
      const [raw] = await redis([['HGET', 'cards', b.id]]);
      if (!raw) return res.status(404).json({ error: 'Kart yok' });
      const c = JSON.parse(raw);
      if (b.action === 'review') {
        c.seen += 1;
        if (b.correct) {
          c.right += 1;
          c.box = Math.min(c.box + 1, INTERVAL.length - 1);
        } else {
          c.box = 0;
          c.wrong = (c.wrong || 0) + 1;
        }
        c.last = Date.now();
        c.due = Date.now() + INTERVAL[c.box] * DAY;
      } else {
        Object.assign(c, b.patch || {});
      }
      await redis([['HSET', 'cards', c.id, JSON.stringify(c)]]);
      return res.json(c);
    }

    if (b.action === 'delete') {
      await redis([['HDEL', 'cards', b.id]]);
      return res.json({ ok: true });
    }

    if (b.action === 'deleteNote') {
      const [cards] = await redis([['HVALS', 'cards']]);
      const ids = (cards || []).map((x) => JSON.parse(x)).filter((x) => x.noteId === b.id).map((x) => x.id);
      const cmds = [['HDEL', 'notes', b.id]];
      if (ids.length) cmds.push(['HDEL', 'cards', ...ids]);
      await redis(cmds);
      return res.json({ ok: true });
    }

    res.status(400).json({ error: 'Bilinmeyen işlem' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
