# Rider OS — Canlıya çıkış listesi

Kodda eksik olan yok: [FEATURES.md](./FEATURES.md) tüm özellikleri, [API.md](./API.md)
sözleşmeyi anlatıyor. Bu dosya **kodda olmayan**, yalnız senin yapabileceğin işleri
ve çıkıştan önce görülmesi gereken testleri sayıyor.

---

## 1. Sunucu ortam değişkenleri

Hepsi opsiyonel; yoksa o özellik kapanır, geri kalan çalışır.

| Değişken | Yoksa ne olur | Nereden |
|---|---|---|
| `SUPABASE_SERVICE_KEY` | Kulüpte fotoğraf yüklenemez (`409 media_unavailable`), uygulama butonu gizler | Supabase → Project Settings → API → `service_role` |
| `MEDIA_BUCKET` | `club-media` varsayılır | — |
| `REVENUECAT_API_KEY` | Abonelik **inert**: tüm Pro kapıları durur, plan elle verilir | RevenueCat → Project settings → API keys → **secret** |
| `REVENUECAT_WEBHOOK_SECRET` | Webhook reddedilir | Aşağıda sen belirliyorsun |
| `REVENUECAT_ENTITLEMENT` | `pro` varsayılır | RevenueCat entitlement id |

Supabase'de **`club-media` adında public bucket** aç. Yollar uuid, yani tahmin
edilemez; kulüp fotoğrafı için doğru denge (bkz. `internal/media` içindeki
`ponytail:` notu).

---

## 2. RevenueCat

1. Proje aç, iki app ekle (iOS bundle `com.rideros.app`, Android package `com.rideros.app`).
2. **Entitlement:** `pro`.
3. **Products:** yıllık ve aylık aboneliği App Store Connect ve Play Console'da
   oluşturup RevenueCat'e bağla, ikisini de `pro` entitlement'ına ata.
4. **Offering:** `default`; paketler `$rc_annual` ve `$rc_monthly`.
   Paywall yıllık olanı otomatik seçer.
5. **Webhook:** URL `https://api.<domain>/v1/webhooks/revenuecat`,
   Authorization header'ına `REVENUECAT_WEBHOOK_SECRET` ile aynı değeri yaz.
6. Public SDK key'lerini `eas.json` içindeki profillere gir
   (`EXPO_PUBLIC_REVENUECAT_IOS_KEY` / `_ANDROID_KEY`). Bunlar gizli değil;
   yalnız teklif okuyup satın alma başlatabiliyorlar.

Sunucu olay tipini yorumlamıyor: webhook gelince RevenueCat'e abonenin gerçekte
neye hak kazandığını soruyor. Yani yeni bir olay tipi çıkması bir şeyi bozmaz.

---

## 3. Mağaza

**Fiyat:** yıllık öncelikli karar verildi — yıllık plan ~6 aylık fiyata, aylık
bilinçli olarak pahalı. Rakamları App Store Connect / Play Console'a sen
giriyorsun; paywall ne yazarsan onu gösteriyor.

**Deneme:** 7 gün. Her iki mağazada da *introductory offer* olarak tanımla;
uygulama denemeyi paketten okuyup "7 gün ücretsiz" diye gösteriyor.

**Apple'ın abonelik reddetme sebepleri — hepsi karşılanıyor, doğrula:**

- [x] Paywall'da fiyat, süre ve otomatik yenileme açıklaması
- [x] "Satın alımı geri yükle" butonu
- [x] Paywall'da Kullanım Şartları ve Gizlilik linkleri (`/kullanim-sartlari`, `/gizlilik`, `/en/terms`, `/en/privacy` — dördü de canlı)
- [ ] App Store Connect'te abonelik grubu ve yerelleştirilmiş açıklamalar
- [ ] **Review notlarına test hesabı** yaz. Uygulama davet kodu olmadan boş
      görünüyor; inceleyene hazır bir kulüp kodu ve ikinci bir hesap bırak,
      yoksa "özellikleri bulamadık" reddi gelir.
- [ ] Privacy nutrition labels: konum (uygulama kullanılmazken de), mikrofon,
      fotoğraf, e-posta

---

## 4. Mobil derleme

| İş | Not |
|---|---|
| `GOOGLE_MAPS_API_KEY` | Android haritası anahtarsız boş ızgara. iOS Apple Maps, anahtar istemiyor. `app.config.js` ortamdan okuyor |
| Android app links | `ANDROID_CERT_SHA256=… ./deploy/web-deploy.sh rideros.com.tr` — parmak izini yalnız Play Console biliyor. Apple tarafı hazır, sonraki web deploy'da yayına girer |
| `npm run check:native` | Android mikrofon+konum FGS, iOS izinleri ve privacy manifest'i doğruluyor. CI'da koşuyor |

---

## 5. Çıkıştan önce görülmesi gerekenler

PRD'nin kendi kuralı: **POC 1–7 kanıtlanmadan ürün canlıya çıkmamalı.** Kod
tarafında engel yok, bunlar cihaz testi:

| POC | Ne | Neden kritik |
|---|---|---|
| 2 | iPhone + Cardo | Bazı intercom'lar yalnız HFP; ses kalitesi burada belli olur |
| 3 | Android + intercom | Aynı |
| 4 | **Ekran kilitli** | Ürünün tamamı buna bağlı. Fail ise haritaya/geçmişe bakılmaz, native audio session ve FGS debug edilir |
| 5 | 10 kişi | LiveKit'te "yalnız en gürültülü N konuşmacıyı forward et" ayarını burada ölç |
| 6 | 20 kişi | CPU, ısı, batarya |
| 7 | ~2 saatlik gerçek sürüş | GPS + BT + ses + arka plan birlikte |

İlk gruba Pro'yu elle ver:

```sql
UPDATE users SET plan = 'pro' WHERE username IN ('ada', 'berkay');
```

---

## 6. Bilerek yapılmadı

- **Sentry ve analytics.** Hesap ve DSN gerekiyor. DSN gelince
  `npx expo install @sentry/react-native` + tek config bloğu.
- **Apple/Google ile giriş, avatar yükleme.** E-posta girişi çalışıyor.
- **Prometheus `/metrics`.** Tek VPS'te scrape edecek bir şey yok; slog yeterli.
- **Güneş altı okunabilirliği, düşük bağlantı UI'ı.** Gerçek bir sürüşten sonra
  ayarlanır, önceden tahmin edilerek değil.
- **Kulüpte thread, tepki, okundu bilgisi.** Akışı okunmaz hale getirir.

---

## 7. Bilinen tavanlar

Kodda `ponytail:` yorumuyla işaretli, bilerek alınmış kısayollar:

| Yer | Tavan | Ne zaman değişir |
|---|---|---|
| `internal/media` | Public bucket + tahmin edilemez yol | Kulüpler gizlenmesi gereken bir şey tutmaya başlarsa imzalı URL'e geçilir |
| `internal/schedule` | Tek process'te tek döngü | Claim'ler zaten `FOR UPDATE SKIP LOCKED`; ikinci instance işi böler, çoğaltmaz |
| `internal/location` | Yazarken seyreltme (≥20 m / ≥10 sn) | Rotalar tırtıklı görünürse Douglas-Peucker |
