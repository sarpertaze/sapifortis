# Sapifortis 1.2.3 · Tek dosyayla profil yedeği

Windows x64 sürümünde arşiv işlemleri standart klasörüne kurulmuş 64 bit 7-Zip gerektirir. Dosya adı önceki 1.2.3 paketleriyle aynıdır. Kurulumdan önce bu paketin SHA-256 değerini kontrol et. Kurulum dosyası dijital imzasızdır.

## İlk kullanım

Profil menüsünü aç ve hedefi seç.

- **Google Drive klasörünü bul** masaüstü uygulamasının bağlı klasörünü arar. Birden çok hesap varsa veya klasör bulunamazsa doğru Drive klasörünü seç. Ekranda gösterilen yolu kontrol et. **Yeni profil dosyası oluştur** ile onayladığında `Sapifortis Yedekleri\Sapifortis-Profil.7z` oluşturulur. Aynı dosya varsa **Mevcut dosyayı bağla** ile bağlanır.
- **Yeni profil dosyası oluştur** yerel disk veya USB için bir konum ve ad seçmeni sağlar. Var olan bir dosyanın üzerine yazmaz.
- **Mevcut dosyayı bağla** önceki sürümde oluşturduğun tek dosyalı Sapifortis yedeğini de kabul eder. Bağlamak, dosyayı ya da profili değiştirmez. Eski ikili arşivler için **Geri yükle** seçeneğini kullan.

Yeni dosya için 8–38 karakterlik parolanı iki kez gir. Noktalama kullanabilirsin. Emoji kabul edilmez. İstersen parolayı bu bilgisayarda hatırlat. Yeni arşivler için ayrı bir kurtarma anahtarı gerekmez. Parolanın güvenli bir kopyasını arşivden ayrı sakla.

## Günlük kullanım

**Dosyayı güncelle** bu bilgisayardaki seçili verileri aynı dosyaya yazar. Seçmediğin kategoriler arşivde kalır. Hatırlanan parola, yedekleme sırasında parola girişini atlamanı sağlar. Kayıtlı parolalar ve form bilgileri için Windows doğrulaması, PDF için dosya seçimi gerekebilir.

**Şimdi eşitle** bağlı dosyayı ve bilgisayardaki verileri karşılaştırır. Önizlemeyi kontrol et, varsa çakışmalarda hangi kopyanın kalacağını seç ve onayla. Sonuç aynı dosyaya yazılır. Başka bir bilgisayar dosyayı değiştirdiyse doğrudan güncelleme durur. Önce eşitle. Aynı anda iki bilgisayardan düzenleme yapma.

**Geri yükle** arşivden seçilen verileri bilgisayara getirir. İkinci bir bilgisayarda önce dosyayı bağla, ardından geri yükle. Doğrudan güncelleme yaparsan o bilgisayarın verileri arşive yazılır.

**Yedek ayarları → Parolayı değiştir** için mevcut parolayı ve yeni parolayı gir. Önceki kopyalar eski parolayla açılır.

Sapifortis otomatik eşitleme yapmaz. İsteğe bağlı otomatik kayıtlar yalnızca bu bilgisayarda kalır. Drive klasöründeki dosyayı Google Drive masaüstü uygulaması kendi ayarlarına göre buluta aktarır. Başka bilgisayara geçmeden önce aktarımın tamamlandığını Drive’dan kontrol et. Sapifortis bulut hesabı, API anahtarı veya OAuth kaydı istemez.

Kurulum dosyasının SHA-256 değeri

`8af877502fb877d92ff0c8d3e3bc582c6c7cf9b21936252a44b7fa8ddde61f6d`

## Önceki eşitleme dosyalarını kullanma

1. Açık çalışmalarını kaydet ve Sapifortis Browser'ı kapat. Önemli verilerinin bağımsız bir yedeğini al.
2. Ana kurulum paketini çalıştır. Mevcut kurulum dizinini koru. Tüm kullanıcılar için kurulum Windows yönetici onayı gerektirir.
3. **Başlat → Sapifortis Browser** yoluyla tarayıcıyı aç. Ana sürüm `%LOCALAPPDATA%\Sapifortis Browser` profilini kullanır. Önceki Sync Pilot profilinden otomatik veri aktarımı yapılmaz.
4. İkinci Windows bilgisayarında aynı ana paketi kullan.

Sapifortis'te **Ayarlar → Profiller → Cihazlar ve eşitleme** bölümünü aç. Google Cloud projesi, Microsoft Entra kaydı, API anahtarı, ücretli eşitleme aboneliği ya da sunucu kiralama gerekmez. Depolama hesabının kendi kotası geçerlidir.

## Yerel profil dosyası

Bağlı bir profil için seçilen kategoriler varsayılan olarak beş dakikada bir ve çıkışta kontrol edilir. Değişiklik varsa şifreli bir yerel sürüm kaydedilir. **Otomatik yerel kayıt** aralığını 1, 5, 15 veya 30 dakika olarak ayarlayabilir ya da kapatabilirsin. **Klasörü aç** ile dosyaya ulaşabilirsin. Son 10 sürümden tek bir kategoriyi önizleyip geri yükleyebilirsin. Sekmeler liste olarak gösterilir. Parolalar için Windows ile onaylanan son kopya kullanılır. Yerel kayıt buluta dosya göndermez.

**Site yakınlaştırması** seçeneğini iki bilgisayarda da güncel sürümle etkinleştir. Eski ayarlar ilgili siteyi veya yerel HTML dosyasını yeniden açtığında aktarılabilir hâle gelir. Yerel dosyalarda yolun aynı olması gerekir. **Değişiklikleri incele** ile önizlemeyi aç, ardından **Eşitlemeyi onayla** seçeneğini kullan.

## Google Drive Web ve OneDrive Web

1. İlk bilgisayarda **Google Drive Web** veya **OneDrive Web** seç. **Yeni kasa oluştur** (Skapa nytt valv) düğmesine bas. İlk denemede yalnızca örnek bir yer imi kullan.
2. **Parolalar** (Lösenord) kutusunu işaretlediğinde Windows doğrulaması başlar. İptal edilirse kutu boş kalır. Bilgilerini yalnız Windows sistem penceresine gir. Onay, aynı penceredeki bir sonraki bağlantı veya kategori seçimi için en fazla 60 saniye geçerlidir.
3. **Dosya seç ve önizle** (Välj fil och förhandsgranska) ile bilgisayarında yeni bir `.sapisync` dosyası için yer belirle. Beklenmedik silme yoksa **Eşitlemeyi onayla** (Bekräfta synkronisering) düğmesine bas. Windows kurtarma anahtarını kaydetmek için ayrıca onay ister. `.sapikey` dosyasını bulutla eşitlenmeyen, korumalı bir yerel klasöre kaydet.
4. **OneDrive’ı aç** (Öppna OneDrive) veya **Google Drive’ı aç** (Öppna Google Drive) ile web sitesine git. [OneDrive yükleme](https://support.microsoft.com/tr-tr/onedrive/upload-photos-and-files-to-onedrive) veya [Google Drive yükleme](https://support.google.com/drive/answer/2424368?hl=tr) adımlarını kullanarak yalnız **`.sapisync`** dosyasını yükle. **`.sapikey` dosyasını hiçbir zaman yükleme.**
5. İkinci bilgisayarda aynı Web seçeneğini seç. **Mevcut kasayı aç → Dosya seç ve önizle** ile .sapisync dosyasını aç. Aynı yerel klasörde tek bir .sapikey varsa Sapifortis eşleşmeyi denetler. Anahtar bulunamazsa, eşleşmezse veya birden fazla anahtar varsa doğru dosyayı seç. Önizlemeyi kontrol edip onayla.
6. Onay yerel kopyayı günceller. Güncel dosyayı tekrar web sitesine yükle. İlk bilgisayarda bu son sürümü indir ve **Son indirilen dosyayı önizle** (Förhandsgranska senaste hämtningen) seçeneğini kullan. Başka bilgisayarda değişiklik yapılmadıysa **Yerel dosyayı güncelle** (Uppdatera lokal fil) ile devam edebilirsin.

Tek seferde bir cihazda çalış. Önceki kategoriler dosyada kalabilir. Bir kategoriyi kaldırmak eski kopyalardan verileri silmez. Web dosyası sınırı 64 MiB. Klasör kasası ve Web dosyası farklı biçimlerdir. Bağlı bir profilde yöntemi değiştirmeden önce güncel bir yedek al. Bağlantıyı kesmek eski bir kasayı yeni biçime dönüştürmez.

## Masaüstü uygulaması, USB veya yerel klasör

**Eşitleme kararını sen verirsin.** Sapifortis yalnızca seçtiğin Windows klasöründeki şifreli dosyalarla çalışır. Açılışta veya bir kayıt değiştiğinde kendiliğinden eşitleme başlatmaz. Google Drive ve OneDrive masaüstü uygulamaları ise klasördeki dosyaları kendi ayarlarına göre arka planda taşıyabilir. Hiçbir dosyanın buluta gitmesini istemiyorsan USB veya bulut uygulamalarının izlemediği bir yerel klasör kullan.

| Seçim | İlk hazırlık | Diğer bilgisayara taşıyan |
|---|---|---|
| Google Drive | Drive'ım içinde çevrimdışı erişilebilen bir alt klasör | Masaüstü için Drive |
| Microsoft OneDrive | OneDrive içinde cihazda saklanan bir alt klasör | OneDrive masaüstü uygulaması |
| USB veya yerel klasör | Çıkarılabilir bellekte veya yerel diskte ayrı bir alt klasör | Sen |

Bulutla eşitlenen klasörlerde yalnızca şifreli kasa dosyalarını tut. Kurtarma anahtarını erişimi korunan çevrimdışı bir konumda sakla. Yerel klasörde iki dosyanın bir arada olmasına izin verilir. İkisini de ele geçiren biri verileri okuyabileceğinden taşınabilir ortamlarda anahtarı ayrı tut.

## 1. Depolama hazırlığı

Yalnızca kullanacağın yöntemin adımlarını uygula. İki bilgisayarda da aynı depolama türünü ve aynı kasayı seç. Sapifortis seçtiğin konumun hangi hesaba ait olduğunu doğrulayamaz. Klasörün doğru hesapta olduğunu Dosya Gezgini'nden kontrol et.

### Google Drive

1. İki bilgisayarda da [Masaüstü için Drive](https://www.google.com/drive/download/) uygulamasını kullan ve aynı Google hesabına giriş yap.
2. Dosya Gezgini'nde **Google Drive → Drive'ım** konumunu aç. İlk bilgisayarda örneğin `Sapifortis-Kasa` adında boş ve paylaşılmayan bir alt klasör oluştur. İkinci bilgisayarda aynı klasörün gelmesini bekle.
3. İki bilgisayarda da klasörün tamamını çevrimdışı kullanıma aç. Dosya akışı kullanıyorsan klasöre sağ tıklayıp çevrimdışı erişimi seç. Google'ın [akış ve yansıtma rehberine](https://support.google.com/drive/answer/13401938?hl=tr) göre yansıtma tüm Drive'ım içeriğinin yerel kopyasını tutabilir. Büyük bir Drive arşivin varsa yalnızca bu iş için genel yansıtma ayarını değiştirmeden önce disk alanını kontrol et.
4. Sanal sürücü güvenli yerel dosya işlemlerini desteklemiyorsa, mevcut bir yansıtılmış klasör veya USB kullan. Diğer bilgisayara geçmeden önce Drive uygulamasında aktarımların bitmesini bekle.

### Microsoft OneDrive

1. Her iki bilgisayarda Windows'taki OneDrive uygulamasını aç. Aynı OneDrive hesabının Dosya Gezgini'nde göründüğünü kontrol et.
2. İlk bilgisayarda OneDrive içinde boş, paylaşılmayan bir `Sapifortis-Kasa` alt klasörü oluştur. İkinci bilgisayarda aynı klasörün görünmesini bekle.
3. Her iki bilgisayarda klasöre sağ tıkla ve **Daima bu cihazda tut** veya **Her zaman bu cihazda tut** seçeneğini kullan. [Microsoft'un simge rehberinde](https://support.microsoft.com/tr-tr/onedrive/what-do-the-onedrive-icons-mean) beyaz onay işaretli dolu yeşil daire dosyanın cihazda tutulduğunu gösterir.
4. Klasörün ve içindeki dosyaların iki tarafta da güncel ve yerel olarak erişilebilir olmasını bekle. Bekleyen aktarım veya hata varken yeni birleştirme başlatma.

### USB veya yerel klasör

1. Örneğin `E:\Sapifortis-Kasa` gibi boş bir alt klasör oluştur. Sürücünün kökünü, ağ paylaşımını, klasör kısayolunu veya başka bir klasöre yönlendiren bağlantıyı seçme.
2. Bir USB bellek kullanıyorsan işlem tamamlandıktan sonra Windows üzerinden güvenle çıkar ve diğer bilgisayara tak. Sürücü harfi değişebilir.
3. İki ayrı yerel klasör kullanıyorsan **tüm kasa klasörünü** her aktarımda diğer cihaza elle taşı. Eski kopyayla son sürümün üzerine yazma. İki taraf da değiştiyse öncelikle ayrı kopyaları koru. Tek bir USB klasörü kullanmak birbirinden kopuk iki klasörü elle birleştirme riskini azaltır.

Bulut seçenekleri mevcut depolama kotanı ve internet bağlantını kullanır. USB ve yerel klasörle internet veya bulut hesabı gerekmez.

## 2. İlk Windows bilgisayarı

1. İlk deneme için kişisel veri içermeyen normal bir test profili aç. Benzersiz bir yer imi ekle.
2. **Ayarlar → Profiller → Cihazlar ve eşitleme** altında depolama türünü, ardından **Yeni kasa oluştur** seçeneğini seç.
3. Önce **Yer imleri ve klasörler** kategorisini işaretle. Geçmiş, parolalar ve form bilgileri bağımsız seçimlerdir. Parolaları etkinleştirdiğinde Windows kimlik doğrulamasını yalnızca sistem penceresinde yap.
4. **Klasör seç ve önizle** düğmesiyle hazırladığın boş alt klasörü göster.
5. **Birleştirme önizlemesi** ekranındaki yerel, gelen, silinecek ve çakışan kayıt sayılarını kontrol et. Beklenmeyen bir silme varsa iptal et. Doğruysa **Eşitlemeyi onayla** seç. Windows kimlik doğrulamasından sonra `.sapikey` kurtarma dosyasını kasa dışındaki güvenli bir konuma yeni bir dosya olarak kaydet.
6. **Son yerel eşitleme** bilgisini kontrol et. Bu bilgi yalnızca Sapifortis'in yerel işlemini gösterir. Bulut kullanıyorsan ayrıca masaüstü uygulamasının yüklemeyi tamamladığını kontrol et. USB kullanıyorsan güvenle çıkar.

## 3. İkinci Windows bilgisayarı

1. Boş bir normal test profilinde aynı menüye git ve ilk cihazdaki depolama türünü seç. **Mevcut kasayı aç** seçeneğini kullan. Yeni kasa oluşturma.
2. Aynı kategorileri işaretle. **Klasör seç ve önizle** ile diğer cihazdan gelen klasörü seç ve ilk bilgisayara ait `.sapikey` dosyasını göster.
3. Önizlemedeki kayıt sayılarını kontrol et. **Eşitlemeyi onayla** seç. İlk bilgisayar kapalıyken deneme yer iminin geldiğini doğrula.
4. Yer imini farklı bir klasöre taşı. İkinci bilgisayarda **Şimdi eşitle → Eşitlemeyi onayla** adımlarını uygula. Önce dosyaların ilk bilgisayara ulaşmasını bekle. Sonra ilk bilgisayarda aynı iki adımı uygula ve değişikliği kontrol et.
5. Gerekli diğer kategorileri her iki cihazda ayrı ayrı seç. Seçim değiştiğinde **Değişiklikleri incele** ile önizlemeyi aç. İlk denemelerde yalnızca yapay kayıtlar kullan.

## 4. Sonraki aktarımlar

**Kaynak bilgisayarda Şimdi eşitle → önizlemeyi kontrol et → Eşitlemeyi onayla → dosyaların taşınmasını bekle → hedef bilgisayarda aynı işlemi yap.** İki tarafta aynı anda işlem başlatma. Klasörün güncellenmesi tek başına tarayıcı profiline veri eklemez.

| Durum | Ne yapmalısın? |
|---|---|
| Beklenmeyen silme veya çakışma | Onaylama. Profil ve klasörü kontrol et. **Yerel sürümleri koru** ve **Klasördeki sürümleri koru** seçimleri ilgili kategorideki tüm çakışmaları etkileyebilir. |
| Eksik dosya, eşitleme kopyası veya dosya değişikliği | Masaüstü uygulamasının bitmesini bekle. Aynı kasanın tüm dosyalarının geldiğini kontrol et. Çakışmalı kopyaları silmeden koru. Yeni önizleme başlat. |
| Anahtar hatası | Doğru kasa, depolama türü ve `.sapikey` dosyasını kontrol et. Anahtarı kaybettiysen bağlı güvenilir bilgisayarda **Kurtarma dosyasını kaydet** seçeneğini kullan. Tüm güvenilir cihazlar ve anahtar kaybolursa kasaya erişilemez. |
| Klasöre erişilemiyor | USB sürücüsünü, yerel kullanılabilirliği ve boş alanı kontrol et. Gerçek bir alt klasör seç. Büyük bir kasa için bu sürümde şifreli dosya başına 16 MiB ve klasörde 256 kasa dosyası sınırı vardır. |
| Konum değişti | **Bağlantıyı kes** ile yerel bağlantıyı kaldır. Tarayıcı verileri ve klasördeki mevcut dosyalar korunur. Aynı depolama türünü ve **Mevcut kasayı aç** seçeneğini kullanarak güncel klasörü yeniden göster. |

Bu kılavuz Windows'taki dosya ve klasör aktarımını tarif eder. Buluta teslim durumu ve iki fiziksel bilgisayardaki gerçek sonuç ayrıca doğrulanmalıdır.
