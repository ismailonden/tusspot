import { checkAuth, ai, OCR_PROMPT } from './_lib.js';

// Kırpılmış fotoğraf(lar)daki metni dijitalleştirir; henüz kaydetmez
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!checkAuth(req, res)) return;
  try {
    const { images, note } = req.body || {};
    if (!Array.isArray(images) || !images.length) return res.status(400).json({ error: 'Fotoğraf yok' });
    const extra = note ? `\n\nÖğrencinin notu: ${note}` : '';
    const out = await ai([...images.slice(0, 4).map((img) => ({ img })), { text: OCR_PROMPT + extra }]);
    res.json(out);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
