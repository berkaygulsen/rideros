# Rider OS 2.0 — Durum ve açık işler

**Tarih:** 23 Eylül 2026
**Kaynak plan:** [URUN-VIZYON-2.0.md](./URUN-VIZYON-2.0.md) · **Rakip:** [RAKIP-ANALIZ-RIDEROS.md](./RAKIP-ANALIZ-RIDEROS.md)

Faz 0–7 yazıldı. Rakibin 14 maddesinin tamamı ve vizyondaki 14 ek maddenin
büyük kısmı kodda. Hiçbir şey commit edilmedi; her şey çalışma ağacında.

**Son kontrol (her iki repo):** `typecheck` ✓ · 190 node testi ✓ · `lint` ✓ ·
`check:native` ✓ · `gofmt`/`vet`/`build` ✓ · **263 Go testi, 30 paket** ✓
Değişen/eklenen dosya: mobil 91, API 115. Migration: 0010 → 0018.

---

## Fazlar

| Faz | İçerik | Migration |
|---|---|---|
| 0 | Solo sürüş (grup olmadan harita, kayıt, geçmiş, SOS) | 0010 |
| 1 | Garaj, km otomatik, km+tarih hatırlatıcı, masraf defteri, motor karnesi PDF, park yeri | 0011 |
| 2 | Tehlike pinleri (ömür + doğrulama + yön), TTS uyarı, ses önceliği, eldiven modu, hava, yakıt menzili | 0012 |
| 3 | Isı/pil koruması, sürüş skoru, kaza algılama, kademeli SOS, ICE, kara kutu, "beni izle" | 0013 |
| — | **Yatış açısı + kalibrasyon KALDIRILDI** — ölçülen şey hedefe dönüşür; açı göstermek güvensiz sürüşü teşvik ediyordu. Yeniden önerme, gerekçe `URUN-VIZYON-2.0.md` 4-5-6'da | 0020 |
| 4 | Grup bütünlüğü, corner marking, kopma algısı, roller, mola/yakıt planı, yoklama | 0014 |
| 5 | Respect (davranış bazlı), rozetler, kulüp tabloları, paylaşım kartı, acemi/mentor | 0015 |
| 6a | Segment motoru, pürüzsüzlük tahtası | 0016 |
| 6b | Yol Meleği havuzu, B2B partner ağı, kulüp kredisi, çevrimdışı dayanıklılık | 0017 |
| 7 | SSS, partner ve kulüp programı sayfaları, başvuru ucu, ana sayfa, SEO | 0018 |

---

## Açık işler

### A. Karar bekleyen (ürün/hukuk — kod değil)
1. **İsim çakışması.** Rakibin adı RiderOS, bizimki Rider OS. Aynı ülke, aynı
   dikey. ASO, marka tescili ve "copycat app" reddi riski. En kritik açık madde.
2. **KVKK metnindeki barındırma iddiası.** `deploy/web/kvkk.html` "Barındırma
   altyapısı — Türkiye" diyor; repoda bunu doğrulayan hiçbir şey yok (VPS
   45.141.150.60, sağlayıcı/bölge hiçbir deploy dosyasında geçmiyor). Supabase
   bölgesi için de aynı durum. Doğrula ya da metni düzelt.
3. **Partner verisi.** `partners` tablosunda tek örnek satır var ve `active=false`.
   Gerçek anlaşma imzalanmadan veri girilmedi.
4. **Kalıcı EDS / kara nokta katmanı boş.** Tablo ve akış hazır, satır sıfır;
   uydurma koordinat yazılmadı. Resmî veya topluluk kaynağı gerekiyor.
5. **İçerik üreticisi nakit ödemesi yok.** Model kulüp Pro kredisi; nakit
   isteyen büyük üreticiler için elle süreç.

### B. Cihazda test edilmeden güvenilmez
Hiçbiri simülatörde gerçek davranışını göstermiyor:
- Kaza algılama eşikleri (üç sinyal) — yanlış alarm oranı
- Arka planda TTS uyarıları, kask interkomuna yönlenme (Cardo/Sena)
- Isı/pil koruması (vekil ölçüm: pil ≤%15 + 90 dk açık ekran)
- Corner marking geçiş sayımı (120 m gir-çık) gerçek kavşakta
- İki saatlik sürüşte pil bütçesi

### C. Native rebuild gerektiren
`expo-print`, `expo-speech`, `expo-sensors`, `expo-battery` eklendi. Mevcut dev
client'ta yoklar: bir kez `npx expo run:ios` / `run:android` gerekiyor, yoksa
motor karnesi, sesli uyarı ve telemetri o cihazda patlar.

### D. Bilinen teknik sınırlar (hepsi kodda `ponytail:` ile işaretli)
- **Gerçek çevrimdışı harita yok ve bu kütüphaneyle yapılamaz.** iOS Apple Maps
  karo dışa aktarımı vermiyor, Android'deki offline alanlar Google Maps
  uygulamasına ait. Yükseltme yolu: MapLibre + vektör karo (il başına 40-80 MB).
- **Kulaklık medya tuşuyla tehlike bildirme yok** — ne Expo ne RN uzak medya
  tuşu olayı veriyor, kendi native modülünü ister.
- **Kilit ekranından ICE kartı açılmıyor** — iOS widget / Android tile gerekiyor.
- **SMS sağlayıcısı yok**: hesabı olmayan acil kişiye ve partnere bildirim
  gitmiyor. (Telefonun `sms:` composer'ını otomatik açmak bilinçli olarak
  reddedildi: composer'ın gönder'e basacak bir başparmağa ihtiyacı var.)
- **Isı ölçümü vekil** — Expo termal API vermiyor.
- **Kaza alarmı siren değil**, titreşim + TTS.
- **PostGIS yok**: tehlike, partner, gönüllü ve segment sorguları bbox + btree.
  Şehir ölçeğinde yeterli; ülke ölçeğinde PostGIS/geohash.
- **Grup olayları yalnız ekran açıkken duyuluyor** (ride soketi ekrana bağlı).
- **Başvuru paneli yok** — `applications` satırları psql'den okunuyor.

### E. Bilinçli olarak yapılmayanlar (yeniden açılmasın diye)
- **Segment süresi kaydedilmiyor.** `segment_passes` yalnız `entered_at` tutuyor;
  süre sonradan türetilemez. "En hızlı" tablosu yapısal olarak imkânsız.
- **Canlı "şu an segmenttesin" göstergesi yok** — gerçek zamanlı segment geri
  bildirimi, ekseni ne olursa olsun, yarış uygulaması yapar.
- **Mesafe respect puanı vermiyor** — yoksa puan için gereksiz km yapılır.
- **ICE verisi sunucuda saklanmıyor** — kan grubu/alerji/ilaç yalnız cihazda.
- **Gönüllü konumu sürekli yayınlanmıyor** — 2 ondalığa yuvarlanmış, yalnız
  başka bir sebeple konum alınırken yazılıyor; push'ta koordinat yok.
- **Partner telefonu otomatik aranmıyor.**

---

## Sıradaki adım önerisi
1. İsim kararı (A1) — her şeyin önünde.
2. `npx expo run:ios` ile dev client'ı yenile, sonra **fiziksel cihazda** B
   listesini sırayla geç. En riskli iki madde: kaza algılama yanlış alarm oranı
   ve iki saatlik pil bütçesi.
3. Cihaz testi temizse App Store Connect'te 2.1 yanıtını yeni özelliklerle
   güncelle (bkz. [APP-REVIEW-2.1-PLAN.md](./APP-REVIEW-2.1-PLAN.md)).
