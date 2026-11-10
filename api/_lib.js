import Anthropic from '@anthropic-ai/sdk';

// Ortak yardımcılar: kimlik kontrolü, Redis (Upstash REST) deposu, yapay zeka çağrısı

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const NOTES = 'tus:notes';
export const CARDS = 'tus:cards';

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

const DERSLER = 'Anatomi, Fizyoloji, Histoloji-Embriyoloji, Biyokimya, Mikrobiyoloji, Patoloji, Farmakoloji, Dahiliye, Pediatri, Genel Cerrahi, Kadın Doğum, Küçük Stajlar, Diğer';

// 1. adım: fotoğraftaki metni dijitalleştir (soru üretme yok)
export const OCR_PROMPT = `Sen bir TUS (Tıpta Uzmanlık Sınavı) çalışma asistanısın. Sana öğrencinin kırptığı bir veya birkaç fotoğraf veriliyor: ders notu, kitap sayfası, spot bilgi kutusu ya da deneme sınavı sorusu olabilir. Birden fazla fotoğraf varsa aynı konunun devamıdır, sırayla birleştir.

GÖREV: Fotoğraftaki metni DİJİTALLEŞTİR.
- Kelimesi kelimesine, Türkçe karakterlerle aktar. Satır, başlık ve madde yapısını koru.
- Özetleme, yorumlama, düzeltme ya da EKLEME yapma. Kendi bilgini katma.
- Okunamayan yer için [okunamadı] yaz.
- Tablo varsa her satırı ayrı satıra, hücreleri " | " ile ayırarak yaz.
- Kalemle yapılmış işaretleri (daire, tik, altı çizili) metne yazma.

Sonra sınıflandır:
- "tur": metin çoktan seçmeli bir sınav sorusuysa "soru", değilse "bilgi".
- "ders": şunlardan biri: ${DERSLER}.
- "konu": kısa konu adı.
- "tur" "soru" ise "soru" alanını doldur: soru kökü (şıklar hariç), "secenekler" (A'dan E'ye sırayla, harfleri yazmadan), "dogru": fotoğrafta işaretlenmiş / cevap anahtarında görünen ya da öğrencinin notunda belirtilen şıkkın sırası (A=0 … E=4); emin değilsen null. Bu durumda "metin" alanına soru kökü ve şıkları (A) B) … biçiminde) ve varsa açıklama/çözüm metnini yaz.

Yanıtı SADECE şu JSON biçiminde ver:
{"tur":"bilgi","ders":"...","konu":"...","metin":"...","soru":null}
ya da
{"tur":"soru","ders":"...","konu":"...","metin":"...","soru":{"soru":"...","secenekler":["...","...","...","...","..."],"dogru":2}}`;

// 2. adım: kayıtlı metinden kart / test sorusu üret
export function genPrompt(note) {
  let ctx = `Ders: ${note.ders}\nKonu: ${note.konu}\nTür: ${note.tur === 'soru' ? 'deneme sorusu' : 'spot bilgi / not'}\n`;
  if (note.tur === 'soru' && note.soru) {
    const L = 'ABCDE';
    ctx += `Doğru cevap: ${note.soru.dogru == null ? 'BİLİNMİYOR (cevabı varsayma, cevaba dayanan kart üretme)' : L[note.soru.dogru] + ') ' + note.soru.secenekler[note.soru.dogru]}\n`;
  }
  return `Sen bir TUS (Tıpta Uzmanlık Sınavı) çalışma asistanısın. Aşağıda öğrencinin kendi kaynağından dijitalleştirdiği bir metin var.

KESİN KURAL: Yalnızca bu metindeki bilgiyi kullan. Kendi tıp bilgini EKLEME; metinde olmayan bilgi, sayı, isim uydurma.

Bu metinden çalışma materyali üret:
- "kart": hatırlatma kartı. "on": kısa soru ya da ipucu, "arka": kısa cevap. Metindeki her spot bilgi için en az bir kart.
- "coktan": TUS tarzı 5 seçenekli soru. Doğru cevap metne dayanmalı. Çeldiriciler metindeki diğer kavramlardan seçilsin; yeterli kavram yoksa makul ama açıkça yanlış seçenekler kullan.
- Metin bir deneme sorusuysa aynı soruyu tekrar sorma (zaten kayıtlı). Sorunun test ettiği bilgiyi ve metindeki açıklamayı kartlara ve farklı açıdan sorulara çevir.
- Bilgi yoğunluğuna göre toplam 3-12 öğe üret.
- Her öğe için "kaynak": metindeki dayanak cümle (kısa).

Yanıtı SADECE şu JSON biçiminde ver:
{"sorular":[{"tip":"kart","on":"...","arka":"...","kaynak":"..."},{"tip":"coktan","soru":"...","secenekler":["...","...","...","...","..."],"dogru":0,"aciklama":"...","kaynak":"..."}]}
"dogru" 0-4 arası seçenek sırasıdır (A=0).

${ctx}
METİN:
"""
${note.metin}
"""`;
}

function parseJSON(text) {
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e < 0) throw new Error('Yapay zeka yanıtı okunamadı');
  return JSON.parse(text.slice(s, e + 1));
}

let CACHED_MODEL = null;
function geminiMsg(t) { try { return JSON.parse(t).error.message; } catch { return t.slice(0, 300); } }
async function listModels(key) {
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${key}`);
    if (!r.ok) return [];
    const { models = [] } = await r.json();
    const ok = models
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''))
      .filter((n) => /flash/.test(n) && !/lite|image|tts|audio|live|thinking|exp/.test(n));
    const ver = (n) => parseFloat((n.match(/gemini-(\d+(\.\d+)?)/) || [])[1] || 0);
    ok.sort((a, b) => ver(b) - ver(a) || a.length - b.length);
    console.log('Gemini model adayları:', ok.slice(0, 5).join(', '));
    return ok;
  } catch { return []; }
}

// parts: [{ img: { mime, data(base64) } } | { text }]  →  JSON nesnesi
export async function ai(parts) {
  const errors = [];
  if (process.env.ANTHROPIC_API_KEY) {
    try { return await claude(parts); }
    catch (e) {
      console.error('Claude hatası:', e.status || '', e.message);
      errors.push(e);
      // anahtar / istek hatasında Gemini'ye geçmenin faydası yok, yoğunlukta var
      if (!process.env.GEMINI_API_KEY) throw e;
    }
  }
  if (process.env.GEMINI_API_KEY) return gemini(parts);
  throw new Error('Yapay zeka anahtarı tanımlı değil (ANTHROPIC_API_KEY veya GEMINI_API_KEY).');
}

// Claude Haiku 5.5: ucuz ve hızlı; metin okuma için düşük effort yeterli
let anthropic = null;
async function claude(parts) {
  anthropic ??= new Anthropic({ timeout: 45 * 1000, maxRetries: 1 });   // kısa tut: sunucu süresi = kullanım
  const msg = await anthropic.messages.create({
    model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
    max_tokens: 16000,
    output_config: { effort: 'low' },
    messages: [{
      role: 'user',
      content: parts.map((p) => (p.img
        ? { type: 'image', source: { type: 'base64', media_type: p.img.mime, data: p.img.data } }
        : { type: 'text', text: p.text })),
    }],
  });
  console.log(`Claude ${msg.model} → ${msg.stop_reason}, giriş ${msg.usage.input_tokens} / çıkış ${msg.usage.output_tokens} token`);
  if (msg.stop_reason === 'refusal') throw new Error('Claude bu içeriği işlemeyi reddetti');
  if (msg.stop_reason === 'max_tokens') throw new Error('Claude yanıtı yarıda kesildi (metin çok uzun)');
  return parseJSON(msg.content.filter((c) => c.type === 'text').map((c) => c.text).join(''));
}

async function gemini(parts) {
  {
    const key = process.env.GEMINI_API_KEY;
    const contents = [{
      role: 'user',
      parts: parts.map((p) => (p.img ? { inline_data: { mime_type: p.img.mime, data: p.img.data } } : { text: p.text })),
    }];
    let thinking = true;   // yeni modellerde "düşünme"yi kısa tut: metin okumak için gerekmiyor, yavaşlatıyor
    const call = async (model) => {
      const generationConfig = { responseMimeType: 'application/json', temperature: 0.2 };
      if (thinking) generationConfig.thinkingConfig = { thinkingLevel: 'low' };
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 25000);   // yanıt gelmiyorsa beklemeden vazgeç
      const t = Date.now();
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents, generationConfig }), signal: ctrl.signal }
        );
        console.log(`Gemini ${model} → ${res.status} (${((Date.now() - t) / 1000).toFixed(1)} sn)`);
        // model düşünme ayarını tanımıyorsa ayarsız tekrar dene
        if (res.status === 400 && thinking) {
          const txt = await res.clone().text();
          if (/thinking/i.test(txt)) { thinking = false; return call(model); }
        }
        return res;
      } catch (e) {
        console.log(`Gemini ${model} → zaman aşımı (${((Date.now() - t) / 1000).toFixed(1)} sn)`);
        return new Response(JSON.stringify({ error: { message: 'Yanıt çok uzun sürdü' } }), { status: 504 });
      } finally { clearTimeout(timer); }
    };
    const tried = [];
    const busy = (st) => st === 503 || st === 429 || st === 500 || st === 504;
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const t0 = Date.now();
    // Bir modeli dene; yoğunluk hatasında kısa aralıklarla tekrar dene
    const attempt = async (m) => {
      let res;
      for (let i = 0; i < 2; i++) {
        res = await call(m); tried.push(`${m}:${res.status}`);
        if (!busy(res.status) || res.status === 504 || Date.now() - t0 > 30000) break;
        if (i < 1) await sleep(1500);
      }
      return res;
    };
    let r;
    const queue = [...new Set([process.env.GEMINI_MODEL, CACHED_MODEL, 'gemini-3.8-flash', 'gemini-flash-latest'].filter(Boolean))];
    let discovered = false;
    while (queue.length) {
      const m = queue.shift();
      r = await attempt(m);
      if (r.ok) { CACHED_MODEL = m; break; }
      if (r.status !== 404 && !busy(r.status)) break;          // anahtar / istek hatası: başka model denemenin anlamı yok
      if (!queue.length && !discovered && r.status === 404) {   // yalnızca model kaldırılmışsa başka model ara                      // bu anahtarda açık başka flash modelleri
        discovered = true;
        const tl = tried.map((x) => x.split(':')[0]);
        for (const x of await listModels(key)) if (!tl.includes(x)) queue.push(x);
        queue.splice(1);                                      // en fazla 1 ek model
      }
      if (Date.now() - t0 > 30000) break;                       // toplam ~55 sn'yi geçme
    }
    if (!r.ok) {
      const t = await r.text();
      console.error('Gemini hatası', tried.join(' '), t.slice(0, 500));
      if (busy(r.status)) throw new Error(`Google'ın yapay zeka sunucuları şu an çok yoğun (${[...new Set(tried.map((x) => x.split(':')[0]))].join(', ')} denendi). Birkaç dakika sonra tekrar dene; fotoğraflar ekranda duruyor.`);
      throw new Error(`Gemini hatası (${tried.join(', ')}): ${geminiMsg(t)}`);
    }
    const j = await r.json();
    const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    if (!text) {
      console.error('Gemini boş yanıt', JSON.stringify(j).slice(0, 500));
      throw new Error('Gemini boş yanıt verdi' + (j.promptFeedback?.blockReason ? ` (${j.promptFeedback.blockReason})` : ''));
    }
    return parseJSON(text);
  }
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
