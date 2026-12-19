// Decode complete speaker-side explanations independently of the action.
// All tokens in a removable clause must belong to the explanation lexicon
// and it must have its own predicate. Never infer a command or a target
// from a purpose, time, first-person plan or an expression of frustration.
type Language = 'sv'|'tr';
const trContext = new Set(`açıklıyor yazmışlar edelim ona göre sayfaya unutacağım kesin videolara videoma bakayım gelirim döneceğim konuşacağım dönerim öbürlerine diğerlerine gerisine açık şimdi yarın döneceğim söyleyeyim burada bir şey açacağım
ayrı dinliyorum düzeltme düzeltmem yapacağım söyleyeceğim kalsın tekrar geleyim döneyim aramayayım geçen gün seçtiğime hatırlayamadım seçtim sonra tekrar anlatıldığına oluyormuş öğreneyim
tarayıcıda bazı şeyleri değiştireceğim yapacağım yarın geri bugünlük yeter bir de diyor anlatmışlar anlatıyor bakmam öğrenmem duyayım nasıl yapıldığına odaklanmak istiyorum buraya devam birazdan
ettiğimi yapılıyormuş okuduğumu kaybolmasın sesleri kafam yoruldum çalışacağım nerede olduğunu unutmak okumam başlayacağımı nereden dağınık
göz lazım tekrar aklımda kalmadı detayları ben bakacağım göreceğim ne yapacağımı karar veririm sonra lazım oldukça
birkaç iki gün ara yaradı akşama okuyayım okuruz ederiz dönerim döneyim okur bakar geri ararım isterim ihtiyacım olabilir sonra ben çabuk hemen
kullanmam seçerim uğraşacağım tarayıcı ayarlarla neyi kastettiğimi göstereceğim süre bölümden okuyabilirim orada anlatıyordur anlatırlar
nasıl ayarlı tarayıcı merak ettim anda yaptığım işe odaklanmam çalışmam deneyeceğim tekrar lazım sonra görüşürüz
ben de biz bana benim kendim kendime seni sen şu an anda burada buraya bu bunun bunu burayı öyle
böyle o onu şunu şimdi sonra hemen az önce azıcık biraz daha hiç uzun süredir akşam sabah yarın
bugün artık ileride tekrar yine yeniden lazım güzel iyi harika çok epey bayağı acil önemli işime
yarar bir kaynak yazı makale haber bağlantı site adres sayfa konu iş işim vakit zaman vaktim
zamanım yok var kalmadı bakmak okumak dönmek devam etmek incelemek öğrenmek görmek kontrol için
okumaya bitirmeye kullanmak istediğim bilmediğim anlamadığım aradığım şey şeyler açıklama mı bilgi
cevap bulmam aradığımı cevabı belki ne nasıl bakalım bakayım bakarım bakacağım bakarız görürüm
okurum okuyacağım okuyorum edeyim ederim edeceğim çalışıyorum kafa karıştı bulurum bulayım
bulacağım inceleyeceğim hatırlamıyorum hatırlayayım unutmayayım kaybetmeyeyim bulamıyorum
anlamıyorum anlayamadım bulamadım yapamadım bilmiyorum öğrenirim olacak olmayacak başka türlü
olmuyor yetişemiyorum yarayacak geleceğim döneceğim paylaşacağım`.split(/\s+/u));
const svContext = new Set(`också någon förklaring menyn hitta saker förklaringen under tiden återkomma återvända vilja kommer imorgon överblick tillfället ser står koncentrera filmen musik videon filmen låten annan dag vet gjort osäker vill göra välja
blir klok begriper förstår man gjorde hur nu igen var tänkt lära själv lär hjälp fastnat kört känner behöver tänka
står ändra möjligt justera själv hitta här läsa igenom lite mer få tips kan hittar nog nu kanske där stå
jobb jobbet på kvällen adressen adresser försöka komma tillbaka minns ihåg kommer läsa letat överallt
senare spara behöver finns där vill dag gå in färdigt visa läst några titta hjälpa tipsa delar ta tag ser hör knappt vad sägs läsning
jag mig min vi oss nu då snart sedan sen ikväll efter i kväll morgon idag eftermiddag lunch igen
vidare först lite bara nog kanske mer här där med på för att av om till från när det den detta en
ett sak grej bra fin användbar viktig intressant sida artikel länk länken sidan webbsidan artikeln
video film musik ljud något igång dags allt resten själv kan ska skulle har behöver måste vill får
tänkte tänker hinna tid ont vet hittar hitta inte tappar tappa bort glömma glömmer läsa läser läst
kolla kollar titta tittar se ser lyssna fortsätta fortsätter fortsättningen jobba jobbar arbeta
kunna klart färdigt göra gör slå upp vad hur undrar över vilka val alternativ som finns de är man
svar svaren fråga förstå reda ut leta letar söka tillbaka hit senare gång nästa lättare komma
kommer åt tipsa dela skicka ta hinner hunnit helt rätt klar kvar klarar verkar behövs fel osäker
fast fastnat lugn och ro slipper börja`.split(/\s+/u));

function explanation(s:string,language:Language) {
  // A speaker's plans can precede an imperative. Time adverbs must
  // attach to an explicit first-person predicate, never the operation.
  if(language==='tr'&&/^(?:ben )?(?:(?:bugün|yarın|sonra|daha sonra|birazdan|bu akşam|sabah|tekrar|yine) ){0,2}(?:(?:bunu|burayı|bir şey|bir şeyler|birkaç şey|bir ayar|bu sayfayı) )?(?:deneyeceğim|kullanacağım|inceleyeceğim|bakacağım|araştıracağım|okuyacağım|kontrol edeceğim|karşılaştıracağım|lazım olacak|işime yarayacak)$/u.test(s))return true;
  if(language==='sv'&&/^(?:(?:jag )?(?:vet inte|vill veta|ska se efter|ska kolla|behöver se|förstår inte|undrar|vill se) hur (?:det (?:fungerar|går till|funkar|är tänkt)|(?:webb)?läsaren är inställd|man gör)|(?:jag )?hinner inte (?:läsa|titta|kolla|jobba)(?: klart| färdigt| mer)?(?: nu)?|(?:jag )?är (?:helt )?(?:klar|färdig) (?:där borta|där|nu))$/u.test(s))return true;
  if(language==='tr'&&/^(?:(?:ben )?(?:oradan |buradan |sonra )?(?:kendim )?(?:bir şey(?:i|leri)? |şunu |gerisini |geri kalanını |sorunu |onu |ben )?(?:düzelteyim|ayarlayayım|hallederim|bakarım|bakabilirim|incelerim|okurum|araştırırım|öğrenirim|değiştiririm|tamamlarım)|(?:ortada |burada )?(?:dağınık(?:lık)?|karışık(?:lık)?) olmasın)$/u.test(s))return true;
  if(language==='sv'&&/^(?:(?:jag )?(?:hittar|ser|finner) ingen (?:lösning|förklaring|utväg)|(?:jag )?(?:lär|kommer att|vill inte) (?:nog |säkert )?(?:glömma|tappa bort) (?:namnet|sidan|adressen|länken|den här|den|det)|(?:jag )?(?:tänkte|ska|vill|behöver) (?:bara )?(?:läsa|läsa igenom|kolla|se över) (?:instruktionerna|bruksanvisningen|anvisningarna|guiden|manualen)|(?:ser|kollar|läser) jag (?:själv )?vad (?:man|de|dom) (?:säger|skriver|rekommenderar|föreslår))$/u.test(s))return true;
  if(language==='tr'&&/^(?:(?:bu şekilde|böyle) (?:olmaz|gitmeyecek|olmayacak|devam etmez)|(?:başka|yeni|farklı) bir şey (?:deneyeceğim|araştıracağım|yapacağım)|(?:geri )?(?:kalanını|kısmını|gerisini|devamını) (?:ben |kendim |ben kendim )?(?:ayarlarım|hallederim|yaparım|düzeltirim|bulurum|çözerim))$/u.test(s))return true;
  if(language==='sv'&&/^(?:(?:jag )?(?:kollar|tittar|läser|kommer tillbaka|fortsätter)(?: igen| vidare)? efter (?:maten|jobbet|skolan|mötet|lunchen)|(?:jag )?(?:vet|förstår|fattar) inte (?:riktigt )?(?:vad|hur) jag ska göra|(?:jag )?har inte (?:tid|möjlighet) (?:idag|i ?morgon|just nu|nu|senare)|så här (?:går|fungerar|funkar) det inte|(?:jag )?(?:tänker|ska|vill) (?:testa|prova) (?:något|nåt) (?:annat|nytt)|jag (?:tar|kollar|läser|gör) det (?:senare|sen|i ?morgon)|resten (?:klarar|fixar|sköter|gör|ordnar) jag(?: själv)?)$/u.test(s))return true;
  if(language==='sv'&&/^(?:(?:jag )?(?:ska|vill|behöver|tänkte|måste) (?:bara )?(?:kontrollera|se över|kolla|undersöka|prova|testa) (?:en|någon|ett par|några) (?:sak|grej|saker|grejer)|(?:jag )?(?:vill|ska|behöver) (?:hitta|läsa|se) (?:det här|den här sidan|sidan) (?:igen )?när jag (?:kommer hem|är hemma|är tillbaka)|jag (?:kan |ska |vill )?(?:se|hör|höra|följa|lyssna på|titta på) (?:filmen|mötet|videon|musiken|samtalet|lektionen|klippet|föreläsningen|programmet|med här))$/u.test(s))return true;
  if(language==='tr'&&/^(?:(?:ben )?(?:video|film|dizi|yayın|maç) (?:izlemeye|seyretmeye) (?:geçiyorum|başlıyorum)|(?:orada|burada|içinde) (?:anlatmışlardır|açıklamışlardır|anlatılıyordur|açıklanıyordur|yazıyordur)(?: belki| herhalde| sanırım)?)$/u.test(s))return true;
  if(language==='sv'&&/^(?:(?:jag )?(?:förstår|begriper|fattar) (?:mig )?inte (?:på )?(?:det här|detta|det)(?: än| ännu)?|(?:jag )?hinner inte (?:läsa |gå )?igenom (?:hela )?(?:sidan|texten|artikeln|inlägget)|(?:jag )?(?:ska|vill|kan) (?:återvända|komma tillbaka|hitta tillbaka|läsa klart) (?:i (?:helgen|morgon|kväll)|efter jobbet|senare|ikväll|imorgon))$/u.test(s))return true;
  if(language==='sv'&&/^(?:(?:vi|jag) (?:kanske |nog )?(?:kan|ska|vill) läsa (?:oss|mig) till (?:det|detta|det här)|(?:ska |kan )?jag (?:kolla|se|titta) om det står (?:något|nåt)|(?:du )?så säger jag till sen(?:are)?|säger jag till sen(?:are)?|vilken (?:röra|kaos|massa|oväsen) med (?:allt )?ljud(?:et)?)$/u.test(s))return true;
  const words=s.split(' ');
  // Never consume a refusal appended to an otherwise complete reason.
  if(language==='sv'&&/^jag (?:kommer|kan) aldrig (?:ihåg|minnas) (?:vägen|hur man gör|var det finns)$/u.test(s))return true;
  if(words.some(w=>/^(?:istemiyorum|istemem|vazgeçtim|sakın|hayır|nej|aldrig|avbryt|ångra|stopp)$/u.test(w)))return false;
  if(language==='sv'&&/^(?:(?:nu )?fattar jag inte (?:vad|hur) jag ska göra|det kanske går att läsa sig till|(?:nu )?jag är på rätt sida|jag vill inte glömma (?:den här sidan|det här|den här artikeln)|jag (?:kommer inte vidare|får ingen överblick|behöver instruktionerna|hör knappt vad de säger|är inte så van|får inte till det|behöver svar på en fråga|behöver det här nästa vecka)|det är något som hörs i bakgrunden)$/u.test(s))return true;
  if(language==='sv'&&/^(?:(?:jag )?(?:fattar inte riktigt|hittar inte dit|hör nåt här|behöver höra vad som sägs här)|innan jag glömmer|vilket (?:liv|oväsen)|(?:får|kan) vi höra (?:vad de säger|något) här|tänk om jag tappar (?:den|det))$/u.test(s))return true;
  if(words.length<2||words.length>14||!words.every(w=>(language==='tr'?trContext:svContext).has(w)))return false;
  if(language==='tr')return /(?:^| )(?:bugünlük yeter|duyayım|bakmam|öğrenmem|odaklanmak istiyorum|devam edeyim|göreceğim|karar veririm|devam etmek istiyorum|devam ederim|söyleyeyim|açacağım|dinliyorum|yapacağım bir düzeltme var|geleyim|devam edelim|unutacağım|okumam lazım|aramayayım|öğreneyim|değiştireceğim|yaradı|okuyayım|dönerim|döneyim|ararım|seçerim|odaklanmam|uğraşacağım|göstereceğim|anlatıyordur|merak ettim|devam ederiz|bakayım|bakarım|bakacağım|okuyacağım|okuyorum|okurum|edeyim|ederim|edeceğim|döneceğim|bulurum|bulacağım|hatırlayayım|unutmayayım|bulamadım|anlayamadım|bulamıyorum|anlamıyorum|bilmiyorum|öğrenirim|yarayacak|inceleyeceğim|paylaşacağım|bilmediğim|anlamadığım|olmayacak|çalışıyorum|kaybetmeyeyim|güzel bir kaynak)(?: |$)/u.test(s);
  if(/^(?:(?:den här|det här|det|den) (?:ska|vill|tänker) jag (?:visa|läsa|dela|kolla|spara)|jag (?:hittar inte menyn|blir inte klok på det här|förstår inte hur man gör|kommer inte ihåg adresser|har letat överallt|vill spara det här för senare)|(?:jag )?ser på en film|här vill jag komma in igen)(?: |$)/u.test(s))return true;
  if(words.includes('inte')&&!/jag inte (?:tappar bort|glömmer) /u.test(s))return false;
  return /(?:^| )jag /u.test(s)&&/(?:^| )(?:återkomma|återvända|komma åt|komma tillbaka|koncentrera mig|ser|hör knappt|gå tillbaka|kan komma tillbaka|hittar?|tappar|glömmer|läsa|läser|tittar?|jobbar?|lyssna|kollar?|se|slå upp|fortsätta|fortsätter|göra klart|tipsa|dela|skicka|börja om|leta|letar|undrar|vet|har (?:jag )?(?:en |ett )?(?:video|film|musik|den|det)|är (?:klar|fast|osäker))(?: |$)/u.test(s);
}
// Polite carriers have no action, scope, time condition or subject of
// their own. Strip only whole boundary expressions, before analysis of
// reasons. Preserve punctuation inside the operation (e.g. exceptions).
function address(s:string,language:Language){
  if(language==='tr')return s
    .replace(/^(?:(?:peki|tamam(?:dır)?|hadi(?: bakalım)?|haydi|ya|şey|işim (?:biraz )?acele|vaktim (?:çok )?az|acelem var|merhaba|selam|bir dakika|bak şimdi|şimdi de|öncelikle|ilk olarak|peki o zaman|lütfen|rica etsem|senden (?:bir )?ricam|bir ricam var|bir (?:şey|istek|konu|rica) daha|bir zahmet)[,.!] +|(?:(?:senden )?rica etsem|bir zahmet|lütfen|hadi bakalım|zahmet olmazsa) +)/u,'')
    .replace(/,? (?:benim için(?: lütfen)?|bir zahmet|(?:sana|size) zahmet|lütfen|rica (?:ediyorum|ederim)|hemen şimdi|teşekkürler|teşekkür ederim|sağ ol|sağ olun|zahmet olmazsa|mümkünse)$/u,'');
  return s
    .replace(/^(?:(?:okej|ok|ja|jaha|javisst|du|snälla|hej(?: du)?|hör du|hörni|bra|tack|tack så mycket|förresten|jag har (?:lite )?bråttom|jag har ont om tid|en sak till|först och främst|en grej till|till att börja med|för min (?:del|skull))[,!.] +|(?:var (?:så )?(?:snäll|vänlig) och|är du snäll och|snälla|vänligen) +)/u,'')
    .replace(/,? (?:för min skull|för min del|tack(?: så (?:mycket|hemskt mycket))?|snälla|är du snäll|med en gång|på en gång|om du är snäll|gärna|åt mig)$/u,'');
}
export function requestContext(s:string,language:Language){
  for(let depth=0;depth<3;depth++){
    const next=address(s,language);
    if(!next||next===s)break;
    s=next;
  }
  // Split at either outside edge. An internal pause can mark the
  // difference between the protected set and the complementary action.
  if(language==='tr'){
    s=s.replace(/^(?:önceki gibi|her zamanki gibi|geçen seferki gibi) (?=(?:tarayıcı\p{L}* )?(?:yardım (?:merkezini|sayfasını|menüsünü)|ayarlar (?:menüsünü|sayfasını)) (?:getir|göster|aç))/u,'')
      .replace(/^bana (?:yarın|sonra|yine|tekrar|birazdan) (?:lazım|gerekecek|gerekli) (?:bu|şu) (adres|sayfa|yazı|site), (?=(?:favori|yer imi|sık kullanılan))/u,(_,noun:string)=>noun==='adres'?'bu adresi ':'bu sayfayı ')
      .replace(/^(?:bugünlük|şimdilik|şu anlık|şimdilik de) (?=(?:tarayıcı\p{L}* )?(?:ayarlar|yardım|youtube))/u,'')
      .replace(/^(?:(?:benim )?(?:anlamadığım|çözemediğim|bulamadığım|bilmediğim) (?:bir şey|bir konu|bir nokta|bir sorun) var|(?:bugün|şimdi|şu an) (?:işim olmaz|vaktim yok|bakamam|okuyamam) ama)[,.]? (?=(?:tarayıcı\p{L}* |(?:bu |şu )?sayfayı |(?:bu |şu )?yardım))/u,'')
      .replace(/^(?:ben )?(?:(?:bugün|yarın|birazdan|şimdi|sonra) )?(?:bir şey(?:ler)? |birkaç şey )?(?:deneyeceğim|inceleyeceğim|bakacağım|kontrol edeceğim|araştıracağım) (?=(?:tarayıcı\p{L}* )?(?:ayarlar|yardım))/u,'')
      .replace(/^(?:(?:herhangi )?bir şey (?:değiştirmene|yapmana|ayarlamana) gerek yok|(?:artık )?fazla sekmem olmasın|bir de nasıl anlatmışlar bakayım|(?:bu |öteki |diğer )?sesleri istemiyorum|(?:şu |bu )?sekme işini (?:bitirelim|halledelim))[,.!] /u,'')
      .replace(/^bir dur (?=şu |bu |diğer |öteki )/u,'');
  }else{
    s=s.replace(/^(?:nu )?när jag har så (?:här )?många (?:öppna )?flikar(?: så |[,!.] )(gruppera|samla|bunta ihop) alla med (?=\x00)/u,'$1 alla flikar med ')
      .replace(/^(?:(?:jag )?(?:förstår|fattar|begriper) (?:fortfarande |ändå )?inte)(?: så |[,!.] )/u,'')
      .replace(/^(?:någon spelar (?:musik|ljud)|hur var det man gjorde(?: nu)?(?: igen)?|jag har inget mer att göra på andra (?:sajter|sidor|webbplatser)(?= så stäng alla flikar utom ))(?: så |[,!.] )/u,'')
      .replace(/ (?:för tillfället|just nu)(?=[,.!]|$)/u,'');
  }
  // Bounded first-person motives. Do not absorb a subject naming a tab,
  // another site, a condition, or a second operation in the explanation.
  if(language==='tr'){
    s=s.replace(/^(?:ben )?(?:bu |şu )?(?:ayarları|ayarlar sayfasını|yardımı|yardım sayfasını) (?:nasıl|nereden|nerede) (?:bulacağımı|açacağımı) (?:bilmiyorum|unuttum|hatırlamıyorum),? (?=(?:tarayıcı\p{L}* )?(?:ayarlar|yardım))/u,'')
      .replace(/^(?:ben )?(?:yarın|sonra|daha sonra|birazdan|akşam) (?:yine |tekrar )?(?:gireceğim|döneceğim|bakacağım|geleceğim|okuyacağım|uğrayacağım),? (?=(?:favori|yer im|sık kullanılan))/u,'')
      .replace(/^(?:doğrudan )?(?:sistem|bilgisayar|windows) (?:ayarları )?değil,? (?=tarayıcının (?:kendi )?ayarları)/u,'')
      .replace(/, (?:şu an |şimdi )?(?:toplantıdayım|dersteyim|görüşmedeyim)$/u,'')
      .replace(/ (?:da|de) (?:şu |bu )?(?:videoyu|müziği|konuşmayı|sesi|yayını) (?:bir )?(?:duyayım|dinleyeyim)$/u,'');
  }else{
    s=s.replace(/^(?:(?:det här|det där|detta) (?:begriper|fattar|förstår) jag inte|(?:jag )?(?:skulle behöva|behöver) hjälp med (?:en sak|en grej)|(?:jag )?får inte ihop det här|här hittar jag inget|hur var det nu(?: igen)?|(?:det )?finns säkert en förklaring där|jag (?:vill|behöver) läsa instruktionerna som hör till webbläsaren|jag måste ha missat något när jag ställde in (?:allt|det))[,!.] (?=(?:kan du |skulle du |vill du )?(?:öppna|plocka|visa|gå |ta fram|fram med|gruppera|samla|upp med))/u,'')
      .replace(/^(?:jag har letat (?:så |väldigt )?länge|(?:nu )?hittade jag (?:det|den) äntligen)[,.!] (?=(?:spara|bokmärk|lägg) )/u,'')
      .replace(/^(?:här (?:vill|ska|måste) jag (?:fortfarande )?höra (?:musiken|ljudet|allt)|jag vill ha (?:lugn och ro|tyst) när jag lyssnar här|(?:jag )?hör (?:ju )?inte vad de säger (?:här|på den här sidan))(?: så |[,!.] )(?=(?:tysta|muta|stäng av ljudet|gör) )/u,'')
      .replace(/ (?:så (?:att )?(?:(?:jag|vi) (?:kommer ihåg (?:den|det)|får höra vad de säger|kan (?:gå tillbaka|återkomma)(?: och jämföra)?(?: nästa vecka)?)|(?:kan|får) (?:vi|jag) (?:återkomma|se vad de säger))|innan jag (?:går ifrån datorn|går härifrån|glömmer bort (?:den|det)))$/u,'')
      .replace(/^(?:(?:kan vi |kan du )?(?:gå|öppna|visa|ta fram) (?:direkt )?(?:till )?(?:webbläsar(?:ens )?)?(?:inställning|hjälp)\p{L}*) (?:nu )?när vi ändå håller på$/u,match=>match.replace(/ (?:nu )?när vi ändå håller på$/u,''));
  }
  const separator=language==='tr'?/[,.!] | da | de /gu:/[,.!] | så att | så /gu;
  const pauses=Array.from(s.matchAll(separator));
  const end=pauses.at(-1);
  const start=pauses[0];
  if(end&&explanation(s.slice(end.index+end[0].length),language)){
    const purpose=s.slice(end.index+end[0].length);
    s=s.slice(0,end.index);
    // "Here" can be the only active-tab reference for "the rest".
    if(language==='tr'&&/^(?:ben )?burada (?:işime |okumaya )?devam (?:edeyim|edeceğim)$/u.test(purpose)
      &&/^(?:geri )?kalan sekmeleri (?:kapat|sustur|sessize al)$/u.test(s))s='bu sekme kalsın, '+s;
  }
  if(start&&start.index<s.length&&!['da','de','så att'].includes(start[0].trim())&&explanation(s.slice(0,start.index),language))
  {
    const context=s.slice(0,start.index);
    s=s.slice(start.index+start[0].length);
    // Preserve explicit active-page reference across a reading plan.
    if(language==='tr'&&/^bu sayfaya /u.test(context)&&/^(?:yer im|favori|sık kullanıl)/u.test(s))s='bu sayfayı '+s;
    if(language==='tr'&&/^(?:bunu|şunu|bu sayfayı|bu yazıyı) /u.test(context)&&/^sayfayı (?:yıldızla|favori|yer im|sık kullanılan)/u.test(s))
      s='bu '+s;
  }
  return s;
}

