import { checkAuth, ai, genPrompt, redis, NOTES } from './_lib.js';

// Kayıtlı bir metinden hatırlatma kartı / test sorusu önerir; henüz kaydetmez
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!checkAuth(req, res)) return;
  try {
    const { noteId } = req.body || {};
    const [raw] = await redis([['HGET', NOTES, noteId]]);
    if (!raw) return res.status(404).json({ error: 'Metin bulunamadı' });
    const note = JSON.parse(raw);
    note.metin = note.metin || note.not || '';
    if (!note.metin.trim()) return res.status(400).json({ error: 'Metin boş' });
    const out = await ai([{ text: genPrompt(note) }]);
    const sorular = (out.sorular || []).filter((s) => s && (s.tip === 'kart' ? s.on && s.arka : s.soru && Array.isArray(s.secenekler)));
    res.json({ noteId, sorular });
  } catch (e) {
    console.error('%s hatası:', req.url, e.message);
    res.status(500).json({ error: e.message });
  }
}
