// Ortak yardımcılar: kimlik kontrolü, Redis (Upstash REST) deposu, yapay zeka çağrısı

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export function checkAuth(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (!pass) return true; // şifre tanımlı değilse açık
  const norm = (x) => String(x || '').trim().toLowerCase();
  if (norm(req.headers['x-app-password']) === norm(pass)) return true;
  res.status(401).json({ error: 'Şifre hatalı' });
  return false;
}

export async function redis(commands) {
  if (!KV_URL || !KV_TOKEN) throw new Error('Veritabanı bağlı değil (Upstash Redis ortam değişkenleri eksik).');
  const r = await fetch(`${KV_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error(`Redis hatası: ${r.status} ${await r.text()}`);
  const out = await r.json();
  for (const o of out) if (o.error) throw new Error(`Redis: ${o.error}`);
  return out.map((o) => o.result);
}

export const PROMPT = `Sen bir TUS (Tıpta Uzmanlık Sınavı) çalışma asistanısın. Sana bir öğrencinin çalışırken çektiği fotoğraf(lar) veriliyor: ders notu, kitap sayfası, spot bilgi ya da deneme sınavı sorusu olabilir.

KESİN KURAL: Yalnızca fotoğrafta YAZAN bilgiyi kullan. Kendi tıp bilgini EKLEME, fotoğrafta olmayan detay, sayı, isim, seçenek uydurma. Okunamayan kısmı atla.

Görev:
1. Fotoğraftaki metni dikkatle oku.
2. Dersi belirle (Anatomi, Fizyoloji, Biyokimya, Mikrobiyoloji, Patoloji, Farmakoloji, Dahiliye, Pediatri, Genel Cerrahi, Kadın Doğum, Küçük Stajlar veya Diğer) ve kısa bir konu adı ver.
3. Fotoğraftaki bilgiyi sadık kalarak kısa bir not halinde özetle (madde madde, fotoğraftaki ifadelere yakın).
4. Bu bilgilerden soru üret:
   - "coktan": TUS tarzı 5 seçenekli soru. Doğru cevap fotoğraftaki bilgiye dayanmalı. Çeldiriciler aynı fotoğraftaki diğer kavramlardan seçilmeli; yeterli kavram yoksa makul ama açıkça yanlış seçenekler kullanılabilir.
   - "kart": Ön yüz kısa soru, arka yüz kısa cevap (spot bilgi kartı).
   Fotoğrafta bilgi yoğunluğuna göre toplam 3-12 soru üret. Her spot bilgiyi en az bir kez sor.
5. Fotoğraf bir DENEME SINAVI SORUSU ise: o soruyu aynen (seçenekleriyle) "coktan" olarak aktar. Doğru cevap fotoğrafta işaretliyse/cevap anahtarında görünüyorsa "dogru" alanına yaz; görünmüyorsa "dogru": null yap (öğrenci kendisi işaretleyecek). Açıklama fotoğrafta varsa ondan kısa bir açıklama kart da üret.
6. Her soru için "kaynak" alanına fotoğraftaki dayanak cümleyi (kısa) yaz.

Yanıtı SADECE şu JSON biçiminde ver, başka hiçbir metin yazma:
{"ders":"...","konu":"...","not":"- madde\\n- madde","sorular":[{"tip":"coktan","soru":"...","secenekler":["A metni","B metni","C metni","D metni","E metni"],"dogru":0,"aciklama":"...","kaynak":"..."},{"tip":"kart","on":"...","arka":"...","kaynak":"..."}]}
"dogru" 0-4 arası seçenek sırasıdır (A=0).`;

function parseJSON(text) {
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e < 0) throw new Error('Yapay zeka yanıtı okunamadı');
  return JSON.parse(text.slice(s, e + 1));
}

// images: [{ mime, data(base64) }]
export async function extract(images, extraNote) {
  const note = extraNote ? `\n\nÖğrencinin notu: ${extraNote}` : '';
  if (process.env.GEMINI_API_KEY) {
    const models = [process.env.GEMINI_MODEL, 'gemini-3.8-flash', 'gemini-flash-latest'].filter(Boolean);
    let r;
    for (const model of models) {
      r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              role: 'user',
              parts: [
                ...images.map((i) => ({ inline_data: { mime_type: i.mime, data: i.data } })),
                { text: PROMPT + note },
              ],
            }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
          }),
        }
      );
      if (r.status !== 404) break; // model kaldırılmışsa sıradakini dene
    }
    if (!r.ok) throw new Error(`Gemini hatası: ${r.status} ${await r.text()}`);
    const j = await r.json();
    const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    return parseJSON(text);
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
        max_tokens: 4000,
        messages: [{
          role: 'user',
          content: [
            ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } })),
            { type: 'text', text: PROMPT + note },
          ],
        }],
      }),
    });
    if (!r.ok) throw new Error(`Claude API hatası: ${r.status} ${await r.text()}`);
    const j = await r.json();
    return parseJSON(j.content.map((c) => c.text || '').join(''));
  }
  throw new Error('Yapay zeka anahtarı tanımlı değil (GEMINI_API_KEY veya ANTHROPIC_API_KEY).');
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
