# App Review 2.1 — ret dönüşü ve çıkış planı

**Tarih:** 17 Eylül 2026
**Ret:** Guideline 2.1 — Information Needed, New App Submission
**İncelenen build:** 1.0.0 (6) — `431244e6-0fbd-4c3f-9717-8105668c753d`

---

## 1. Teşhis: bu bir arıza reddi değil

Apple uygulamada bir hata bulmadı. Gelen metin, **inceleme geçmişi olmayan
geliştirici hesaplarına gönderilen standart bilgi talebi**. Altı maddenin
hiçbiri "şunu düzelt" demiyor; "şunu anlat ve göster" diyor. Ret gerekçesinde
tek bir ekran, tek bir davranış, tek bir çökme adı geçmiyor.

Bunun pratik anlamı: **kod değişikliği zorunlu değil.** Cevabı App Store
Connect'ten yazıp Notes alanını güncellemek, sürecin devam etmesi için yeterli.

Ama mektubun altındaki "Prevent Common Issues" listesinde bizi gerçekten
ilgilendiren iki satır var, onları ciddiye almak lazım:

- **"Apps are reviewed on physical devices."** Bugüne kadar uygulamayı yalnızca
  simülatörde çalıştırdık. Sesli sohbet, arka plan konumu, Live Activity ve
  push bildirimlerinin hiçbiri simülatörde gerçek davranışını göstermiyor.
  Fiziksel cihazda çalışmayan bir şey varsa, bir sonraki ret "bilgi eksik"
  değil "çöküyor" olur.
- **"In-App Purchase products should be configured and submitted alongside the
  app."** Aboneliğin bu sürümle birlikte gönderilip gönderilmediğini
  doğrulamadık. Gönderilmediyse bu, sırada bekleyen ayrı bir rettir.

---

## 2. Yeni build alalım mı?

**Evet, build 7'yi alıp öyle cevap verelim.** Bilgi talebine cevap vermek için
teknik olarak şart değil, ama üç sebep var:

1. Build 6'dan sonra üç düzeltme commit'lendi ve hiçbiri incelenen binary'de
   yok: `8af931d` (kayıt onay maili uygulamaya dönüyor), `758fe63` (ses speech
   preset'i), `b6e958e` (özet haritası).
2. Bunlardan ilki tam da inceleyenin kamera karşısında yapacağı işi
   ilgilendiriyor: hesap açıp doğrulama mailine basmak. Build 6'da o bağlantı
   kullanıcıyı uygulamaya geri getirmiyor.
3. Ekran kaydı gönderilen build'i göstermeli. Elimizdeki düzeltmelerle kayıt
   alıp, incelemede eski binary bırakmak tutarsız olur.

**(Tamamlandı, 21 Eylül — artık geçerli değil: doğrulama link değil kod)** Eski not: Supabase → Authentication →
URL Configuration → Redirect URLs listesine `rideros://confirm-email`
eklenmeli. Eklenmezse yeni build eskisinden daha kötü davranır — Supabase
yönlendirmeyi reddedip Site URL'e düşürür.

---

## 3. Ekran kaydı — işin asıl zor kısmı

Apple'ın istediği kayıt, **fiziksel cihazda**, **uygulamanın açılışından
başlayarak**, şu üçünü içermeli: hesap açma/giriş/**hesap silme**, kullanıcı
içeriği ve şikâyet/engelleme mekanizmaları, ücretli özelliğe erişim.

### 3.1 Önce iki tuzak

**Tuzak 1 — hesap silmeyi inceleme hesabıyla yapma.** Kayıtta hesabı silersen
`berkaygulsen+review@gmail.com` yok olur ve inceleyen giriş yapamaz; ret
garantidir. Kayıt için **ayrı bir tek kullanımlık hesap** aç (ör.
`berkaygulsen+demo1@gmail.com`), kaydı onunla yap, silmeyi de onun üzerinde
göster. İnceleme hesabına hiç dokunma.

**Tuzak 2 — grup sürüşü tek telefonla gösterilemez.** Canlı harita, ses kanalı
ve SOS'in tamamı birden fazla motorcu ister. Kayıt sırasında demo motorcuların
yolda olması gerekiyor. Elimizde bunu yapan altyapı var:

- Konum: sunucuda `/root/push4.sh` (systemd transient unit `demo-push` olarak
  çalıştırılıyor) Deniz/Mert/Ece'yi Boğaz sahil yolunda birbirinden 100–600 m
  arayla yürütüyor.
- Ses: `lk room join` sunucu tarafında çalıştırılıyor — API anahtarı ve secret
  `/etc/rider-os/api.env` içinde, o yüzden yerel makineden değil sunucudan
  çalıştırılıyor.
- Demo hesap token'ları saatlik doluyor; kayıt öncesi **yeniden üretilmeli**,
  yoksa script sessizce ölür.

### 3.2 Çekim listesi (sırayla, tek kayıt, ~4–5 dakika)

| # | Ne gösterilecek | Not |
|---|---|---|
| 1 | Ana ekrandan uygulamanın açılışı | Apple açılışı görmek istiyor, doğrudan içeriden başlama |
| 2 | Kayıt ol → tek kullanımlık adres + şifre → kod ekranı | |
| 3 | Mail uygulamasına geç, 6 haneli kodu oku, uygulamaya dön ve gir → doğrudan içeri | Build 7'de doğrulama link değil kod; iOS kodu klavyenin üstünde öneriyor |
| 4 | Çıkış yap → inceleme hesabıyla **giriş** | İki akış da istenmiş |
| 5 | Kulübe katıl → `WHRDTX` → Boğaz Riders akışı | Kullanıcı içeriği burada |
| 6 | Bir gönderiye gir → "..." → **Şikâyet et** → sebep seç → gönder | 1.2 zorunluluğu |
| 7 | Aynı menüden **Motorcuyu engelle** → onayla → içeriğin kaybolduğunu göster | 1.2 zorunluluğu |
| 8 | Sürüşe katıl → `NVTWWU` → lobi (kod + QR + katılımcılar) | |
| 9 | Sürüşü başlat → canlı harita: dört motorcu, yayılım, ses kanalı | Demo script'leri bu adımdan önce çalışır durumda olmalı |
| 10 | Mikrofonu kapat/aç, konuşan halkasını göster | |
| 11 | SOS'u basılı tut → uyarının gruba düştüğünü göster | Kaydı bir demo hesaptan tetiklemek daha temiz |
| 12 | Sürüşü bitir → özet ekranı (rota, mesafe, ortalama, azami) | |
| 13 | Hesap → **Rider Pro** → paywall → sandbox satın alma | 3.1.1 için "paid content" kanıtı |
| 14 | Çıkış → tek kullanımlık hesapla giriş → Hesap → Ayarlar → **Hesabı sil** → onayla | En sonda, ve asla inceleme hesabıyla değil |

### 3.3 Kayıt teknik notları

- Cihaz: iOS'un güncel sürümünü çalıştıran gerçek bir iPhone. Build TestFlight'tan yüklenecek.
- iOS'un kendi ekran kaydı yeterli (Kontrol Merkezi). Mikrofon açık olsun ki ses kanalının çalıştığı duyulsun.
- Konum izni **"Her zaman"** verilsin; kayıt sırasında izin diyaloğu görünsün, Apple bunu görmeyi sever.
- Sandbox satın alma için App Store Connect → Users and Access → Sandbox Testers'da bir hesap olmalı ve cihazda Ayarlar → App Store → Sandbox Account'a girilmiş olmalı.
- Dosya ASC'ye doğrudan yüklenemiyorsa erişilebilir bir bağlantı ver (herkese açık, şifresiz, süresiz).

---

## 4. Altı maddeye yazılı cevaplar

Aşağıdaki metin hem App Store Connect'teki **yanıt mesajına** hem de **App
Review Information → Notes** alanına girecek. İngilizce.

### Madde 2 — Amaç ve hedef kitle

> Rider OS is for groups of motorcyclists who ride together — weekend clubs,
> touring groups, and friends who meet for a Sunday morning run.
>
> The problem it solves: a group of riders on the road cannot see or talk to
> each other. Riders lose the group at junctions, nobody knows whether the
> person at the back is still behind, and a rider who breaks down or falls has
> no way to tell the others. Today groups solve this with messaging apps that
> cannot be used while riding, hand signals, and stopping every few kilometres
> to count heads.
>
> Rider OS gives a group one shared live map, one always-open voice channel
> that works through a helmet headset, and a one-touch SOS that puts a rider's
> location and message in front of everybody on the ride. Between rides, a club
> keeps its own space in the app for announcements and plans, so the group does
> not have to reassemble itself every week.
>
> Target audience: adult motorcycle riders who ride in groups. The app is not
> aimed at children and contains no content directed at them.

### Madde 3 — Kurulum ve erişim

> **Demo account (already entered in App Review Information):**
> Username: berkaygulsen+review@gmail.com
> Password: (App Review Information alanındaki şifre)
>
> This account is on the Rider Pro plan, so every paid feature can be reached
> without making a purchase. A sandbox purchase can also be made from
> Account → Rider Pro.
>
> **The app's core features need more than one rider**, so we have prepared a
> club and two upcoming rides that the demo account can join with a code:
>
> - Club "Boğaz Riders" — join code **WHRDTX**. Club tab → Join a club. The club
>   has two channels with posts, likes and comments written by other members.
>   Tap any post, then the "..." button, for Report and Block.
> - Ride "Şile Sahil Turu" — join code **NVTWWU**. Rides tab → Join a ride. This
>   opens the ride lobby with its invite code, QR code and participant list.
> - Ride "Kilyos Sabah Turu" — join code **7PNWUD**.
>
> **Language:** the app follows the device language; Turkish and English are
> both included. Set the device to English to review it in English.
>
> **Location:** the live map needs a location fix. On a device this is
> automatic. In the Simulator, set Features → Location → Custom Location
> (for example 41.0766, 29.0554 for Istanbul) before opening a ride.
>
> **Microphone:** a ride opens a group voice channel. It needs microphone
> permission. The Simulator has no microphone input, so on the Simulator the
> channel connects and lists participants but no audio is heard.
>
> No sample files are required.

### Madde 4 — Kullanılan dış servisler

> - **Supabase** (supabase.com) — hosted Postgres and authentication. Handles
>   email/password sign-up, sign-in, email confirmation and password reset.
> - **Our own backend API** — `https://api.rideros.com.tr`, a Go service we
>   operate on our own server. Holds rides, clubs, posts, ride history and
>   moderation records.
> - **LiveKit** (livekit.io) — open-source WebRTC media server. We run our own
>   instance on our own server at `wss://lk.rideros.com.tr`; audio is not sent
>   to a third-party service. It carries the group voice channel during a ride.
> - **Brevo** (brevo.com) — transactional email delivery. Sends the
>   six-digit sign-up confirmation and password reset codes on Supabase's
>   behalf, from our own verified domain (hello@rideros.com.tr). It receives
>   only the recipient address and the message; it is not used for marketing.
> - **RevenueCat** (revenuecat.com) — subscription management on top of Apple's
>   In-App Purchase. It does not process payments; all payments go through
>   Apple.
> - **Expo push notification service** (expo.dev) — forwards our notifications
>   to APNs. It is a relay in front of APNs, so our server never holds APNs
>   credentials.
> - **Apple Maps (MapKit)** — all maps in the app. No third-party map provider
>   or tile service is used.
>
> The app uses **no AI or machine-learning service**, no advertising SDK, and
> no analytics or tracking SDK. It collects no data for advertising purposes.

### Madde 5 — Bölgesel farklar

> The app behaves identically in every region. There is no geofencing, no
> region-locked content, and no feature that is enabled or disabled by country.
>
> The only regional variation is presentational: the interface is offered in
> Turkish and English and follows the device language, distances can be shown
> in metric or imperial units from the app's settings, and subscription prices
> are the local equivalents Apple sets from our price tier.
>
> Our initial marketing focus is Türkiye, which is why the demo content is in
> Turkish, but nothing in the app restricts it to that market.

### Madde 6 — Düzenlemeye tabi alan / üçüncü taraf materyali

> Rider OS does not operate in a regulated industry. It is not a navigation
> service sold to professionals, not a medical or emergency service, not a
> financial product, and it handles no protected third-party material.
>
> **About the SOS feature, to be explicit:** holding the SOS button sends the
> rider's location and a short note to the other riders on the same ride, over
> our own API. **It does not contact emergency services and makes no claim to.**
> The alert that other riders receive includes a "Call 112" button; that button
> opens the system dialler with the number pre-filled, and the user has to
> place the call themselves. We provide no emergency dispatch, no automatic
> crash detection and no guarantee of response.
>
> All map data is Apple's, through MapKit. The two typefaces in the app, Space
> Grotesk and IBM Plex Mono, are licensed under the SIL Open Font License. All
> other artwork, copy and photography is our own. All content inside clubs is
> written by users and is covered by the reporting and blocking mechanisms
> described above.

---

## 5. Yayın öncesi doğrulama listesi

### 5.1 App Store Connect

- [ ] **Abonelik bu sürümle birlikte gönderiliyor mu?** Monetization →
      Subscriptions → Rider Pro'nun durumu "Ready to Submit" olmalı **ve**
      sürüm sayfasında In-App Purchases bölümünde işaretli olmalı. Bu
      yapılmazsa 3.1.1'den ayrı bir ret gelir.
- [ ] Abonelik için inceleme ekran görüntüsü ve açıklaması dolu mu?
- [ ] Sandbox tester hesabı açıldı mı? (Users and Access → Sandbox Testers)
- [ ] Ekran görüntüleri yüklendi mi? `store-screenshots/framed-6.5/`, 1284×2778.
      2.3.3 açısından sorun yok: yedisi de uygulamanın gerçek kullanımını
      gösteriyor, hiçbiri açılış ekranı ya da giriş sayfası değil.
- [ ] App Privacy bölümü yayınlandı mı?
- [ ] Support URL, Privacy Policy ve Terms of Use bağlantıları canlı mı?
      İnceleme ekibi tıklıyor; 404 tek başına ret sebebi.

### 5.2 Fiziksel cihaz testi — simülatörde hiç görmediğimiz şeyler

Build 7'yi TestFlight'tan gerçek bir iPhone'a kurup şunları tek tek dene.
Bunların hiçbiri simülatörde gerçek davranışını göstermedi:

- [ ] Sesli kanal: iki gerçek cihaz arasında karşılıklı konuşma
- [ ] Bluetooth kask kulaklığıyla ses yönlendirmesi
- [ ] Ekran kilitliyken arka plan konumu — harita akmaya devam ediyor mu
- [ ] Live Activity: kilit ekranı ve Dynamic Island'da süre/mesafe akıyor mu
- [ ] Push bildirimleri APNs üzerinden gerçekten geliyor mu
- [ ] "Her zaman" konum izni diyaloğu ve sonrasında izin düşürülürse davranış
- [ ] Uzun sürüşte pil davranışı ve telefon ısınması
- [ ] Zayıf şebekede (şehir dışı) yeniden bağlanma

### 5.3 Sunucu tarafı

- [ ] Supabase Redirect URLs'e `rideros://confirm-email` eklendi mi
- [ ] Demo veri yerinde mi: Boğaz Riders (WHRDTX), NVTWWU, 7PNWUD kodları
      hâlâ çözülüyor mu
- [ ] İnceleme hesabının planı hâlâ `pro` mu
- [ ] Kulüp sahibinin (senin hesabının) planı `pro` — düşerse kulüp duraklar
      ve inceleyen kulübe giremez
- [ ] API ve LiveKit ayakta

---

## 6. Sıra

1. Supabase redirect URL'ini ekle.
2. Abonelik durumunu ASC'de doğrula (5.1'in ilk iki maddesi). Eksikse önce onu tamamla.
3. Sandbox tester aç, cihaza gir.
4. Build 7'yi al, TestFlight'a gönder, gerçek cihaza kur.
5. 5.2'deki cihaz testini yap. Çıkan hataları düzelt — çıkarsa build 8.
6. Demo script'lerini taze token'larla ayağa kaldır (konum + ses).
7. Ekran kaydını çek (§3.2 listesi, sırayla, tek parça).
8. Notes alanını §4'teki metinle güncelle.
9. ASC'den cevabı yaz, kaydı ekle, yeniden incelemeye gönder.

---

## 7. Hatırlatma

Bu ret, uygulamanın reddi değil; hesabın tanınmaması. Cevap dürüst, eksiksiz ve
somut olduğu sürece bu aşama bir kez geçiliyor ve sonraki gönderimlerde
tekrarlanmıyor — Apple'ın "add this information to the Notes field ... for
reference on future submissions" demesinin sebebi bu.

Asıl risk ikinci turda: uygulama ilk kez gerçek bir cihazda, gerçek bir
inceleyenin elinde çalışacak. §5.2'deki listeyi atlamak, "bilgi eksik"
reddini "çöküyor" reddine çevirmenin en kısa yolu.
