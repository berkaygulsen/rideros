# Rakip Analizi — RiderOS (riderosapp.com, Twook Software)

**Tarih:** 23 Eylül 2026
**Kaynak:** riderosapp.com/tr (ana sayfa, /faq, /partner, /affiliate)
**Durum:** Rakip **kapalı beta** — mağazada uygulama yok, sadece bekleme listesi + QR ön kayıt.
Yani aşağıdaki maddeler **kanıtlanmış ürün değil, pazarlama vaadi**. Bizim avantajımız:
bizde çalışan bir uygulama var, onlarda landing page var.

---

## 0. Önce isim çakışması (acil, ürün değil hukuk)

Rakibin adı **RiderOS**, bizim ürünün adı da **Rider OS** (`rideros://`, `rideros.com.tr`,
App Store'a "Rider OS" olarak gönderildi). Aynı ülke, aynı dikey, aynı isim.
Bu ASO'da, marka tescilinde ve App Store'da "copycat app" reddinde patlar.
Teknik işlerden önce bir karar gerekiyor: isim tescili kimde, kim önce kullandı.

---

## 1. Rakipte ne var (tam çıkarım)

| # | Özellik | Rakibin iddiası |
|---|---|---|
| 1 | **Kask içi sesli asistan** | Cardo/Sena/BT interkom üzerinden eller serbest komut. "Radar var", "Polis var", "Kaza var" → haritaya pin. Rüzgar sesi filtreleme, hıza göre ses seviyesi dengeleme |
| 2 | **Sesli yol durumu özeti** | Yaklaşan keskin viraj, radar, grup mesafesi kulağa TTS ile fısıldanır |
| 3 | **Tehlike haritası** | Radar, polis, yağ sızıntısı, kaza pinleri; yaklaşınca sesli uyarı (1.2 km önceden) |
| 4 | **Yol bilgisayarı / yatış açısı** | 100 Hz telemetri, sol/sağ yatış açısı derece cinsinden, 45°+ iddiası, hız göstergesi |
| 5 | **Neon viraj çizgileri** | Sürüş sonrası haritada yatış hatları renkli çizilir, "hangi virajda kaç derece" |
| 6 | **Pil dostu ekran kapalı mod** | Ekran kapanınca telefonu ısıtmadan ölçmeye devam |
| 7 | **Otomatik kaza algılama (Road Angel SOS)** | Düşüş algılanır, **30 sn geri sayım + "Ben İyiyim" iptali**, yanlış alarm koruması |
| 8 | **15 km yarıçapta motorcu çağrısı** | Kaza/yolda kalma durumunda çevredeki *yabancı* motorcular + kulüp arkadaşları haberdar |
| 9 | **Rota tahtı (Sektör Fatihi)** | Tanımlı virajlı rotalarda (Riva, Belen, Akbük) en iyi derece = tahtın sahibi; dereceni geçen olursa push |
| 10 | **Respect (saygınlık) puanı** | Sürüş + yardım + bakım düzeni → şehir sıralaması |
| 11 | **Motor garajı + bakım hatırlatıcı** | Km bazlı: zincir 500 km, yağ 5.000 km, lastik 15.000 km. Ücretsiz, plaka opsiyonel |
| 12 | **B2B çekici/servis/ekipman ağı** | Yolda kalana en yakın çekici önerisi, partner kupon/indirim dağıtımı, başvuru formu |
| 13 | **Affiliate / içerik üreticisi programı** | Davet kodu, **%20 sürekli nakit komisyon**, "İçerik Üreticisi" rozeti, +100 respect çift taraflı davet |
| 14 | **Site altyapısı** | TR/EN, SSS, KVKK aydınlatma, gizlilik, şartlar, partner + affiliate formları, QR ön kayıt |

### Rakibin stratejisi tek cümlede
**Tek başına süren motorcuya** değer veriyor: garaj, tehlike haritası, yatış açısı, kaza SOS —
hepsi yalnız sürerken de çalışıyor. Grup sürüşü onlarda bir alt özellik.

### Bizim gerçek açığımız
Bizim uygulama **grup olmadan hiçbir işe yaramıyor**. Ride yoksa harita yok, ses yok,
SOS yok (`SOS` endpoint'i `AssertLiveMember` istiyor — `internal/ride/service.go:768`).
Tek kişilik kullanıcı ilk açılışta boş ekran görüyor. Rakibin tüm anlatısı tam bu boşluğa
konuşuyor. Kopyalamamız gereken şey özellik listesi değil, **solo değer**.

---

## 2. Bizde ne var (rakipte olmayan)

Bunları küçümsemeyelim, savunma hattımız bunlar:

- **Gerçek grup sesi** — LiveKit SFU, arka plan mikrofon, Android foreground service, reconnect. Rakipte "sesli asistan" var, *grup konuşması* yok.
- **Kulüp / sosyal** — kulüpler, kanallar, gönderi/yorum/beğeni, moderasyon, pin, rol yönetimi.
- **Planlı ve tekrarlayan sürüşler** (`/v1/schedules`), davet QR + deep link, Live Activity.
- **Sürüş geçmişi, istatistik, GPX export**, Pro planı + RevenueCat, blok/şikayet altyapısı (App Store için zorunlu).
- **Mağazaya gönderilmiş bir build.**

---

## 3. Boşluk matrisi ve öncelik

Efor tahminleri mevcut mimariye göre (Expo 54 + Go/chi/sqlc + Supabase).

| Özellik | Bizde | Efor | Etki | Sıra |
|---|---|---|---|---|
| Motor garajı + km bazlı bakım | yok | **S (1-2 gün)** | Yüksek (solo değer + retention) | **1** |
| Tehlike pinleri (radar/polis/kaza/yağ) | yok | M (2-3 gün) | Çok yüksek (solo + günlük kullanım) | **2** |
| TTS sesli uyarı ("1.2 km sonra radar") | yok | **S (yarım gün)** | Yüksek (algıda "sesli asistan") | **3** |
| ~~Yatış açısı + hız HUD~~ | ~~yok~~ | — | **KALDIRILDI** (güvensiz sürüşü teşvik ediyor) | — |
| Kaza algılama + 30 sn "Ben iyiyim" | yok (manuel SOS var) | M (2-3 gün) | Yüksek (güvenlik anlatısı) | **5** |
| Solo mod (ride'sız harita/kayıt/SOS) | yok | M | Kritik — 1,2,4,5'in ön şartı | **0** |
| Respect puanı | yok | S | Orta | 6 |
| Kulüp/şehir liderlik tablosu (basit) | yok (stats var) | S | Orta | 7 |
| Sesli komutla tehlike bildirme (STT) | yok | L | Orta | 8 |
| Segment/rota tahtı (Strava tarzı) | yok | **L (1-2 hafta)** | Orta | 9 |
| 15 km yarıçapta yabancı motorcu çağrısı | yok | L + KVKK | Kullanıcı kütlesi olmadan değersiz | 10 |
| B2B partner sayfası + form | yok | S (web) | Orta (satış/momentum) | 11 |
| Affiliate / davet komisyonu | yok | S-M | Orta | 12 |
| SSS + KVKK + TR/EN site | kısmen | S (web) | Düşük ama ucuz | 13 |

---

## 4. Uygulama notları (nereye dokunulacak)

### 0. Solo mod — diğer her şeyin ön şartı
Bugün her şey `ride_id`'ye bağlı. En kısa yol: **kendine ait tek kişilik ride'ı otomatik aç**
("solo" visibility) — yeni veri modeli yok, `ride_sessions` / `ride_routes` / `/v1/history`
olduğu gibi çalışır, SOS `AssertLiveMember` kontrolü kırılmaz.
Dokunulacak: `road-crew-API/internal/ride/service.go`, `app/(app)/(tabs)/index.tsx`.
*Kestirme bilinçli: solo ride yine bir LiveKit odası açmasın — start akışında oda açmayı atla.*

### 1. Motor garajı (en hızlı kazanç)
- Migration `0010_garage`: `bikes(id, user_id, name, brand, model, year, plate NULL, odometer_m)`,
  `maintenance_items(bike_id, kind, interval_m, last_service_m, last_service_at)`.
- `GET/POST/PATCH /v1/bikes`, `/v1/bikes/{id}/maintenance`, `POST .../service` (sıfırla).
- Km otomatik artsın: ride bitiminde `ride_sessions.distance_m` → aktif motorun `odometer_m`.
- Hatırlatma: sunucuda eşik aşılınca mevcut push altyapısı (`internal/push`) + `/v1/notifications`.
- Ekran: yeni tab veya `account.tsx` altında `app/(app)/garage/`.
- Varsayılanlar rakiple aynı: zincir 500 km, yağ 5.000 km, lastik 15.000 km — **kullanıcı düzenleyebilsin**.

### 2. Tehlike pinleri
- Migration: `hazards(id, user_id, kind, lat, lng, created_at, expires_at, confirms, rejects)`.
  `kind ∈ (radar, police, accident, oil, road_block, animal)`.
- `POST /v1/hazards`, `GET /v1/hazards?lat&lng&radius`, `POST /v1/hazards/{id}/confirm|reject`.
- Geo sorgu için PostGIS'e gerek yok: lat/lng bbox + index yeterli (şehir ölçeğinde).
  *`ponytail:` bbox taraması; kullanıcı sayısı büyürse PostGIS/geohash.*
- Süre dolumu şart: radar 4 saat, kaza 2 saat, yağ 24 saat — doğrulanmazsa düşsün.
- İstemci: `src/components/ride/RideMap.tsx` marker katmanı + HUD'a tek dokunuşlu bildirme
  butonu (eldivenle basılabilir büyüklükte, `SosButton.tsx`'teki hit-slop yaklaşımı).

### 3. TTS sesli uyarı — "sesli asistan"ın %80'i, maliyetin %5'i
`expo-speech` (zaten Expo SDK içinde, yeni bağımlılık yok). Konum takibi zaten arka planda
çalışıyor (`src/lib/ride-tracking.ts`); her fix'te yakındaki pinlere mesafe → 1-1.5 km kala
bir kez seslendir. Interkom zaten telefonun BT ses çıkışı olduğu için kaskta duyulur —
ekstra entegrasyon yok. Ses seviyesini hıza göre kıs/aç.

### 4. ~~Yatış açısı + HUD~~ — YAPILMADI, KALDIRILDI

> **Bu madde artık geçersiz.** Yapıldı, yayınlandı ve `0020_drop_lean` ile
> geri alındı: ölçülen şey hedefe dönüşür ve bir motorcuya kaç derece
> yattığını göstermek onu daha çok yatmaya iter. Rakip pazarlıyor olması
> gerekçe değil; kaldırmak bizi ondan ayıran şey. Aşağısı tarihsel kayıt.
> Kaza algılama, kademeli SOS, kara kutu ve pürüzsüzlük skoru duruyor.
- `expo-sensors` ekle (`DeviceMotion`, 50-100 Hz). Yerçekimi vektöründen roll açısı.
- **Kalibrasyon şart:** telefon gidona her açıyla takılıyor. Sürüş başında 2 sn "düz dur"
  ile sıfır noktası al, ayarlardan yeniden kalibre edilebilsin. Kalibrasyonsuz ölçüm yalan.
- ~~Sürüş özetinde maksimum sol/sağ açı~~ — kolonlar `0020_drop_lean` ile düşürüldü.
- Harita üstü renkli iz için `ride_routes.points` jsonb'sine açı alanı eklenebilir — hazır alan var.
- HUD: `src/components/ride/LiveHud.tsx` genişletilir; yeni ekran gerekmiyor.

### 5. Kaza algılama
- Sensör zaten 4. maddede açık: darbe eşiği (yüksek ivme piki) + ardından hareketsizlik +
  hızın sıfırlanması. Üçü birden olmadan tetiklenmesin — yanlış alarm ürünü öldürür.
- 30 sn geri sayım ekranı + yüksek sesli alarm + "Ben iyiyim" (mevcut `SosOverlays.tsx` deseni).
- Sayaç bitince mevcut `POST /v1/rides/{id}/sos` çağrılır — sunucu tarafı hazır.
- Eşikleri sabit gömme, ayarlardan hassasiyet (düşük/orta/yüksek) bırak.

### 6-7. Respect + liderlik tablosu (ucuz gamification)
`users.respect int` + `respect_events(user_id, kind, points)`. Puan: sürülen km, yardıma
gidilen SOS, doğrulanan tehlike pini, zamanında bakım. Liderlik tablosu v1'de segment değil,
**kulüp içi aylık km** — `/v1/history/stats` zaten hesaplıyor, tek yeni endpoint.
Gerçek segment/rota tahtı ayrı bir faz, şimdi girilmesin.

### 11-13. Web tarafı (yarım gün, API repo'sunda `deploy/web/`)
Partner formu, affiliate sayfası, SSS ve KVKK metni. Bunlar satış ve güven sinyali;
mühendislik maliyeti yok, rakip bunlarla "kurumsal" görünüyor.

---

## 5. Önerilen 2 haftalık plan

**1. hafta — solo değer:** solo mod (0) → motor garajı (1) → tehlike pinleri (2) → TTS uyarı (3).
Bu dört madde, rakibin anlattığı hikâyenin ana gövdesini karşılar ve hepsi bizim mevcut
altyapının üstüne oturur.

**2. hafta — gösteri ve güvenlik:** ~~yatış açısı HUD (4)~~ → kaza algılama (5) → respect + kulüp
tablosu (6-7) → web sayfaları (11-13).

**Girmeyelim (şimdilik):** gerçek segment/rota tahtı, 15 km yabancı motorcu çağrısı, STT
sesli komut. Üçü de pahalı; ilk ikisi ayrıca kritik kullanıcı kütlesi istiyor, o kütle yokken
boş özellik olur. Rakip de bunları henüz *yayınlamadı* — sadece vaat ediyor.

---

## 6. Dürüst uyarı

Rakibin sayfasındaki hiçbir özellik bugün mağazada test edilebilir değil. "100 Hz", "<30 ms",
"45°+" rakamları landing page metni. Onların listesine göre yol haritası çizersek, hiç
kanıtlanmamış bir ürünün pazarlamasını takip etmiş oluruz. Kopyalanması gereken tek şey
sağlam: **uygulama tek başına süren motorcuya da bir şey vermeli.** Gerisi sıralama meselesi.
