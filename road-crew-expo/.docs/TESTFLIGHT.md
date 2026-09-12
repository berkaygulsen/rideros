# Rider OS — TestFlight yol haritası

Durum: **iOS internal TestFlight hedefleniyor.** External (Beta App Review) için
ride ekranları ve hesap silme şart; detay aşağıda.

Apple Developer hesabı ✔ · Xcode 26.3 ✔ · Sunucu (sslip.io + TLS) ✔

---

## 0. Marka (şu an burada)

- [x] Logo: kask (3/4 duruş) + yan intercom modülü + sinyal yayları — kaynak SVG'ler `assets/brand/`
- [x] iOS app icon 1024×1024, alfa kanalı yok
- [x] Android adaptive icon (foreground / background / monochrome)
- [x] Splash görseli, tema renkleriyle uyumlu (`#0B0D10`, accent `#FF6A00`)
- [x] Favicon
- [ ] Mağaza görselleri (ekran görüntüleri, tanıtım metni) — build çıkınca

PNG'ler üretilmiş dosyalardır, elle düzenlenmez: logo değişince `npm run brand`.

## 1. Derleme altyapısı

- [x] `eas.json` (development / preview / production profilleri, `autoIncrement`, `appVersionSource: remote`)
- [x] `eas-cli` kurulumu ve giriş
- [x] App Store Connect uygulaması (ASC id `6811444430`) ve App ID `com.rideros.app`
- [x] App Store Connect API anahtarı (Apple ID girişi fastlane tarafında kırık)
- [x] `eas build` + `eas submit` → build Apple'da işleniyor

## 2. iOS config düzeltmeleri (tespit edildi, bekliyor)

- [x] `NSCameraUsageDescription` ve `NSFaceIDUsageDescription` kaldırıldı (`plugins/withIosPlistCleanup.js`) — QR gelince kamera metni gerçek açıklamayla geri eklenecek
- [x] `ITSAppUsesNonExemptEncryption: false`
- [x] `ios.privacyManifests` — UserDefaults, FileTimestamp, SystemBootTime, DiskSpace gerekçeleri
- [x] `buildNumber` EAS tarafından yönetiliyor (`autoIncrement`)
- [x] Android'de kullanılmayan izinler engellendi (kamera, overlay, harici depolama)
- [x] `npm run check:native` — bu kazanımların hepsini CI'da kontrol ediyor

## 3. Sunucu

- [x] VPS kurulumu: nginx + TLS, LiveKit (+TURN), Redis, systemd
- [x] `DATABASE_URL` girildi, migration'lar uygulandı
- [x] `/healthz` ve `/readyz` doğrulandı
- [x] Supabase tablolarında RLS açıldı (anon key ile REST erişimi kapalı)
- [ ] Basit izleme / yeniden başlatma alarmı
- [ ] Gerçek domain (sslip.io beta için yeterli, App Store öncesi değişmeli)

## 4. Internal TestFlight sonrası saha testi

- [ ] POC 2–3: Cardo / Sena üzerinden ses
- [ ] POC 4: ekran kilitliyken ses (Android FGS ve iOS background audio)
- [ ] POC 5–6: 10 ve 20 kişi
- [ ] POC 7: ~2 saatlik gerçek sürüş

## 5. External TestFlight (Beta App Review) öncesi zorunlular

- [ ] Ride ekranları: oluştur, katıl, davet/QR, lobby, aktif ride (ana ekrandaki "Yakında" butonları kalkmalı)
- [x] Hesap silme akışı + `DELETE /v1/users/me` (Supabase auth kullanıcısı dahil) — App Store kuralı 5.1.1(v)
- [ ] Gizlilik politikası sayfası (URL zorunlu)
- [ ] App Privacy beyanı: e-posta, kullanıcı adı, ses (gerçek zamanlı, kayıt yok)
- [ ] Apple'a demo hesabı + test ride kodu, arka plan sesi açıklaması
- [ ] "Voice POC" geliştirici ekranını gizle veya ürünleştir

## 6. Sonraki sürümler

- [ ] Sign in with Apple (Google girişi eklenirse zorunlu olur)
- [ ] Avatar yükleme (Supabase Storage)
- [ ] Push bildirimleri (SOS, davet) + `POST /v1/devices`
- [ ] Sentry ve PRD metrikleri (ses bağlantı başarısı, kopma oranı)
- [ ] Play Store internal testing (Android eşdeğeri)
