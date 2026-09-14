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
| Frontend Faz 3–8 (ride UI, map, SOS, history, push) | ❌ |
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

### F6 — Live map (mobil Faz 5) ❌
`react-native-maps`, background location izni, WS'ten gelen marker'lar, heading oku,
hız, lider pin'i, soluk "son görülme" marker'ı, follow-leader/follow-me kamera.
Batarya için update sıklığı ayarı (high/balanced). **F5'e bağımlı.**

### F7 — SOS (backend ✅ / mobil Faz 6 ❌)
- `POST /v1/rides/{id}/sos` → `ride_events` insert + Redis pubsub + push
- Son bilinen konum fallback (Redis), spam koruması (1/30s), idempotency
- Mobil: eldivenle basılabilir büyük buton, 1 sn hold onayı, haritada pin, grup bildirimi

### F8 — Ride history (backend ✅ / mobil Faz 7 ❌)
- End job: Redis rotasını downsample (5–15 sn veya Douglas-Peucker) → `ride_routes`,
  süre/mesafe → `ride_sessions`, üye snapshot'ı, Redis cleanup
- `GET /v1/history`, `GET /v1/history/{rideId}`
- Mobil: ride bitiş özeti + geçmiş liste/detay (süre, mesafe, polyline, katılımcılar)

### F9 — Ride ekranları (mobil Faz 3–4) ❌
`voice-poc` ekranındaki mantık gerçek ürün ekranlarına taşınacak:
Home (upcoming/live liste) → Create → Lobby (üyeler, owner start) → Active ride
(harita + voice bar + SOS) → Ended summary. Join hataları ayrı ayrı gösterilir.

### F10 — Invite: deep link + QR ❌
- Deep link `rideros://join/{code}` + universal link `https://rideros.com.tr/join/{code}`
- QR üret (`react-native-qrcode-svg`) ve tara (`expo-camera`)
- App yoksa store fallback

### F11 — Push (backend ✅ / mobil ❌)
Expo push servisi (APNs/FCM anahtarı sunucuda yok). `push_tokens` tablosu,
`POST/DELETE /v1/push/tokens`. Bildirimler alıcının `locale`'ine göre tr/en.
Mobilde eksik: `expo-notifications`, izin akışı, token kaydı, bildirime tıklayınca ride'a git.

### F12 — Sertleştirme (backend Faz 7) 🟡
✅ Rate limit (Redis: konum 2.5 Hz, SOS 1/30 sn), idempotent history yazımı,
invite rotate, kick member, transfer owner.
❌ Prometheus metrikleri — tek VPS'te scrape edecek bir şey yok, slog yeterli.

### F13 — Saha cilası (mobil Faz 8) ❌
Eldiven hit target denetimi, güneş/gece teması, düşük bağlantı UI'ı, ilk ride'da
Android batarya / iOS background checklist ekranı, Sentry, PRD metrik event'leri.

### F14 — POC doğrulaması ❌
POC 2 (iPhone+Cardo), 3 (Android+intercom), 4 (kilit ekranı), 5 (10 kişi),
6 (20 kişi), 7 (2 saatlik gerçek sürüş). POC 4 fail ise map/history'e geçilmez.

---

## 3. Bilerek sonraya

Rider Pro paywall, Club, B2B, route planner, GPX import/export, offline maps,
scheduled rides, duyurular, chat, event commission, Kubernetes, Go/LiveKit ayrımı.

---

## 4. Kalan sıra (mobil)

```
F9 ride ekranları ─→ F6 live map ─→ F7 SOS UI ─→ F8 history UI
F10 deep link/QR   ─→ F9 ile paralel
F11 push kaydı     ─→ F7 ile birlikte
F13 saha cilası    ─→ F14 POC 2–7
```

Backend tarafı hazır: mobilin ihtiyaç duyduğu her uç [API.md](./API.md) içinde.

**Kritik kural (PRD):** POC 1–7 kanıtlanmadan Pro/Club/B2B'ye yatırım yok.
