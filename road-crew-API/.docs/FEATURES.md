# Rider OS — Feature Backlog (iki repo, tek liste)

[PRD.md](./PRD.md) ürünü, [DEV_PLAN_BACKEND.md](./DEV_PLAN_BACKEND.md) ve
[DEV_PLAN_FRONTEND.md](./DEV_PLAN_FRONTEND.md) fazları anlatır. Bu dosya **bugün ne
var, ne yok** sorusunun tek cevabı: kalan iş, bağımlılık sırasıyla.

Durum kodları: ✅ bitti · 🟡 kısmen · ❌ yok

---

## 1. Bugünkü durum

| Katman | Durum |
|---|---|
| Backend Faz 0–3 (iskele, auth, ride, LiveKit token) | ✅ |
| Backend Faz 4–7 (location, SOS, history, sertleştirme) | ✅ |
| Frontend Faz 0–2 (iskele, auth, voice POC) | ✅ |
| Frontend Faz 3–7 (ride UI, map, SOS, history, push) | ✅ |
| Frontend Faz 8 (saha cilası) | 🟡 |
| Deploy (VPS, nginx TLS, LiveKit, Redis, systemd) | ✅ |
| Web (landing, privacy, terms, invite) | ✅ |
| Saha testi (POC 2–7) | ❌ |

Şu an ürün **çalışır durumda**: bir kullanıcı kayıt olur, `voice-poc` ekranından ride
açar/koda katılır, LiveKit üzerinden grup sesi kurulur, arka planda devam eder.
Eksik olan: gerçek ride ekranları, harita, SOS, geçmiş.

Redis bağlı ama yalnızca `/readyz` ping'inde kullanılıyor — location katmanı yok.
Postgres'te `ride_sessions`, `ride_routes`, `ride_events` tabloları **var ama boş**;
hiçbir kod yazmıyor.

---

## 2. Feature listesi

### F1 — Ride yaşam döngüsü (backend) ✅
Create, get, list, update, join (code/invite_token), leave, start, end, cancel,
invite link, public preview. Owner/leader/rider rolleri, kapasite limiti, atomik join.

### F2 — LiveKit voice token (backend) ✅
`POST /v1/rides/{id}/voice/token`. Üyelik + `live` kontrolü, room lifecycle
(start → ensure, end/cancel → delete, leave → remove participant). Secret yalnız Go'da.

### F3 — Auth + profil ✅
Supabase Auth (email/şifre), JWT doğrulama (JWKS, HS256 yalnız dev), `users` upsert,
username unique, locale/unit, hesap silme.
**Eksik:** Apple/Google sign-in, avatar yükleme.

### F4 — Voice runtime (mobil) ✅
LiveKit connect, VAD varsayılan, mute, opsiyonel PTT, active speakers, reconnect +
backoff, terminal hata ayrımı, iOS background audio config, Android microphone FGS.
**Eksik:** gerçek cihazda Bluetooth/Cardo/Sena doğrulaması (POC 2–4).

---

### F5 — Canlı konum + presence (backend Faz 4) ✅
Redis'te GPS, presence, last_seen; ride üyelerine fanout.

- `PUT /v1/rides/{id}/location` — lat, lng, heading, speed, accuracy, ts
- `GET /v1/rides/{id}/locations` — snapshot (poll fallback)
- `GET /v1/rides/{id}/ws` — WebSocket: location delta + event'ler tek kanal
- Redis: `ride:{id}:riders:{uid}` HASH, `ride:{id}:presence`, `channel ride:{id}:loc`
- Kurallar: üye değilse 403, ride `live` değilse reddet, 15–30 sn last_seen timeout
- Rate limit: kullanıcı başına ~1–2 Hz

Yazma sırasında seyreltilir (≥20 m veya ≥10 sn), mesafe haversine ile birikir.
Ride bitince iz history'ye geçer ve Redis temizlenir.

### F6 — Live map (mobil Faz 5) ✅
`react-native-maps`, `expo-location` arka plan task'ı, WS'ten gelen marker'lar, heading oku,
hız, lider halkası, soluk "son görülme" marker'ı, follow-leader/follow-me kamera,
batarya için iki kademe (batarya dostu / yüksek hassasiyet).

Konum **soketten değil HTTP'den** gönderilir: soket bir ekrana bağlıdır, konum ise
telefon çantada kilitliyken de akmalıdır. Soket yalnız alma yönünde kullanılır.

### F7 — SOS ✅
- `POST /v1/rides/{id}/sos` → `ride_events` insert + Redis pubsub + push
- Son bilinen konum fallback (Redis), spam koruması (1/30s), idempotency
- Mobil: eldivenle basılabilir büyük buton, 1 sn hold onayı, haritada pin, grup bildirimi

### F8 — Ride history ✅
- End job: Redis rotasını downsample (5–15 sn veya Douglas-Peucker) → `ride_routes`,
  süre/mesafe → `ride_sessions`, üye snapshot'ı, Redis cleanup
- `GET /v1/history`, `GET /v1/history/{rideId}`
- Mobil: ride bitiş özeti + geçmiş liste/detay (süre, mesafe, polyline, katılımcılar)

### F9 — Ride ekranları (mobil Faz 3–4) ✅
Home (canlı/bekleyen liste) → Create → Lobby (kod, QR, üyeler, owner start) →
Active ride (harita + voice dock + SOS + üye yönetimi) → Ended summary.
`voice-poc` ekranı silindi: aynı akışı iki yerde tutmak borçtu.

### F10 — Invite: deep link + QR 🟡
✅ `rideros://join/{code}`, QR üret (`react-native-qrcode-svg`) ve tara (`expo-camera`),
kodu kopyala / linki paylaş, owner için kod rotate.
❌ `https://rideros.com.tr/join/{code}` uygulamayı açmıyor: site henüz
`.well-known/apple-app-site-association` ve `assetlinks.json` sunmuyor. O zamana kadar
web davet sayfası açılıyor — kod orada yazıyor, kullanıcı elle girebiliyor.

### F11 — Push ✅
Expo push servisi (APNs/FCM anahtarı sunucuda yok). `push_tokens` tablosu,
`POST/DELETE /v1/push/tokens`. Bildirimler alıcının `locale`'ine göre tr/en.
Mobilde: `expo-notifications`, profil hazır olunca token kaydı, çıkışta ve hesap
silmede token silme, bildirime dokununca ilgili ride'a gitme.

### F12 — Sertleştirme (backend Faz 7) 🟡
✅ Rate limit (Redis: konum 2.5 Hz, SOS 1/30 sn), idempotent history yazımı,
invite rotate, kick member, transfer owner.
❌ Prometheus metrikleri — tek VPS'te scrape edecek bir şey yok, slog yeterli.

### F13 — Saha cilası (mobil Faz 8) 🟡
✅ İlk sürüş öncesi hazırlık kartı (Android batarya optimizasyonu, "her zaman" konum,
bildirim izni / iOS Always + Background App Refresh) — bunlar koddan verilemez,
sürüş başlamadan söylenmesi gerekir. Tüm dokunma alanları 56 pt tabanlı, tema gece sürüşü
için yüksek kontrast.

❌ Sentry ve analytics: ikisi de benim açamayacağım hesap ve DSN istiyor. DSN elde olunca
`npx expo install @sentry/react-native` + tek config bloğu.

❌ Güneş altı okunabilirliği ve düşük bağlantı UI'ı: bunlar gerçek bir sürüşten sonra
ayarlanır, önceden tahmin edilerek değil.

### F14 — POC doğrulaması ❌
POC 2 (iPhone+Cardo), 3 (Android+intercom), 4 (kilit ekranı), 5 (10 kişi),
6 (20 kişi), 7 (2 saatlik gerçek sürüş). POC 4 fail ise map/history'e geçilmez.

---

### F15 — Kulüpler (kalıcı grup) ✅

Ride yaratılır, koşulur, kapanır — hiçbir şey devretmez. Kulüp diğer yarısı:
her hafta aynı insanlar, arada organize olacakları bir akışla.

- **Roller:** owner > moderator > member. Moderatör kendi rütbesine ve
  üstüne dokunamaz; yoksa kendini owner yapabilen moderatör zaten owner'dır.
- **Kanallar:** her kulüp `#duyurular` (yalnız moderatör yazar) ve `#genel`
  (herkes yazar) ile açılır. Sonuncusu silinemez.
- **Akış:** metin + fotoğraf, pin, kendi postunu düzenleme, moderatör silmesi.
  Silinen post yerinde kalır (`deleted: true`), gövdesi gitmez — konuşmanın
  akışında delik açmasın diye.
- **Planlı sürüş:** ayrı bir liste değil, akışta `ride_id` taşıyan bir post.
  Kart olarak render edilir, üstünden katılınır. **Kulüpte olmak davettir:**
  üye özel kulüp sürüşüne kod yazmadan katılır.
- **Fotoğraf:** uygulamadan doğrudan depoya değil, API'den geçer — postu
  koruyan üyelik kontrolü ekini de korusun diye. Supabase Storage; anahtar
  yoksa kulüp çalışır, uygulama butonu gizler.
- **Canlı:** kulüp başına tek WebSocket, yalnız yazma yönünde.
- **Push:** yalnız duyuru ve planlı sürüş. Her sohbet mesajına bildirim,
  herkese kulübü sustururdu; o zaman duyurular da ulaşmazdı.

Mobil: kulüp listesi, kur, katıl (kod + QR), akış + composer, üyeler +
rol yönetimi, ayarlar + kanal yönetimi, sürüş planlama, `rideros://club/{code}`.

Son owner kulüpten çıkamaz ve kendini düşüremez — önce başkasını owner yapar
ya da kulübü siler.

---

### F16 — Rider Pro ✅

Free, bir grup sürüşünün ihtiyacı olan her şey ve öyle kalıyor: ses, canlı
harita, SOS, ride oluşturma/katılma, son 30 günün geçmişi. Pro yalnız
**organizatörün hissettiği** şeyleri açıyor, sürüşün ortasına hiç dokunmuyor.

| Kapı | Free | Pro |
|---|---|---|
| Kulüp kurma | ✗ | ✓ |
| Ride kapasitesi | 6 | 20 |
| Geçmiş | 30 gün | tümü |
| Kişisel istatistik, GPX | ✗ | ✓ |
| Tekrarlayan sürüş | ✗ | ✓ |

Kapasite **ride sahibinin** planına bakıyor: kimse kendi koltuğunun parasını
ödemiyor. Yükseltmeyle açılacak retler (`ride_full_free`, `pro_required`,
`history_too_old`) diğerlerinden ayrı, böylece uygulama "hayır" demek yerine
sınırı kaldıran şeyi teklif edebiliyor.

Ödeme RevenueCat üzerinden; makbuz formatı ve yenileme durumu sunucuda
ayrıştırılmıyor. Webhook geldiğinde olay tipi yorumlanmıyor, RevenueCat'e
abonenin gerçekte neye hak kazandığı soruluyor. `plan_expires_at` sayesinde
kaçan bir yenileme Pro'yu sonsuza kadar açık bırakmıyor.

Abonelik bitince: kulüp **salt-okunur** olur (veri durur, herkes okur, yazma ve
yeni üye durur), tekrarlayan sürüşler atlanır, ride kapasitesi 6'ya döner,
geçmiş 30 gün penceresine girer. Hiçbir şey silinmez. Pro'su olan bir üyeyi
owner yapmak kulübü anında geri açar — grup tek kişiye bağlı kalmaz.

RevenueCat anahtarı yoksa her kapı yerinde duruyor ve plan elle veriliyor —
saha testi böyle koşacak.

Çıkış listesi: [LAUNCH.md](./LAUNCH.md).

---

## 3. Bilerek sonraya

Rider Pro paywall, B2B, route planner, GPX import/export, offline maps,
event commission, Kubernetes, Go/LiveKit ayrımı.

Kulüp içinde bilerek yapılmadı: thread, emoji tepkileri, okundu bilgisi,
yazıyor göstergesi, birden fazla sunucu/kanal ağacı. Bir motosiklet kulübünün
ihtiyacı yazmak, duyurmak, sabitlemek ve sürüş planlamak — Discord'un geri
kalanı akışı okunmaz hale getirir.

---

## 4. Kalan iş

1. **F14 — POC 2–7 saha testi.** Kod tarafında blocker yok. Cardo/Sena route,
   kilit ekranı, 10 ve 20 kişi, iki saatlik gerçek sürüş.
2. **F13 — saha cilası.** Sentry, analytics event'leri, ilk sürüşte batarya/arka plan
   checklist ekranı, güneş altında okunabilirlik.
3. **F10 kalanı** — Android app link doğrulaması: `ANDROID_CERT_SHA256=… ./deploy/web-deploy.sh`.
   Apple tarafı (`apple-app-site-association`) sitede hazır, bir sonraki web deploy'da yayına girer.
4. **F3 kalanı** — Apple/Google sign-in, avatar yükleme.
5. Android için `GOOGLE_MAPS_API_KEY` (iOS Apple Maps kullanıyor, anahtar istemiyor).

**Kritik kural (PRD):** POC 1–7 kanıtlanmadan Pro/Club/B2B'ye yatırım yok.
