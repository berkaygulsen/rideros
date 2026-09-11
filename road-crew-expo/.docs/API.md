# Rider OS API — Frontend sözleşmesi

Bu belge **bugün çalışan** Go API’nin sözleşmesidir. Planlanan ama yazılmamış uçlar ayrıca işaretlidir. Kaynak: handler’lar (`internal/http`), ride/user servisleri, LiveKit client.

Backend ses taşımaz. Mobil, ride üyeliği + `live` durumundan sonra join JWT alır ve LiveKit SFU’ya bağlanır.

- API repo ayrıdır; React Native ayrı git reposundadır.
- Base URL (local): `http://localhost:8080`
- JSON: `Content-Type: application/json`. Bilinmeyen alanlar reddedilir (`400 invalid`, reason `invalid_json`). Body üst sınırı 64 KB.
- Zamanlar UTC, RFC3339 (`2006-01-02T15:04:05Z`).
- UUID’ler string.

---

## Auth

Korunan uçlar:

```
Authorization: Bearer <supabase_jwt>
```

JWT: `aud` = `authenticated` (env `SUPABASE_JWT_AUD`), `exp` zorunlu, `sub` = kullanıcı UUID (Supabase Auth uid).

- **ES256 / RS256** — asıl yol. `SUPABASE_URL` zorunlu; anahtarlar `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`’dan alınır, `iss` = `{SUPABASE_URL}/auth/v1` olmalı. JWKS en fazla 30 sn’de bir çekilir; Supabase’e erişilemezse son bilinen anahtarlar kullanılmaya devam eder.
- **HS256** — yalnız `AUTH_ALLOW_HS256=true` iken (`SUPABASE_JWT_SECRET`, `cmd/devtoken`). **Sadece local dev.** Production’da kapalı: secret’ı bilen herkes her kullanıcı adına token üretebilir.

Geçersiz / eksik header → `401 unauthorized` (reason `missing_token` / `invalid_token`).

Auth **gerekmez:** `GET /healthz`, `GET /readyz`, `GET /v1/join/{code}`.

### Local test (Supabase olmadan)

`.env` içinde `AUTH_ALLOW_HS256=true` ve aynı `SUPABASE_JWT_SECRET` ile:

```bash
go run ./cmd/devtoken -sub 11111111-1111-1111-1111-111111111111
```

Bu token **Go API** içindir, LiveKit join JWT’si değildir.

Profil yokken ride create/join → `404 not_found` (reason `user_not_found`). Önce `POST /v1/users/me`.

---

## Hata şekli

Tüm hatalar:

```json
{
  "error": {
    "code": "forbidden",
    "reason": "not_member",
    "message": "forbidden: not a ride member"
  }
}
```

| HTTP | `error.code` | Ne zaman |
|---|---|---|
| 400 | `invalid` | JSON, uuid, validation (`title`, `visibility`, `username`, `unit_system`, …) |
| 401 | `unauthorized` | Eksik/bozuk Bearer JWT |
| 403 | `forbidden` | Üye değil, private invite yok, owner değil, kicked |
| 404 | `not_found` | User / ride yok |
| 409 | `conflict` | State (ride not live, full, owner leave, username taken, …) |
| 500 | `internal` | Beklenmeyen; `message` her zaman `"internal error"` |
| 503 | `not_ready` | Yalnız `GET /readyz` (db veya redis down) |

Client **`reason`** ile dallansın; `message` insan içindir ve değişebilir. `reason` 500’lerde yoktur.

| `reason` | HTTP | Anlam |
|---|---|---|
| `invalid_json` | 400 | Bozuk JSON / bilinmeyen alan / body çok büyük |
| `invalid_field` | 400 | Alan validasyonu (title, visibility, username, zaman aralığı, leader_id, …) |
| `missing_token` / `invalid_token` | 401 | Bearer yok / geçersiz |
| `not_member` | 403 | Ride’a `joined` üye değil |
| `owner_only` | 403 | Yalnız owner |
| `kicked` | 403 | Ride’dan atılmış |
| `invite_required` | 403 | Private ride, code/token yok ya da yanlış |
| `user_not_found` | 404 | Profil yok |
| `ride_not_found` | 404 | Ride yok |
| `membership_not_found` | 404 | Leave: üyelik yok |
| `username_taken` | 409 | Username alınmış |
| `ride_full` | 409 | 20 `joined` üye dolu |
| `ride_closed` | 409 | Ride `ended` / `cancelled` |
| `ride_not_live` | 409 | Voice token: ride `live` değil |
| `ride_not_editable` | 409 | PATCH: ride kapalı |
| `ride_cannot_start` | 409 | Start: ride `draft` değil |
| `ride_cannot_end` | 409 | End: ride `live` değil |
| `ride_cannot_cancel` | 409 | Cancel: ride `draft` değil |
| `owner_cannot_leave` | 409 | Owner ayrılamaz |
| `code_exhausted` | 409 | Benzersiz ride kodu üretilemedi (tekrar dene) |
| `database_unavailable` / `redis_unavailable` | 503 | Yalnız `/readyz` |

---

## Ride durum makinesi

```
draft → live → ended
  ↘ cancelled
```

| Geçiş | Kim | Koşul |
|---|---|---|
| create → `draft` | auth user (profil şart) | `visibility` default `private` |
| `POST .../start` → `live` | **owner** | yalnız `draft`; LiveKit room `ride:{uuid}` oluşturulur |
| `POST .../end` → `ended` | **owner** | yalnız `live`; LiveKit room silinir, herkes düşer |
| `POST .../cancel` → `cancelled` | **owner** | yalnız `draft` (live ride için `end`) |

Max üye: **20** (`joined`). Sınır eşzamanlı join’lerde ve `left` üyenin geri dönüşünde de uygulanır; LiveKit odası da en fazla 20 katılımcı alır. Owner ayrılamaz.

Üye rolleri: `owner` \| `leader` \| `rider`. Üye status: `joined` \| `left` \| `kicked` (`invited` şemada var, kullanılmıyor).

---

## Join: public vs private

`POST /v1/rides/{id}/join` — body opsiyonel.

| `visibility` | Gerekli |
|---|---|
| `public` | Body boş olabilir |
| `private` | `code` **veya** `invite_token` (biri yeter) |

- `code`: 6 karakter, case-insensitive. Alfabe: `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (0/O/I/1 yok).
- `invite_token`: 64 hex, **exact** match. `GET /v1/rides/{id}/invite` üye olana verir.
- Public preview (`GET /v1/join/{code}`) token **döndürmez**.
- Zaten `joined` → idempotent, detay döner.
- `left` → yeniden `joined` (ride doluysa `409 ride_full`).
- `kicked` → `403 kicked`.
- `ended` / `cancelled` → `409 ride_closed`.
- 20 `joined` → `409 ride_full`.

Invite link: `{JOIN_BASE_URL}/join/{code}` (default `https://app.rideros.com/join/{code}`).

---

## Voice akışı

1. `POST /v1/users/me` — profil
2. `POST /v1/rides` — ride (`draft`, default private)
3. `GET /v1/rides/{id}/invite` — code / token / link
4. Diğerleri: `GET /v1/join/{code}` sonra `POST /v1/rides/{id}/join`
5. Owner: `POST /v1/rides/{id}/start` — room adı `ride:{uuid}`
6. Üyeler: `POST /v1/rides/{id}/voice/token` — dönen JWT ile LiveKit `Room.connect`
7. Owner: `POST /v1/rides/{id}/end`

Token **yalnız** `joined` üye + ride `status === "live"`. Aksi:

- üye değil / left / kicked → `403 not_member`
- `draft` / `ended` / `cancelled` → `409 ride_not_live`

LiveKit JWT claims (server üretir): `identity` = user id, `name` = `display_name` veya `username`, room = `ride:{uuid}`, `canPublish` / `canSubscribe` = true. TTL default **15 dk** (`LIVEKIT_TOKEN_TTL`).

- **Bağlıyken** token yenilemek gerekmez: LiveKit bağlı katılımcının token’ını kendisi yeniler (kısa kopmalarda SDK otomatik reconnect eder).
- **Tamamen kopunca** (SDK reconnect’i bıraktıysa, uygulama yeniden açıldıysa) aynı endpoint’ten **yeni token** al ve yeniden bağlan. Eski token’ı saklayıp tekrar kullanma.

Oda politikası:

- LiveKit `room.auto_create: false` ile çalışır (`livekit.yaml`). Oda yalnız API tarafından açılır: `start` ve her `voice/token` çağrısı odayı garanti eder, `end` / `cancel` siler. Kapanmış ride’ın odası eski token’la yeniden açılamaz.
- `leave` üyeyi odadan düşürür ve o odadaki eski token’larını geçersiz kılar.
- Son katılımcı düştükten sonra oda 5 dk açık kalır (tünel senaryosu); kimse bağlanmazsa 10 dk sonra kapanır, bir sonraki token isteği yeniden açar.

Local LiveKit: `ws://localhost:7880`, API key `devkey`. **Secret yalnız sunucuda.**

### Token JSON (gerçek yanıt)

API `url` **döner**. Client env `LIVEKIT_URL` yedek olabilir; sözleşmedeki kaynak bu body’dir.

```json
{
  "token": "<livekit_jwt>",
  "url": "ws://localhost:7880",
  "room": "ride:11111111-1111-1111-1111-111111111111",
  "expires_at": "2026-08-28T14:16:00Z"
}
```

---

## Frontend YAPMAMALI

- LiveKit API secret’ı bundle / env / repo’da tutmak (`secret`, production secret)
- LiveKit Server API çağırmak (room create/delete)
- Üyelik kontrolünü atlayıp paylaşılmış LiveKit test token ile production’a bağlanmak
- Ride `live` değilken connect denemek (API zaten 409 verir)
- Krisp veya ücretli NC SDK; WebRTC: `noiseSuppression: true`, `echoCancellation: true`, `autoGainControl: false`

---

## Implemente uçlar

### Health

**`GET /healthz`** — auth yok.

`200` `{ "status": "ok" }`

**`GET /readyz`** — auth yok. Postgres + Redis ping.

`200` `{ "status": "ready" }`  
`503` `{ "error": { "code": "not_ready", "message": "database unavailable" | "redis unavailable" } }`

---

### Users

Profil alanları: `username` (3–30, `[a-zA-Z0-9_]`, unique), `display_name`, `avatar_url` (null olabilir), `locale` (2–16 karakter, default `en`), `unit_system` (`metric` \| `imperial`, default `metric`).

Username verilmezse create: `rider_` + uuid’nin ilk 8 hex karakteri.

**`POST /v1/users/me`** — upsert. Body opsiyonel. İlk çağrı create, sonrakiler update. **`200`** (201 değil).

Request (hepsi opsiyonel):

```json
{
  "username": "alice",
  "display_name": "Alice",
  "avatar_url": "https://…",
  "locale": "tr",
  "unit_system": "metric"
}
```

Response:

```json
{
  "id": "11111111-1111-1111-1111-111111111111",
  "username": "alice",
  "display_name": "Alice",
  "avatar_url": null,
  "locale": "tr",
  "unit_system": "metric",
  "created_at": "2026-08-28T13:00:00Z",
  "updated_at": "2026-08-28T13:00:00Z"
}
```

Hata: `409 username_taken`, `400 invalid_field` (username/locale/unit).

**`GET /v1/users/me`** — `200` aynı obje. Profil yoksa `404 not_found: user`.

**`PATCH /v1/users/me`** — kısmi update; profil yoksa `404`. Body zorunlu JSON. `avatar_url: null` avatarı temizler, alan yoksa değişmez. `200` user.

---

### Ride listesi ve detay

Ride özeti (listede `members` yok):

```json
{
  "id": "…",
  "code": "AB12CD",
  "owner_id": "…",
  "title": "Saturday ride",
  "visibility": "private",
  "status": "draft",
  "starts_at": null,
  "ends_at": null,
  "started_at": null,
  "ended_at": null,
  "created_at": "2026-08-28T13:00:00Z"
}
```

Detay: aynı + `members`:

```json
{
  "user_id": "…",
  "username": "alice",
  "display_name": "Alice",
  "avatar_url": null,
  "role": "owner",
  "status": "joined",
  "joined_at": "2026-08-28T13:00:00Z"
}
```

`members` tüm kayıtlardır (`left` / `kicked` dahil), `joined_at` artan.

**`POST /v1/rides`** — `201` detay. Owner otomatik `joined` + role `owner`.

```json
{ "title": "Saturday ride", "visibility": "private", "starts_at": null, "ends_at": null }
```

- `title` zorunlu (trim, boş → `400`).
- `visibility` boşsa `private`. `public` \| `private` dışında `400`.
- Profil yok → `404`.

**`GET /v1/rides`** — `200` `{ "rides": [ …özet ] }`. Query: `?status=draft|live|ended|cancelled` (geçersiz → `400`). Yalnız caller’ın `joined` olduğu ride’lar. Sıra: `created_at` DESC. Sayfalama yok.

**`GET /v1/rides/{id}`** — `200` detay. Üye değil → `403`. Bad uuid → `400 invalid`. Yok → `404`.

**`PATCH /v1/rides/{id}`** — owner, `ended`/`cancelled` değil. `200` detay.

```json
{
  "title": "New title",
  "visibility": "public",
  "starts_at": "2026-08-29T07:00:00Z",
  "ends_at": null,
  "leader_id": "22222222-2222-2222-2222-222222222222"
}
```

Hepsi opsiyonel. **Alan yoksa değişmez, `null` ise temizlenir** (`starts_at`, `ends_at`). `ends_at`, `starts_at`’ten önce olamaz (`400 invalid_field`). `leader_id` joined üye olmalı (`400 invalid_field`); hata olursa hiçbir alan yazılmaz. Owner lider yapılırsa role `owner` kalır. Non-owner → `403 owner_only`. Editable değil → `409 ride_not_editable`.

**`POST /v1/rides/{id}/join`** — `200` detay. Body:

```json
{ "code": "AB12CD", "invite_token": "…" }
```

İkisi de opsiyonel; private’da en az biri doğru olmalı. Public’da body boş (`Content-Length: 0`) kabul.

**`POST /v1/rides/{id}/leave`** — `200` `{ "status": "left" }`. Ride live ise üye LiveKit odasından da düşürülür. Owner → `409 owner_cannot_leave`. Üyelik yok → `404 membership_not_found`.

**`POST /v1/rides/{id}/start`** — owner, `draft` → `live`. `200` detay. Non-owner `403 owner_only`. Draft değil `409 ride_cannot_start`. LiveKit down → `500`.

**`POST /v1/rides/{id}/end`** — owner, `live` → `ended`. `200` detay. Live değil `409 ride_cannot_end`. Room teardown fail olsa da ride `ended` kalır (loglanır).

**`POST /v1/rides/{id}/cancel`** — owner, `draft` → `cancelled`. `200` detay. Draft değil `409 ride_cannot_cancel`.

**`GET /v1/rides/{id}/invite`** — joined üye. `200`:

```json
{
  "code": "AB12CD",
  "invite_token": "<64 hex>",
  "link": "https://app.rideros.com/join/AB12CD"
}
```

Üye değil → `403`. Token rotate endpoint’i yok.

**`GET /v1/join/{code}`** — auth yok. `200`:

```json
{
  "id": "…",
  "code": "AB12CD",
  "title": "Saturday ride",
  "visibility": "private",
  "status": "draft",
  "member_count": 1
}
```

Yok → `404`. `invite_token` yok.

**`POST /v1/rides/{id}/voice/token`** — joined + `live`. `200` yukarıdaki token JSON.

---

## Implemente değil

Aşağıdakiler planlandı, **yok**. Çağırma.

| Konu | Planlanan (yapma) |
|---|---|
| Location | `PUT /v1/rides/:id/location`, `GET .../locations`, WS/SSE `/v1/rides/:id/ws` |
| SOS | `POST /v1/rides/:id/sos` |
| History | `GET /v1/history`, `GET /v1/history/:rideId` |
| Kick / owner transfer | — |
| Invite rotate | — |
| Push | — |
| Rate limit | — |

POC 1–6 için gerekmez. Live map / SOS / history frontend Faz 5+ ve Go Faz 4+ sonrası.

---

## Happy path curl (iki kullanıcı)

API ve LiveKit ayakta: `docker compose up -d && make run`. `.env` içinde `AUTH_ALLOW_HS256=true` ve `SUPABASE_JWT_SECRET` dolu.

```bash
BASE=http://localhost:8080
ALICE=11111111-1111-1111-1111-111111111111
BOB=22222222-2222-2222-2222-222222222222

TOKEN_A=$(go run ./cmd/devtoken -sub "$ALICE")
TOKEN_B=$(go run ./cmd/devtoken -sub "$BOB")

# 1) Profiller
curl -sS -X POST "$BASE/v1/users/me" \
  -H "Authorization: Bearer $TOKEN_A" -H "Content-Type: application/json" \
  -d '{"username":"alice","display_name":"Alice","locale":"tr"}'

curl -sS -X POST "$BASE/v1/users/me" \
  -H "Authorization: Bearer $TOKEN_B" -H "Content-Type: application/json" \
  -d '{"username":"bob","display_name":"Bob"}'

# 2) Alice ride oluşturur (private)
RIDE=$(curl -sS -X POST "$BASE/v1/rides" \
  -H "Authorization: Bearer $TOKEN_A" -H "Content-Type: application/json" \
  -d '{"title":"POC ride","visibility":"private"}')
echo "$RIDE"
RIDE_ID=$(python3 -c "import json,sys; print(json.load(sys.stdin)['id'])" <<<"$RIDE")
CODE=$(python3 -c "import json,sys; print(json.load(sys.stdin)['code'])" <<<"$RIDE")

# 3) Preview (auth yok) + Bob join
curl -sS "$BASE/v1/join/$CODE"
curl -sS -X POST "$BASE/v1/rides/$RIDE_ID/join" \
  -H "Authorization: Bearer $TOKEN_B" -H "Content-Type: application/json" \
  -d "{\"code\":\"$CODE\"}"

# 4) Owner start → LiveKit room ride:{uuid}
curl -sS -X POST "$BASE/v1/rides/$RIDE_ID/start" \
  -H "Authorization: Bearer $TOKEN_A"

# 5) Her üye LiveKit JWT
curl -sS -X POST "$BASE/v1/rides/$RIDE_ID/voice/token" \
  -H "Authorization: Bearer $TOKEN_A"
curl -sS -X POST "$BASE/v1/rides/$RIDE_ID/voice/token" \
  -H "Authorization: Bearer $TOKEN_B"

# Mobil: Room.connect(url, token) — room adı body.room
# 6) Bittiğinde
curl -sS -X POST "$BASE/v1/rides/$RIDE_ID/end" \
  -H "Authorization: Bearer $TOKEN_A"
```

İki cihaz: dönen `url` + `token` ile LiveKit’e bağlan. Secret kullanma.
