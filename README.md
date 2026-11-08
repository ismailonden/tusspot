# TUS Spot

Telefondan çekilen not / spot bilgi / deneme sorusu fotoğraflarından, yalnızca o fotoğraftaki bilgiye dayanan test soruları ve bilgi kartları üretir; bunları veritabanında tutar ve tekrar aralıklı (Leitner) sistemle sorar.

## Akış
1. **Ekle**: fotoğraf çek (en fazla 4) → "Soruları çıkar" → önizlemede istemediğini sil → kaydet.
2. **Çalış**: ders ve mod seç (sırası gelenler, yanlışlarım, hiç görmediklerim, karışık) → test.
   - Doğru bilinen soru 1, 3, 7, 16, 35 gün sonra tekrar gelir; yanlış bilinen ertesi teste döner.
   - Deneme sorusunun cevabı fotoğrafta yoksa, soru ilk geldiğinde doğru şıkkı kendisi işaretler.
3. **Kütüphane**: derslere göre başarı oranı, kaydedilen notlar, silme.

## Kurulum (Vercel)
1. Bu klasörü Vercel'e yükle, proje adı **tusspot** (adres: tusspot.vercel.app).
2. Vercel → Proje → **Storage** → Marketplace → **Upstash for Redis** (ücretsiz plan) → projeye bağla. Gerekli değişkenler otomatik gelir.
3. Vercel → Proje → Settings → **Environment Variables**:
   - `GEMINI_API_KEY` — https://aistudio.google.com/apikey adresinden ücretsiz anahtar
     (veya `ANTHROPIC_API_KEY` — Claude API, ücretli)
   - `APP_PASSWORD` — uygulamaya giriş şifresi (API anahtarını korur)
4. Redeploy.

İsteğe bağlı: `GEMINI_MODEL` (varsayılan gemini-2.5-flash), `ANTHROPIC_MODEL`.

## Telefona uygulama gibi ekleme
iPhone Safari → Paylaş → Ana Ekrana Ekle.
