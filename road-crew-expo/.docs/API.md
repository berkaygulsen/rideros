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
| `bike_not_found` | 404 | Motor yok ya da başkasının |
| `reminder_not_found` | 404 | Hatırlatıcı yok ya da başkasının |
| `expense_not_found` | 404 | Masraf kaydı yok ya da başkasının |
| `reminder_kind` | 400 | Bilinmeyen bakım kalemi |
| `reminder_axis` | 400 | Hatırlatıcıda ne kilometre ne tarih var |
| `bike_limit` | 409 | Garajda 12 motor sınırı |
| `hazard_not_found` | 404 | Pin yok, süresi dolmuş ya da silinmiş |
| `hazard_kind` | 400 | Bilinmeyen tehlike türü |
| `hazard_own_pin` | 409 | Kendi pinini doğrulayamazsın |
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

Üye değil → `403`.

**`POST /v1/rides/{id}/invite/rotate`** — owner. Kodu ve token’ı değiştirir; ekran görüntüsü alınmış QR ve iletilmiş link anında geçersiz olur. Yanıt `GET .../invite` ile aynı. Bitmiş/iptal ride → `409` (`ride_closed`).

**`DELETE /v1/rides/{id}/members/{userId}`** — owner. Üyeyi `kicked` yapar; kicked üye **tekrar katılamaz** (`403 kicked`). Ride live ise LiveKit’ten de düşürülür. Owner kendini atamaz → `409 owner_cannot_leave`. Yanıt: ride detail.

**`POST /v1/rides/{id}/owner`** — owner. Body `{"user_id":"…"}`. Yeni owner joined üye olmalı (`400 invalid_field`). Eski owner ride’da `rider` olarak kalır. Yanıt: ride detail.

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

### Canlı konum

Konum yalnız ride `live` iken ve **joined** üye için çalışır. Ham GPS Postgres’e yazılmaz: Redis’te tutulur, ride bitince özetlenir.

**`PUT /v1/rides/{id}/location`**

```json
{ "lat": 41.0082, "lng": 28.9784, "heading": 92.5, "speed": 21.4, "accuracy": 8, "ts": 1757846400000 }
```

`heading` 0–359.99 derece, `speed` m/s (0–200), `ts` epoch **milisaniye** (yoksa sunucu saati). Opsiyonel `range_km` (0–2000) telefonun kendi hesapladığı kalan menzildir; grupta en az menzilli motoru bulmak için taşınır. Yanıt:

```json
{ "accepted": true }
```

`accepted: false` **hata değildir**: aynı rider 400 ms içinde ikinci kez yazmıştır, sunucu fazlasını düşürür. Client kendi hızını korur. Ride live değil → `409 ride_not_live`; üye değil → `403 not_member`; bozuk koordinat → `400 invalid_field`.

**`GET /v1/rides/{id}/locations`** — snapshot (WebSocket tutulamıyorsa poll fallback):

```json
{
  "riders": [
    { "user_id": "…", "lat": 41.0082, "lng": 28.9784, "heading": 92.5,
      "speed": 21.4, "ts": "2026-09-14T09:20:00Z", "online": true, "distance_m": 14320,
      "range_km": 180 }
  ]
}
```

`online` = son fix 30 sn’den yeni. Eski marker’ı soluk göster, silme.

**`GET /v1/rides/{id}/ws`** — WebSocket. Canlı haritanın asıl kanalı: konum + SOS + üyelik + ride durumu tek yerden.

Handshake auth: **tek kullanımlık ticket**. React Native WebSocket handshake’ine header koyamadığı için query string’e bir şey koymak zorunda; oraya bearer token koymak, nginx erişim loglarına bir saatlik tam yetkili token yazmak demekti.

**`POST /v1/rides/{id}/ws/ticket`** — normal, kimliği doğrulanmış bir istek (bearer token `Authorization` header’ında). `201`:

```json
{"ticket":"…","expires_at":"2026-01-01T10:01:00Z"}
```

Ticket **60 saniye** yaşar, **bir kez** kullanılır (redeem satırı aynı ifadede siler) ve yalnız o kullanıcı + o ride için geçerlidir. Sunucu yalnızca SHA-256’sını tutar (`ws_tickets`, 0019). Soket: `?ticket=<ticket>`. Her yeniden bağlanma yeni ticket ister — eskisi tükenmiştir.

Hatalar: `unauthorized/ticket_invalid` (tükenmiş, süresi geçmiş ya da hiç olmamış — üçü tek cevap), `forbidden/ticket_scope` (başka bir odanın ticket’ı).

> **Geriye dönük uyumluluk (ponytail).** `?access_token=<jwt>` hâlâ kabul edilir; App Store/TestFlight’taki eski istemciler onu gönderiyor. 1.1 yaygınlaşınca `internal/http/auth.go`’daki `access_token` dalı ve bu not silinecek.

Yetki (üyelik) ticket’tan bağımsız, upgrade’den **önce** kontrol edilir — dolayısıyla üye olmayan gerçek bir HTTP hatası görür. Ticket kim olduğunu ve hangi kapıya ait olduğunu söyler, yetki vermez.

Sunucu → client (her biri tek satır JSON):

```json
{"type":"snapshot","riders":[ … ]}
{"type":"location","rider":{ … }}
{"type":"sos","id":"…","user_id":"…","name":"Ada","lat":41.0,"lng":29.0,"note":"","created_at":"…"}
{"type":"member","user_id":"…","action":"joined|left|kicked"}
{"type":"owner","user_id":"…"}
{"type":"ride","status":"live|ended|cancelled"}
```

Client → sunucu:

```json
{"type":"location","lat":41.0082,"lng":28.9784,"heading":92.5,"speed":21.4,"ts":1757846400000}
```

Bağlantı açılır açılmaz bir `snapshot` gelir. Sunucu 25 sn’de bir ping atar; client pong’a cevap vermezse 60 sn’de düşer. `{"type":"ride","status":"ended"}` yayınlandıktan sonra sunucu soketi kapatır — client yeniden bağlanmaya çalışmamalı.

### SOS

**`POST /v1/rides/{id}/sos`** — joined + `live`. Body opsiyonel:

```json
{ "lat": 41.0082, "lng": 28.9784, "note": "yattım, 5. km" }
```

`lat`/`lng` verilmezse **son bilinen konum** kullanılır — düşmüş bir sürücü yeni fix bekleyemez. `note` 200 karakterde kesilir. `201`:

```json
{ "id": "…", "user_id": "…", "lat": 41.0082, "lng": 28.9784, "note": "…", "created_at": "…" }
```

Aynı rider 30 sn içinde ikinci kez basarsa `429 rate_limited` (reason `sos_throttled`). SOS hem WS’e hem push’a gider ve `ride_events`’e yazılır.

### History

Ride `end` olduğunda sunucu Redis’teki izi kalıcı hale getirir: rider başına `ride_sessions`, ride başına tek `ride_routes`, sonra Redis temizlenir. Yazma idempotent.

**`GET /v1/history?limit=30&offset=0`** — bitmiş ride’lar (ayrılmış üyeler dahil):

```json
{ "rides": [ { …ride summary…, "distance_m": 84210, "duration_s": 7380 } ] }
```

`limit` 1–100, varsayılan 30.

**`GET /v1/history/{rideId}`** — joined **veya** left üye:

```json
{
  "ride": { … },
  "distance_m": 84210,
  "sessions": [ { "user_id":"…","username":"…","display_name":"…","avatar_url":null,
                  "started_at":"…","ended_at":"…","distance_m":84210,"duration_s":7380 } ],
  "events":   [ { "id":"…","user_id":"…","display_name":"Ada","type":"sos",
                  "lat":41.0,"lng":29.0,"payload":{"note":"…"},"created_at":"…" } ],
  "route":    [ { "lat":41.0082,"lng":28.9784,"ts":"…" } ]
}
```

`route` grubun rotası: lider varsa onun izi, yoksa owner’ın, yoksa en uzun iz. Yazarken seyreltilir (≥20 m veya ≥10 sn), `react-native-maps` `Polyline`’a doğrudan verilebilir. Üye değil → `403 not_member`.

### Push

Expo push servisi kullanılır; APNs/FCM anahtarı sunucuda tutulmaz.

**`POST /v1/push/tokens`** — `{"token":"ExponentPushToken[…]","platform":"ios|android"}`. Aynı token yeniden kaydedilirse sahibi güncellenir. Geçersiz format → `400 invalid_field`.

**`DELETE /v1/push/tokens`** — `{"token":"…"}`. Çıkışta çağır.

Gönderilen bildirimler: SOS (`high` öncelik), ride başladı, ride bitti. Metin alıcının `users.locale` değerine göre `tr`/`en` yazılır. `data` içinde `type` ve `ride_id` gelir. Expo `DeviceNotRegistered` derse token silinir.

---

## Pro

Free sürüm bir grup sürüşünün ihtiyacı olan her şeydir: ses, canlı harita, SOS,
ride oluşturma ve katılma, son 30 günün geçmişi. Pro yalnız **organizatörün
hissettiği** şeyleri açar ve sürüşün ortasına hiç dokunmaz.

| Kapı | Free | Pro | Hata |
|---|---|---|---|
| Kulüp kurma | ✗ | ✓ | `403 pro_required` |
| Ride kapasitesi | 6 | 20 | `409 ride_full_free` |
| Geçmiş | son 30 gün | tümü | `403 history_too_old` |
| Kişisel istatistik | ✗ | ✓ | `403 pro_required` |
| GPX dışa aktarma | ✗ | ✓ | `403 pro_required` |
| Tekrarlayan sürüş | ✗ | ✓ | `403 pro_required` |

`ride_full_free`, `ride_full`'den ayrı: uygulama "dolu" demek yerine sınırı
kaldıran şeyi teklif edebilsin diye.

Kapasite **ride sahibinin** planına bakar, katılanın planına değil — kimse kendi
koltuğunun parasını ödemez. `GET /v1/rides/{id}` yanıtında `capacity` alanı var.

`GET /v1/users/me` → `plan` (`free` | `pro`). Uygulama bunu **ne teklif
edeceğine** karar vermek için okur, **neye izin vereceğine** değil.

### İstatistik ve dışa aktarma

**`GET /v1/history/stats`** — Pro. Bitmiş sürüşlerin toplamı:

```json
{ "rides": 23, "distance_m": 1840000, "duration_s": 320400, "longest_m": 184000, "longest_s": 28800 }
```

**`GET /v1/history/{rideId}/gpx`** — Pro. `application/gpx+xml`, indirme olarak
gelir. GPX 1.1 track; rota kaydı yoksa `404`.

### Tekrarlayan sürüş

**`POST /v1/schedules`** — Pro.

```json
{
  "title": "Cumartesi sabah turu",
  "visibility": "private",
  "weekday": 6,
  "minute_of_day": 480,
  "timezone": "Europe/Istanbul",
  "club_id": null,
  "channel_id": null
}
```

`weekday` 0=Pazar … 6=Cumartesi (Go `time.Weekday`). `minute_of_day` gece
yarısından itibaren dakika, **kendi timezone'unda** — "her cumartesi 08:00" yaz
saati değişiminde kaymasın diye. `club_id` ve `channel_id` birlikte verilir ya da
hiç verilmez; verilirse sürüş o kanalda duyurulur.

Sunucu her occurrence'ı başlangıcından **24 saat önce** gerçek bir ride'a
dönüştürür, böylece grup bir gece önceden görüp katılabilir. Sürüş başlamadan
**30 dakika önce** üyelere hatırlatma push'u gider (her ride için bir kez).

| Method | Path | Not |
|---|---|---|
| GET | `/v1/schedules` | kendi planların |
| POST | `/v1/schedules/{id}/active` | `{"active":false}` — durdur/başlat |
| DELETE | `/v1/schedules/{id}` | |

### Abonelik

RevenueCat kullanılıyor; makbuz formatı ve yenileme durumu burada ayrıştırılmıyor.

**`POST /v1/webhooks/revenuecat`** — auth middleware'i yok, kendi paylaşılan
sırrını `Authorization` başlığında doğruluyor (`REVENUECAT_WEBHOOK_SECRET`).
Olay tipini yorumlamak yerine, olay gelince RevenueCat'e abonenin **gerçekte neye
hak kazandığı** soruluyor — olay eşlemesi zamanla kaymasın diye.

**`POST /v1/billing/sync`** — authed. Uygulama satın almadan hemen sonra çağırır,
böylece kilit webhook'u beklemez.

```json
{ "pro": true, "expires_at": "2027-03-01T00:00:00Z", "configured": true }
```

`configured: false` → sunucuda `REVENUECAT_API_KEY` yok. Bu durumda tüm Pro
kapıları yerinde durur, plan elle veriliyordur:

```sql
UPDATE users SET plan = 'pro' WHERE username = 'ada';
```

`plan_expires_at` geçmişte kalırsa kullanıcı kendiliğinden free'ye düşer —
kaçan bir yenileme webhook'u Pro'yu sonsuza kadar açık bırakmasın diye.

---

## Garaj

Bir motorcunun motorları, kilometresi, bakımı, masrafı ve park yeri. Tüm uçlar
auth'lu ve yalnız kendi motorlarını görür: başkasının motoru `bike_not_found`.

**Kilometre kendiliğinden işler.** Sürüş bittiğinde (`POST /v1/rides/{id}/end`,
history yazıldıktan sonra) her binicinin `ride_sessions.distance_m` değeri
kendi **aktif** motorunun kilometresine eklenir. Tam bir kez: oturum satırı
işlendiği anda damgalanır, tekrar çalışan bir `end` sayacı iki kez artırmaz.
Aktif motoru olmayan binicinin oturumu damgalanmaz, yarın motor eklerse yarınki
sürüşler işlenir.

Tel üzerinde mesafeler **kilometre** (`odometer_km`, `interval_km`); sunucu
metre tutar, çeviriyi kendi kenarında yapar. Para **kuruş** (`amount_minor`).

| Method | Path | Not |
|---|---|---|
| GET | `/v1/garage/bikes` | `{"bikes":[...]}`, aktif olan başta |
| POST | `/v1/garage/bikes` | `{"name","make","model","year","plate","odometer_km"}` — `name` dışı hepsi opsiyonel. İlk motor otomatik aktif olur ve zincir/yağ/lastik hatırlatıcıları bugünkü kilometreden kurulur |
| GET | `/v1/garage/bikes/{bikeId}` | motor + hatırlatıcılar + masraflar + yıllık toplamlar |
| PATCH | `/v1/garage/bikes/{bikeId}` | `odometer_km` elle düzeltme; `year`/`plate`/`photo_url` için `null` = temizle, alanı hiç göndermemek = dokunma |
| DELETE | `/v1/garage/bikes/{bikeId}` | hatırlatıcılar ve masraf defteri de gider |
| POST | `/v1/garage/bikes/{bikeId}/active` | kilometreyi bu motora taşır |
| POST | `/v1/garage/bikes/{bikeId}/parking` | `{"lat","lng"}` — park yeri |
| POST | `/v1/garage/bikes/{bikeId}/fuel` | `{"tank_l","consumption_l_100km","filled"}` — yakıt menzili, aşağıda |
| POST | `/v1/garage/bikes/{bikeId}/media` | multipart `file`; motor fotoğrafı ve fatura fotoğrafı aynı uç |
| POST | `/v1/garage/bikes/{bikeId}/reminders` | `{"kind","label","interval_km","due_at","interval_days"}` |
| PATCH | `/v1/garage/reminders/{reminderId}` | aralığı değiştir; `null` = ekseni kaldır |
| POST | `/v1/garage/reminders/{reminderId}/done` | sayaç sıfırlanır; `amount_minor`/`photo_url`/`note` verilirse masraf defterine de düşer |
| DELETE | `/v1/garage/reminders/{reminderId}` | |
| POST | `/v1/garage/bikes/{bikeId}/expenses` | `{"title","amount_minor","photo_url","note","occurred_at"}` |
| DELETE | `/v1/garage/expenses/{expenseId}` | |

**Hatırlatıcı iki eksenli.** `interval_km` kilometre, `due_at` tarih; ikisi
birden olabilir ve hangisi önce gelirse o düşer, ikisi birden yoksa
`reminder_axis`. `interval_days` verilirse "yapıldı" tarihi kendiliğinden
ileri atar (fren hidroliği iki yılda bir), verilmezse tek seferliktir
(bu yılın muayenesi).

`kind` değerleri — `chain`, `oil`, `tyres`, `brake_pads`, `air_filter`,
`inspection`, `insurance`, `kasko`, `mtv`, `brake_fluid`, `tyre_age`,
`custom`. `custom` kendi `label`'ını taşır. Liste `0011_garage` içindeki CHECK
ile aynıdır; yenisini eklemek migration demektir.

**Bildirim.** Sunucu saatte bir eşik tarar ve mevcut push altyapısından
gönderir: `service_due` (bakıma 500 km kaldı), `document_due` (evrağa 14 gün
kaldı), `bike_idle` (motor kendi `idle_days` süresince durdu, varsayılan 20).
Her biri döngü başına bir kez: satır gönderildiği anda damgalanır, "yapıldı"
damgayı temizler. Bildirim satırı `bike_id` taşır, uygulama ona dokununca
motorun ekranı açılır.

---

## Tehlike haritası

Yoldaki radar, polis, kaza, yağ, çakıl, yol çalışması, çukur ve hayvan. Tüm
uçlar auth'lu; harita herkesindir, pin bildirenindir.

**Asıl iş pin toplamak değil, atmak.** İki haftalık bir "radar" pini haritayı
çöplüğe çevirir: üç kez boşa fren yapan motorcu dördüncüde gerçek olanı
umursamaz. Bu yüzden her şey unutmaya doğru eğilir:

- Her bildirilen pin, türünün ömrüyle birlikte doğar (`domain.HazardLives`):
  radar 4 saat, polis 1 saat, kaza 2 saat, yağ ve çakıl 24 saat, yol çalışması
  7 gün, çukur 30 gün, hayvan 30 dakika. Süresi dolan pin hiçbir sorguya gelmez.
- Yanından geçene "hâlâ var mı?" diye sorulur. **Evet** ömrü baştan başlatır
  (ama kısaltmaz), **iki hayır** pini haritadan düşürür. Bir binici bir pine bir
  kez oy verir; ikinci oy hiçbir şeyi değiştirmez.
- Aynı yere, aynı türde, aynı yöne ikinci bildirim **yeni pin değil, onaydır**
  (150 m içinde). Aynı çakıla basan altı kişilik grup altı pin değil, altı
  onaylı bir pin bırakır.
- Kimse kendi pinini doğrulayamaz — tek telefon bir pini sonsuza kadar ayakta
  tutabilirdi.

**Kalıcı katman.** `permanent: true` olan pinlerin ömrü yoktur: sabit EDS
direkleri ve kronik kaza kara noktaları. Resmî bir veri kaynağı yok, elle ya da
seed ile eklenir (`0012_hazards` içinde örnek INSERT var). Onları düşürmek
2 değil 6 "yok" ister.

**Yön filtresi.** Pin, bildirildiği andaki `heading`'i saklar. Sorguya
`heading` verilirse karşı şeritteki pin dönmez (60 derece tolerans). Heading
bilinmiyorsa — pinde ya da sorguda — uyarı yapılır: karşı şerit için konuşmak
can sıkıcı, dökülen yağ için susmak tehlikeli.

| Method | Path | Not |
|---|---|---|
| GET | `/v1/hazards?lat=&lng=&radius_km=&heading=` | `{"hazards":[...]}`. `radius_km` varsayılan 25, tavan 50; `heading` opsiyonel yön filtresi. İstemci fix başına değil, kutu başına çağırır |
| POST | `/v1/hazards` | `{"kind","lat","lng","heading"}` → 201. Yakında aynısı varsa o pin onaylanmış olarak döner |
| POST | `/v1/hazards/{hazardId}/vote` | `{"still_there": true\|false}` |
| DELETE | `/v1/hazards/{hazardId}` | yalnız pini bildiren; eldivenle yanlış tuşa basmanın geri alınması |

`kind` değerleri — `speed_camera`, `police`, `accident`, `oil`, `gravel`,
`roadworks`, `pothole`, `animal`. Liste `0012_hazards` içindeki CHECK ile
aynıdır; yenisini eklemek migration demektir.

**Coğrafi sorgu PostGIS değil.** `(lat, lng)` üzerinde düz bir btree ve
bounding box; gerçek mesafe ve yön Go tarafında, kutudan dönen birkaç yüz satır
üzerinde ölçülür. Tavan kabaca bir milyon canlı pin ya da bir şehirden geniş
sorgu kutusu; ötesinde PostGIS + GiST ya da geohash öneki. `Nearby()` zaten
merkez ve yarıçap alıyor, üst katman farkı görmez.

---

## Yakıt menzili

Hiçbir motosiklet telefona depoda ne kaldığını söylemez, bu yüzden hesap
motorcunun bildiği üç sayıdan çıkar: depo hacmi, ortalama tüketim ve son
dolumdaki kilometre. Üçü de opsiyoneldir; biri eksikse menzil gösterilmez —
dağ yolunda uydurma bir sayı, boş bir alandan kötüdür.

| Method | Path | Not |
|---|---|---|
| POST | `/v1/garage/bikes/{bikeId}/fuel` | `{"tank_l","consumption_l_100km","filled"}`; `null` = alanı temizle, `filled: true` = bugünkü kilometreyi işaret al |

`bikes` yanıtı `tank_l`, `consumption_l_100km` ve `filled_at_km` taşır.
Menzil hesabı istemcide yapılır: sunucunun kilometre sayacı yalnız sürüş
bitince artar, sürüş **sırasındaki** kilometreyi ise yalnız telefon bilir.

Hesaplanan menzil konum akışına da binebilir: `PUT /v1/rides/{id}/location`
gövdesindeki opsiyonel `range_km`, `GET /v1/rides/{id}/locations` yanıtında
binici başına geri döner. Grupta molayı en az menzilli motor belirler ve bu,
yirmi telefonun garajını ayrı ayrı sormadan öğrenilen tek sayıdır.

---

## Telemetri ve güvenlik

Kaza algılama, kademeli SOS çemberi, kara kutu, acil kişiler ve "beni izle"
bağlantısı. Biri hariç hepsi auth'lu; istisna takip bağlantısının kendisi,
çünkü onu açan kişinin hesabı yok.

**SOS artık tırmanıyor.** Eski `POST /v1/rides/{id}/sos` yerinde duruyor ama
yalnız o sürüşün üyelerine ulaşır — tek başına çıkan motorcu için bu *hiç
kimse* demektir, yani özelliğin var olma sebebinin tam olarak kaçırıldığı
durum. Yeni uç bir ride'a bağlı değildir ve kademe kademe genişler:

| Kademe | Kime | Ne zaman |
|---|---|---|
| 0 `group` | sürüşün üyeleri | hemen |
| 1 `club` | motorcunun üyesi olduğu tüm kulüpler | +60 sn |
| 2 `contacts` | kayıtlı acil kişiler | +120 sn |
| 3 `done` | — | tırmanma biter |

Kademe atlama **tabloyla** yürür (`sos_alerts.next_at`), goroutine'le değil:
bir eskalasyonun yapmaması gereken tek şey, ikinci ve üçüncü kademe arasında
deploy olduğu için durmaktır. Sweep 5 saniyede bir, `FOR UPDATE SKIP LOCKED`
ile, yani iki API örneği aynı kademeyi iki kez göndermez.

**İlk yanıt tırmanmayı durdurur.** Biri `ack` derse `next_at` null olur ve
motorcuya "yardım yolda" push'u gider. Motorcunun kendisi `resolve` derse
(uygulamadaki **BEN İYİYİM**) alarm kapanır ve *uyandırılan herkese* "alarm
kapandı" gider — bu olmadan bir sonraki gerçek SOS "geçen hafta da böyle
yapmıştı" ile karşılanır. `sos_alerts` üzerindeki CHECK, yanıtlanmış bir
alarmın tekrar zamanlanmasını veritabanı seviyesinde engeller.

| Method | Path | Not |
|---|---|---|
| POST | `/v1/safety/sos` | `{"ride_id"?,"source":"manual"\|"crash","lat","lng","note","black_box":[...]}` → 201. `ride_id` opsiyonel: işe giderken sürüş yoktur |
| POST | `/v1/safety/sos/{alertId}/ack` | "yoldayım". İlk yanıt kazanır; ikincisi 409 `alert_closed` alır ve gövdede kimin geldiği döner |
| POST | `/v1/safety/sos/{alertId}/resolve` | yalnız alarmın sahibi |
| GET | `/v1/safety/sos` | kendi alarm geçmişi |

**Acil kişiler.** Ad, telefon, yakınlık; en fazla 3. Telefon E.164 olarak
doğrulanmaz — eldivenle benzinlikte "0532 111 22 33" yazan motorcuyu reddetmek,
güvenlik özelliğinin kapatılma yoludur. Yalnız sahibine döner; gruba bir acil
kişiye *ulaşıldığı* söylenir, kimin ya da hangi numaranın olduğu asla.

| Method | Path |
|---|---|
| GET / POST | `/v1/safety/contacts` |
| PATCH / DELETE | `/v1/safety/contacts/{contactId}` |

Acil kişinin Rider OS hesabı varsa (`contact_id`) son kademe push ile gider.
Yoksa sunucu ona ulaşamaz: bu kod tabanında SMS sağlayıcısı yok. Bugünkü
karşılığı telefonun kendi `sms:` bağlantısı — yaralı ama bilinci yerinde
motorcuyu kapsar, baygın olanı kapsamaz. Yükseltme yolu `internal/safety`
içinde `ponytail:` ile yazılı.

**Kara kutu.** Kaza anından önceki ~60 saniyenin hız/konum kaydı. Telefonda
halka tamponda tutulur, üzerine yazılır, **yalnız bir şey olunca** yazıya
dökülür: hiçbir şey olmayan sürüş sunucuda hiç telemetri bırakmaz. En fazla
1200 örnek; her örnek `{t, lat, lng, speed}` ve `t` kaza anına göre
negatif milisaniyedir (telefonun saatine bağlı olmasın diye). Yatış açısı
kaldırıldı; eski bir istemcinin hâlâ yolladığı `lean` anahtarı okunmaz.

| Method | Path | Not |
|---|---|---|
| POST | `/v1/safety/black-box` | tek başına yükleme; alarmla birlikte gönderilen kayıt için ayrı istek gerekmez |
| GET | `/v1/safety/black-box?ride_id=` | yalnız kendi kayıtları |

**Sürüş telemetrisi.** Ani fren ve sert gaz sayıları `ride_sessions`
üzerinde. Skoru telefon hesaplar; sunucuya yalnız dört sayı gelir, sayıların
çıktığı örnekler telefondan hiç çıkmaz. Bu fazdan önceki bir sürüşte hepsi
`null` — bu "skor yok" diye okunmalı, sıfır diye değil. Maksimum yatış açısı
alanları `0020_drop_lean` ile düşürüldü: ölçülen şey hedefe dönüşür ve bir
motorcuya kaç derece yattığını söylemek güvensiz sürüşü teşvik eder.

| Method | Path | Not |
|---|---|---|
| PUT | `/v1/rides/{id}/telemetry` | `{"score","harsh_brakes","harsh_accels"}` |
| GET | `/v1/rides/{id}/telemetry` | kendi satırı |

**"Beni izle".** Aileye gönderilen, uygulama gerektirmeyen bağlantı. Token 32
rastgele bayt; **sunucu yalnız SHA-256'sını saklar**, yani `follow_links`
tablosunun bir kopyası hiçbir işe yaramaz ve kaybolan bağlantı geri getirilemez
(iptal edilip yenisi alınır). Varsayılan ömrü 12 saat, tavan 24; sürüş bitince
konum dönmeyi zaten keser, çünkü birinin *durduğu* yer yarı yarıya ev adresidir.

| Method | Path | Not |
|---|---|---|
| POST | `/v1/rides/{id}/follow` | `{"ttl_s"?}` → `{"id","url","expires_at"}`. `url` bir kez döner |
| DELETE | `/v1/rides/{id}/follow` | o sürüşteki tüm bağlantıları iptal eder; eldivenle tek tuş |
| GET | `/v1/safety/follow` | aktif bağlantılar, token'sız |
| GET | `/v1/follow/{token}` | **auth yok.** `{"name","title","status","lat","lng","speed","at","expires_at","finished"}` |

Auth'suz uçta üç şey taşıyıcı: `logRequests` bu path'i loglamadan önce
kırpıyor (`/v1/follow/…`), yanıt `X-Robots-Tag: noindex` ve `Cache-Control:
no-store` taşıyor, ve sürüş bitince konum hiç dönmüyor. Süresi dolmuş, iptal
edilmiş ve hiç var olmamış token tek bir 404 `follow_not_found`; deneyen kişi
hangisi olduğunu öğrenemez. Web tarafı `deploy/web/takip.html`, nginx'te
`access_log off` ve `Referrer-Policy: no-referrer` ile servis edilir.

**Sunucuda olmayan:** kan grubu, alerji, kullanılan ilaç. Bunlar KVKK m. 6
anlamında özel nitelikli kişisel veridir ve gerekli oldukları tek an,
motorcunun yanında duran birinin motorcunun **kendi telefonunu** okuduğu
andır — sunucu gerektirmez. Acil Durum Kartı telefonun keychain'inde durur,
hiçbir uca gönderilmez.

---

## Kulüpler

Kulüp, ride'ın olmadığı şey: **kalıcı grup**. Aynı insanlar, hafta hafta, arada
organize olacakları bir akışla. Sürüş duyurusu ayrı bir liste değil — akışta
`ride_id` taşıyan bir post, kart olarak render edilip üstünden katılınıyor.

### Plan

Kulüp **kurmak** Pro ister (yukarıdaki Pro bölümü). Kurmak dışında hiçbir şey plana bakmaz: katılmak,
yazmak, fotoğraf atmak, planlı sürüşe katılmak free kalır — kimsenin katılamadığı
kulüp, parasını ödeyen sahibine hiçbir işe yaramaz.

`POST /v1/clubs` free kullanıcıda `403 forbidden`, reason `pro_required`.

### Duraklatılmış kulüp

Kulüp, **sahiplerinden en az biri Pro iken** çalışır. Hiçbiri değilken
**salt-okunur** olur — silinmez, kimse atılmaz:

| Devam eder | Durur (`403 club_paused`) |
|---|---|
| Akışı, üyeleri, geçmiş sürüşleri okumak | Post atmak, düzenlemek, pinlemek |
| Rol verme/alma, üye atma, ayrılma | Yeni üye katılması |
| Post silme, kulübü silme | Kanal açma, kulüpte sürüş planlama |

Ayrım şu: kulübü **kullanmak** durur, **yönetmek** durmaz. Çünkü gruptan çıkış
yolu tam olarak budur — Pro'su olan bir üyeyi owner yapmak kulübü anında geri
açar. Böylece grup tek bir kişinin yeniden abone olmasına bağlı kalmaz ve
kimsenin ödemediği bir şey için kimse cezalandırılmaz.

`GET /v1/clubs/{id}` yanıtında `active` alanı bunu söyler.

Tekrarlayan sürüş de aynı mantıkla davranır: sahibi Pro değilken occurrence
atlanır, satır silinmez — tekrar abone olunca kendiliğinden devam eder.

`GET /v1/users/me` yanıtına `plan` alanı eklendi (`free` | `pro`). Uygulama bunu
**ne teklif edeceğine** karar vermek için okur, **neye izin vereceğine** değil —
onu yalnız sunucu belirler.

Ödeme altyapısı gelene kadar plan elle veriliyor:

```sql
UPDATE users SET plan = 'pro' WHERE username = 'ada';
```

### Roller

`owner` > `moderator` > `member`. Her okuma ve yazma **joined üyelik** ister.

| İşlem | Kim |
|---|---|
| Akışta post, fotoğraf | her üye (`post_policy: everyone` kanalda) |
| Duyuru kanalına post | moderator+ |
| Pin / unpin, başkasının postunu silme | moderator+ |
| Kendi postunu düzenleme | yalnız yazan (moderator bile düzenleyemez, silebilir) |
| Üye atma (ban) | moderator+, ama **kendi rütbesinden yukarısına dokunamaz** |
| Rol verme/alma | yalnız owner |
| Kanal açma/silme/düzenleme, kulüp ayarları, kulübü silme | owner |
| Planlı sürüş açma | moderator+ |
| Davet kodu rotate | moderator+ |

Son owner kulüpten çıkamaz ve kendini düşüremez (`409 last_owner`) — önce başka
birini owner yapmak, ya da kulübü silmek gerekir. Son kanal silinemez
(`409 last_channel`).

### Kulüp

| Method | Path | Not |
|---|---|---|
| POST | `/v1/clubs` | `{name, description?, visibility?}`. Varsayılan `private`. Açılışta iki kanal gelir: `duyurular` (moderators) ve `genel` (everyone) |
| GET | `/v1/clubs` | benim kulüplerim + kendi rolüm |
| GET | `/v1/clubs/{id}` | detay: `role`, `member_count`, `channels` |
| PATCH | `/v1/clubs/{id}` | owner. `name`, `description`, `visibility`, `avatar_url` (null temizler) |
| DELETE | `/v1/clubs/{id}` | owner. Sürüşler silinmez, yalnız `club_id` düşer |
| GET | `/v1/clubs/{id}/invite` | üye. `{code, invite_token, link}` |
| POST | `/v1/clubs/{id}/invite/rotate` | moderator+. Eski link ve QR anında ölür |
| POST | `/v1/clubs/{id}/join` | `{code}` veya `{invite_token}`. Public kulüpte gerekmez. Idempotent |
| POST | `/v1/clubs/{id}/leave` | |
| GET | `/v1/club/{code}` | **auth yok**, CORS açık: `{id, code, name, description, visibility, member_count}` |

Kapasite 500 üye; join sırasında kulüp satırı kilitlenir, eşzamanlı katılım
limiti aşamaz.

### Üyeler

| Method | Path | Not |
|---|---|---|
| GET | `/v1/clubs/{id}/members` | owner → moderator → member sırasıyla. Her satırda `blocked` |
| POST | `/v1/clubs/{id}/members/{userId}/role` | owner. `{"role":"owner\|moderator\|member"}` |
| DELETE | `/v1/clubs/{id}/members/{userId}` | moderator+. Ban: bir daha katılamaz (`403 banned`) |

### Kanallar

| Method | Path | Not |
|---|---|---|
| GET | `/v1/clubs/{id}/channels` | |
| POST | `/v1/clubs/{id}/channels` | owner. `{name, post_policy?}`. En fazla 10 |
| PATCH | `/v1/channels/{channelId}` | owner. `name`, `post_policy`, `position` |
| DELETE | `/v1/channels/{channelId}` | owner. Sonuncusu silinemez |

Kanal ve post kendi UUID'lerini taşıdığı ve yetki oradan türetildiği için kulüp
path'ine asılmıyorlar.

### Akış

**`GET /v1/channels/{channelId}/posts?limit=40&before=<RFC3339>`**

Yeniden eskiye. `before`, ekrandaki **en eski** postun `created_at` değeri —
keyset sayfalama, yani üstte yeni post gelmesi okuyucunun altındaki sayfayı
kaydırmaz. `limit` 1–100, varsayılan 40.

```json
{
  "posts": [
    {
      "id": "…",
      "channel_id": "…",
      "author": { "user_id": "…", "username": "ada", "display_name": "Ada", "avatar_url": null },
      "body": "yarın 8'de Poyrazköy",
      "attachments": [{ "url": "https://…", "width": 1200, "height": 900, "mime": "image/jpeg" }],
      "ride": { "id": "…", "title": "Şile sabah turu", "code": "AB2CD3", "status": "draft", "starts_at": "…" },
      "pinned_at": null,
      "deleted": false,
      "created_at": "…",
      "edited_at": null,
      "like_count": 3,
      "comment_count": 2,
      "liked": true
    }
  ]
}
```

`like_count`, `comment_count` ve `liked` akış sorgusunun içinde sayılır: kart
kendi beğenisini ayrıca sormaz, yani sayfa başına post sayısı kadar fazladan
istek yok. `liked` **çağıranın** beğenisi, postun bir özelliği değil.

Silinen post akıştan kaybolmaz: `deleted: true` döner, `body` ve `attachments`
boş gelir. Konuşmanın akışı bozulmasın diye yerinde durur.

| Method | Path | Not |
|---|---|---|
| POST | `/v1/channels/{channelId}/posts` | `{body?, attachments?}`. İkisi de boşsa `400 post_empty`. Body 4000, ek 4 tane. `attachments[].url` **https** olmak zorunda |
| PATCH | `/v1/posts/{postId}` | yalnız yazan. `{body}` |
| DELETE | `/v1/posts/{postId}` | yazan veya moderator+ |
| POST | `/v1/posts/{postId}/pin` | moderator+. `{"pinned":true\|false}` |
| GET | `/v1/clubs/{id}/pinned` | kulüpteki tüm pinli postlar |

### Beğeni ve yorum

Beğenmek ve yorum yazmak için **kulüp üyesi olmak yeterli**: duyuru kanalında
yalnız moderator post atar ama cevabı herkes yazar.

| Method | Path | Not |
|---|---|---|
| POST | `/v1/posts/{postId}/like` | üye. Tekrarı hata değil, aynı sonucu döner |
| DELETE | `/v1/posts/{postId}/like` | üye. Olmayan beğeniyi kaldırmak da hata değil |
| GET | `/v1/posts/{postId}/comments?limit=40&after=<RFC3339>` | eskiden yeniye; `after` ekrandaki **en yeni** yorumun `created_at` değeri |
| POST | `/v1/posts/{postId}/comments` | `{body}`. Boşsa `400 comment_empty`, 1000 karakteri aşarsa `400 invalid_field` |
| DELETE | `/v1/comments/{commentId}` | yazan, ya da başkasınınki için moderator+ |

Like uçları postun sayaç bloğunu döner:

```json
{ "post_id": "…", "like_count": 3, "comment_count": 2, "liked": true }
```

Yorum listesi:

```json
{
  "comments": [
    {
      "id": "…",
      "post_id": "…",
      "author": { "user_id": "…", "username": "ada", "display_name": "Ada", "avatar_url": null },
      "body": "ben de varım",
      "created_at": "…"
    }
  ]
}
```

Silinen post beğeni ve yorum almaz: `404 post_not_found`. Silinen yorum
listeden ve sayaçtan düşer; ikinci kez silmek `404 comment_not_found`.

### Fotoğraf

**`POST /v1/clubs/{id}/media`** — `multipart/form-data`, alan adı `file`.

Yükleme uygulamadan doğrudan depoya değil, **buradan** geçiyor: postu koruyan
üyelik kontrolü ekini de korusun diye. `201`:

```json
{ "url": "https://….supabase.co/storage/v1/object/public/club-media/clubs/…/….jpg", "mime": "image/jpeg" }
```

En fazla 8 MB; `image/jpeg`, `png`, `webp`, `heic`. `SUPABASE_SERVICE_KEY`
tanımlı değilse `409 media_unavailable` döner ve uygulama fotoğraf butonunu
gizler — kulübün geri kalanı çalışmaya devam eder.

### Planlı sürüş

**`POST /v1/clubs/{id}/rides`** — moderator+.

```json
{ "channel_id": "…", "title": "Şile sabah turu", "visibility": "private", "starts_at": "…" }
```

Tek çağrıda: sürüş açılır (çağıran owner olur), kulübe bağlanır, ve akışa
`ride` taşıyan bir post düşer. Yanıt o post. Kulübe push gider.

**Kulüp üyesi bu sürüşe kod olmadan katılır** — kulüpte olmak zaten davettir.
Kulüp dışından biri normal kuralla, kod veya token ile katılır.

**`GET /v1/clubs/{id}/rides?limit=40`** — kulübün sürüşleri, yeniden eskiye.

### Canlı akış

**`GET /v1/clubs/{id}/ws`** — ride soketiyle aynı handshake: `POST
/v1/clubs/{id}/ws/ticket` ile alınan tek kullanımlık ticket, `?ticket=` ile.
Eski `?access_token=` yolu geriye dönük uyumluluk için hâlâ açık (yukarıdaki
nota bak). Yalnız **yazma yönünde**: akışın yukarı göndereceği bir şey yok,
normal istek daha iyi yapar.

```json
{"type":"post","post":{ … }}
{"type":"post_updated","id":"…","body":"…"}
{"type":"post_deleted","id":"…"}
{"type":"post_pinned","id":"…","pinned":true}
{"type":"post_liked","id":"…","user_id":"…","liked":true,"like_count":3}
{"type":"comment","post_id":"…","comment":{ … },"comment_count":2}
{"type":"comment_deleted","id":"…","post_id":"…","comment_count":1}
{"type":"member","user_id":"…","action":"joined|left|banned|role","role":"moderator"}
{"type":"channel","id":"…","action":"created|updated|deleted"}
{"type":"club","id":"…"}
{"type":"club_deleted","id":"…"}
```

`club_deleted` yayınlandıktan sonra sunucu soketi kapatır.

### Push

Duyuru kanalına atılan post ve planlı sürüş push gönderir. **Normal sohbet
göndermez** — her mesaja bildirim, herkese kulübü sustururdu, o zaman duyurular
da ulaşmazdı.

---

## Raporlama ve engelleme

App Store Guideline 1.2: kullanıcı içeriği olan her uygulamada rapor ve engel
şart. İkisi farklı iş yapar — rapor bize yazılır ve bir insan okur; engel
uygulamaya yazılır, anında etki eder ve engellenene hiçbir şey söylenmez.

### Rapor

| Method | Path | Not |
|---|---|---|
| POST | `/v1/reports` | Kulüp üyeliği şart. `201` → rapor |

```json
{ "target_kind": "post", "target_id": "…", "reason": "spam", "note": "isteğe bağlı" }
```

`target_kind`: `post` \| `comment`. `reason` sabit liste:
`spam`, `harassment`, `hate`, `sexual`, `violence`, `other` — client
`REPORT_REASONS` üzerinden map'ler, sunucuda `internal/domain` sabitleri ve
CHECK constraint aynı listeyi tutar.

Aynı kişi aynı şeyi ikinci kez raporlayamaz: `409 already_reported`. Rapor bir
durum değil bir ifade olduğu için sessizce yutulmaz; client bunu ilk raporla
aynı onay ekranı olarak gösterebilir — kaybolan bir şey yok.

### Engel

| Method | Path | Not |
|---|---|---|
| POST | `/v1/users/{userId}/block` | Idempotent |
| DELETE | `/v1/users/{userId}/block` | Idempotent; olmayan engeli kaldırmak hata değil |
| GET | `/v1/blocks` | `{"blocks":[…]}` — kendi listesi, yeniden eskiye |

Engel **tek yönlü** ve **okuyucu tarafında**: A, B'yi engellerse B'nin post ve
yorumları A'nın akışından, sabitlenenlerden ve yorum sayılarından düşer; B'nin
gördüğü hiçbir şey değişmez. Kendini engellemek `400 block_self`.

Engellenen üye **üye listesinden düşmez**, `blocked: true` ile işaretlenir —
liste kulüpte kimin olduğudur, üye sayısıyla çelişmemesi gerekir. **Canlı
sürüş listesi ve haritası hiç filtrelenmez**: yoldaki bir sürücünün konumu ve
SOS'u güvenlik verisidir.

| `reason` | HTTP | Anlam |
|---|---|---|
| `report_target` | 400 | `target_kind` listede değil |
| `report_reason` | 400 | `reason` listede değil |
| `block_self` | 400 | Kendini engelleme/engel kaldırma |
| `already_reported` | 409 | Aynı kişi aynı içeriği zaten raporladı |

---

## Başvuru formları (internet sitesi)

Sitedeki iki form — `deploy/web/partner.html` ve `deploy/web/kulup-programi.html`
(ve `en/` karşılıkları) — tek bir uca yazar. **Auth yok**, çünkü başvuran kişinin
henüz hesabı yok; zaten başvurduğu şey bu.

| Method | Path | Not |
|---|---|---|
| POST | `/v1/applications` | **auth yok.** `201 {"status":"received"}` |

Gövde:

```json
{
  "kind": "partner",          // partner | affiliate
  "category": "tow",          // partner: tow|service|gear|tyre — partner.ValidKind ile aynı dört string
                              // affiliate: club | creator
  "name": "Ahmet Yılmaz",     // zorunlu, 2–120
  "company": "Yılmaz Çekici", // 0–120
  "city": "Bolu",             // 0–80
  "phone": "0555 000 00 00",  // 0–32
  "email": "a@example.com",   // zorunlu, 5–160
  "note": "7/24 çekici",      // 0–1000
  "website": ""               // honeypot — dolu gelirse 201 döner ve satır yazılmaz
}
```

Hata kodları: `application_kind` / `application_category` (400),
`invalid_field` (400, alan adı `message` içinde), `apply_throttled` (429).

**CAPTCHA yok, üç savunma var:** gizli `website` alanı (bot doldurur, insan
doldurmaz); IP başına dakikada bir gönderim (`location.Allow`, SOS ve partner
çağrısıyla aynı limiter — rota `middleware.RealIP` ile sarılı); ve uzunluk
sınırları, `0018_applications` CHECK'leriyle birebir.

Yanıt hiçbir zaman yazılan satırı döndürmez: bu ucu okuyan taraf herkese açık
bir sayfadaki tarayıcı ve o sayfanın kendi formuna yazılanı geri okuyabilmesi
için bir sebep yok. Okuma ucu da yok — satırlara psql'den bakılır, çünkü
auth'suz kişisel veriyi listeleyen bir uç, bir gün birinin token'ın arkasına
koymayı unutacağı bir uçtur.

Tarayıcıdan çağrıldığı için `withCORS(WEB_ORIGINS)` altında ve preflight'a
gerçek cevap veriyor (`Access-Control-Allow-Headers: Content-Type`). Sayfadaki
`<form>` üzerinde `action` **yok**: sitenin kendi CSP'si `form-action 'self'`
diyor, ve cross-origin bir POST kullanıcıyı ham JSON'a götürürdü. Form
`deploy/web/apply.js` ile gönderilir; JavaScript kapalıysa sayfa bir
`<noscript>` ile e-posta adresini gösterir.

KVKK: veriler yalnız başvuruyu değerlendirmek için işlenir, `/kvkk#basvurular`
maddesinde yazılı, hesapla ilişkilendirilmez.

---

## Implemente değil

| Konu | Planlanan (yapma) |
|---|---|
| Prometheus `/metrics` | slog yeterli; scrape edecek bir şey yok |
| Rider Pro / Club / B2B | PRD Faz sonrası |
| GPX, offline map, route planner | Pro |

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

# 6) Canlı konum + SOS
curl -sS -X PUT "$BASE/v1/rides/$RIDE_ID/location" \
  -H "Authorization: Bearer $TOKEN_A" -H "Content-Type: application/json" \
  -d '{"lat":41.0082,"lng":28.9784,"heading":90,"speed":18}'
curl -sS "$BASE/v1/rides/$RIDE_ID/locations" -H "Authorization: Bearer $TOKEN_B"
curl -sS -X POST "$BASE/v1/rides/$RIDE_ID/sos" \
  -H "Authorization: Bearer $TOKEN_B" -H "Content-Type: application/json" -d '{}'

# 7) Bittiğinde: Redis izi history'ye yazılır
curl -sS -X POST "$BASE/v1/rides/$RIDE_ID/end" \
  -H "Authorization: Bearer $TOKEN_A"
curl -sS "$BASE/v1/history/$RIDE_ID" -H "Authorization: Bearer $TOKEN_A"
```

İki cihaz: dönen `url` + `token` ile LiveKit’e bağlan. Secret kullanma.
