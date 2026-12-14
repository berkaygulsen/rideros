1. Rider OS — PRD
1. Ürün Özeti

Rider OS, motosiklet grup sürüşleri için geliştirilmiş mobil uygulamadır.

Amaç, grup sürüşünde kullanılan WhatsApp, intercom, harita ve canlı konum gibi farklı araçları tek bir sürüş deneyiminde birleştirmek.

En önemli özellik:

Farklı marka/model intercom kullanan motorcuların Rider OS üzerinden aynı grup ses kanalına bağlanabilmesi.

Uygulama Türkiye'de başlayacak ancak ilk günden global kullanıma uygun geliştirilecek.

2. Çözdüğü Problem

Bugün bir grup sürüşünde genellikle:

WhatsApp → organizasyon
Cardo/Sena → sesli iletişim
Google Maps/Apple Maps → navigasyon
WhatsApp/Maps → canlı konum
Telefon görüşmesi → farklı intercom kullanıcılarıyla iletişim

gibi birden fazla araç kullanılıyor.

Özellikle farklı intercom sistemleri kullanan motorcuların aynı ses kanalında buluşması problem olabiliyor.

Rider OS bunları tek uygulamada toplamayı amaçlıyor.

3. Hedef Kullanıcı
Birincil
Grup halinde motosiklet kullananlar
3–20 kişilik sürüş grupları
Hafta sonu düzenli sürüş yapanlar
Farklı intercom markaları kullanan gruplar
WhatsApp/Instagram üzerinden organize olan motosiklet toplulukları
İkincil
Motosiklet kulüpleri
Grup liderleri
Ride organizatörleri
Motosiklet bayileri
İleride motosiklet markaları
4. MVP

İlk versiyonda ürünün temel amacı:

10–20 motorcunun gerçek bir sürüşte Rider OS üzerinden sorunsuz iletişim kurabilmesi.

MVP özellikleri
Kullanıcı
Kayıt / giriş
Profil
Kullanıcı adı
Profil fotoğrafı
Ride
Ride oluşturma
Ride'a katılma
Invite link
QR ile katılma
Public/private ride
Katılımcı listesi
Ride başlangıç/bitiş zamanı
Voice
Grup sesli iletişim
Mute/unmute
Push-to-talk
Voice activity
Konuşan kişinin gösterilmesi
Bluetooth intercom desteği
Arka planda ses
Telefon kilitliyken ses
Live Map
Katılımcıların canlı konumu
Heading
Hız
Son görülme
Grup lideri
Rider marker'ları
SOS
SOS butonu
Son konum
Ride grubuna SOS bildirimi
Son görülme zamanı
Ride History
Ride süresi
Mesafe
Route
Katılımcılar
Temel istatistikler
5. Voice Architecture

Ses sistemi LiveKit üzerinden çalışacak.

React Native
      ↓
LiveKit
      ↓
SFU
      ↓
Diğer riderlar

Go backend ses trafiğini taşımayacak.

Go'nun görevi:

User
 ↓
Ride'a üye mi?
 ↓
Yetkisi var mı?
 ↓
LiveKit token oluştur

Böylece LiveKit API secret mobil uygulamaya gönderilmeyecek.

6. Background Audio

Rider OS'ın kritik özelliklerinden biri.

Kullanıcı:

Ride'a katıldı
      ↓
Voice başladı
      ↓
Telefon kilitlendi
      ↓
Bluetooth intercom
      ↓
Ses devam ediyor
iOS
LiveKit React Native SDK
AVAudioSession
Background Audio capability
Bluetooth audio route
Android
LiveKit React Native SDK
Foreground Service
Microphone foreground service
Bluetooth audio

Kullanıcı uygulamayı tamamen force-kill ederse aktif ses bağlantısının devam etmesi garanti edilmeyecek.

7. Canlı Konum

GPS verisini sürekli Supabase'e yazmayacağız.

Mimari:

GPS
 ↓
Go
 ↓
Redis
 ↓
Diğer riderlar

Ride bittiğinde gerekli bilgiler Supabase'e kaydedilecek.

Bu sayede gereksiz database write'ları azaltılacak.

8. Teknik Mimari
                  React Native
                       │
          ┌────────────┼────────────┐
          │            │            │
          ▼            ▼            ▼
        Go API       LiveKit      Push
          │            │
       ┌──┴──┐         │
       ▼     ▼         ▼
  Supabase Redis       SFU
React Native
UI
GPS
Bluetooth
LiveKit
Background audio
Push notification
Go
API
Authentication validation
Ride management
Permissions
LiveKit token
SOS
Ride history
Business logic
Supabase

Kalıcı PostgreSQL verisi.

Ana tablolar:

users
rides
ride_members
ride_routes
ride_events
ride_sessions
Redis

Geçici state:

ride:{id}:riders
GPS
Presence
Last seen
Anlık ride state
LiveKit
WebRTC
Audio
SFU
Participant management
9. İlk Server

MVP için:

4 vCPU / 8 GB RAM / 50 GB NVMe / 1 Gbps

tek VPS üzerinde:

Go
LiveKit
Redis

çalıştırılabilir.

Supabase managed kullanılacak.

Başlangıçta Kubernetes veya karmaşık cloud mimarisi kullanılmayacak.

Kullanıcı sayısı büyüdükçe Go ve LiveKit ayrılacak.

10. Monetization

Ana model:

Free
Ride oluşturma
Ride'a katılma
Grup voice
Live map
SOS
Temel ride history

Voice temel özellik olarak ücretsiz kalacak.

Çünkü kullanıcıyı WhatsApp'tan Rider OS'a geçirecek ana özellik bu.

Rider Pro

İlk test fiyatı:

79–99 TL/ay

Potansiyel özellikler:

Gelişmiş route planner
GPX import/export
Offline maps
Gelişmiş ride statistics
Uzun süreli ride history
Gelişmiş SOS
Kişisel sürüş istatistikleri
Club

Motosiklet kulüplerine:

399–799 TL/ay

Özellikler:

Club yönetimi
Üye yönetimi
Scheduled rides
Duyurular
Club route'ları
Group voice
Live tracking
Ride history
B2B

İleride:

Bayiler
Distribütörler
Motosiklet markaları
Etkinlik organizatörleri

için özel çözümler.

Event commission

İleride Rider OS üzerinden ücretli ride/event satışı yapılabilir.

11. Go-To-Market
Phase 1 — İstanbul

İlk hedef:

10–20 gerçek motorcu.

Bunlarla gerçek sürüş yapılacak.

Özellikle:

farklı iPhone/Android cihazları
Cardo
Sena
farklı Bluetooth cihazları
1–2 saatlik sürüşler

test edilecek.

Amaç para kazanmak değil.

Ürünün gerçekten çalıştığını kanıtlamak.

Phase 2 — Türkiye

İstanbul'dan sonra:

Ankara
İzmir
Bursa
Antalya

gibi şehirlerde topluluklar hedeflenecek.

Phase 3 — Global

Ürün:

İngilizce
farklı ülkeler
farklı para birimleri
km/h / mph
farklı timezone'lar

için hazır olacak.

12. Global Positioning

Ürünü:

"Türkiye'de Discord kapalı."

üzerine kurmuyoruz.

Bu sadece Türkiye'deki launch için ekstra bir avantaj.

Global problem:

Farklı intercom sistemleri kullanan motorcuları tek bir grup iletişim ve sürüş platformunda birleştirmek.

Ürün:

Group voice + live rider map + route + ride management + SOS

kombinasyonu olacak.

13. Rakiplerden Farkı
WhatsApp

Genel amaçlı.

Rider OS ise sürüşe özel.

Discord

Genel amaçlı.

Rider OS:

GPS
ride
route
intercom
SOS

üzerine kuruluyor.

Cardo / Sena

Sesli iletişim konusunda güçlüler.

Ama ürünün amacı grup sürüşünün tamamını yönetmek değil.

Rider OS'ın avantajı:

Intercom markasından bağımsız bir grup sürüş katmanı oluşturmak.

14. İlk POC Sırası

Bence bunu PRD'nin en önemli kısmı olarak görmeliyiz.

POC 1

İki telefon:

iPhone → LiveKit → iPhone
POC 2
iPhone
 ↓
Cardo
 ↓
LiveKit
 ↓
başka rider
POC 3

Android + intercom.

POC 4

Telefon kilitliyken ses.

POC 5

10 kişi aynı voice room'da.

POC 6

20 kişi.

POC 7

Gerçek 2 saatlik motosiklet sürüşü:

GPS
+
Bluetooth
+
Voice
+
Background
+
LiveKit

Bunlar başarılı olmadan uygulamanın geri kalanına fazla yatırım yapılmamalı.

15. Başarı Metrikleri

İlk aşamada en önemli metrik:

Kullanıcı bir sonraki sürüşünde tekrar Rider OS kullanmak istiyor mu?

Bunun yanında:

Ride oluşturma
Ride'a katılma
Ride başına rider sayısı
7 günlük retention
30 günlük retention
Haftalık aktif rider
Voice connection success rate
Connection drop rate
Bluetooth compatibility
Battery consumption
Audio latency
Packet loss

takip edilecek.

2. Kısa Ürün Özeti
Rider OS

Rider OS, motosiklet grup sürüşleri için geliştirdiğim bir mobil uygulama.

Şu an grup sürüşlerinde WhatsApp'tan organize oluyoruz, intercomdan konuşuyoruz, Maps'ten rota bakıyoruz ve konum paylaşmak için yine başka bir şey kullanıyoruz. Farklı Cardo/Sena gibi intercomlar kullanıldığında da herkesin aynı ses kanalında olması her zaman mümkün olmuyor.

Rider OS bunları tek yerde toplamayı hedefliyor.

Temel olarak:

🎙️ Farklı intercom kullanan motorcular için grup sesli iletişim
🗺️ Canlı rider haritası
🏍️ Ride oluşturma ve katılma
📍 Route ve grup takibi
🚨 SOS
📊 Ride geçmişi ve istatistikler

En önemli kısmı da telefon kilitliyken veya uygulama arka plandayken sesin Bluetooth intercom üzerinden devam etmesi.

İlk olarak İstanbul'daki gerçek gruplarla test edip 10–20 kişilik sürüşlerde sistemi denemek istiyorum. Çalıştığını gördükten sonra Türkiye'deki diğer gruplara, sonrasında da global pazara açılabilecek şekilde geliştireceğim.