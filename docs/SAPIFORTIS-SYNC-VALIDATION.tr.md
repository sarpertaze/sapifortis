# Sapifortis 1.2.4 profil yedeği denetimi

Bu sürümde [tek dosyalı yedekleme](SAPIFORTIS-SYNC-SETUP.tr.md) kullanılır. Yalnızca geçici test profilleriyle çalış.

1. Windows x64 üzerinde bağımlılıkları ve 7-Zip'i kur. [Derleme adımlarını](BUILD-WINDOWS.md) uygula.
2. `node tests/services/profile-archive.electron.cjs` ile parola sınırlarını, bozuk arşiv reddini, iki geçici profil arasında aktarmayı ve silme onayını kontrol et. Windows testleri sanal Drive klasörünün sıfır bağlantı bildirmesini de sınar.
3. `node tests/browser/packaged-functions.mjs --exe="<paket>\win-unpacked\Sapifortis.exe"` komutuyla paketlenmiş tarayıcıda profil menüsünü ve Web düğmesinin kullanılabilirliğini denetle.
4. Gerçek Drive denemesi için ayrı izin al. Yalnızca yapay verili bir dosya kullan. Masaüstü klasöründe okuma ve yazma ile buluttaki teslimi ayrı doğrula.

Yakınlaştırma ayarları aktarılmamalı. Yerel yedeğin silinmesi tarayıcı profilini ve Drive kopyasını etkilememeli.
