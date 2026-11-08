import { checkAuth, extract } from './_lib.js';

// Fotoğraf(lar)ı alır, yapay zekaya okutur, önizleme için soruları döner (henüz kaydetmez)
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!checkAuth(req, res)) return;
  try {
    const { images, note } = req.body || {};
    if (!Array.isArray(images) || !images.length) return res.status(400).json({ error: 'Fotoğraf yok' });
    const result = await extract(images.slice(0, 4), note);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
