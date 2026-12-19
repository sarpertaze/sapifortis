# Sapifortis · Elle eşitleme doğrulaması

Sapifortis Browser Full 1.2.3 · Windows x64 · 19 Aralık 2026

Güncel kullanıcı kararı ilk uygulama istemindeki otomatik bulut mimarisinin yerine geçti. Yalnız kullanıcı eylemiyle yerel klasör okunur. Önizleme ve onaydan sonra kayıtlar yazılır. Bulut sağlayıcı API'si, uygulama kaydı, ağ oturumu, görev zamanlayıcısı ve arka plan eşitlemesi yoktur. Masaüstü depolama istemcisi kendisine ait işlemleri bağımsız yürütür.

## Çalıştırma

Ana ürün paketi `Sapifortis-Full-Setup-1.2.3-x64.exe` olarak hazırlandı. Kurulum kullanıcıya bırakıldı. [Kullanım rehberi](SAPIFORTIS-SYNC-SETUP.tr.md) ve [veri biçimi](SAPIFORTIS-SYNC-PROTOCOL.en.md) yerel dosyalardır. Kurulumdan sonra **Sapifortis Browser → Ayarlar → Profiller → Cihazlar ve eşitleme** yolunu kullan.

## Kanıt ve sınırlar

| Kontrol | Sonuç |
|---|---|
| Ana Windows paketi | 37 dosya özeti, x64 çalıştırılabilir dosya, Electron güvenlik ayarları, ürün kimliği ve ASAR içeriği doğrulandı. NSIS içindeki 157 dosyanın tümü test edilen derlemeyle SHA-256 düzeyinde eşleşti. Kurulum ve mevcut profilin yükseltilmesi denenmedi. |
| TypeScript ve Windows uygulama derlemesi | `npm run typecheck` ve `npm run build` geçti. Vite büyük paket uyarısı verdi. |
| Electron 45.7.0, Chromium 156.0.8078.129 | `node scripts/smoke-prototype.mjs` ile beş kontrol geçti. Gerçek derlemenin geçici profilinde eşitleme kapalıydı. Yabancı profil isteği reddedildi. |
| Hedefli birim ve gerileme kontrolleri | 42/42 geçti. Derlenen testler sync-engine, sync-provider, library, password-csv, daily-use, logic, browser-search ve bundled. |
| Windows kimlik bilgileri | `tests/services/credentials.electron.ts` paketlenip yerel Electron'da çalıştırıldı. CSV, korumalı saklama, doldurma, iptal ve profil ayrımı geçti. Sistem onay yanıtları testte taklit edildi. |
| İki sentetik Windows profili | `node tests/services/manual-sync.electron.cjs` ile SQLite, gerçek Windows safeStorage, seçili klasör, altı kategori, yeniden başlatma, çakışma, eski önizleme ve bağlantı kesme geçti. Yerel klasör seçicisi ve onaylar taklit edildi. İlk testte eksik kasa işareti yanlış sınıflandırıldı, düzeltmeden sonra üç seçenek de geçti. |
| Windows arayüzü | `node tests/renderer/cloud-sync.electron.cjs` ile üç dil, iki genişlik ve 23 yapay IPC işlemi geçti. `node tests/renderer/cloud-sync-peers.electron.cjs` dört kategoride ayrı profil deposu testini geçti. |
| Web dosyaları | Google Drive Web ve OneDrive Web seçenekleri için iki yerel profilde altı kategori, ayrı dosyaya indirme benzetimi, yanlış anahtar, bozuk veri, önizleme sonrası değişiklik ve ikinci cihazdan geri alma kontrol edildi. |
| Windows onayı | Parola kutusunun hemen onay istemesi, onayın reddi, doğrulama hizmetinin kullanılamaması ve tek kullanımlık onayın tekrarı benzetimle sınandı. Pencere açmadan çalıştırılan yerel Rust testi hesap doğrulama yolunu seçti. |
| Android modülü | Android SDK 36, JBR 21, Java 17, D8 minimum API 29. 148 kriptografi doğrulaması, 86 birleştirme senaryosu ve yapay belge sağlayıcısı testi geçti. İlk tümleşik testte deneme sınıfının iki Java metot imzası çakıştı. Profil okuma metodu ayrıldı ve yeniden çalıştırma geçti. |
| Windows → Java → Windows | Aynı şifreli klasörde beş kategori, Android Java tarafında iki düzenleme, geri aktarım ve değişiklik yokken yeniden yazmama üç depolama etiketinde geçti. Android gerçek profil bağlantısı açık. |

| Seçenek | Yerel dosya testi | Gerçek sağlayıcı veya donanım | İki fiziksel cihaz |
|---|---|---|---|
| Google Drive | Geçti | Doğrulanmadı | Doğrulanmadı |
| OneDrive | Geçti | Doğrulanmadı | Doğrulanmadı |
| USB veya yerel | Geçti | Çıkarılabilir USB doğrulanmadı | Doğrulanmadı |
| Google Drive Web | Geçti | Gerçek yükleme doğrulanmadı | Doğrulanmadı |
| OneDrive Web | Geçti | Gerçek yükleme doğrulanmadı | Doğrulanmadı |

Bulut oturum açma ve API belirteci yenileme testleri güncel mimaride uygulanmaz. Android'de ayrı APK, cihazda görüntüleme, biyometrik istem, OTG, gerçek bulut hesabı, fiziksel ikinci bilgisayar ve üretim kurulumu bu testlerin dışında kaldı. Windows'ta gerçek Windows kimlik doğrulama ekranı kullanılmadı. Yerel okuma listesi deposu doğrulanmadığı için bu kategori açılmadı.

## Derleme kimliği

- Windows `dist/main.cjs` SHA-256 `36E6B88F5F57AF7818DE32341EF3A7CDACBEF3E6931D27AA4D2EA33E3041A6BC`
- Android `sync.jar` SHA-256 `0151D2F609F8B787E4A31B8A2182D2915706D2F3932A41AC4D6878A003117735`
- Android `classes.dex` SHA-256 `506596C75ED03CDD53D230C44FC983AB6CE2D112FFE5A68B3382B37A9BF6368C`

## Geri dönüş

Beklenmedik sayıda silme görülürse önizlemeyi iptal et. Eşitlemeyi durdurmak için ilgili profilde bağlantıyı kes. Bağlantıyı kesmek önceki birleşmeleri geri almaz. Klasör ve kurtarma dosyası korunur. Ana profilinde gerçek verilerle çalışmadan önce bağımsız yedek oluştur.
