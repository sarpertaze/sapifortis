const labels: Record<string, [string, string]> = {
  "Google Drive Web": ["Google Drive Web", "Google Drive Web"],
  "OneDrive Web": ["OneDrive Web", "OneDrive Web"],
  "Open OneDrive": ["OneDrive’ı aç", "Öppna OneDrive"],
  "Web transfer": ["Web üzerinden aktarım", "Överföring via webben"],
  "Open Google Drive": ["Google Drive’ı aç", "Öppna Google Drive"],
  "Preview latest download": ["Son indirilen dosyayı önizle", "Förhandsgranska senaste hämtningen"],
  "Update local file": ["Yerel dosyayı güncelle", "Uppdatera lokal fil"],
  "Choose file and preview": ["Dosya seç ve önizle", "Välj fil och förhandsgranska"],
  "After confirmation, upload the updated .sapisync file yourself. Never upload .sapikey.": [
    "Onaydan sonra güncellenen .sapisync dosyasını kendiniz yükleyin. .sapikey dosyasını asla yüklemeyin.",
    "Ladda själv upp den uppdaterade .sapisync-filen efter bekräftelsen. Ladda aldrig upp .sapikey-filen."],
  "Check that the .sapisync and .sapikey files belong to the same backup.": [
    "Aynı yedeğe ait .sapisync ve .sapikey dosyalarını seçtiğinden emin ol.",
    "Kontrollera att .sapisync och .sapikey hör till samma säkerhetskopia."],
  "Choose .sapisync. A single matching .sapikey in the same local folder is used automatically. Otherwise, select the key when prompted.": [
    ".sapisync dosyasını seç. Aynı yerel klasörde tek bir .sapikey varsa ve eşleşiyorsa otomatik kullanılır. Gerekirse anahtarı sen seçersin.",
    "Välj .sapisync. Om det finns en enda matchande .sapikey i samma lokala mapp används den automatiskt. Annars får du välja nyckeln."],
  "Confirmation updates the selected local file. Previously synced categories may remain in it.": [
    "Onay verdiğinizde seçilen yerel dosya güncellenir. Önceden eşitlenen kategoriler dosyada kalabilir.",
    "När du bekräftar uppdateras den valda lokala filen. Tidigare synkroniserade kategorier kan finnas kvar i filen."],
  "First choose whether to create a vault or open an existing one.": [
    "Önce yeni kasa oluşturmayı veya mevcut kasayı açmayı seçin.",
    "Välj först om du vill skapa ett nytt valv eller öppna ett befintligt valv."],
  "Waiting for Windows verification…": ["Windows doğrulaması bekleniyor…", "Väntar på verifiering i Windows…"],
  "Windows verification succeeded. Saving a recovery key requires a separate confirmation.": [
    "Windows doğrulaması başarılı. Kurtarma anahtarını kaydetmek için ayrıca onay gerekir.",
    "Windows-verifieringen lyckades. Du behöver bekräfta separat för att spara återställningsnyckeln."],
  "Selecting Passwords opens Windows verification.": ["Parolalar’ı seçtiğinizde Windows doğrulaması açılır.", "När du väljer Lösenord öppnas Windows verifiering."],
  "Windows verification could not start. Check your Windows sign-in options and try again.": [
    "Windows doğrulaması başlatılamadı. Windows oturum açma seçeneklerini kontrol edip yeniden deneyin.",
    "Windows kunde inte starta verifieringen. Kontrollera inloggningsalternativen i Windows och försök igen."],
  "Devices and sync": ["Cihazlar ve eşitleme", "Enheter och synkronisering"],
  "Cloud sync": ["Bulut eşitleme", "Molnsynkronisering"],
  "Storage location": ["Depolama konumu", "Lagringsplats"],
  "USB or local folder": ["USB veya yerel klasör", "USB eller lokal mapp"],
  "Not connected": ["Bağlı değil", "Inte ansluten"],
  "Manual sync": ["Elle eşitleme", "Manuell synkronisering"],
  "Refresh status": ["Durumu yenile", "Uppdatera status"],
  "Merge preview": ["Birleştirme önizlemesi", "Förhandsgranska sammanslagning"],
  "Working…": ["İşlem sürüyor…", "Arbetar…"],
  "Checking sync status…": ["Eşitleme durumu kontrol ediliyor…", "Kontrollerar synkroniseringsstatus…"],
  "Could not read sync status. Reopen this profile and try again.": [
    "Eşitleme durumu alınamadı. Bu profili yeniden açıp tekrar deneyin.",
    "Det gick inte att läsa synkroniseringsstatusen. Öppna profilen igen och försök på nytt."],
  "Manual sync only. No API key or paid subscription is required.": [
    "Yalnızca siz onayladığınızda eşitlenir. API anahtarı veya ücretli abonelik gerekmez.",
    "Synkronisering sker bara när du bekräftar. Ingen API-nyckel eller betald prenumeration krävs."],
  "Select the same vault folder on each PC. A USB drive can have a different drive letter on each PC.": [
    "Her bilgisayarda aynı kasa klasörünü seçin. USB belleğin sürücü harfi bilgisayara göre değişebilir.",
    "Välj samma valvmapp på varje dator. USB-minnet kan ha olika enhetsbeteckningar på olika datorer."],
  "Keep the folder available offline on both PCs. Wait for the desktop app to transfer the encrypted files before switching PCs.": [
    "Klasörü iki bilgisayarda da çevrimdışı kullanıma açın. Bilgisayar değiştirmeden önce masaüstü uygulamasının şifreli dosyaları aktarmasını bekleyin.",
    "Gör mappen tillgänglig offline på båda datorerna. Vänta tills skrivbordsappen har överfört de krypterade filerna innan du byter dator."],
  "Vault setup": ["Kasa kurulumu", "Konfigurera valv"],
  "Create new vault": ["Yeni kasa oluştur", "Skapa nytt valv"],
  "Open existing vault": ["Mevcut kasayı aç", "Öppna befintligt valv"],
  "Choose the same offline folder and open the .sapikey file from your first PC.": [
    "Aynı kasa klasörünü seçin ve ilk bilgisayardaki .sapikey dosyasını açın.",
    "Välj samma valvmapp och öppna .sapikey-filen från din första dator."],
  "Save .sapikey offline outside all synced folders. Losing it and every trusted PC means losing access to the vault.": [
    ".sapikey dosyasını eşitlenen klasörlerin dışında, çevrimdışı saklayın. Dosyayı ve tüm güvenilir bilgisayarları kaybederseniz kasaya erişemezsiniz.",
    "Spara .sapikey-filen offline utanför alla synkroniserade mappar. Om du förlorar både filen och alla betrodda datorer förlorar du åtkomsten till valvet."],
  "Review changes before merging. Conflicts require a separate decision.": [
    "Birleştirmeden önce değişiklikleri inceleyin. Çakışan kayıtlar için ayrıca seçim yapmanız gerekir.",
    "Granska ändringarna före sammanslagningen. Du behöver hantera konflikter separat."],
  "{local} local · {incoming} incoming · {removed} removals · {conflicts} conflicts": [
    "{local} yerel · {incoming} gelen · {removed} silinecek · {conflicts} çakışma",
    "Lokala poster {local} · Inkommande {incoming} · Borttagningar {removed} · Konflikter {conflicts}"],
  "Confirm sync": ["Eşitlemeyi onayla", "Bekräfta synkronisering"],
  "Last local sync": ["Son yerel eşitleme", "Senaste lokala synkronisering"],
  "None yet": ["Henüz yok", "Ingen ännu"],
  "Changes pending": ["Bekleyen değişiklikler var", "Ändringar väntar"],
  "Sync now": ["Şimdi eşitle", "Synkronisera nu"],
  "Choose what to sync": ["Eşitlenecek verileri seçin", "Välj vad du vill synkronisera"],
  "Bookmarks and folders": ["Yer imleri ve klasörler", "Bokmärken och mappar"],
  "Reading queue": ["Okuma kuyruğu", "Läskö"],
  "Windows will verify your identity before syncing passwords.": [
    "Parolaları eşitlemeden önce Windows kimliğinizi doğrulamanızı isteyecek.",
    "Windows ber dig verifiera din identitet innan du kan synkronisera lösenord."],
  "Choose folder and preview": ["Klasör seç ve önizle", "Välj mapp och förhandsgranska"],
  "Review changes": ["Değişiklikleri incele", "Granska ändringar"],
  "Reset selection": ["Seçimi sıfırla", "Återställ val"],
  "Keep local versions": ["Yerel sürümleri koru", "Behåll lokala versioner"],
  "Keep folder versions": ["Klasördeki sürümleri koru", "Behåll versionerna i mappen"],
  "Tabs from other PCs": ["Diğer bilgisayarlardaki sekmeler", "Flikar från andra datorer"],
  "Save recovery file": ["Kurtarma dosyasını kaydet", "Spara återställningsfil"],
  "Disconnect": ["Bağlantıyı kes", "Koppla från"],
  "Disconnect to switch folders. Browser data and files in the folder will remain.": [
    "Klasör değiştirmek için bağlantıyı kesin. Tarayıcı verileri ve klasördeki dosyalar korunur.",
    "Koppla från för att byta mapp. Webbläsardata och filer i mappen finns kvar."],
  "Sync {category} now? Your choice replaces the other versions for every conflict.": [
    "{category} şimdi eşitlensin mi? Bu kategorideki tüm çakışmalarda diğer sürümlerin üzerine yazılacak.",
    "Vill du synkronisera {category} nu? Ditt val ersätter övriga versioner i alla konflikter i den här kategorin."],
  "Check the available space on this PC and in your cloud storage.": ["Bilgisayardaki ve depolama alanındaki boş alanı kontrol edin.", "Kontrollera ledigt utrymme på datorn och i molnet."],
  "The folder is busy. Wait for the desktop app and try again.": ["Klasör kullanımda. Biraz bekleyip yeniden deneyin.", "Mappen används. Vänta en stund och försök igen."],
  "Check the selected folder and try again.": ["Seçili klasörü kontrol edip tekrar deneyin.", "Kontrollera den valda mappen och försök igen."],
  "Review the conflicting versions below.": ["Aşağıdaki çakışan sürümleri inceleyin.", "Granska versionskonflikterna nedan."],
  "Sync stopped. The remote data failed validation.": ["Klasördeki veriler doğrulanamadığı için eşitleme durdu.", "Synkroniseringen avbröts eftersom data i mappen inte kunde verifieras."],
  "Check that your recovery file belongs to this vault.": ["Kurtarma dosyasının bu kasaya ait olduğunu kontrol edin.", "Kontrollera att återställningsfilen hör till det här valvet."],
  "Check Windows secure storage and available disk space.": ["Windows güvenli depolama alanını ve boş disk alanını kontrol edin.", "Kontrollera säker lagring i Windows och ledigt diskutrymme."],
  "Operation cancelled.": ["İşlem iptal edildi.", "Åtgärden avbröts."],
  "The data changed. Review it again.": ["Veriler değişti. Yeniden inceleyin.", "Uppgifterna har ändrats. Granska dem igen."],
  "Check that the entire vault folder is available offline.": ["Kasa klasörünün tamamının çevrimdışı kullanılabildiğini kontrol edin.", "Kontrollera att hela valvmappen är tillgänglig offline."],
  "Verify your identity in Windows to continue.": ["Devam etmek için Windows’ta kimliğinizi doğrulayın.", "Verifiera din identitet i Windows för att fortsätta."],
};

const translated = (index: 0 | 1) => Object.fromEntries(Object.entries(labels).map(([key, pair]) => [key, pair[index]]));
export const syncCopy = { tr: translated(0), sv: translated(1) };
