# Rider OS — Backend Development Plan (Go)

Bu plan [PRD.md](./PRD.md) üzerine kuruludur. Backend ses trafiği taşımaz; yetkilendirme, ride yaşam döngüsü, LiveKit token, canlı konum (Redis) ve kalıcı veri (Supabase) katmanıdır.

**Kritik kural:** POC 1–7 (ses + Bluetooth + arka plan) başarılı olmadan ride history, Pro, Club ve B2B’ye yatırım yapılmaz.

---

## 1. Amaç ve Sınırlar

### Backend ne yapar
- Kullanıcı kimliğini doğrular (Supabase Auth JWT)
- Ride oluşturma / katılma / yetki kontrolü
- LiveKit room token üretir (API secret mobilde tutulmaz)
- Ride süresince GPS / presence / last-seen’i Redis’te tutar
- SOS event’lerini ride grubuna yayınlar
- Ride bitince route, süre, mesafe, katılımcıları Supabase’e yazar
- Push tetikleme (SOS, davet, ride start)

### Backend ne yapmaz
- WebRTC / ses paketleri (LiveKit SFU)
- Bluetooth / intercom routing (mobil)
- Harita tile / offline map (mobil veya 3. parti)
- Sürekli GPS’i PostgreSQL’e yazmak

---

## 2. Tech Stack

| Katman | Seçim | Not |
|---|---|---|
| Dil | Go 1.23+ | Tek binary, düşük kaynak |
| HTTP | `chi` veya `echo` | Basit REST + middleware |
| Auth | Supabase Auth JWT doğrulama | JWKS / HMAC secret |
| DB | Supabase PostgreSQL | `pgx` + sqlc veya bun |
| Cache / realtime state | Redis 7 | GPS, presence, pub/sub |
| Voice token | LiveKit Server SDK (Go) | Room join token |
| Push | FCM + APNs (veya OneSignal / Expo) | MVP’de SOS + ride invite |
| Config | env + `.env` | `godotenv` sadece local |
| Deploy | Tek VPS, systemd | 4 vCPU / 8 GB / 50 GB NVMe |
| Observability | slog + Prometheus metrics | latency, token fail, SOS |

Önerilen modül yapısı:

```
cmd/api/main.go
internal/
  config/
  http/          # router, middleware, handlers
  auth/          # JWT verify
  ride/
  member/
  location/      # Redis GPS/presence
  livekit/
  sos/
  history/
  push/
  domain/        # modeller, hatalar
pkg/
  redisx/
  supabase/
```

---

## 3. Veri Modeli

### 3.1 Supabase (kalıcı)

```sql
users
  id              uuid PK          -- supabase auth uid
  username        text unique
  display_name    text
  avatar_url      text
  locale          text             -- en, tr
  unit_system     text             -- metric | imperial
  created_at      timestamptz
  updated_at      timestamptz

rides
  id              uuid PK
  code            text unique      -- kısa join code
  owner_id        uuid FK users
  title           text
  visibility      text             -- public | private
  status          text             -- draft | live | ended | cancelled
  starts_at       timestamptz
  ends_at         timestamptz
  started_at      timestamptz
  ended_at        timestamptz
  invite_token    text unique
  created_at      timestamptz

ride_members
  ride_id         uuid
  user_id         uuid
  role            text             -- owner | leader | rider
  status          text             -- invited | joined | left | kicked
  joined_at       timestamptz
  left_at         timestamptz
  PK (ride_id, user_id)

ride_sessions
  id              uuid PK
  ride_id         uuid
  user_id         uuid
  started_at      timestamptz
  ended_at        timestamptz
  distance_m      int
  duration_s      int

ride_routes
  id              uuid PK
  ride_id         uuid
  encoded_polyline text            -- veya GeoJSON
  points          jsonb            -- downsample edilmiş
  distance_m      int
  created_at      timestamptz

ride_events
  id              uuid PK
  ride_id         uuid
  user_id         uuid
  type            text             -- sos | join | leave | start | end
  payload         jsonb
  lat             float8
  lng             float8
  created_at      timestamptz
```

Index’ler: `rides.code`, `rides.invite_token`, `ride_members(user_id)`, `ride_events(ride_id, created_at)`, `rides(status, starts_at)`.

### 3.2 Redis (geçici, ride live iken)

```
ride:{id}:members          SET     user_id
ride:{id}:leader           STRING  user_id
ride:{id}:riders:{uid}     HASH    lat,lng,heading,speed,last_seen,muted
ride:{id}:presence         HASH    user_id → last_seen_unix
ride:{id}:speakers         SET     şu an konuşanlar (LiveKit webhook veya client report)
ride:{id}:sos              LIST    son SOS event’leri (TTL)
channel ride:{id}:loc      PUBSUB  location delta
channel ride:{id}:events   PUBSUB  sos, speaker, member join/leave
```

TTL: ride `ended` olduktan sonra GPS hash’leri 1–6 saat, sonra silinir. Kalıcı özet Postgres’e yazılmış olur.

---

## 4. API Yüzeyi (MVP)

Base: `/v1`  
Auth: `Authorization: Bearer <supabase_jwt>`  
Global: `Accept-Language`, timezone client’tan gelir; server UTC saklar.

### Auth / User
| Method | Path | Açıklama |
|---|---|---|
| POST | `/v1/users/me` | İlk login sonrası profil oluştur / upsert |
| GET | `/v1/users/me` | Profil |
| PATCH | `/v1/users/me` | username, avatar, locale, unit |

### Ride
| Method | Path | Açıklama |
|---|---|---|
| POST | `/v1/rides` | Ride oluştur (private default) |
| GET | `/v1/rides/:id` | Detay + üyeler (üyeyse) |
| PATCH | `/v1/rides/:id` | title, visibility, zaman, leader |
| POST | `/v1/rides/:id/start` | status → live, LiveKit room hazır |
| POST | `/v1/rides/:id/end` | Redis → Postgres history, room kapat |
| POST | `/v1/rides/:id/join` | code / invite_token / QR payload |
| POST | `/v1/rides/:id/leave` | |
| GET | `/v1/rides/:id/invite` | link + QR payload |
| GET | `/v1/rides` | benim ride’larım (upcoming / live / past) |

Public join: `GET /v1/join/:code` → ride özeti (auth opsiyonel), sonra `POST join`.

### Voice
| Method | Path | Açıklama |
|---|---|---|
| POST | `/v1/rides/:id/voice/token` | LiveKit JWT (sadece member + live/starting) |

Token claims: `room = ride:{id}`, `identity = user_id`, `canPublish=true`, `canSubscribe=true`, kısa TTL (örn. 1–2 saat) + refresh.

### Location
| Method | Path | Açıklama |
|---|---|---|
| PUT | `/v1/rides/:id/location` | lat, lng, heading, speed, accuracy, ts |
| GET | `/v1/rides/:id/locations` | snapshot (poll fallback) |
| GET | `/v1/rides/:id/stream` | SSE veya WebSocket (Redis pub/sub) |

MVP önerisi: WebSocket `/v1/rides/:id/ws` — location + events tek kanal.

### SOS
| Method | Path | Açıklama |
|---|---|---|
| POST | `/v1/rides/:id/sos` | last location + push + pubsub + ride_events |

### History
| Method | Path | Açıklama |
|---|---|---|
| GET | `/v1/history` | bitmiş ride listesi |
| GET | `/v1/history/:rideId` | süre, mesafe, route, üyeler |

Rate limit (Redis): location write ~1–2 Hz/user, SOS 1/30s, token 10/min.

---

## 5. LiveKit Entegrasyonu

1. Ride `start` → LiveKit room `ride:{uuid}` oluştur (veya ilk token’da auto-create).
2. `POST /voice/token` → üyelik + ride live kontrolü → JWT.
3. API secret yalnız Go’da. Mobil yalnızca token alır.
4. Ride `end` → room’u sil / katılımcıları disconnect et.
5. (Opsiyonel) LiveKit webhook: participant join/leave, speaker — Redis `speakers` set.

Go tarafında ses yok; token + room lifecycle yeter.

---

## 6. Konum Akışı

```
Mobil GPS (1–2 Hz, hareket yoksa daha seyrek)
    → PUT /location  veya  WS send
    → Redis HASH + PUBSUB
    → aynı ride üyelerine WS push
Ride end
    → downsample (örn. 5–15 sn / Douglas-Peucker)
    → ride_routes + ride_sessions
    → Redis key’lerini sil
```

Kurallar:
- Üye değilse yazma/okuma yok.
- Ride `live` değilse location reddedilir (start öncesi son konum opsiyonel).
- `last_seen` Redis’te; 15–30 sn timeout → offline marker.

---

## 7. Fazlar

### Faz 0 — İskele (1–2 gün)
- Go modül, chi/echo, health `/healthz`, config, slog
- Docker Compose: Redis + (opsiyonel) LiveKit local
- Supabase proje: Auth, SQL migration’lar
- Deploy hedefi: tek VPS systemd unit taslağı

**Çıktı:** `GET /healthz` 200, Redis ping, DB migrate.

### Faz 1 — Auth + User (POC sesinden bağımsız, ince tut)
- JWT middleware
- `users` upsert
- username unique

**Çıktı:** kayıtlı kullanıcı API’yi çağırabilir.

### Faz 2 — Ride çekirdeği
- CRUD ride, member, invite token + kısa code
- join by link / code (QR payload = aynı token/code)
- public/private
- start / end state machine

State: `draft → live → ended` | `cancelled`.  
Sadece `owner` start/end; `leader` atanabilir.

**Çıktı:** 2 kullanıcı aynı ride’a üye olabilir.

### Faz 3 — LiveKit token (POC 1–6’yı destekler)
- Token endpoint
- Room adı convention
- Token refresh
- End’de room teardown

Bu faz, frontend POC 1–5 için **minimum backend**’dir. Map, history, SOS bekletilebilir; token + membership yeter.

**Çıktı:** üye token alır, üye olmayan 403.

### Faz 4 — Redis location + presence
- Location write
- WS/SSE fanout
- last_seen, heading, speed
- leader flag

**Çıktı:** 2+ client aynı ride’da birbirini haritada görür (POC 7 öncesi).

### Faz 5 — SOS
- SOS endpoint
- `ride_events` insert
- Redis pubsub + push (FCM/APNs)
- last known location fallback (Redis)

**Çıktı:** bir rider SOS basınca diğerleri anında görür.

### Faz 6 — Ride history
- End job: route downsample, distance, duration, members snapshot
- History list/detail API
- Redis cleanup

**Çıktı:** bitmiş ride özeti okunur.

### Faz 7 — Sertleştirme (İstanbul saha testi öncesi)
- Rate limit, idempotency (SOS, join)
- Metrics: token fail, WS disconnect, location lag, SOS count
- Backup: Supabase managed; Redis AOF opsiyonel (state zaten ephemeral)
- Invite link expire / rotate
- Kick member, transfer owner (minimum)

### Bilerek sonraya
- Rider Pro, Club, B2B, GPX, scheduled rides, event commission
- Kubernetes, Go/LiveKit ayrımı (kullanıcı ölçeği gelince)
- Sürekli GPS Postgres write

---

## 8. POC ile Backend Eşlemesi

| POC | Backend ihtiyacı |
|---|---|
| 1 iPhone ↔ iPhone voice | LiveKit room + token (sabit test ride veya Faz 2+3) |
| 2 Cardo | Token; backend değişmez |
| 3 Android + intercom | Token |
| 4 kilitliyken ses | Token + room açık kalır |
| 5 10 kişi | Token scale, LiveKit VPS kapasitesi |
| 6 20 kişi | aynı + Redis/CPU izleme |
| 7 2 saatlik sürüş | Faz 4 location + Faz 5 SOS + background token refresh |

POC 1 için bile tam ride ürünü şart değil: seed edilmiş test ride + token endpoint yeterli. Asıl ürün API’si POC 5’e kadar paralel ama ince ilerler.

---

## 9. Güvenlik

- LiveKit API key/secret yalnız server
- JWT her istekte doğrulanır; ride membership her voice/location/sos’ta tekrar kontrol
- Invite token random, yeterli entropy; private ride listelenmez
- Location sadece aynı ride üyelerine
- SOS spam koruması
- CORS dar; mobil native olduğu için asıl tehdit token sızıntısı
- PII: konum ride bitince özetlenir; raw high-frequency GPS Postgres’e gitmez
- Global: km/mph ve timezone client; server SI + UTC

---

## 10. Observability ve Başarı Metrikleri (backend)

PRD metriklerinin sunucu karşılığı:

| Metrik | Nasıl |
|---|---|
| Voice connection success | token 200 oranı, LiveKit webhook join |
| Connection drop | WS kapanma, token refresh fail |
| Ride create / join | endpoint counter |
| Ride başına rider | `ride_members` joined count |
| SOS | event count, push delivery |
| Location freshness | `now - last_seen` p95 |

Alert: token error spike, Redis down, LiveKit unreachable, SOS push fail.

---

## 11. İlk Server (MVP)

Tek VPS üzerinde:

```
Caddy/nginx :443
  → Go API :8080
LiveKit :7880 (+ RTC UDP)
Redis localhost
Supabase = managed (dışarıda)
```

Go ve LiveKit aynı makinede başlar; büyümede LiveKit ayrı VM.

Checklist:
- TLS
- LiveKit UDP port aralığı açık
- systemd restart on-failure
- log rotation
- env secrets (API keys) diskte plaintext git’e asla

---

## 12. Görev Checklist (uygulama sırası)

- [x] Repo: `cmd/api`, Makefile, golangci-lint, CI
- [x] Compose: Redis, LiveKit (`auto_create: false`)
- [x] Supabase migration’lar
- [x] JWT middleware + `/users/me` (JWKS; HS256 yalnız dev)
- [x] Ride CRUD + join/invite/QR payload
- [x] Start/end/cancel state machine
- [x] LiveKit token + room lifecycle (leave → participant remove)
- [x] Redis location + presence
- [x] WebSocket fanout
- [x] SOS + push (Expo push servisi)
- [x] History persist on end
- [x] Rate limit (location 2.5 Hz, SOS 1/30s); metrics yok — scrape edecek bir şey yok
- [x] Kick member, transfer owner, invite rotate
- [ ] VPS + Caddy + systemd
- [ ] 10 ve 20 kişilik load smoke (token + location, ses LiveKit’de)

---

## 13. Tahmini Sıra (takvim değil, bağımlılık)

```
Faz 0 iskele
  → Faz 1 auth
  → Faz 2 ride
  → Faz 3 token          ← POC 1–6 kapısı
  → Faz 4 location       ← live map
  → Faz 5 SOS
  → Faz 6 history
  → Faz 7 saha sertleştirme
```

Frontend planı ile kilit nokta: **Faz 3 bittiğinde ses POC’leri unblocked.** Location ve SOS POC 7’ye yetişecek şekilde gelir.
