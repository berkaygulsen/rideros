# Rider OS — Frontend Development Plan (React Native)

Bu plan [PRD.md](./PRD.md) üzerine kuruludur. Mobil uygulama UI, GPS, Bluetooth, LiveKit ses, arka plan audio ve push katmanıdır. Ses trafiği Go’dan geçmez; token Go’dan alınır.

**Repo:** Backend ve frontend **ayrı git repositorileri**. Bu dokümanların kanonik kopyası API reposundadır (`road-crew-API/.docs`); mobil repoya `npm run sync-docs` ile kopyalanır. Sözleşme: [API.md](./API.md) (implemente edilmiş yüzey). Backend Faz 0–7 bitmiş: health, JWT, users, ride, LiveKit token, Redis konum + WebSocket, SOS, history, push.

**Kritik kural:** POC 1–7 (ses + Bluetooth + arka plan audio) başarılı olmadan zengin ride history, Pro/Club UI ve pazarlama ekranlarına yatırım yapılmaz. Ürünün kanıtı: kilitliyken Bluetooth intercom üzerinden grup sesi.

---

## 1. Amaç ve Sınırlar

### Frontend ne yapar
- Kayıt / giriş / profil
- Ride oluştur / katıl (link, QR)
- LiveKit ile grup sesi (VAD varsayılan, mute, opsiyonel PTT, konuşan kişi)
- Bluetooth audio route (sistem route; Cardo/Sena SDK yok)
- Telefon kilitliyken ve app background’da ses
- Canlı harita (konum, heading, hız, last seen, lider)
- SOS
- Ride bitince özet (süre, mesafe, rota, katılımcılar)
- Push (SOS, davet)

### Frontend ne yapmaz
- LiveKit API secret saklamak veya LiveKit Server API çağırmak
- Krisp / ücretli noise-cancellation SDK
- Cardo/Sena SDK veya intercom donanım tuşu (MVP’de yok)
- Ham GPS’i sürekli kendi DB’sine yazmak (Go → Redis; bu API henüz yok)
- SFU işletmek

---

## 2. Tech Stack

| Katman | Seçim | Not |
|---|---|---|
| App | React Native (Expo SDK 53+ veya bare) | LiveKit + background audio için native config şart |
| Dil | TypeScript | |
| Navigasyon | Expo Router veya React Navigation | |
| Auth | Supabase Auth | email/Apple/Google; JWT Go’ya gider |
| Voice | `@livekit/react-native` | SFU client; ücretsiz WebRTC NC (Krisp yok) |
| Harita | `react-native-maps` (Mapbox sonra) | MVP Google/Apple maps |
| QR | `expo-camera` / `react-native-qrcode-svg` | join + göster |
| GPS | `expo-location` veya native | background location permission |
| Push | FCM + APNs (Expo Notifications) | |
| State | Zustand veya TanStack Query + küçük store | ride + voice + locations |
| i18n | i18next | `tr` + `en` ilk günden |
| Birim | km/h ve mph | user profile `unit_system` |

**Expo notu:** Background audio, microphone foreground service ve Bluetooth route için `expo prebuild` / config plugin veya bare RN gerekir. Managed-only Expo yetersiz kalabilir. Karar: **prebuild + native folders**.

---

## 3. Ekran Haritası (MVP)

```
Auth
  Welcome
  Sign in / Sign up
  Profile setup (username, photo)

Home
  Upcoming / live rides
  Create ride CTA

Ride
  Create (title, public/private, start time)
  Invite (link, QR, code)
  Join (paste link, scan QR, enter code)
  Lobby (members, start — owner)
  Active ride (asıl ürün)
    Map (full)
    Voice bar (mute / VAD varsayılan / opsiyonel PTT / speakers)
    Member sheet
    SOS
  Ended summary

Profile
  Photo, username, locale, km|mph
  Ride history list + detail

Settings
  Bluetooth audio, mic mode (VAD | PTT), background, notifications
```

Active ride UI önceliği: **harita + ses + SOS**. Chat/WhatsApp klonu yok.

---

## 4. Native / Platform Gereksinimleri

### iOS
- Capabilities: Background Modes → Audio, (gerekirse Location)
- `AVAudioSession`: playAndRecord, voiceChat veya videoChat, Bluetooth A2DP/HFP
- Info.plist: mic, camera (QR), location when-in-use + always (live map background)
- Force-kill sonrası ses **garanti değil** (PRD)

### Android
- Foreground Service: microphone (+ location ride live iken)
- Types: `microphone`, `location`
- Bluetooth connect / audio permission (API 31+)
- Battery optimization uyarısı (saha testinde kritik)
- Persistent notification: “Ride sesi açık”

Her iki platformda da Bluetooth cihaz seçimi sisteme bırakılır; uygulama “intercom’a bağlan” diye Cardo SDK’sına bağlanmak zorunda değil. Hedef: **telefonun Bluetooth audio route’u intercom Hoparlör/mic**.

---

## 5. Voice UX ve Mimari

```
Ride live
  → POST /v1/rides/{id}/voice/token
  → LiveKit Room.connect (dönen JWT + url)
  → mic publish (VAD varsayılan; PTT UI seçeneği)
  → remote subscribe
```

LiveKit self-hosted. Local compose: `ws://localhost:7880`, API key `devkey` (secret yalnız Go’da). Mobil LiveKit API secret almaz; yalnızca join JWT. Token yanıtındaki `url` kullanılabilir; client env (`LIVEKIT_URL`) yedek.

### Ses kanalı (MVP) — Discord modeli
Mod seçici yok. VAD ile bas-konuş aynı `setMicrophoneEnabled` çağrısıydı,
yalnız varsayılanları farklıydı; iki mod tek mikrofon toggle'ına indi.

1. **Açık mic varsayılan.** Rider eldivenle sürerken ekrana basamaz; intercom
   donanım tuşu MVP'de yok (Cardo/Sena SDK yok).
2. **Tek mikrofon aç/kapa butonu** (88pt). Basılı tutma değil toggle — sürücü
   tek dokunuşla kapatır, elini gidona geri koyar.
3. **Kalıcı kanal listesi** (LiveKit `useParticipants`): kim *odada*, kim
   konuşuyor (yeşil halka), kim sessiz. Sürüş üye listesinden (`MemberSheet`,
   API `ride.members`) ayrı — o üyeliği gösterir, ses bağlantısını değil.

### WebRTC (ücretsiz; Krisp yok)
`getUserMedia` / LiveKit audio capture:
- `noiseSuppression: true`
- `echoCancellation: true`
- `autoGainControl: false` (AGC kapalı — rüzgar/motor VAD’i sürekli tetiklemesin)

### Background
- Ride’a katıl → voice start → lock screen → Bluetooth → ses devam
- Android: `microphone` tipinde foreground service (notifee + `plugins/withVoiceForegroundService.js`). İzinler (mikrofon, Bluetooth, bildirim) bağlanmadan önce ön planda istenir.
- Token: bağlıyken LiveKit kendisi yeniler. SDK reconnect’i bırakırsa uygulama yeni token alıp backoff ile yeniden bağlanır; ses runtime’ı (audio session + FGS) bu sırada kapanmaz.
- Ride bittiyse / üyelik düştüyse (`ride_not_live`, `not_member`, …) reconnect durur ve sebep gösterilir.
- Force-kill: bağlantı düşer; açılınca ride hâlâ live ise reconnect

POC sırası ürün sırasıdır; UI cilası sonra.

---

## 6. Canlı Harita

Backend hazır (`PUT /location`, `GET /locations`, `GET /ws`).

- Konum: 1–2 Hz hareket halinde; durunca throttle
- Gönderim: `expo-location` arka plan task’ı → `PUT /location` (ekran kapalıyken de akar).
  Soket yalnız alma yönünde: bir ekrana bağlı, konum ise ekransız da gitmeli.
- Marker: rider, heading ok, hız, lider pin, SOS pin
- Last seen: 15–30 sn’den eskiyse soluk / “son görülme”
- Kendi konumu vs grup
- Follow-leader / follow-me kamera modu (basit)

Harita tile ve offline maps Pro’ya bırakılır.

---

## 7. Fazlar

### Faz 0 — App iskelesi
- RN + TS + navigasyon + i18n (tr/en)
- Supabase client
- Env: API URL (ayrı backend repo), Supabase, LiveKit **ws URL** (secret yok; local `ws://localhost:7880`)
- Design token’lar: gece sürüşü için yüksek kontrast, büyük dokunma alanları ( motosiklet eldiven düşünülerek)

**Çıktı:** boş shell, login ekranı.

### Faz 1 — Auth + profil
- Sign in (email + 1 sosyal yeterli: Apple iOS, Google Android)
- Username, avatar
- Locale / unit

**Çıktı:** JWT ile Go `/users/me`.

### Faz 2 — Voice POC kabuğu (en öcelikli ürün işi)

Amaç: tam ride ürünü olmadan LiveKit’i doğrulamak.

- Hardcoded veya tek “POC room” join ekranı
- Token: Go Faz 3 hazır — `POST /v1/rides/{id}/voice/token` (üyelik + ride `live`). `cmd/devtoken` Go auth JWT’sidir, LiveKit token değildir.
- İki cihaz connect, mute, speaker, `activeSpeakers`
- Sonra Bluetooth route (sistem audio; Cardo SDK yok)
- Sonra lock screen / background
- Sonra 10 / 20 kişi

Ekranlar sade: Connect / Disconnect / Mute / VAD (varsayılan) / opsiyonel PTT. Harita yok.

Bu faz PRD **POC 1–6**’dır.

### Faz 3 — Ride oluştur / katıl
- Create ride
- Invite link (deep link: `rideros://join/{code}` + https fallback)
- QR generate + scan
- Public/private
- Member list, owner start/end
- Join authorization hataları (private, full, ended)

**Çıktı:** 10–20 kişi aynı ride entity’sinde.

### Faz 4 — Voice + Ride birleşimi
- Active ride’da otomatik token + connect
- VAD varsayılan; PTT overlay yalnız seçenek; mute; kim konuşuyor (`activeSpeakers`)
- Background audio native işi bitmiş olmalı
- Reconnect, token refresh

**Çıktı:** gerçek ride akışında ses.

### Faz 5 — Live map
Backend location API bu fazdan önce hazır olmalı (Go Faz 4). POC 1–6’yı bekletmez.
- GPS permission + background location (ride live)
- WS locations
- Markers, heading, speed, last seen, leader
- Battery: update sıklığı ayarı (high/balanced)

**Çıktı:** POC 7 harita ayağı.

### Faz 6 — SOS
- Büyük SOS butonu (kaza / eldiven)
- Onay (yanlış basış) — 1 sn hold veya confirm
- Grup bildirimi + haritada pin
- Last location

### Faz 7 — Ride history
- End’de özet ekranı
- History list/detail: süre, mesafe, rota polyline, üyeler
- İstatistikler minimal

### Faz 8 — Saha cilası (İstanbul 10–20 kişi)
- Eldiven-friendly hit targets
- Güneş / gece teması
- Düşük bağlantı UI
- Android battery / iOS background checklist ekranı (ilk ride’da)
- Crash reporting (Sentry)
- Analytics: voice success, drop, ride join, retention event’leri (PRD)

### Bilerek sonraya
- Route planner, GPX, offline maps
- Club içi thread, tepki, okundu bilgisi
- Chat
- Rider Pro paywall

---

## 8. POC Checklist (PRD sırası — durmadan ilerleme)

Her POC için: cihaz listesi, iOS/Android sürümü, intercom modeli, başarılı/başarısız notu.

| ID | Senaryo | Kabul kriteri |
|---|---|---|
| POC 1 | iPhone → LiveKit → iPhone | İki yönlü ses, latency kabul edilebilir |
| POC 2 | iPhone + Cardo → diğer rider | Intercom’dan duyulur / konuşulur |
| POC 3 | Android + intercom | Aynı |
| POC 4 | Ekran kilitli | Ses kesilmez, Bluetooth route korunur |
| POC 5 | 10 kişi aynı room | Anlaşılır ses, kim konuşuyor, drop yok/az |
| POC 6 | 20 kişi | CPU/ısı/batarya + ses kalitesi notu |
| POC 7 | ~2 saat gerçek sürüş | GPS + BT + voice + background birlikte |

POC 4 fail ise map/history’ye geçilmez; native audio session / FGS debug edilir.

---

## 9. Bluetooth / Intercom Stratejisi

- Cardo/Sena native SDK yok (MVP). Intercom donanım PTT tuşu da yok.
- Telefon Bluetooth’a bağlı intercom = hands-free / stereo headset (sistem audio route)
- `AVAudioSession` / Android `AudioManager` ile communication device
- Test matrisi (GTM Phase 1):

| Platform | Intercom | Not |
|---|---|---|
| iOS | Cardo | HFP vs A2DP |
| iOS | Sena | |
| Android | Cardo | |
| Android | Sena | |
| Her ikisi | hoparlör / AirPods kontrol | regresyon |

Bilinen risk: bazı intercom’lar yalnızca HFP; ses kalitesi düşer. POC 2–3 bunu ölçer.

---

## 10. Deep Link ve QR

- Join payload: `{ code }` veya `invite_token` (Go’dan gelen opaque hex; JWT değil)
- Universal Link / App Link: `https://app.rideros.com/join/{code}`
- QR: aynı URL
- App yoksa store fallback (sonra); MVP’de URL ride özeti

---

## 11. Güvenlik ve İzinler

- LiveKit secret asla bundle’da yok
- JWT secure storage: Supabase oturumu `expo-secure-store` (Keychain / Keystore, `AFTER_FIRST_UNLOCK`) — kilitliyken de token yenilenebilsin
- API hataları `error.reason` ile ayrıştırılır, mesaj metniyle değil
- Konum sadece ride live + kullanıcı izni
- SOS yanlış alarm UX
- Screenshot’ta invite token (QR) kısa ömürlü olsun — backend rotate henüz yok
- Arka planda çalışan kod (reconnect) cache’lenmiş token yerine `getAccessToken()` kullanır (süresi dolmuşsa önce yeniler)

---

## 12. Global (ilk günden)

- Tüm string’ler i18n
- Tarih: cihaz timezone
- Hız: km/h | mph
- Harita: kullanıcı locale
- Para birimi UI’si yok (MVP ücretsiz)

---

## 13. Backend ile Sözleşme

Implemente yüzey: [API.md](./API.md). Backend Faz 0–7 **bitmiş**.

| Frontend | Backend bugün |
|---|---|
| POC 1–6 | Token + membership (`POST .../voice/token`) — hazır |
| Create/join | Ride API — hazır |
| Live map | `PUT /location`, `GET /locations`, `GET /ws` — hazır |
| SOS | `POST /sos` + Expo push — hazır |
| History | End persist + `GET /history` — hazır |

LiveKit URL: token yanıtındaki `url` veya client env. Secret asla client’ta değil.

---

## 14. Görev Checklist

- [x] RN TS iskele, i18n, tema (eldiven / gece)
- [ ] Supabase Auth + profil (email + profil var; Apple/Google, avatar yok)
- [x] LiveKit connect POC ekranı (reconnect + ride temizliği dahil)
- [x] iOS AVAudioSession + background audio (config; saha testi bekliyor)
- [x] Android FGS microphone (config + servis; cihazda doğrulanmadı)
- [ ] Bluetooth route doğrulama (Cardo/Sena) — saha testi
- [ ] Lock screen POC — saha testi
- [x] Ride create / invite / QR / join
- [x] Active ride: token + VAD (varsayılan) + opsiyonel PTT + speakers
- [x] Map + GPS (arka plan task) + WS (alma yönü)
- [x] SOS
- [x] History
- [x] Push (Expo push servisi)
- [x] Deep links (`rideros://join/{code}`, `rideros://club/{code}`; https için Android parmak izi eksik)
- [x] Kulüpler: akış, kanallar, üyeler/roller, pin, fotoğraf, planlı sürüş
- [ ] Sentry + voice/map analytics
- [ ] 10 ve 20 kişilik grup testi
- [ ] 2 saatlik saha sürüşü

---

## 15. Bağımlılık Sırası

```
Faz 0 iskele
  → Faz 1 auth
  → Faz 2 voice POC 1–6     ← en yüksek öncelik
  → Faz 3 ride CRUD UI
  → Faz 4 voice + ride
  → Faz 5 live map
  → Faz 6 SOS
  → Faz 7 history
  → Faz 8 saha cilası
```

POC 1 production yolu: Go `POST /v1/rides/{id}/voice/token`. LiveKit dashboard test token’ı yalnız acil local deneme; secret mobil repoya girmez.
