import { checkAuth, redis, uid, NOTES, CARDS } from './_lib.js';

// Leitner kutuları: kutu -> kaç gün sonra tekrar sorulsun
const INTERVAL = [0, 1, 3, 7, 16, 35];
const DAY = 86400000;

function newCard(s, note, extra = {}) {
  const now = Date.now();
  return { ...s, ...extra, id: uid(), noteId: note.id, ders: note.ders, konu: note.konu, box: 0, due: now, seen: 0, right: 0, created: now };
}

export default async function handler(req, res) {
  if (!checkAuth(req, res)) return;
  try {
    if (req.method === 'GET') {
      const [cards, notes] = await redis([['HVALS', CARDS], ['HVALS', NOTES]]);
      return res.json({
        cards: (cards || []).map((c) => JSON.parse(c)),
        notes: (notes || []).map((n) => JSON.parse(n)),
      });
    }
    if (req.method !== 'POST') return res.status(405).end();
    const b = req.body || {};

    // Taranan metni kaydet. Deneme sorusuysa sorunun kendisi de test kartı olur.
    if (b.action === 'saveNote') {
      const metin = String(b.metin || '').trim();
      if (!metin) return res.status(400).json({ error: 'Metin boş' });
      const note = {
        id: uid(),
        tur: b.tur === 'soru' ? 'soru' : 'bilgi',
        ders: b.ders || 'Diğer',
        konu: b.konu || '',
        metin,
        created: Date.now(),
        generated: false,
      };
      const cmds = [];
      const q = b.soru;
      if (note.tur === 'soru' && q && q.soru && Array.isArray(q.secenekler) && q.secenekler.filter(Boolean).length >= 2) {
        note.soru = { soru: q.soru, secenekler: q.secenekler.filter(Boolean), dogru: Number.isInteger(q.dogru) ? q.dogru : null };
        const card = newCard({ tip: 'coktan', ...note.soru, kaynak: 'Deneme sorusu (orijinal)' }, note, { orijinal: true });
        cmds.push(['HSET', CARDS, card.id, JSON.stringify(card)]);
      }
      cmds.unshift(['HSET', NOTES, note.id, JSON.stringify(note)]);
      await redis(cmds);
      return res.json({ ok: true, id: note.id, added: cmds.length - 1 });
    }

    // Yapay zekanın önerdiği kart/soruları kaydet
    if (b.action === 'addCards') {
      const [raw] = await redis([['HGET', NOTES, b.noteId]]);
      if (!raw) return res.status(404).json({ error: 'Metin bulunamadı' });
      const note = JSON.parse(raw);
      note.generated = true;
      const cmds = [['HSET', NOTES, note.id, JSON.stringify(note)]];
      for (const s of b.sorular || []) {
        const card = newCard(s, note);
        cmds.push(['HSET', CARDS, card.id, JSON.stringify(card)]);
      }
      await redis(cmds);
      return res.json({ ok: true, added: cmds.length - 1 });
    }

    if (b.action === 'review' || b.action === 'update') {
      const [raw] = await redis([['HGET', CARDS, b.id]]);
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
      await redis([['HSET', CARDS, c.id, JSON.stringify(c)]]);
      return res.json(c);
    }

    if (b.action === 'updateNote') {
      const [raw] = await redis([['HGET', NOTES, b.id]]);
      if (!raw) return res.status(404).json({ error: 'Metin bulunamadı' });
      const n = JSON.parse(raw);
      for (const k of ['metin', 'ders', 'konu']) if (typeof b[k] === 'string') n[k] = b[k];
      await redis([['HSET', NOTES, n.id, JSON.stringify(n)]]);
      return res.json(n);
    }

    if (b.action === 'delete') {
      await redis([['HDEL', CARDS, b.id]]);
      return res.json({ ok: true });
    }

    if (b.action === 'deleteNote') {
      const [cards] = await redis([['HVALS', CARDS]]);
      const ids = (cards || []).map((x) => JSON.parse(x)).filter((x) => x.noteId === b.id).map((x) => x.id);
      const cmds = [['HDEL', NOTES, b.id]];
      if (ids.length) cmds.push(['HDEL', CARDS, ...ids]);
      await redis(cmds);
      return res.json({ ok: true });
    }

    res.status(400).json({ error: 'Bilinmeyen işlem' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
