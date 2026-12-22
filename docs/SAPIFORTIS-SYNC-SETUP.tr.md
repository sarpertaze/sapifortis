# Sapifortis 1.2.4 Windows · Profil dosyası

Sağ üstte profil simgesini aç. **Profil dosyası** bölümünde beş düğme var. Sapifortis yalnızca sen başlattığında yedek alır veya geri yükler.

| İşlem | Ne yapar? |
| --- | --- |
| **Profil dosyası oluştur** | İlk kez `Sapifortis-Profil.7z` oluşturur. 8–38 karakterlik parolanı iki kez gir. Noktalama kullanabilirsin. Emoji kabul edilmez. |
| **Profili güncelle** | Açık tarayıcıdaki güncel verileri aynı yerel dosyaya kaydeder. Drive’daki kopya bu adımda değişmez. |
| **Yerel profili sil** | Onayından sonra yalnızca bu profilin yerel `.7z` dosyasını siler. Tarayıcı verilerin ve Drive kopyan kalır. |
| **Drive’a yükle** | En son kaydettiğin dosyayı Google Drive masaüstü klasörüne kopyalar. Yeni değişiklikler için önce **Profili güncelle** düğmesine bas. |
| **Drive’dan geri yükle** | Yedeği bulur. Gerekiyorsa parolayı ister. Onayınla arşivdeki veriler bu bilgisayardaki karşılıklarının yerini alır ve yerel yedek oluşturulur. |

## İlk kullanım

Windows’ta standart konumda 64 bit 7-Zip kurulu olmalı. **Yedekleme için bu bilgisayarda hatırla** seçeneği parolayı sonraki işlemler için Windows korumasıyla saklar. Başka bir bilgisayarda geri yüklemek için arşiv parolan gerekir. Parolayı ayrı ve güvenli bir yerde sakla.

Yer imleri, geçmiş, ayarlar, sekmeler, notlar ve eklenti listesi yedeklenir. Eklentiler otomatik kurulmaz. Kayıtlı parolalar ve form bilgilerini oluşturma sırasında ayrı ayrı ekleyebilirsin. Bunlar için Windows doğrulaması istenir. Sayfa, site, sekme ve arayüz yakınlaştırması bu bilgisayarda kalır. Önceki uyumlu arşivlerden gelen yakınlaştırma değerleri yok sayılır.

## Google Drive web sitesine elle yükleme

1. İlk kez yedek alıyorsan **Profil dosyası oluştur** düğmesine bas. Son değişiklikleri eklemek için sonraki seferlerde **Profili güncelle** düğmesini kullan.
2. **Drive’a yükle** yanındaki **Web ↗** seçeneğine bas. Sapifortis Google Drive’ı yeni sekmede açar ve Windows Gezgini’nde `Sapifortis-Profil.7z` dosyasını seçer.
3. Drive’da kullanacağın hesabı ve hedef klasörü kontrol et. Seçili dosyayı bu klasöre sürükle. Yüklemenin tamamlandığını Drive’da kontrol et.

Web seçeneği için Google Drive masaüstü uygulaması gerekmez. Sapifortis dosyayı kendiliğinden göndermez. Daha sonra **Drive’dan geri yükle** düğmesiyle bulmak için dosya adını koru ve Drive’daki `Sapifortis Yedekleri` klasörünü kullan. Bu düğme masaüstü klasöründen okur.

## Google Drive masaüstü klasörü

Sapifortis, Google Drive masaüstü klasöründe `Sapifortis Yedekleri\Sapifortis-Profil.7z` yolunu kullanır. Klasörü bulamazsa Google Drive masaüstü uygulamasını açıp işlemi tekrarla veya **Klasör seç** ile kendi Drive klasörünü göster. Birden fazla bilgisayar veya profil aynı hedefi kullanıyorsa üzerine yazma onayında yolu kontrol et.

Klasöre kopyalandıktan sonra buluta aktarımı Google Drive masaüstü uygulaması yapar. Diğer bilgisayarda geri yüklemeden önce bu aktarımın tamamlandığını kontrol et. Sapifortis’te otomatik eşitleme veya ayrı bir Google hesabı bağlantısı yoktur.
