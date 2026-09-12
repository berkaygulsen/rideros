# Rider OS — TestFlight yol haritası

Durum: **iOS internal TestFlight hedefleniyor.** External (Beta App Review) için
ride ekranları ve hesap silme şart; detay aşağıda.

Apple Developer hesabı ✔ · Xcode 26.3 ✔ · Sunucu (sslip.io + TLS) ✔

---

## 0. Marka (şu an burada)

- [ ] Logo tasarımı — Qwen Image ile birkaç yön üretilecek, biri seçilecek
- [ ] Seçilen logodan iOS app icon (1024×1024, şeffaflık yok, köşe yuvarlama yok)
- [ ] Android adaptive icon (foreground / background / monochrome)
- [ ] Splash görseli ve `app.json` renkleriyle uyum (`#0B0D10`, accent `#FF6A00`)
- [ ] Favicon (web export)

## 1. Derleme altyapısı

- [ ] `eas.json` (development / preview / production profilleri, `autoIncrement`)
- [ ] App Store Connect'te uygulama kaydı, bundle ID `com.rideros.app`
- [ ] `eas build --platform ios --profile production` → TestFlight yüklemesi

## 2. iOS config düzeltmeleri (tespit edildi, bekliyor)

- [ ] `NSCameraUsageDescription` — kamera kullanılmıyor, kaldır (QR gelince gerçek metinle geri gelir)
- [ ] `NSFaceIDUsageDescription` — `expo-secure-store` ekliyor, biyometri kullanmıyoruz
- [ ] `ITSAppUsesNonExemptEncryption: false` — her yüklemedeki export compliance sorusunu kaldırır
- [ ] `PrivacyInfo.xcprivacy` / `ios.privacyManifests` — AsyncStorage `UserDefaults` gerekçesi (CA92.1)
- [ ] `buildNumber` yönetimi (EAS autoIncrement)

## 3. Sunucu

- [x] VPS kurulumu: nginx + TLS, LiveKit (+TURN), Redis, systemd
- [ ] `DATABASE_URL` girilmesi (`ssh root@45.141.150.60 -t rider-os-set-db`)
- [ ] `/healthz` ve `/readyz` doğrulaması, ilk migration
- [ ] Basit izleme / yeniden başlatma alarmı
- [ ] Gerçek domain (sslip.io beta için yeterli, App Store öncesi değişmeli)

## 4. Internal TestFlight sonrası saha testi

- [ ] POC 2–3: Cardo / Sena üzerinden ses
- [ ] POC 4: ekran kilitliyken ses (Android FGS ve iOS background audio)
- [ ] POC 5–6: 10 ve 20 kişi
- [ ] POC 7: ~2 saatlik gerçek sürüş

## 5. External TestFlight (Beta App Review) öncesi zorunlular

- [ ] Ride ekranları: oluştur, katıl, davet/QR, lobby, aktif ride (ana ekrandaki "Yakında" butonları kalkmalı)
- [ ] Hesap silme akışı + `DELETE /v1/users/me` (Supabase auth kullanıcısı dahil) — App Store kuralı 5.1.1(v)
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
