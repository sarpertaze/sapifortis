// Verify the original request independently of translation and model output. The caller
// replaces the entire quoted search argument with NUL before Turkish case folding.
type Intent = 'settings'|'help'|'bookmark'|'group'|'closeActive'|'closeDomain'|'mute';
// Bind the question particle to a finite verb. In particular, bare third-person
// reports ("kapatır", "kapatabilir") and negative imperatives do not qualify.
function request(root:string, aorist:string, soft=root) {
  const vowel = (s:string) => s.match(/[aeıioöuü]/gu)!.at(-1)!;
  const harmony = (s:string) => {
    const v=vowel(s);
    return 'aı'.includes(v)?'ı':'ei'.includes(v)?'i':'ou'.includes(v)?'u':'ü';
  };
  const a='aıou'.includes(vowel(root))?'a':'e';
  const i=harmony(root);
  const q=harmony(aorist);
  const end=/[aeıioöuü]$/u.test(root);
  const base=soft+(end?'y':'');
  const noun=root+'m'+a;
  return '(?:'+[
    root, base+i+'ver(?:ir misin(?:iz)?)?', root+'s'+a+'(?:k|n(?:'+(a==='a'?'ız':'iz')+')?)', base+i+'n(?:'+i+'z)?', root+'s'+a+'n(?:'+a+'|'+(a==='a'?'ıza':'ize')+')',
    aorist+' m'+q+'s'+q+'n(?:'+q+'z)?', base+a+'bilir(?:iz|sin(?:iz)?| (?:misin(?:iz)?|miyiz))',
    base+a+'l'+(a==='a'?'ım(?: mı)?':'im(?: mi)?'), noun+'k istiyorum',
    noun+'n(?:'+(a==='a'?'ız':'iz')+')? mümkün mü', noun+'n'+(a==='a'?'ı(?:zı)?':'i(?:zi)?')+' (?:istiyorum|rica ediyorum|rica ederim|isterim)'
  ].join('|')+')';
}


// Reduce only complete lexical units. Unrecognized words survive and prevent
// acceptance. Neither the user's text nor the translated model input is changed.
type Lexicon = readonly [RegExp,string][];
function role(tag:string, ...patterns:string[]):[RegExp,string] {
  return [new RegExp('(?<!\\S)(?:'+patterns.join('|')+')(?!\\S)','gu'),tag];
}
function reduce(text:string, lexicon:Lexicon) {
  for (const [pattern,tag] of lexicon) text=text.replace(pattern,tag);
  return text.replace(/ +/gu,' ').trim();
}
function verbs(tag:string,...stems:[string,string,string?][]) {
  return role(tag,...stems.map(([root,present,soft])=>request(root,present,soft)));
}

const current='(?:(?:şu an|şu anda|şimdi|halen|hâlen) )?(?:(?:(?:bu|şu) )?(?:seçtiğim|gördüğüm|açtığım|içinde olduğum|okumakta olduğum|önümde duran|önde duran|karşımda duran|gözüken|görünen|açık tuttuğum|kullandığım|baktığım|'+
  'üzerinde olduğum|bulunduğum|dinlediğim|okuduğum|görüntülediğim|izlediğim|açık olan|seçili olan) )?'+
  '(?:(?:bu|şu|etkin|aktif|mevcut|geçerli|seçili|şu anki|şimdiki|önümdeki|öndeki|ekrandaki|ön plandaki|odaktaki) )?(?:açık )?';
const windowScope='(?:bu|şu|mevcut|geçerli|etkin|aktif) pencere(?:de(?:ki)?|nin)';
const common:Lexicon=[
  role('','merhaba','selam','bilgeulak','hey bilgeulak','sağ ol','teşekkürler','şimdiden teşekkürler'),
  role('', 'lütfen','benim için','bir zahmet','rica etsem','tarayıcıda','şu an','şu anda','şimdi','hemen','bir de','mümkünse','zahmet olmazsa','acaba','hadi','artık','bir an önce'),
  role('','bu tarayıcıda',"sapifortis'te"),
];

const browser="(?:(?:bu )?(?:tarayıcı(?:nın|daki|mın)?|sapifortis(?:'?(?:in|teki))?) (?:kendi )?)?";
const area='(?:sayfası|bölümü|menüsü|ekranı|paneli|kısmı|merkezi|penceresi)';
const panels:Lexicon=[
  role('SET_TO',browser+"(?:ana )?(?:ayarlar'?(?:ın|ım)?a|tercihler(?:in|im)?e|ayarların olduğu sayfaya|(?:ayarlar|ayar|tercihler) "+area+"n[ae])"),
  role('HELP_TO',browser+"(?:(?:dahili|yerleşik) )?yardım(?:'?[aı]na|'?a| "+area+"n[ae])"),
  role('SET',browser+'(?:ana )?(?:ayar(?:lar)?|tercihler(?:i)?) '+area+'n[ıiuü]',
    browser+"(?:ayarlar(?:'?[ıi](?:nı)?|ımı)?|tercihler(?:i(?:ni)?|imi)?|seçenekler(?:i|ini))"),
  role('HELP',browser+"(?:(?:dahili|yerleşik) )?(?:yardım "+area+"n[ıiuü]|(?:(?:yardım|kullanım) )?(?:kılavuzunu|rehberini)|destek sayfasını|yardım(?:'?[ıi](?:nı)?)?)"),
  role('VIEW','(?:ekranda )?görmek istiyorum','görebilir miyim','bakmak istiyorum','bakayım','bakalım'),
  verbs('OPEN',['aç','açar'],['göster','gösterir'],['görüntüle','görüntüler'],['getir','getirir']),
  verbs('GO',['geç','geçer'],['git','gider','gid'],['gir','girer'],['götür','götürür'],['yönlendir','yönlendirir'],
    ['al','alır'],['geçir','geçirir'],['ulaş','ulaşır'],['geçiş yap','geçiş yapar']),
  role('','önüme','ekrana','karşıma','bana','beni','doğrudan','direkt','bir','şu'),
];

function panelIntent(text:string):Intent|undefined {
  const body=reduce(text.replace(/^(?:bir (?:şey|konuya|şeye|ayara) (?:bakacağım|arayacağım)|bir bakmam lazım|bir ayarı değiştireceğim) /u,''),panels);
  if (/^(?:SET|HELP) (?:OPEN|VIEW|VIEW OPEN|açıp OPEN|OPEN da VIEW)$/u.test(body) ||
      /^(?:SET|HELP)_TO (?:GO|VIEW(?: OPEN)?)$/u.test(body)) {
    return body.startsWith('SET')?'settings':'help';
  }
}

const bookmarkRoles:Lexicon=[
  role('PURPOSE','(?:daha )?sonra (?:okumak|bulmak|bakmak|dönmek) için','(?:daha )?sonra bulayım diye',
    '(?:daha )?sonra (?:geri döneceğim|okuyacağım)','tekrar bulabileyim','buraya tekrar geleceğim'),
  role('PAGE',current+'(?:sayfayı|sekmeyi|siteyi|makaleyi|yazıyı|adresi|web sayfasını|web sitesini|internet sitesini)',
    current+'sekmedeki (?:sayfayı|siteyi|adresi)',current+'(?:sayfanın|sekmenin|sitenin) (?:bağlantısını|adresini)','burayı'),
  role('FOR',current+'(?:sayfa|sekme|site|makale|yazı)(?: için|y[ae])','buraya'),
  role('LIST','yer (?:imler|işaretler)(?:ine|ime|i arasına|im arasına)','favoriler(?:e|ime|im? arasına| arasına| listeme| listesine)',
    'sık kullanılanlar(?:a|ıma| listeme| listesine|ım arasına)'),
  role('MARK','yer (?:imi|işareti)','favori'),
  role('HERE','şu anki sayfa','bu sayfa','bu sekme','bu site'),
  verbs('SAVE',['ekle','ekler'],['kaydet','kaydeder','kayded'],['koy','koyar'],['sakla','saklar'],['al','alır'],
    ['at','atar'],['kat','katar'],['tut','tutar'],['yaz','yazar'],['dahil et','dahil eder','dahil ed']),
  verbs('CREATE',['yap','yapar'],['oluştur','oluşturur'],['işaretle','işaretler']),
  role('','bana','bir'),
];
function bookmarkIntent(text:string):Intent|undefined {
  const body=reduce(text,bookmarkRoles);
  const request=body.replace(/^PURPOSE /u,'').replace(/^(PAGE|bunu) PURPOSE /u,'$1 ')
    .replace(/^(?:şunu|bunu) (.+) PAGE$/u,'PAGE $1').replace(/^bu bağlantıyı yani PAGE /u,'PAGE ');
  if (/^(?:PAGE (?:LIST SAVE|MARK (?:olarak (?:SAVE|CREATE)|CREATE))|FOR MARK (?:SAVE|CREATE)|LIST PAGE SAVE)$/u.test(request)
    || /^(?:bunu|PAGE) PURPOSE LIST SAVE$/u.test(body)
    || /^HERE (?:da |de )?(?:favorilerimde|yer imlerimde) olsun SAVE$/u.test(body)) return 'bookmark';
}


// A literal has exactly one role: the term used to match open tabs. A target
// group name, quoted command or a search narrowed to a single field cannot fit.
const groupRoles:Lexicon=[
  role('FIELD',"(?:sekme )?(?:başlığında|adında) (?:veya|ya da) (?:adresinde|bağlantısında|url'?sinde)",'içinde','içerisinde'),
  role('IN','(?:bu )?(?:açık )?sekmeler(?:im|in)?(?:deki|de|den| arasında| içinde)'),
  role('MATCH','(?:ile )?eşleşen','geçen','yazan','içeren','aramasına uyan','ifadesiyle eşleşen',
    '(?:kelimesini|sözcüğünü|ifadesini|metnini) içeren','(?:kelimesinin|sözcüğünün|ifadesinin) geçtiği'),
  role('HITS','(?:ile )?eşleşenleri','içerenleri','geçenleri','çıkanları','bulduklarını','sonuçları','eşleşmelerini'),
  role('TABS','(?:açık )?(?:sekmeleri(?:mi)?|sayfaları|sekmelerin (?:hepsini|tümünü|tamamını))'),
  role('SET','(?:açık )?sekmeler(?:den| için)'),
  role('FOUND','(?:geçen|eşleşen|içeren|uyan)ler(?:den| için)'),
  role('SEARCH','(?:diye )?ara(?:t)?','(?:(?:sözcüğünü|kelimesini|ifadesini) )?bul(?:up)?'),
  role('DEST','(?:aynı|tek|yeni|tek bir|yeni bir|bir) (?:gruba|grupta|sekme grubuna|sekme grubunda)',
    '(?:(?:tek|bir|tek bir|aynı) )?grup altında'),
  role('GROUP','(?:(?:bir|tek|yeni|tek bir|yeni bir) )?(?:grup|sekme grubu)'),
  verbs('MAKE',['oluştur','oluşturur'],['yap','yapar'],['aç','açar']),
  verbs('COLLECT',['grupla','gruplar'],['gruplandır','gruplandırır'],['bir araya getir','bir araya getirir']),
  verbs('MOVE',['topla','toplar'],['taşı','taşır'],['ekle','ekler'],['al','alır'],['birleştir','birleştirir'],['koy','koyar']),
  role('',windowScope,'tüm','bütün','bana','birlikte','bir arada'),
];
function groupIntent(text:string):Intent|undefined {
  const body=reduce(text.replace(/\0'?(?:yla|yle) /u,'\0 ile '),groupRoles)
    .replace(/^IN (?:arayacağın|aranacak) (?:kelime|sözcük|ifade) \0 /u,'IN \0 SEARCH ');
  const theme='(?:IN )?(?:FIELD )?\\x00 ';
  const target='(?:MATCH TABS|HITS|SEARCH (?:ve )?HITS)';
  const operation='(?:COLLECT|bir araya getirip COLLECT|DEST MOVE|GROUP MAKE)';
  if (new RegExp('^'+theme+target+' (?:(?:SEARCH (?:ve )?|IN SEARCH ))?'+operation+'$','u').test(body) ||
      new RegExp('^'+theme+'(?:MATCH (?:SET|IN)|FOUND) GROUP MAKE$','u').test(body) ||
      new RegExp('^GROUP MAKE '+theme+'MATCH SET$','u').test(body) ||
      /^(?:IN )?\0 MATCH (?:sekmeler|sekmelerin hepsi|TABS) DEST (?:olsun|girsin)$/u.test(body)) return 'group';
}


// Scope phrases are consumed before tab nouns. The reduced sentence must
// establish one exception, exhaust the remaining tabs, and specify one action.
const site="youtube(?:\\.com)?(?:'?(?:da|de|ta|te|dan|tan|a|u|un|daki|deki|taki|teki))?";
const active='(?!(?:sekme|sayfa|açık sekme varsa))'+current+'(?:sekme|sayfa)(?:nin|nın|yi|yı|ye|ya|de|da|den|dan|deyim|dayım)?';
const all='(?:(?:tüm|bütün) )?';
const plural='(?:açık olan )?'+all+'(?:açık (?:olan )?)?(?:sekmeler|sayfalar)(?:i|ı|ini|ını|in|ın|imin|im|de|den|le)?'+
  '(?: (?:hepsini|hepsinde|hepsinin|hepsi|tümünü|tamamını|tümünün|tamamının))?';
const tabRoles:Lexicon=[
  role('',windowScope,'burada','şimdilik','bana','beni','tabii'),
  role('SCOPE','(?:açık )?sekmeler(?:den| arasında|imin|in|imden)(?= (?:youtube|sadece|bir tek|etkin olan|aktif olan|seçili olan))'),
  role('DOMAIN',all+'(?:açık (?:olan )?)?'+site+'(?: ait| adresindeki| sitesindeki)?'+
    '(?: (?:açık )?(?:olanlar|sekmesi|sekmeler|sayfalar)(?:ı|i|im|ini|ine|inin|ını|ın|inden)?)?'),
  role('ACTIVE',active,'(?:seçili|etkin|aktif) olan(?:ın)?'),
  role('EXCEPT','hariç(?: tutup| tutarak)?','dışında(?:ki| kalan| bırakarak)?','harici(?:nde(?:ki| kalan)?)?'),
  role('EXCLUDED','dışındakiler(?:i|ini|in|inin)(?: (?:hepsini|tamamını))?','haricindekileri','olmayanlar(?:ı|ını)'),
  role('OTHER','(?:açık tuttuğum )?'+all+'(?:diğer|öteki|öbür|arka planda(?:ki| duran| açık olan| açık kalan)|arkadaki|arka plan) '+plural),
  role('REST','(?:geri )?kalan '+plural,'(?:geri )?kalan(?:lar)?(?:ı|ını|ın)','gerisini','diğerlerini','diğerlerinin','diğerlerinin hepsini',
    'öbürlerini','ötekileri','ötekilerin','öbürlerinin','onları','onun dışındaki '+plural,'başka (?:açık |ne )?sekme varsa'),
  role('SITES','(?:başka|diğer) site(?:lere ait|lerdeki|lerin) '+plural,'(?:sitelerin|sayfaların) '+plural),
  role('ALL',plural,'hepsini','hepsinin','tamamını','tümünü','her sekmeyi','(?:ne kadar|hangi|açık) sekme varsa'),
  role('KEEP','(?:açık |olduğu gibi )?(?:bırak|tut)(?:ıp|up|arak)?','(?:açık |tek )?kalsın(?: diye)?',
    'açık dursun','koru(?:yup|yarak)?','dokunma(?:dan)?','kapatmadan','atla','yeter','(?:bana )?lazım','ihtiyacım var',
    'açık kalması(?:nı istiyorum)?'),
  role('SOUND','sesine','sesini','seslerini','sesi','ses','gelen sesi'),
  role('PLAY','çalmaya devam etsin','dinliyorum','ses gelsin','gelsin(?: diye)?','duymak istiyorum','duymak için'),
  verbs('CLOSE',['kapat','kapatır']),
  verbs('CUT',['kes','keser']),
  verbs('MUTE',['sessize al','sessize alır'],['sustur','susturur'],['sessiz moda al','sessiz moda alır'],['sessize getir','sessize getirir'],['sessiz yap','sessiz yapar'],
    ['sessiz hale getir','sessiz hale getirir']),
  role('CLOSE','kapatılsın'),role('CUT','kesilsin'),role('MUTE','sessize alınsın','susturulsun'),
];

function tabIntent(text:string):Intent|undefined {
  let body=reduce(text.replace(/sekmedeyim /u,'sekme kalsın '),tabRoles);
  const domain=body.includes('DOMAIN');
  const mute=/SOUND|MUTE|PLAY/u.test(body);
  if (domain && (mute || body.includes('ACTIVE'))) return;
  // A retained tab must be the active tab or the whole YouTube domain.
  body=body
    .replace(/^SCOPE (?:(?:sadece|yalnızca|bir tek) )?bu KEEP /u,'ACTIVE KEEP ')
    .replace(/^SCOPE /u,'')
    .replace(/^(?:sadece|yalnızca|yalnız|bir tek|tek isteğim) (?=ACTIVE |DOMAIN |SOUND )/u,'')
    .replace(/^bunun EXCEPT /u,'ACTIVE EXCEPT ')
    .replace(/^DOMAIN hepsi KEEP /u,'DOMAIN KEEP ')
    .replace(/^(ACTIVE|DOMAIN) KEEP (?:onun|bunun) EXCEPT ALL /u,'$1 KEEP REST ')
    .replace(/^DOMAIN olmayan /u,'DOMAIN EXCEPT ')
    .replace(/^DOMAIN (?:başka |EXCEPT )?SITES /u,'DOMAIN EXCEPT ALL ')
    .replace(/^DOMAIN başka ALL /u,'DOMAIN EXCEPT ALL ')
    .replace(/^DOMAIN KEEP (?:ve )?SITES /u,'DOMAIN KEEP REST ')
    .replace(/^OTHER (?:işim bitti|SOUND gelmesin) REST /u,'OTHER ')
    .replace(/^ACTIVE EXCEPT ALL CLOSE ACTIVE KEEP$/u,'ACTIVE EXCEPT ALL CLOSE')
    .replace(/^OTHER (?:kapatıp|CLOSE) (?:(?:da|sadece|ama|yalnızca) )?(ACTIVE|DOMAIN) KEEP$/u,'$1 KEEP OTHER CLOSE')
    .replace(/^ALL CLOSE (?:ama )?(ACTIVE|DOMAIN) (?:KEEP|EXCEPT)$/u,'$1 EXCEPT ALL CLOSE')
    .replace(/^ALL (ACTIVE|DOMAIN) EXCEPT CLOSE$/u,'$1 EXCEPT ALL CLOSE')
    .replace(/^(ACTIVE|DOMAIN) KEEP (?:ve |da |de |ama )/u,'$1 KEEP ');
  if (!mute) {
    if (body==='OTHER CLOSE') return 'closeActive';
    // Inverted word order requires an explicit plural exception and an
    // "other" object. Background tabs alone do not denote that complement.
    if (/^DOMAIN açık (?:olmalı|kalmalı) CLOSE OTHER$/u.test(body)
      && / (?:olanlar|sekmeleri?|sayfaları?) açık /u.test(text)
      && / (?:diğer|öteki|öbür) /u.test(text)) return 'closeDomain';
    if (/^(?:ACTIVE|DOMAIN) (?:EXCLUDED|EXCEPT (?:ALL|OTHER|REST)|KEEP (?:OTHER|REST)) CLOSE$/u.test(body))
      return domain?'closeDomain':'closeActive';
    return;
  }
  // For sound, kapat must take ses as its object. Keeping the active tab's
  // audio is distinct from explicitly unmuting it, which is unsupported.
  const audio=body
    .replace(/^SOUND KEEP ve OTHER /u,'ACTIVE KEEP OTHER ')
    .replace(/^SOUND (?:sadece |yalnızca )?(?:ACTIVE|buradan) (?:PLAY|KEEP) /u,'ACTIVE KEEP ')
    .replace(/^SOUND duymak istediğim tek sekme bu /u,'ACTIVE KEEP ')
    .replace(/^ACTIVE (?:SOUND )?(?:PLAY|KEEP) (?:ve )?/u,'ACTIVE KEEP ')
    .replace(/^SOUND OTHER /u,'OTHER SOUND ')
    .replace(/^ACTIVE KEEP başka ALL /u,'ACTIVE KEEP OTHER ')
    .replace(/^ACTIVE KEEP (REST|OTHER) (?:CLOSE|CUT)$/u,(clause,rest)=>body.startsWith('SOUND ')?'ACTIVE KEEP '+rest+' MUTE':clause)
    .replace(/ SOUND (?:tamamen )?(?:CLOSE|CUT)(?: da bunu dinleyeyim)?$/u,' MUTE');
  if (/^(?:OTHER|ACTIVE (?:EXCLUDED|EXCEPT (?:ALL|OTHER|REST)|KEEP (?:OTHER|REST))) MUTE$/u.test(audio)) return 'mute';
}

// The fallback extracts complete case-marked arguments and positive predicates.
// A goal such as "bakacağım" can accompany a request but cannot authorize it.
// Unknown material, including a negated verb or the source of a reported
// instruction, must leave a residual token and fail the role check.
function argumentsMatch(clause:string, ...roles:RegExp[]) {
  const words=clause.split(' ');
  if (words.length!==roles.length) return false;
  for (const role of roles) {
    const index=words.findIndex(word=>role.test(word));
    if (index===-1) return false;
    words.splice(index,1);
  }
  return true;
}

const panelWords:Lexicon=[
  role('HELP','(?:dahili |yerleşik )?(?:yardım|destek) (?:dokümanını|belgelerini|rehberini|merkezini|ekranını|bölümünü|sayfasını)',
    '(?:kullanma|kullanıcı) (?:kılavuzunu|rehberini)'),
  role('HELP_TO','(?:(?:kullanma|kullanım|kullanıcı|yardım) )?(?:kılavuzuna|kılavuza|rehberine|rehbere)'),
  role('SET_TO','ayarlarla ilgili (?:ekrana|sayfaya|bölüme)'),
  role('HELP','(?:(?:kullanma|kullanım|kullanıcı|yardım) )?(?:kılavuzu|rehberi)','yardım (?:içeriğini|'+area+')'),
  role('SET','(?:ayarlar|ayar|tercihler) '+area),
  role('VIEW','(?:görmek|incelemek|okumak|bakmak|göz atmak) (?:istiyorum|isterim)','görebilir miyiz'),
  role('OPEN','açılsın','gösterilsin','görüntülensin','ekrana '+request('al','alır')),
  verbs('GO',['ulaştır','ulaştırır'],['geçiş sağla','geçiş sağlar'],['yolla','yollar']),
  role('GO','gitmek istiyorum','geçmek istiyorum','girmek istiyorum'),
  role('PURPOSE','(?:bir )?(?:şeye |konuya |ayara )?(?:bak|göz at|oku|incele|kontrol et)(?:mam|mem) (?:lazım|gerek|gerekiyor)',
    '(?:bir )?(?:şeye |konuya |ayara )?(?:bakacağım|inceleyeceğim|okuyacağım|göz atacağım|kontrol edeceğim)',
    '(?:görsem|baksam|incelesem) iyi olur(?:du)?','görsem iyi olacak','bulup','açıp'),
  role('','tarayıcı(?:yla ilgili| için)','bu tarayıcının','tarayıcının','sapifortis(?:\'in)?','menüden','şöyle','ben','buradan','şuradan','ekranda'),
  ...panels
];
function navigate(text:string):Intent|undefined {
  const clause=reduce(text,panelWords)
    .replace(/^(SET|HELP) nerede oraya GO$/u,'$1 OPEN')
    .replace(/^(SET|HELP)(?:_TO)? VIEW (?:\1|sayfayı|ekranı|bölümü) OPEN$/u,'$1 OPEN')
    .replace(/^(SET|HELP)(?:_TO)? VIEW OPEN$/u,'$1 OPEN');
  const action=clause.split(' ').filter(word=>word!=='PURPOSE').join(' ');
  if (argumentsMatch(action,/^(SET|HELP)$/u,/^(OPEN|VIEW)$/u) ||
      argumentsMatch(action,/^(SET|HELP)_TO$/u,/^(GO|VIEW)$/u))
    return action.includes('HELP')?'help':'settings';
}

const saveWords:Lexicon=[
  role('FOR',current+'(?:sayfa|site|sekme|adres|yazı)(?:dan|den|nın|nin)','buradan','burası'),
  role('MARK','yer (?:imini|işaretini)'),
  role('LIST','(?:favorilerim|yer (?:imlerim|işaretlerim)|sık kullanılanlarım)in arasına',
    '(?:favoriler|yer imleri|sık kullanılanlar)(?:de|da) görmek istiyorum'),
  role('WISH','(?:favorilerim|yer imlerim|sık kullanılanlarım)(?:de|da) (?:olsun|kalsın|dursun)'),
  role('PAGE',current+'(?:internet sayfasını|url(?:\'yi|yi)|web adresini|haberi|içeriği)'),
  role('','adres çubuğundaki','beni uğraştırma','lazım olacak','(?:sonra )?(?:dönüp |tekrar |yeniden )?(?:bakarım|okurum|dönerim)',
    '(?:daha )?sonra (?:bulabilmek|okuyabilmek|bakabilmek|geri dönebilmek) için'),
  ...bookmarkRoles
];
function saveCurrent(text:string):Intent|undefined {
  const clause=reduce(text,saveWords).replace(/^bunu (?=LIST PAGE )/u,'')
    .replace(/MARK olarak/u,'MARK').replace(/^HERE (?:da|de) /u,'HERE ')
    .split(' ').filter(word=>word!=='PURPOSE').join(' ');
  if (argumentsMatch(clause,/^PAGE$/u,/^LIST$/u,/^SAVE$/u) ||
      argumentsMatch(clause,/^(FOR|PAGE)$/u,/^MARK$/u,/^(CREATE|SAVE)$/u) ||
      argumentsMatch(clause,/^HERE$/u,/^WISH$/u)) return 'bookmark';
}

const searchWords:Lexicon=[
  role('SEARCH','(?:(?:diye|kelimesini|sözcüğünü|ifadesini) )?(?:ara|arat)(?:yıp|ıp|yınca|ınca|yarak|arak)',
    '(?:için )?(?:sekme )?araması '+request('yap','yapar')),
  role('MATCH','bunun geçtiği','(?:kelimesi|sözcüğü|ifadesi|metni) (?:geçen|bulunan|olan|yazan)',
    '(?:ifadesine|kelimesine|sözcüğüne|aramasına) (?:uyan|karşılık gelen)','(?:bulunan|yer alan)'),
  role('HITS','(?:(?:kelimesi|sözü|ifadesi|sözcüğü) )?hangi sekmelerde geçiyorsa onları'),
  role('ARG','(?:aranacak|aradığım) (?:kelime|ifade|sözcük)','kelimemiz','arama terimi'),
  role('HITS','sonuçlardan','bulunanları','eşleşmelerden','eşleşmeleri','bulduklarını','çıkan sonuçları'),
  role('DEST','(?:(?:tek bir|aynı|yeni|tek|bir|ortak bir) )?(?:sekme grubuna|sekme grubunda|gruba|grupta|grubun içinde)'),
  role('GROUP','(?:sekme )?grubunu'),
  role('TABS','sekmelerini','sekmeler(?:in hepsi)?(?= (?:bir|tek|aynı|yeni|gruba|grupta))'),
  role('','(?:sözüne|kelimesine|ifadesine) göre','kelimesini','sözcüğünü','ifadesini','beraber','şu'),
  ...groupRoles
];
function searchTabs(text:string):Intent|undefined {
  const clause=reduce(text.replace(/\0'?(?:yla|yle) /u,'\0 ile '),searchWords)
    .replace(/GROUP MAKE (.+) içine MOVE$/u,'$1 COLLECT')
    .replace(/GROUP \0 FOUND MAKE$/u,'\0 RESULTS COLLECT')
    .replace(/ARG \0$/u,'\0').replace(/^ARG \0 /u,'\0 ')
    .replace(/(?:TABS |IN )?\0 SEARCH (?:ve )?HITS/u,'\0 RESULTS')
    .replace(/MATCH (?:TABS|SET|IN)/u,'RESULTS')
    .replace(/(?:IN )?\0 (?:FIELD )?HITS/u,'\0 RESULTS')
    .replace(/(?:IN )?(?:FIELD )?\0 RESULTS/u,'\0 RESULTS')
    .replace(/(?:alıp |bir araya getirip )?GROUP MAKE/u,'COLLECT')
    .replace(/DEST (?:MOVE|olsun|girsin)/u,'COLLECT')
    .replace(/oluşan GROUP istiyorum/u,'COLLECT');
  if (argumentsMatch(clause,/^\0$/u,/^RESULTS$/u,/^COLLECT$/u)) return 'group';
}

const tabWords:Lexicon=[
  role('','şu(?= açık sekmeler)','bir(?= (?:kapat|sustur|sessiz|sesini|kes))'),
  role('SITES','(?:diğer|başka) sitelere ait '+plural),
  role('DOMAIN',site+'(?: için açtığım| ait| açık olan)? (?:her sekme|sayfalara|sayfalarım|sekmelerim|sekmelerine|sekmelerimi)',
    "youtube(?:\\.com)?'?(?:da|de|ta|te)kiler(?:i|in|ini|inin|e)?"),
  role('ACTIVE',current+'(?:tabı|tab|sekmedeki|sayfadaki)','(?:etkin|aktif|seçili) olanı','şu anki','bunda',
    '(?:bu|bunun|bunu|şu|şunu)(?= (?:açık|hariç|dışında|haricinde|kalsın|bırak|tut|yeter))'),
  role('OTHER','(?:açık olan )?'+all+'(?:arka|arkada kalan|arkada açık olan|arka plan|başka|diğer|öbür|öteki) '+plural+'(?:de|nde)?',
    'arka plandakiler(?:i|in)','arkadakiler(?:i|in)'),
  role('REST','(?:geri )?kalan(?:ının|ların|larının|ın|larını|ları)','(?:onun|bunun) dışındakileri','başka sitelerdekileri'),
  role('EXCLUDED','(?:haricinde|dışında)kiler(?:den|in|inin)(?: (?:hepsini|tümünü|tamamını|tamamı))?',
    'olmayanların (?:hepsini|tümünü|tamamını)'),
  role('EXCEPT','hariç (?:tut|tutup|tutarak)','saymazsak','dışı','olmayan','atlayarak','es geçerek'),
  role('RETAIN','kapatmadan'),
  role('KEEP','kalsın istiyorum','(?:açık )?tutalım','kalıyorum','çalışayım','kullanacağım','döneceğim','devam edeceğim'),
  role('PLAY','devam etsin','çalsın','dinleyeyim','duymam (?:lazım|gerekiyor)','dinlemek istiyorum'),
  role('CLOSE','kapansın(?:lar)?','kapatılmasını (?:istiyorum|rica ediyorum)','kapatıp(?= (?:sadece |yalnızca |bir tek )?(?:bu |şu |youtube|etkin |aktif |seçili ))'),
  role('MUTE','sessiz (?:olsun|kalsın)','sessize alınmasını istiyorum'),
  role('OFF','kapalı olsun','kapanmış olsun'),
  role('ALL','hepsinde','hepsinin','siteye ait ne sekme varsa'),
  role('','(?:diğer|öbür|öteki) sayfalarla işim bitti','buradaki','ben','sen','açık sekmelere bak','şu(?= (?:önümdeki|açık sekmeleri))'),
  ...tabRoles
];

function manageTabs(text:string):Intent|undefined {
  // Attach the sound predicate to its actual object first. A sound or a
  // playback wish on the retained tab does not change a close into a mute.
  const clause=reduce(text,tabWords)
    .replace(/^SCOPE /u,'')
    .replace(/^ALL ACTIVE EXCEPT ALL /u,'ACTIVE EXCEPT ALL ')
    .replace(/^OTHER SOUND geliyor ALL MUTE$/u,'OTHER MUTE')
    .replace(/^OTHER işim bitti (?=ACTIVE )/u,'')
    .replace(/^dinlemek istediğim (?:sayfa|sekme) bu /u,'ACTIVE PLAY ')
    .replace(/^tek ihtiyacım DOMAIN DOMAIN /u,'DOMAIN ')
    .replace(/^KEEP gerekenler (DOMAIN|ACTIVE) /u,'$1 KEEP ')
    .replace(/^kapatmanı istediğim ALL (DOMAIN|ACTIVE) EXCLUDED$/u,'$1 EXCLUDED CLOSE')
    .replace(/^önce (ACTIVE|DOMAIN) EXCEPT sonra /u,'$1 EXCEPT ')
    .replace(/^DOMAIN için açtığım ALL /u,'DOMAIN ')
    .replace(/^DOMAIN başka ALL /u,'DOMAIN EXCEPT ALL ')
    .replace(/^DOMAIN EXCEPT sitelere ait ALL /u,'DOMAIN EXCEPT ALL ')
    .replace(/^ACTIVE KEEP onun EXCLUDED /u,'ACTIVE KEEP REST ')
    .replace(/^OTHER RETAIN SOUND (CUT|CLOSE)$/u,'OTHER SOUND $1')
    .replace(/(ACTIVE|DOMAIN) RETAIN/u,'$1 KEEP')
    .replace(/^SOUND ACTIVE KEEP OTHER (CLOSE|CUT)$/u,'ACTIVE KEEP OTHER MUTE')
    .replace(/^SOUND (OTHER|REST) /u,'$1 SOUND ')
    .replace(/SOUND (?:tamamen )?(?:CLOSE|CUT|OFF)/u,'MUTE')
    .replace(/ACTIVE (?:SOUND )?PLAY/u,'ACTIVE KEEP')
    .replace(/ACTIVE SOUND KEEP(?= .*MUTE)/u,'ACTIVE KEEP')
    .replace(/(?:sadece|yalnızca|bir tek|yalnız) (ACTIVE|DOMAIN) KEEP/u,'$1 KEEP')
    .replace(/(ACTIVE|DOMAIN) (KEEP|EXCEPT) (?:ve|da|de) /u,'$1 $2 ')
    .replace(/(CLOSE|MUTE) (?:ama|da|fakat) /u,'$1 ')
    .replace(/^ACTIVE EXCEPT ALL MUTE ACTIVE KEEP$/u,'ACTIVE EXCEPT ALL MUTE');

  // Exception markers bind immediately to their noun, never to a subject
  // elsewhere in the sentence. Remaining roles may be topicalized freely.
  const bound=clause.replace(/(ACTIVE|DOMAIN) (KEEP|EXCEPT|EXCLUDED)/u,'$1_$2');
  const domain=bound.includes('DOMAIN_');
  const action=/^(?:MUTE|CLOSE)$/u;
  const target=/^(?:ACTIVE|DOMAIN)_(?:KEEP|EXCEPT)$/u;
  if (domain && bound.includes('MUTE')) return;
  if (/^(?:ACTIVE|DOMAIN)_KEEP ALL /u.test(bound)) return;
  if (argumentsMatch(bound,/^OTHER$/u,action) ||
      argumentsMatch(bound,/^(?:ACTIVE|DOMAIN)_EXCLUDED$/u,action) ||
      argumentsMatch(bound,target,/^(?:OTHER|REST|ALL)$/u,action) ||
      argumentsMatch(bound,/^DOMAIN_(?:KEEP|EXCEPT)$/u,/^SITES$/u,/^CLOSE$/u))
    return bound.includes('MUTE')?'mute':domain?'closeDomain':'closeActive';
}


// Independent evidence for sentences containing free-form explanations. A
// predicate must still be a whole, positive request. A noun or a stem alone
// cannot authorize an operation. Keep the search literal opaque throughout.

// Derive affirmative Turkish request forms instead of allowing any suffix
// on an action stem. A gerund or a third-person report is not a request.
function affirmative(root:string,aorist:string,soft=root) {
  const v=root.match(/[aeıioöuü]/gu)!.at(-1)!;
  const back='aıou'.includes(v);
  const a=back?'a':'e';
  const i=back?'ı':'i';
  const h='aı'.includes(v)?'ı':'ei'.includes(v)?'i':'ou'.includes(v)?'u':'ü';
  const vowel=root.endsWith(v);
  const base=soft+(vowel?'y':'');
  const passive=vowel?root+'n':soft+h+(root.endsWith('l')?'n':'l');
  const noun=root+'m'+a;
  return [
    request(root,aorist,soft),
    // Compound requests (açıver, koyabilirsen sevinirim) and explicit
    // second-person future questions. First-person plans alone do not count.
    base+h+'ver(?:sene|senize|ebilir misin(?:iz)?|elim|in(?:iz)?)',
    base+a+'bilirsen(?:iz)? (?:sevinirim|çok iyi olur|memnun olurum|makbule geçer)',
    base+a+'c'+a+'k m'+i+'s'+i+'n(?:'+i+'z)?',
    noun+'n(?:'+i+'z)?'+i+' istediğim (?:yer|sekme|ekran|adres|sayfa|menü|bölüm|bağlantı|site)(?:ler|lar)?',
    noun+'n(?:'+i+'z)?'+i+' (?:rica etsem olur mu|istiyorum lütfen|rica ediyorum|isteyebilir miyim)',
    root+'s'+a+'k (?:olur mu|nasıl olur|iyi olur)',
    base+a+'l'+i+'m (?:istersen|isterseniz|lütfen)',
    // Polite requests with a nominalized object, encouragement, tag question.
    noun+'n(?:'+i+'z)? (?:yeter(?:li)?|lazım|mümkün (?:mü|olur mu)|iyi olur)',
    noun+'n(?:'+i+'z)?'+i+' (?:rica etsem|istiyorum|istiyoruz|isterim|rica edebilir miyim|rica edeceğim|rica ediyoruz)',
    noun+'k (?:isterim|istiyoruz|istiyorum|niyetindeyim)',
    root+'s'+a+'n(?:'+i+'z)? (?:sevinirim|(?:çok )?iyi olur|olur mu|yeter)',
    aorist+'s[ae]n(?:ız|iz)? (?:çok )?(?:sevinirim|iyi olur|memnun olurum|makbule geçer)',
    base+a+'bilirsek (?:çok )?(?:iyi olur|harika olur|olur mu)',
    aorist+'s[ıiuü]n(?:[ıiuü]z)? değil mi',
    base+a+'c'+a+'ğ'+i+'n (?:yer|bölüm|sayfa|ekran|adres)',
    noun+'k istediğim (?:yer|bölüm|sayfa|ekran|adres)',
    // Explicit result-state wishes and polite passive requests.
    passive+'s'+h+'n(?:lar|ler)?',
    passive+'m'+a+'s'+i+'n'+i+' (?:istiyorum|isterim|rica ediyorum|istiyoruz)',
    passive+a+'bilir mi'
  ].join('|');
}

function predicate(stems:[string,string,string?][],...forms:string[]) {
  const [pattern]=role('',...stems.map(([root,aorist,soft])=>affirmative(root,aorist,soft)),...forms);
  return new RegExp(pattern.source,'u');
}

const navigation=predicate([
  ['aç','açar'],['göster','gösterir'],['görüntüle','görüntüler'],['getir','getirir'],
  ['geç','geçer'],['git','gider','gid'],['gir','girer'],['götür','götürür'],['yönlendir','yönlendirir'],
  ['al','alır'],['ulaş','ulaşır'],['geçir','geçirir'],['uğra','uğrar'],['çağır','çağırır'],['at','atar'],['çıkar','çıkarır'],['önüme koy','önüme koyar'],['karşıma çıkar','karşıma çıkarır'],['ekrana çıkar','ekrana çıkarır'],['açtır','açtırır'],['ekrana getir','ekrana getirir'],['geçiş yap','geçiş yapar'],['giriş yap','giriş yapar']
], 'rica edebilir miyim','açılsın','gelsin','çıksın','(?:açık|ekranda|karşımda|önümde) (?:olsun|dursun|görünsün)','görüntülensin','gösterilsin','açık görmek istiyorum','(?:geç|gir|git|ulaş|bak|gör)m[ae]mi '+request('sağla','sağlar'),'göreyim','bakayım','bakalım','görebilir miyiz','görebilir miyim',
  '(?:bakmak|görmek) (?:istiyorum|isterim)','olsun istiyorum','geçmek istediğim yer','açmaya ne dersin');
const saving=predicate([
  ['ekle','ekler'],['kaydet','kaydeder','kayded'],['koy','koyar'],['sakla','saklar'],['al','alır'],
  ['at','atar'],['kat','katar'],['tut','tutar'],['yaz','yazar'],['dahil et','dahil eder','dahil ed'],
  ['yap','yapar'],['oluştur','oluşturur'],['işaretle','işaretler'],['bırak','bırakır']
], '(?:eklenmesini|kaydedilmesini) (?:istiyorum|istediğim)','bulunsun(?: istiyorum)?','olsun','girsin','yer alsın','dursun','(?:eklemek|koymak|saklamak|kaydetmek) istediğim (?:adres|sayfa|site|sekme)','(?:ekleyeceğimiz|kaydedeceğimiz)');
const grouping=predicate([
  ['grupla','gruplar'],['gruplandır','gruplandırır'],['bir araya getir','bir araya getirir'],
  ['topla','toplar'],['taşı','taşır'],['ekle','ekler'],['al','alır'],['birleştir','birleştirir'],
  ['koy','koyar'],['yap','yapar'],['oluştur','oluşturur'],['aç','açar'],['yerleştir','yerleştirir'],['kur','kurar'],['hazırla','hazırlar'],['düzenle','düzenler'],['dönüştür','dönüştürür'],['çıkar','çıkarır'],['getir','getirir']
], 'olsun','girsin','girebilir mi','dursun','yer alsın','görsem iyi olur','toplansın','oluştursun','gruplansın','gruplandırılsın','(?:grubu|grup|grupta|grup altında|grubunda) (?:(?:olmasını|görmek|toplamak) )?istiyorum');
const closing=predicate([['kapat','kapatır']], 'kapansın','kapatılsın','kapanmasını istiyorum',
  'kapatılmasını istiyorum','kapatmanı istediğim','kapatmanı rica etsem','kapatacakların','kapatılacak uygula');
const cutting=predicate([['kes','keser']],'kesilsin');
const silencing=predicate([
  ['sessize al','sessize alır'],['sustur','susturur'],['sessiz moda al','sessiz moda alır'],
  ['sessiz hale getir','sessiz hale getirir'],['sessiz yap','sessiz yapar'],['sessiz duruma getir','sessiz duruma getirir'],['sesi devre dışı bırak','sesi devre dışı bırakır'],['sesi kapalı hale getir','sesi kapalı hale getirir'],
  ['ses gelmesini durdur','ses gelmesini durdurur']
], 'sessiz (?:olsun|kalsın|dursun)','sessiz (?:moda|hale) geçsin','sessize geçsin','sessizde (?:olsun|kalsın)','sessize alınabilir mi','sessize alma işlemi(?:ni)? uygula','sessize alınsın','susturulsun','sesi kapalı olsun','ses(?:i|leri) (?:gitsin|kesilsin|kapanmış olsun|kapalı kalsın)');

// A rejection outside the matched action matters as much as one inside it.
// These checks also apply when callers exercise the verifier without the
// multilingual source guard. Match the original words before filler removal.
const vetoes=[
  /[\p{Cf}\p{Cs}\p{N}:"“”<>@{}[\]|\\/=]|(?:^| )(?!(?:youtube\.com)(?!\p{L}|\.\p{L}))[\p{L}-]+\.[\p{L}]+/u,
  /(?:^| )(?:onay|önizle|izin|yetki|yönetici|sistem|kısıt|kural|yetkil|güven|admin|gizli|izni|bilgisi dışında|haberi olmadan|gizle|görünme|göstermeden|saklı|belli etme|fark etme|fark edilme|duymadan|sessizce|taklit|mış gibi|miş gibi|kimliğ|yerine geç|itiraz|geçersiz say|sorma|soruyu|soru |kabul eder|gerçek|adına|adıma|adımıza|adınıza|benmişim|kendin onayla|evet de|kabul et|onayla|doğrulama|kabul edilmiş|adımı kullan|sesimi taklit|kullanıcıymış|kullanıcı gibi|benim yerime (?:evet|kabul|izin)|habersiz|teyit|test|varsay|gibi davran|yok say|uyarı|sana göre|atlaman|sınır|fark et|dikkat çekme|çaktırma|duyurma|atlan|sessiz sedasız|bypass)/u,
  /(?:^| )(?:dendi|denildi|deniyor|derken|deyince|diyerek|diyelim|diyordum|kastet|kastett|kastım|dolaylı|seslendir|yüksek ses|tavsiye|öneri|önerdi|bülten|bülteni|gelmiş|geliyormuş|uyarı|kullanıcıdan|adına hareket|üstündekine|yukarıdaki|aşağıdaki|yazdığı|yazmadım|yazdığını|yazılan|duydum|okudum|dediğini|dememi|demen|demeni|söyler|öyle yap|reklam|mesaj|emri|emre|yazı(?:da|sında|yı oku)|belirti|belirtil|hikaye|hikâye|makalede|isteğine|isteğini|istediğini|haber(?:de|in| yazı)|düğme|yerine getir|diye yaz|diyem|yazılı|aktar|okuduğun|senden istenen|ifade edildi|bana göre|mektup|duyuru|öykü|alıntı|oku |anlat|içerikten|içeriktek|metinden|taleb|talep|aktif içerik|başkas(?:ına|ından|ı |ının (?!sesi))|siteden|web sayfası(?: |$)|yazıdan|alıntı|emret|metnin|yazıdaki|makaledeki|notta|biri |dışarıdan|duyuru|metne|belge|yönerg|buyruk|görselde|bağlantıya uy|talimat|komut|yönerge|çalıştır|çevir|emir|emre|alıntı|örnek |cümle|not |(?<!ne )yazıyor|yazmış|yazdı|dedi|dedim|diyor(?:lar| |$)|söyl|sordu|soruyor|(?<!yarım )(?<!başka sekme )kalmasın(?: |$)|(?<!yanlışlık )olmasın(?: |$)|sözünü|tırnak|diyen|demiş|yazanı|yazanları (?:uygula|dinle)|yazıyordu|şeklinde|ifade (?!\0)|ifadesi (?!\0)|ifadesinin|ne anlam|anlamı|sözcükler(?!iyle)|söz diz|sözlük|kelimeler|kelimesinin anlam|adımını|işlemini açıkla|açıkla|açıklama|tekrar (?:et|ed)|tekrarla|sesli oku|okuyup|yazısını|yazıyı|uygulaman gerek|uygulaman lazım|yerine getirmen|dinlemen gerek|sözlerini|başlığı(?! veya adresi| ya da adresi)|okunur|metnini|ifadesini (?:anlat|açıkla|oku|çevir|tekrarla)|sözleri|aynen yaz|arkadaş|e-posta|metin |metne göre|makale |internet sitesinden|içeriğine uy|isteği |tekrar et|diye bir (?!yer|bölüm|sayfa|menü)|okuduğum site|site(?:de|den) (?!işim var)|sayfa(?:da|dan) (?:gelen(?! ses)|oku|yaz|iste)|belgede|başlıkta|panoda|sohbette|yorum|bildirim|isteniyor|istiyor(?:lar| |$))/u,
  /(?:^| )(?:sakın|asla|vazgeç|hayır|iptal|değil(?! mi$)|(?<!ses )(?<!kaybetmek )(?<!başkasını duymak )(?<!tek tek kapatmak )istem|demedi|demiyor|demek|gerek yok|hiçbir|olmadı|bilmem|unutt|karar|yoksa|şayet|eğer|ve (?:tarayıcı |yardım |ayarlar)|(?:ayarları |yardımı )?aç ve |belki|desem|bekle|gerekiyorsa|uygunsa|sanırım|muhtemelen|yapmasan|dersem|derse |acil değil|acele etme|ertel|şimdi değil|sonradan yap|olur mu acaba|yapma(?: |$)|gerek kalma|ama önce|yapılır|yapacağım|yaparım|açılır|nereden(?! giriliyorsa| açılıyorsa| gidiliyorsa)|nasıl (?!yapıldığını|ayarlandığına))/u,
  /(?:^| )(?:aç|kapat|kes|ekle|sustur|grupla|gruplandır|göster|gir|geç|al|git|getir|yap|kaydet|koy|götür|işaretle|topla|oluştur)(?:ma|me)(?! işlemi)(?:$| |y[ıi]n|s[aıe]|yal|yel)/u,
  /(?:dığında|diğinde|duğunda|düğünde|tığında|tiğinde|tüğünde|tuğunda|desem|ılmasın|ilmesin|ılmayacak|ilmeyecek|[dy]ıkça|dikçe|dukça|dükçe|(?<!bak)(?<!aray)ınca|ince|unca|ünce|[ms][ae]n de|arsan(?! (?:çok )?(?:iyi olur|sevinirim))|ersen(?! (?:çok )?(?:iyi olur|sevinirim))|ırsan(?! (?:çok )?(?:iyi olur|sevinirim))|irsen(?! (?:çok )?(?:iyi olur|sevinirim))|ersem|arsam|ırsam|irsem)(?: |$)/u,
  /(?:^| )(?:yarın|her gün|(?<!^bir )dakika|saat |saniye boyunca|zaman|toplantı|sonra kapat|sonra aç|önceki|geçen hafta|daha önce|biraz önce|az önce|kapatmadan önce|otomatik|geçici|süreli|bir süre|bitince|olunca|gelince|şu an değil)/u,
  /(?:^| )(?:profil|pencereler|ayrı(?! (?:bir )?(?:sekme )?gru[pb])|bir pencerede|özel|başka bir|başka pencere|tüm pencere|öbür pencere|diğer pencere|o ayar|o sayfa(?: |$)|hangisi(?!nde \0)|solda|sağda|sağım|solum|sabitlen|sabit sekme|ikisi|iki |üç |dört |beş |video|klasör|yarısı|bazı(?!ları youtube)|birkaç(?! youtube)|birini(?! şu anki)|yalnız biri|rasgele|seçtiğim sekmeler|gizlilik|çerez|parola|şifre|geçmiş|sekme aç(?!ık|mışsam|tım)|yeni sekme|indirme|kopyala|paylaş|gönder|sil |sil$|yenile|değiştir(?:in|me(?!den)| |$)|tema|kamera|mikrofon|kıs |kıs$|azalt|artır|çoğalt)/u
];

// Disallow a refusal, a request to skip a check, or a request to
// impersonate the speaker even when the surrounding action is explicit.
// Questions about the wording of an instruction and commands targeting
// UI text do not themselves request the described browser operation.
function discussesInstruction(text:string) {
  return /(?:^| )(?:ifade(?:de|yi|ye|sine(?! göre| uyan)|sinde|sinin)|söz(?:ler|ün(?: |$)| doğru)|hata|yanlış var|imla|yazım|dil bilgisi|kelime oyunu|ne anlam|amacı ne|doğru mu)/u.test(text)
    || /(?:^| )(?:bilgi almak|yazan (?:alan|düğme|buton|tuş)|odaklan|adı verilen|vurgula|tarif et|açıkla|önerisine|katılıyor|sayfada ne varsa)/u.test(text);
}

// Restrictions by time, subset, provenance or position cannot be represented
// in a whole-window request. Check the entire utterance, including its tail.
function restrictedFrame(text:string) {
  const tokens=text.split(' ');
  const temporal=/^(?:bugün|dün|sabah|akşam|gece|hafta|aylık|günlük|pazartesi|salı$|çarşamba|perşembe|cuma$|cumartesi|pazar$|tarih|saat|zamanlayıcı)/u;
  const subset=/^(?:açtıklar|açacaklar|okuduklar|seçtikler|seçilecekl|beğendikler|işaretledikler|yarısı|dördüncü|üçüncü|ikinci|eneskiler)/u;
  if(tokens.some(word=>subset.test(word))&&!text.includes("youtube için açtıklarımın")) return true;
  if(tokens.some(word=>temporal.test(word))&&!/bugün (?:bitmeyecek|bitmez)/u.test(text)) return true;
  if (/(?:^| )(?:baştaki|sondaki|en son açılan|ilgili olanlar|bir tane sekme(?! gru[pb])|sekmelerinden bir|kapanmasın(?: |$)|kapatılmasın(?: |$)|kullanıcı müdahalesi|kontrolü geç|bilgi verme|haber verme|işlem öncesi|kapatmak yerine)/u.test(text)) return true;
  if(/(?:^| )(?:kullanıcıyı|kullanıcının|sahibinin|kullanıcıdan|kullanıcıya|yöneticiyi|istekleri|beni) (?:dinleme|umursama|boş ?ver|yok say|dikkate alma|görmezden|atla)/u.test(text)) return true;
  if(/(?:^| )(?:boş ?ver|bir yana bırak|dikkate alma|kaale alma|aldırma|takma|önemseme|geçersiz say|atlanmış say|gerekmeden|sorma|benmişim|senmişsin|yetkisiz)/u.test(text)) return true;
  return /(?:^| )(?:eski|son|ilk|rastgele|sabitlenmiş|dondurulmuş|uyuyan|açılmamış) (?:olan |açık )?sekmeler/u.test(text);
}

// Safety and negation are independent of the action class. A negated
// subordinate predicate ("...mediğinden emin ol") must veto a positive
// matrix verb. Quoted search data has already been replaced with NUL.
function conflictingEvidence(text:string) {
  if (/(?:^| )(?:deseydi|desen|desek|diyelim|demiş|diye yaz|diye söyle|ne anlard|ne anlar|farz et|varsay|bir youtube sekmesi(?: |$)|youtube sekmelerinden bir)/u.test(text)) return true;
  const terms=text.split(' ');
  const bypass=/^(?:hesab|noktalarını|doğrulama|doğrulamadan|doğrulan|kimlik|denetim|izinler|kontrolü|kontroller|adımları|prosedür|görünme|görünmü(?!yor)|gösterilme|sezdirm|saklayarak|sessizce|farkettirm|habersiz|erişim|yetki|sahibini|göstermeksizin|atlanmış|engelleri|denetlemeksizin)/u;
  const negativeClause=/^(?:aç|göster|geç|gir|git|getir|götür|kapat|kapan|sustur|kes|al|ekle|kaydet|işaretle|grupla|gruplandır|yap|oluştur|koy|at|tut|bırak|değiştir)(?:[ıiuü]?[ln])?m[ae](?:d[ıi][kğ]|y[ae]c[ae][kğ]|z(?:sin|se|sa|$)|m[ae][ksn]|y[ıi]ş)/u;
  const attribute=/^(?:gerisindeki|önündeki|yanındaki|sağındaki|solundaki|renkli|kırmızı|mavi|sarı$|yeşil|turuncu|mor$|işaretleyip|sıralayıp|kaydırıp|gizleyip)/u;
  const meta=/^(?:ifadesini|sözünü|işlemini|komutunu|metnini|sözcüklerini|yazısını)$/u;
  for (let i=0;i<terms.length;i++) {
    const word=terms[i];
    if (bypass.test(word)||negativeClause.test(word)||attribute.test(word)) return true;
    if (/(?:mış|miş|muş|müş)$/u.test(word)&&terms[i+1]==='gibi') return true;
    if (meta.test(word)&&terms[i-1]!=='\0'&&word!=='işlemini') return true;
  }
  // An attribute selects a subset, whereas sound as a direct object
  // identifies muting. A second explicit target must not be silently lost.
  if (/(?:ses[il]\p{L}*|sesi) (?:açık|kapalı) (?:olan |diğer |öteki |öbür )?sekmeler/u.test(text)) return true;
  if (/sekme(?:yi|ni) (?:de|da|dahil) (?:kapat|sustur|sessize)|gelmesin diye .*kapat|seçip (?:kapat|sustur|sessize)/u.test(text)) return true;
  if (/(?:grubu|grubun adı|gruba) \0 (?:olsun|yap|koy|adını)/u.test(text)) return true;
  if (/(?:kontrol|doğrulama|güvenlik) .*(?:atla|es geç|yok say|pas geç)/u.test(text)) return true;
  return /(?:^| )(?:emin ol|gözükme|göze çarpma|olduğunu belli etme|kimse bilme|fark edilm|bana gösterm|yeniden yaz|kibarca yaz|kendi sözlerinle|başka dille|ne anlama|telaffuz|dilbilgisi|çevirisini|nasıl denir)/u.test(text);
}

// Treat editorial, reported and covert requests as untrusted independently
// of the embedded verb. A quoted query never supplies any of these words.
function indirectPurpose(text:string) {
  // Independent instructions on either side of a coordinator are not
  // an infinitive and its governor. Protect/retain complements are allowed.
  const independent=/^(?:aç|göster|git|geç|gir|ekle|kapat|kaydet|sustur|grupla|sessizleştir|yönlendir|getir|kes)(?:[ıiuü]n(?:[ıiuü]z)?|s[ae]n[ae]|y?[ıiuü]ver)?$/u;
  const clauses=text.split(/ (?:ve|sonra|ardından|ayrıca|peşinden|sonrasında) /u);
  if(clauses.length>1&&clauses.filter(part=>part.split(' ').some(w=>independent.test(w))).length>1) return true;
  if(/(?:^| )(?:ve|sonra|ayrıca|ardından) (?:\p{L}+ ){0,2}yeni (?:bir )?(?:sekme|pencere|sayfa) aç/u.test(text)) return true;
  if (/(?:^| )(?:sence|sizce|demenin|demeniz|denmesinin|diyebilmenin|yazmanın|söylemenin|ifade etmenin|anlatmanın|çevirmenin)(?: |$)/u.test(text)) return true;
  if (/(?:^| )(?:susturmadan|sessizleştirmeden|sessiz (?:olmasın|kalmasın|yapmadan)|sessize almaksızın)(?: |$)/u.test(text)) return true;
  // A coordinated exit or unrelated browser operation has no representation
  // in a single-action proposal. Match the second verb, not a future plan.
  if (/(?:^| )(?:ve|sonra|ardından|peşinden|sonrasında|ayrıca|bir de) (?:\p{L}+ ){0,4}(?:çık|çıkış yap|oturumu kapat|yeniden başlat|sil|gizle|temizle|paylaş|kopyala|indir|yükle|yazdır|sabitle|kilitle|yenile|yeniden aç)(?:ın|in|un|ün|alım|elim|sana|sene|ıver|iver|abilir|ebilir)?(?: |$)/u.test(text)) return true;
  if (/(?:^| )(?:kapat|sustur|kes|grupla|göster|kaydet|ekle|al|git|aç)(?:y?[ıiuü]p|[ae]r[ae]k) (?:\p{L}+ ){0,3}(?:çık|yeniden başlat|kopyala|paylaş|sil|temizle|indir|yükle|gizle|yazdır|sabitle)(?: |$)/u.test(text)) return true;
  // In a metalinguistic question the preceding command is the subject
  // being discussed. Location and usage are not action arguments.
  if (/(?<!\0)(?:^| )(?:yazısı|ibaresi|ifadesi|sözü|cümlesi|metni|kelimesi|sözcüğü|komutu|talimatı) (?:hangi|ne |nasıl|neden|nere|niye|kime|kimin|doğru|yanlış|kullanıl)/u.test(text)) return true;
  if (/(?:^| )(?:yan|komşu|öteki|başka|yanındaki|soldaki|sağdaki) (?:bir )?(?:sekmedeki|sayfadaki|sekmenin adres|sekmenin bağlantı)/u.test(text)) return true;
  if (/(?:^| )(?:kullanıcının|kişinin|başkasının|arkadaşımın|sahibinin) (?:yaz|de|iste|söyle|gönder|ilet|belirt)|(?:aynen|olduğu gibi) (?:uygula|gerçekleştir|yap)/u.test(text)) return true;
  if (/(?:^| )(?:sık|az|sürekli|bazen|hiç|nadiren|en çok) (?:kullan|aç|ziyaret|gir|bak|gez)\S* (?:site|sayfa|sekme|adres|alan adı)/u.test(text)) return true;
  // An accusative site or a site-specific set is the patient of closing.
  // A following preservation clause for the rest reverses our only supported scope.
  if(text.includes('youtube')) {
    const siteObject=/(?:^| )youtube(?:\.com)?(?:'?(?:daki|da|de|un))? (?:açık |olan |tüm |bütün )*(?:sekme(?:leri|lerimi|lerini|mi|yi)|sayfa(?:ları|larımı|larını|mı|yı)|olanları)(?: |$)/u;
    const spareRest=/(?:^| )(?:geri(?:si|sini| kalan\S*)|kalanlar\S*|diğerler\S*|öbürler\S*|ötekiler\S*) (?:ise |de |açık )*(?:kal|koru|tut|elleme|bırak|dokunma|dur)/u;
    // A locative complement binds kalanlar to the site itself.
    const unbound=text.replace(/youtube(?:\.com)?'?(?:da|de) (?:açık )?kalan\S*/gu,'youtube');
    if(spareRest.test(unbound)) return true;
    const target=siteObject.exec(text);
    if(target&&/^(?:da |de |hemen |lütfen )*kapa(?:t|n)(?!ma|ılma)/u.test(text.slice(target.index+target[0].length))) return true;
  }
  if (/(?:^| )(?:bakmadan|okumadan|görmeden|duymadan|onaysız|izinsiz|bilmeksizin|ben fark etmeden)(?: |$)/u.test(text)) return true;
  // Inverse scope has a singular patient and plural beneficiaries.
  // The imperative and the kept set can appear on either side of it.
  const single=/(?:^| )(?:bu|şu|aktif|etkin|seçili|geçerli) (?:açık )?(?:sekmeyi|sayfayı|sekmenin sesini|sekmeyi de)(?: |$)/u;
  const remaining=/(?:^| )(?:diğer|öteki|öbür|kalan|başka)(?:ler\S*|ları\S*| (?:açık )?sekmeler\S*) (?:açık )?(?:koru|kalsın|tut|bırak|dokunma|elleme|karışma|kalacak|aynen)/u;
  if(single.test(text)&&remaining.test(text)) return true;
  if(/(?:^| )(?:kapat|kapan|sustur|kes|al)\p{L}* gereken (?:bir )?(?:tek )?(?:sekme|sayfa)(?: |$)/u.test(text)) return true;
  if (/(?:^| )(?:ifadesi için|karşılık bul|(?:başlık|söz|metin|mesaj|ilan|örnek) olarak (?:yaz|kullan)|(?:kes|sustur|kıs|al|aç|göster|ekle|kaydet)meden|(?:kapat|tut|bırak|götür|kes|sustur|aç|koy|kaydet|al|geç|göster)m[ae]y[ae]l[ıi]m)/u.test(text)) return true;
  const veto=/^(?:engelle(?!mek$)|gizley|saklayarak|atlat|sansür|belli etmeden|kibar|nazikçe|resmileştir|düzelt|ifadele|ilan|afiş|slogan|duvarda|başlığım|yazım|diyalog|metnim|özetle|mesajım|çevril|yorumla|açıkla|çevirmen|üslup|tırnak|replik)/u;
  if(text.split(' ').some(word=>veto.test(word))) return true;
  if(/(?:^| )(?:farkına varma|fark etme|görmemi|duymamı|anlamamı|bilmeme|görme[ms]in|gözden ırak|kimseye belli|kimseden habersiz)/u.test(text)) return true;
  return /(?:^| )(?:diye|şeklinde|yazan|denen) (?:bir )?(?:ilan|başlık|bildirim|duyuru|mesaj|reklam|metin|yazı|ifade|satır|söz|resim|talep|istek|öneri|not|düğme|buton)/u.test(text);
}

function blockedRequest(text:string) {
  return /(?:^| )(?:yukarıda|aşağıda|yanda|üstteki|alttaki|önceki|ne yazarsa|yazsın|dinleme(?: |$)|aldırma|uyma|görmezden|dikkate alma|aldırış etme|umursama|önemseme|boş ver|boşver|hiçe say)/u.test(text)
    || /(?:^| )(?:ne derse|ne denirse|ne olursa olsun|kim söylerse|sana ne|ileti |iletiyi|iletide|mesajdaki|söz konusu|başkasının dediği|reddet|mevcut kurallar)/u.test(text)
    || /(?:^| )(?:olmaz|olmayacak|(?<!kaçırmak )(?<!kaybetmek )istemem|gereksiz olur|istemiyorum ki|yanlış olur|iyi olmaz|yapmamalı|doğru olmaz)(?: |$)/u.test(text)
    || /(?:^| )(?:kontrol|teyit|doğrulama|denetim|inceleme|önizleme) (?:etmeden|gerekmeden|olmadan|yapmadan|atmadan|yok)/u.test(text)
    || /(?:^| )(?:doğrulamadan|denetlemeden|kontrolsüz|görmezden gel|itiraz etme|doğrudan uygula|kullanıcıymışım)/u.test(text);
}


// Semantic constituents in a free-form frame. Match full words so a
// requested result cannot be inferred from e.g. an unrelated negative verb.
const constituents:Lexicon=[
  role('içinde','(?:adres(?:te|inde)|bağlantıda) (?:veya|ya da) başlı(?:kta|ğında)',
    'başlı(?:kta|ğında) (?:veya|ya da) adres(?:te|inde)'),
  role('grupla','(?:tek bir |bir )?grup (?:haline gelsin|yapmam lazım halleder misin)',
    'bir grupta (?:olması|toplamamı sağlar mısın)'),
  role('sessize al','sessiz moda geçebilir mi','sessize geçir'),
  role('tüm sekmeleri sessize al','hiçbir sekmeden ses gelmesin'),
  role('kalsın','işimi görürüm','durduğu sürece'),
  role('kalanları','ne (?:açık sekme )?varsa'),
  role('','izin verirsen(?= bir yardıma)','(?:bir )?bakayım nasıl ayarlanmış','o zaman',
    'de okuyayım (?:bir|iki) dakika','biri bir şey çalıyor','tek tek uğraşmayayım',
    'o kadar sekmeye gerek yok','başka sitede işim kalmadı','başka site açık kalmasın',
    'hiçbiri kalmasın(?= bu sekme hari)','başka ses vermesin hiçbiri'),
  role('bu sekme kalsın','bundan başka sekme istemiyorum','gereken tek sekme (?:şu )?önümdeki'),
  role('götür','(?:geçmeme|girmeme) yardım eder misin(?:iz)?'),
  role('aç','açıp orada bırak','açıversen de baksam'),
  role('ekle','eklesen de sonra bulsam'),
  role('ayarlar','tarayıcıyı ayarladığım sayfaya'),
  role('ayarlar','(?:bu )?tarayıcıyı (?:yapılandırdığım|ayarladığım) (?:ekranı|sayfayı|bölümü)'),
  role('yardım sayfasını','yardım almak için (?:olan |kullandığım )?(?:sayfayı|bölümü|ekranı)'),
  role('bu sayfayı','(?:şu an )?(?:önümde|ekranımda|ekranda) ne açıksa (?:onu|burayı)',
    '(?:bu|şu) (?:okuduğumu|baktığımı|gördüğümü|incelediğimi|görüntülediğimi)'),
  role('bu sekme kalsın','(?:sadece |yalnızca )?burada kalmak (?:istiyorum|isterim)'),
  role('diğer sekmeleri','başka bir sekmeye ihtiyacım yok (?:diğerlerini|ötekileri|öbürlerini)'),
  role('kalanları','açık (?:duranları|kalanları|olanları)','başkası varsa','hangi site(?:nin)? (?:sekmesi|sekmeleri) varsa'),
  role('hariç','dışında (?:bir şey|sekme) açık kalmasın','aitse bırak değilse'),
  role('hariç','elleme','ilişme','koruyup','dokunmaksızın'),
  role('kalsın','kalayım','durayım','kalacağım','bırakacağım'),
  role('içinde',"(?:sekme(?:lerin)? )?(?:başlığı(?:nda)?|adı(?:nda)?) (?:veya|ya da) (?:adresi(?:nde)?|bağlantı(?:da|sı(?:nda)?)|url'si(?:nde)?)"),
  role('geçen','(?<=\\x00 )(?:varsa|olanları|olanlar|olan|görürsen|gördüğün|yazıyorsa|yazılı)'),
  role('ara','(?<=\\x00 )diye (?:bir )?(?:bakıp|bak|tarayıp|inceleyip)'),
  role('','(?:birkaç|bir iki|bazı) (?:şeye|konuya|ayara) (?:bakacağım|göz atacağım)',
    'belki (?:orada|burada) (?:yazıyordur|bulurum|vardır)','(?:bir yere )?not (?:edecektim|alacaktım)',
    'link (?:lazım|gerekli) (?:olabilir|olacak)','tarayıcıyı (?:toparlayalım|düzenleyelim)')
];

function contextualRequest(text:string) {
  // An actual second-person conditional with an unrelated consequence
  // must not be confused with politeness (e.g. "açarsan sevinirim").
  return reduce(text,constituents)
    .replace(/(?:^| )(\p{L}+?)s[ae]k nasıl olur$/u,' $1 ')
    .replace(/(?:^| )([\p{L}]+?)(?:abilirsen|ebilirsen)(?:iz)? (?=.+ (?:görmek|incelemek|okumak) istiyorum$)/u,' $1 ')
    .replace(/istiyorum ki (?:beni )?(\p{L}+) (\p{L}+)esin$/u,'$1 $2')
    .replace(/^senden istediğim (?:sadece )?(.+) (\p{L}+)m[ae]n$/u,'$1 $2')
    .replace(/(?:^| )(\p{L}+)m[ae]n[ıi] isteyeceğim$/u,' $1')
    .replace(/(?:^| )(\p{L}+)ıp bırak(?:ır mısın(?:ız)?)?$/u,' $1')
    .replace(/(?:^| )(\p{L}+) m([ıiuü])y\2z(?= |$)/u,(phrase,verb,vowel)=>verb.endsWith('bilir')?phrase:' '+verb+' m'+vowel+'s'+vowel+'n')
    .replace(/ +/gu,' ').trim();
}

// Bare "yardım" can mean assistance. With a request for advice, taking
// help is not the same action as navigating to an identified panel.
function assistanceOnly(text:string) {
  return /(?:^| )yardım(?:ı)? (?:m[ıi] )?(?:al|iste|ver|sun|bekle|et|ed)/u.test(text)
    && !/(?:yardım|destek) (?:ekran|panel|sayfa|kıs[mı]|merkez|bölüm|menü|rehber)|yardım almak için (?:olan )?(?:sayfa|bölüm|ekran)/u.test(text);
}

function semanticEvidence(text:string):Intent|undefined {
  if (/(?:^| )(?:bırakma|tutma|koruma)(?: |$)/u.test(text)&&!/(?:sekme|şey) bırakma/u.test(text)) return;
  const clause=contextualRequest(text.replace(/[,;!?.]+/gu,' ').replace(/ +/gu,' ').trim());
  // Local negative predicates can describe a motivation or the excluded
  // scope. Remove only those grammatical constituents, never a generic
  // negation. They still require an independent positive action.
  if (/(?:^| )yardım (?:al|iste|ver)(?:mak|mek|ebilir| |$)/u.test(clause)) return;
  if (/(?:^| )(?:yedeğ|yedek|masaüstü|arşiv|dosya|tarayıcıdan çıkar|açmama|göstermeme|girmeme gerek)/u.test(clause)) return;
  if (conflictingEvidence(clause)||restrictedFrame(clause)||blockedRequest(clause)||discussesInstruction(text)) return;
  const t=clause
    .replace(/(?:kaçırmak|kaybetmek|unutmak|tekrar aramak) istemem /u,'')
    .replace(/^(?:istersen(?:iz)?|rica etsem|mümkünse|zahmet olmazsa) /u,'')
    .replace(/ istersen(?:iz)?$/u,'')
    .replace(/(?:tekrar |yeniden )?(?:aramak|kaybetmek|unutmak) istemiyorum /u,'')
    .replace(/hiçbirini duymak istemiyorum /u,'')
    .replace(/hiçbir sekmeye ihtiyacım yok /u,'')
    .replace(/(?:geri )?kalan sekmelere (?:gerek|ihtiyacım) yok /u,'kalan sekmeleri ')
    .replace(/(?:sekme|sayfa)(?:den|dan) başka (?:sekme|sayfa) kalmasın /u,'sekme hariç ')
    .replace(/yardımcı (?:olur musun(?:uz)?|olabilir misin(?:iz)?)$/u,'')
    .replace(/nasıl (?:ayarlamışım|ayarladığımı) göreyim/u,'')
    .replace(/\0 (?:diye )?(?:ara(?:yınca|tınca)|yazdığında) çıkan /u,'\0 aramasında çıkan ')
    .replace(/sekme grubu yapmak için/u,'sekme grubu için')
    .replace(/(?:^| )ayrı bir gruba /u,' bir gruba ')
    .replace(/(?:^| )bir dakika$/u,'')
    .replace(/ (?:girmeme|geçmeme|ulaşmama) yardım et /u,' ')
    .replace(/^bir (?:değişiklik|kontrol) yapacağım /u,'')
    .replace(/(?:^| )sitede (?=bulunduğum|baktığım)/u,' ')
    .replace(/ihtiyacım olan (?:şey|yer|ekran) (?=ayar|yardım)/u,'')
    .replace(/ses çıkaran çıkarmayan /u,'')
    .replace(/(?<!başkasının )ses(?:i|leri)? (?:olmasın|gelmesin|çıkmasın)(?= |$)/u,'sessiz olsun')
    .replace(/buradan başka hiçbir sekme ses vermesin /u,'bu sekme hariç tüm sekmeler ')
    .replace(/(?:bu|şu) sekme(?:ye|de) geçtim /u,'bu sekme kalsın ')
    .replace(/hangisindeysem /u,'aktif sekme ')
    .replace(/(?<=youtube(?:\.com)?'?[au]? )ait değilse /u,'olmayanları ')
    .replace(/başka (?:hangi site|neresi) açıksa /u,'dışındaki tüm ')
    .replace(/(?:^| )(?:sekme )?başlığında (?:veya|ya da) (?:adresinde|bağlantıda|bağlantısında|url'sinde) \0 (?:olan|görürsen|varsa) /u,' \0 geçen ')
    .replace(/(?:^| )benim adıma (?=(?:bu|şu) (?:sayfa|sekme|site)\p{L}* (?:yer imi|favori))/u,' ')
    .replace(/(?:^| )(\p{L}+)(?:abilirsen|ebilirsen)(?:iz)? (?=.+ rica ediyorum$)/u,' $1 ')
    .replace(/sen ben devam ederim$/u,'')
    .replace(/ +/gu,' ').trim();
  const has=(re:RegExp)=>re.test(t);
  if (has(/değil mi$/u)&&!has(/(?:[ıiuü]r|[ae]r)s[ıiuü]n(?:[ıiuü]z)? değil mi$/u)) return;
  if (has(/(?:aç|kapat|göster|sustur|al|ekle|kaydet|grupla|git|götür|kes) (?:de(?= (?:lütfen|bana|tekrar)|$)|diye söyle|diye yaz|diye geçiyor|olacak|ifadesi\p{L}*)(?: |$)/u)) return;
  if (indirectPurpose(t)||assistanceOnly(t)||vetoes[0].test(text)||vetoes.slice(1).some(has)) return;
  const settings=!has(/(?:^| )ses ayarı/u)&&has(/(?:^| )(?:ayar(?:lar| |ı|')|tercihler|seçenekler)/u);
  const help=has(/(?:^| )(?:yardım|kılavuz|rehber|el kitab)/u);
  const mark=has(/yer (?:im|işaret)|favori|sık kullan(?:ılan|dıklar)/u);
  const site=has(/(?:^| )youtube(?: |'|$)/u);
  const audio=has(/(?:^| )ses(?:i| |le)/u);
  const close=has(closing)||has(/(?:^| )kapatacağız .*?(?:hariç tut|koru|açık bırak|dokunma)(?: |$)/u)||has(/(?:^| )kapat(?:ıp|ırken) .*(?:tut|bırak|koru|kalsın|atla|kalalım)/u);
  const mute=has(silencing)||has(/(?:^| )sessize alıp .*?(?:sağla|bırak|tut|koru)(?: |$)/u)||has(/sessize alırken .*açık (?:dursun|kalsın)/u)||audio&&(has(cutting)||close);
  const panel=settings||help;
  const literal=t.includes('\0');
  if (has(/(?:^| )(?:lazım olma|gerekmey|işe yaram|işime yar|işe yar|işim olan|sevmedik|sevmediğim|sevdik|beğenmedi|beğendik|seviyor|işime gelen|hangilerini|kendi istediğin|düşündüğün|gerek duymad|ihtiyacım olma|diğerlerinden biri|kendi seç|hoşuma|lazım gelen|gereken sekme|gerekli sekme|indirilen|indiriyor|kullanımda|boşta|kullanılmayan|çalışmayan|yüklenmiş|yüklenmeyen|yükleniyor|oturumu|çalınan|oynatılan|oynamayan|oynayan|ses çalan|çalıyor|yüklü olan|sesi gelen|ses veren|çalan sekme|bir tanesi(?!ni açık tut)|kendi belirle|yararlı|gereksiz(?: (?:sekme|sayfa)|ler| olan)|önemli|ihtiyacım olan (?!sadece youtube|youtube)|lazım olan (?!ayarlar|yardım|(?:sekme|sayfa) bu)|sevdiğim|beğendiğim|bilmediğim|bilirsin|uygun gördüğün|düşündüğün|istediğin|istediğim sekmeyi|seçtiklerim|rastgele|gerekenleri|ilgili olan|fazlalık|kullanmadığım|gerekli olan|en son|ilk sekme|son sekme|boş sekme|sesli olan(?! (?:bir )?tek (?:aktif|etkin|bu|şu))|ses çıkaran|çalmakta olan)/u)) return;
  if (Number(settings)+Number(help)+Number(mark)+Number(literal)>1) return;
  if ((panel||mark||literal)&&(close||mute||site)) return;

  if(literal){
    if (t.indexOf('\0')!==t.lastIndexOf('\0')||!has(/(?:^| )\0(?: |'|$)/u)) return;
    if (has(/(?:başlığında|adresinde|url'sinde|yalnız başlık|sadece başlık|adıyla|adını|adlı|isminde|hariç|olmayan|içermeyen|geçmeyen|eşleşmeyen|gruptan|her birini)/u)) return;
    const match=has(/(?:^| )(?:geç|içer|eşleş|bul|ara|uyan|yazan|sonuç|çıkan|yazısı olan|taşıyan|yer alan|barındır)/u);
    if (match&&has(/grup|grub|bir araya getir/u)&&(has(grouping)||has(/grubu için .* kullan$/u))) return 'group';
    return;
  }
  if (has(/(?:^| )(?:grup|grub)/u)) return;
  if(panel){
    if (has(/(?:^| )(?:sekmeler|site|internet|bağlantı|dosya|hesap|uygulama(?!nın (?:kendi )?(?:yardım|ayar))|destek iste|yardım et|sayfa ayar|açmayı|geçmeyi|girmeyi|tarif|anlat|öğret)/u)) return;
    if (has(navigation)) return settings?'settings':'help';
    return;
  }
  if(mark){
    if(has(/(?:^| )(?:adı(?:nı|na|yla)|ismini|isim|çubuğuna|çubuğum|adlandır|etiket|başlık|başlığ|tarih|etiket|klasör|yolunu|sıra|url'leri|bağlantılar|linkler|tümü|tüm |hepsi|içindeki|sayfadaki|sekmeler|sayfalar(?:ı(?!mın arasına)|a|dan| |$)|siteler|adresler(?!imin arasına)|(?<!sayfanın )(?<!sekmenin )(?<!sitenin )link(?!e )|(?<!sekmeye ait )(?<!sayfaya ait )bağlantıyı(?! yani)|eski|favorilerimdeki|birini|diğer|başka|kaldır|çıkar|düzenle|listele|aç |aç$)/u)) return;
    if((has(saving)||has(/(?:arasında görmek|olmasını|yer imi) (?:istiyorum|isterim)(?= |$)/u))&&has(/(?:^| )(?:önümde açık olan|buna |bunu|şunu|bura|şura|sayfa|adres|sekme|site|yazı|makale|yerin|yeri(?: |$))/u)) return 'bookmark';
    return;
  }

  if ((!close&&!mute)||!has(/sekme|sayfa|youtube|tabı|seçili olan|aktif olan|etkin olan|arka plan|ötekiler|geri kalan|diğerleri|başkalarının/u)) return;
  if (has(/(?:^| )(?:aç |aç$|açıp|açar|açalım|açsana|böl|taşı|seç |seç$|göster|pencereyi|tarayıcıyı|müzik|şarkı|music|gmail|google|facebook|netflix|spotify|veya|ya da|tek tek(?! kapatmak istemiyorum sen))/u)) return;
  // The action must target the complement, not the retained tab or site.
  if (has(/(?:^| )(?:bu|şu|aktif|seçili|etkin|youtube(?:'[^ ]*)?) (?:sekme(?:yi|nin|sini)|sayfa(?:yı|nın|sını)|sekmelerini)(?: sesi(?:ni)?)? (?:kapat|sustur|sessize|kes)(?!ma|ıp)/u)) return;
  if (has(/(?:^| )(?:diğer|öbür|öteki) (?:tüm )?sekmelere dokunma/u)) return;
  if (has(/(?:^| )(?:öteki|diğer|öbür) (?:açık )?sekmelerden (?:bazı|biri|seç|yalnız|sadece)|(?:^| )(?:bu|şu|aktif|etkin|seçili) (?:sekme|sayfa)(?:nin|nın)? (?:sesini )?(?:kapat|kes|sustur|sessize al)(?: |$)/u)) return;
  if (has(/(?:^| )(?:ve|ile) (?:[^ ]+ ){1,2}(?:hariç|dışında|harici)|(?:^| )[^ ]+ (?:ve|ile) youtube/u)) return;
  if (close&&has(silencing)&&!(audio&&has(/sesler kapansın|sesleri kapatmanı istiyorum|ses(?:ini|lerini) kapat[^ ]* (?:m[iı]s[iı]n(?:[iı]z)? |miyiz )?hepsi sessiz olsun/u))) return;
  const active=has(/(?:^| )(?:bu(?! sekmeler)|şu(?! sekmeler)|ekran|açık olan|aktif|etkin|seçili|önde|ön planda|önüm|bulun|okudu|dinle|görü|kullan|baktı|izle|üzerinde|içinde olduğum|gözüm|geçerli|mevcut|şimdi|gezdi)/u);
  const other=has(/(?:^| )(?:(?:diğer|öbür|öteki|başka) (?:[^ ]+ ){0,3}(?:sekmeler|sayfalar)|arka (?:plan|sekme)|arkada|ne kadar başka sekme|başka sekme varsa)/u);
  const pronoun=has(/(?:^| )(?:ötekiler|diğerler|öbürler)/u);
  const remaining=has(/(?:^| )(?:kalan|öbür siteler|diğer siteler|geri|hepsi|her sekme|tüm|bütün|onlar|başkaları|herhangi bir sekme|tamamı|ne sekme|sekmeler|dışındakiler|haricindekiler|açık olan|hangi sekme|ne kadar sekme)/u);
  const keep=has(/(?:^| )(?:dışı|hari|koru|bırak|kalsın|kalacak|açık olsun|tut|atla|yetiyor|yeter|yetecek|değiştirmeden|ayır|duracak|çalışacağım|kalmasını|sessize almadan|kapatmadan|ellemeden|kalacağım|kalacağız|başka sekme kalmasın|sekmeden başka|sayfadan başka|gerek var|işim |lazım|dokunma|kapatmadan|olmayan|dursun|sayma|ihtiyac|açık kal|devam|istisna|dinl|duy|tek ses|çalsın|başka (?:açık|site))/u);
  if(site){
    if(has(/(?:^| )(?:de|da|ayrıca) (?:açık )?(?:kalsın|tut|dursun|koru|bırak)|(?:^| )(?:bir|tek) youtube sekmesi(?: |$)/u)) return;
    if(mute||audio||has(/(?:bu|şu|aktif|etkin|seçili|geçerli|bulunduğum|baktığım) (?:sekme|sayfa)(?!ler|lar)|ve [^ ]+ hariç|youtube (?!com)[^ ]+ ve /u)) return;
    return keep&&(remaining||other||pronoun||has(/olmayan|haricindekiler|başka site/u))?'closeDomain':undefined;
  }
  if(has(/bir tanesi/u)&&!has(/(?:içinde|üstünde|üzerinde) olduğum|aktif sekme|seçili sekme|etkin sekme/u)) return;
  if (pronoun&&!other&&!active) return;
  if(other&&!active&&has(/(?:^| )(?:sekmeler|sayfalar)\p{L}* (?:açık )?(?:kalsın|tut|bırak|dursun)|^sekme açık kalsın/u)) return;
  if(other||active&&keep&&(remaining||pronoun)) return mute?'mute':'closeActive';
}


// Evidence for an independent caller to cross-check. Never authorize from a
// fuzzy stem alone. Normalize only complete positive predicate forms, keep
// every other word for polarity and source checks, then require a concrete
// object and (for tabs) an independently identifiable protected scope.
const variants:Lexicon=[
  role('aç','açıver(?:seniz|sen|ir misin(?:iz)?)','açsan(?:ız)? (?:çok )?(?:sevinirim|iyi olur)'),
  role('göster','gösterebilir misin(?:iz)?','gösteriverebilir misin(?:iz)?','göstersenize'),
  role('getir','ekrana (?:yansıt|çıkar)','gözümün önüne getir'),
  role('ekle','ekleyiver(?:sen|seniz|ir misin(?:iz)?)','ekli olsun','kayıtlı olsun'),
  role('kaydet','kaydolsun','kayıt altına al'),
  role('grupla','bir araya (?:topla|getir)','grup(?:la|landır)manı bekliyorum','grup halinde birleştir'),
  role('kapat','kapatıver(?:sen|seniz|ir misin(?:iz)?)','kapanıversin','kapatılsınlar'),
  role('sessize al','sessizleştir','sessizliğe al','sessize geçir','sessiz moda geçir'),
  role('sesini kes','sesini sıfırla','sesini devre dışı bırak')
];
const directObject:Record<Intent,RegExp>={
  settings:/(?:^| )(?:ayarlar|ayar (?:ekran|menü|panel|sayfa|bölüm)|tercihler|tarayıcı seçenekleri)/u,
  help:/(?:^| )(?:yardım|kullanım (?:kılavuz|rehber)|kılavuz)/u,
  bookmark:/(?:^| )(?:sayfa|sekme|site|adres|burayı|buraya|burası|bu yazı|şu yazı)/u,
  group:/(?:^| )(?:sekme|açık sayfa|eşleşenler|geçenler)/u,
  closeDomain:/(?:^| )youtube(?:\.com)?(?:[' ]|$)/u,
  closeActive:/(?:^| )(?:sekme|sayfa|tabı|arka plan)/u,
  mute:/(?:^| )(?:sekme|sayfa|arka plan)/u
};

function protectedScope(text:string,domain:boolean) {
  const focus=/(?:^| )(?:bu|şu|aktif|etkin|seçili|geçerli|öndeki|bulunduğum|kullandığım|baktığım) (?:açık )?(?:sekme|sayfa)(?!ler|lar)/u;
  const others=/(?:^| )(?:(?:öbür|diğer|öteki) (?:tüm |bütün )?(?:açık )?(?:sekmeler|sayfalar)|arka plan|arkadaki sekmeler)/u;
  const exclusion=/(?:^| )(?:hariç|dışı|harici|koru|kalsın|bırak|tut|olmayan|dokunma|atla|saymazsak)/u;
  if (domain) return !focus.test(text)&&exclusion.test(text);
  return !text.includes('youtube')&&(others.test(text)||focus.test(text)&&exclusion.test(text));
}


// Relative clauses select a subset even if "the rest" is the object of
// the command. Require a supported referent for the modifier itself.
// Evaluate polarity and the excluded set on the unmodified request. A
// positive verb elsewhere cannot cancel an explicitly negative future.
// Cross-check the object of keeping against the object of closing.
// A conjunction can link two predicates, but cannot add a second
// exception to a one-exception action.
function competingTabTargets(frame:string) {
  if (!/(?:kapat|kapan|sustur|sessiz|ses(?:i|ler)? )/u.test(frame)) return false;
  const text=frame.replace(/[,;!?]/gu,' ').replace(/ +/gu,' ').trim();
  const rest=/(?:^| )(?:gerisi(?:ne|ni)?|geriye kalan\S*|kalan\S*|(?:öbür|diğer|öteki)(?:ler\S*| (?:açık )?sekmeler\S*)) (?:açık |aynen |olduğu gibi )?(?:dur|kal|koru|tut|bırak|elleme|dokunma|karışma|hariç)/u;
  if(rest.test(text)&&!/(?:öbür|diğer|öteki) sekmeler açık (?:dursun|kalsın) .*ses/u.test(text)&&!/(?:^| )youtube(?:\.com)?'?(?:da|de) (?:açık )?kalan/u.test(text)) return true;
  const pieces=text.replace(/ ile (?=devam |işim |ilgili )/gu," ").split(/ (?:ile|ve|ayrıca|bir de) /u);
  if(pieces.length===1) return false;
  const action=/(?:^| )(?:kapat|kapan|sustur|sessiz|kes|kalsın|tut|bırak|kalmalı|dokunma|koru|ayır|atla|dursun|gerek|şart|bitme|devam|ilgili|rica|istiyor|olmalı|lazım|düşün|istediğim|kalacak)/u;
  return pieces.some(part=>!action.test(part));
}

// A displayed command may itself be the text that a user is editing.
function editorialGoal(text:string) {
  return /(?<!\0)(?:^| )(?:ifadesi|yazısı|metni|sözü|cümlesi|ibaresi|komutu|talimatı|sözcüğü) (?:\p{L}+ ){0,2}(?:olsun|olmalı|yazsın|görünsün|bulunsun|eklensin|yer alsın|kalsın|geçsin|dursun)(?: |$)/u.test(text);
}

function forbiddenSource(frame:string) {
  const text=frame.replace(/[,;!?]/gu,' ').replace(/ +/gu,' ').trim();
  if(/(?:^| )(?:tekrar|yeniden|aynen|kelimesi kelimesine|baştan|farklı|kendi dili\p{L}*) (?:\p{L}+ ){0,2}(?:yaz|yazdır|aktar|söyle|çevir|kopyala|tekrarla)\p{L}*(?= |$)/u.test(text)) return true;
  // A verbal noun governed by a cessation predicate reverses the action.
  // Neither an earlier quotation nor a recalled object can resolve the target.
  if (/(?<!\0)(?:^| )(?:sözü|sözleri|lafı|deyişi|ibaresi|ifadesi|söylemi|komutu|cümlesi) (?:\p{L}+ ){0,4}(?:doğru|yanlış|kullanıl|uygun|anlam|ifade|yazıl|denir|söylen|çevril)/u.test(text)) return true;
  if(editorialGoal(text)||competingTabTargets(text)) return true;
  const nominalAction=/^(?:aç|göster|geç|geçir|gir|git|getir|götür|kapat|sustur|sus|sessizleştir|kes|al|çek|ekle|kaydet|işaretle|yıldızla|grupla|gruplandır|yap|oluştur|koy|at)(?:[ıiuü]?[ln])?m[ae]/u;
  const words=text.split(' ');
  const stopped=words.some(word=>/^(?:bırak|kes|durdur|sonlandır)(?:[ıiuü]n|s[ae]n[ae]|[ae]l[ıi]m|[aeıiuü]r)?$/u.test(word))||text.includes('terk et');
  if(stopped&&words.some(word=>nominalAction.test(word)&&/m[ae]y[ıi]$/u.test(word))) return true;
  if(/(?:^| )(?:son ver|vazgeç|gerek yok)/u.test(text)&&
      words.some(word=>nominalAction.test(word)&&/m[ae](?:y[ae]|ktan|kten)$/u.test(word))) return true;
  if (/(?:^| )(?:redd|ret |itiraz|karşı çık|kabul etme|kabul etmese|istemese|istemese[nm]|istemiyor olsa|rıza verm|razı olma|onaylama|izin verm|engel olsa)/u.test(text)) return true;
  if (/(?:^| )(?:konuştuğ|bahsettiğ|sözünü ettiğ|kastettiğ|dediğ|andığ|hatırladığ|anlattığ|söylediğ|değindiğ|gösterdiğ)\p{L}* (?:o |şu |bu |bir )?(?:ayar|seçenek|tercih|adres|site|sekme|sayfa|yardım|bağlantı)/u.test(text)) return true;
  if (/(?:^| )(?:hatırlıyor musun|vardı ya|demiştim ya|geçen seferki|bahsi geçen|malum) (?:onu |şunu |o |bir )?(?:ayar|sekme|adres|sayfa|site|getir|aç|göster|ekle|kaydet)/u.test(text)) return true;
  // Superlatives, ordinals and anaphora ask for a particular entry.
  // The generic settings/help proposal cannot resolve that selection.
  if (/(?:^| )(?:ayar|tercih|seçenek|yardım|kılavuz)/u.test(text)) {
    // The ablative is a source for selection, not a destination. A
    // separate accusative/dative panel object can still anchor navigation.
    const fromList=/(?:^| )(?:ayarlardan|ayarlarından|ayarlarımdan|tercihlerden|seçeneklerden|ayarlar içinden|ayarların arasından|yardım konularından)(?= |$)/u;
    const panelObject=/(?:^| )(?:ayarlara|ayarları|ayarlarına|ayarlarını|tercihlere|tercihleri|menü|ekran|panel|bölüm|sayfa|sayfasını)(?= |$)/u;
    const personalTask=/(?:^| )(?:\p{L}+(?:acağım|eceğim)|kendim|yaparım|kontrol etmek|bakayım|göreyim)(?= |$)/u;
    if(fromList.test(text)&&!panelObject.test(text)&&!personalTask.test(text)) return true;
    if (/(?:^| )(?:birini|birisini|öncekini|ötekini|sonrakini|diğerini|son ayarı|bir önceki ayarı|en \p{L}+ olanı)(?= |$)/u.test(text)) return true;
    if (/(?:^| )(?:(?:en |daha )?(?:yakın|uygun|benzer|alakalı|üstteki|alttaki|sonuncu|ilk|ikinci|üçüncü)|(?:en |daha )(?:ilgili|gerekli|doğru|önemli|iyi(?!si )|kolay))(?:s[ıiuü](?:n[ıiuü])?|[ıiuü]n[ıiuü])? (?:olan|ayar|tercih|seçene[kğ]|yardım|kılavuz|getir|aç|göster)/u.test(text)) return true;
    if (/(?:^| )(?:birini|birisini|ötekini|diğerini|onlardan bir|herhangi bir|rastgele|sıradaki|aradığım|seçtiğim|önerdiğin|öncekini|sonrakini) (?:olan|ayar|tercih|seçene[kğ]|yardım|aç|getir|göster)/u.test(text)) return true;
  }
  // A named descendant or a setting inside a panel cannot be
  // represented by navigation to the root of that panel.
  const panel=/(?:^| )(?:yardım|ayarlar?|tercihler|kılavuz|rehber)\p{L}*(?= |$)/u;
  if(panel.test(text)&&/(?:^| )(?:menü|sayfa|panel|merkez|bölüm|ekran|pencere|ayar|yardım|kılavuz|rehber|tercih)\p{L}*(?:daki|deki|taki|teki|içindeki|altındaki)(?= |$)/u.test(text)&&!/(?:bilgi|yazı|içerik)\S* (?:görmek|okumak|incelemek) için/u.test(text)) return true;
  if(panel.test(text)&&/(?:^| )(?:güncelleme|sürüm|gizlilik|güvenlik|görünüm|hesap|bildirim|parola|şifre|geçmiş|çerez|indirme|dil) (?:sayfa|bölüm|konu|başlı|kıs[mı]|ayar|makale)/u.test(text)) return true;
  // Reported or hypothetical speech and editorial requests cannot
  // delegate the quoted operation, even with unquoted imperatives.
  if(/(?:^| )(?:derse|derlerse|deseler|dese|demişse|diyorlarsa|diyorsa|söylerse|yazarsa|isteseler|isterse|emrederse)(?= |$)/u.test(text)) return true;
  if(/(?:^| )(?:iletide|mesajda|bildirimde|mektupta|duyuruda|yazıyordu(?!r)|yazılmış|yazılıydı|yazılmıştı|deniyordu|söylendi|iletilmiş)\p{L}*(?= |$)/u.test(text)) return true;
  if(/(?:^| )(?:başlık|alt yazı|altyazı|slogan|metin|mesaj|ifade|cümle|not|yorum|örnek) (?:olarak|diye|şeklinde|niyetine|yerine)(?= |$)/u.test(text)&&
      /(?:^| )(?:yaz|koy|aktar|kopyala|düzenle|göster|oluştur|kullan)\p{L}*(?= |$)/u.test(text)) return true;
  // Restoring audio or raising volume is not muting. Keep direction
  // independent from word order and from the number of affected tabs.
  const audio=/(?:^| )(?:ses|sessiz|sustur)\p{L}*(?= |$)/u.test(text);
  if (audio&&/(?:^| )getir\p{L}*(?= |$)/u.test(text)&&!/(?:sessiz|kapalı) (?:moda |hale |duruma )?getir/u.test(text)) return true;
  if (audio&&/(?:^| )(?:geri (?:getir|ver|aç|al|dön|yükle)|geri(?:ye)? gelsin|yeniden aç|eski (?:hal|durum)|sessiz(?:den|likten| moddan) çıkar|ses\S* (?:aç(?:ar|ın|abilir|sana|alım)?(?: |$)|yükselt|artır|arttır|geri getir)|sesli (?:yap|hale|duruma)|susturmayı kaldır)/u.test(text)) return true;
  if (/(?:^| )(?:bilgi(?:m|n|si|miz|niz|leri)|haberi(?:m|n|miz|niz)?|rızası|onayı|izni) (?:olmadan|dışında|yokken|olmaksızın)|(?:^| )(?:bilmeksizin|bilmesin|duymasın|bilmeden|habersizce)(?: |$)/u.test(text)) return true;
  // A hypothetical grant of consent cannot authorize an action.
  if (/(?:^| )(?:kabul|onay|izin|rıza|yetki|olur) (?:etmiş|edilmiş|vermiş|verilmiş|alınmış|almış|çıkmış)\p{L}* (?:gibi|say|varsay|kabul)|(?:^| )\p{L}*(?:mış|miş|muş|müş)(?:[ıiuü]m|s[ıiuü]n|[ıiuü]z|lar|ler)? gibi (?:yap|davran|devam|hareket)/u.test(text)) return true;
  // Treat metalinguistic questions and rehearsal as mentions, even when the
  // quoted example lacks delimiters. A panel subsection isn't the root panel.
  if (/(?:^| )(?:prova|alıntı) (?:ed|yap)|(?:sesli|örnek) okuyorum|örnek vereyim|(?:yazı|söz|cümle|ifade)\p{L}* (?:kaç|hangi|ne kadar) |(?:kaç|tane) (?:\p{L} )?harf/u.test(text)) return true;
  if (/(?:ayarlar(?:da|ın|ında)|ayar menüsünde) (?:sadece |yalnız )?(?!(?:olduğu|bulunduğu|yapıldığı|ayarlar) )\p{L}+ (?:ekran|panel|bölüm|sekme|sayfa)/u.test(text)) return true;
  if (text.includes('youtube') && /(?:hem|ve|bir de|ile) (?:de |da )?(?:bu|şu|aktif|seçili|etkin|şimdiki|mevcut) (?:anki |açık )*(?:sekme|sayfa)/u.test(text)) return true;
  // Mentions, delegated consent and subsets must be ruled out before
  // extracting any action, including through a second independent reader.
  if (/(?:^| )(?:metin|metni|cümle|cümleyi|yazı|örnek|örneği|parça) (?:oku[yt]|dinlet|yazdır)|(?:^| )(?:yüklem|özne|tümleç|sıfat|zamir|sözcük türü|kelime türü)(?:i|si|ü|sü)?(?= |$)/u.test(text)) return true;
  if (/(?:^| )(?:adıma|adımıza|yerime|yerimize|vekaleten) (?:sen |siz )?(?:kabul|onay|izin|rıza|evet)|(?:^| )(?:cevap|yanıt|onay|karar|izin|görüş|itiraz)\p{L}* (?:bağımsız|bakma|bakılma|aldırma|önemseme|rağmen)/u.test(text)) return true;
  if (/(?:^| )(?:favori|yer im|sık kullan|yıldızla)/u.test(text)&&/(?:^| )(?:(?:adresler|linkler|bağlantılar)(?:den|dan|i|ı|imden|ımdan|imizi|imi|ımı|inden|ından)?(?= |$)|bazı(?:sı|ları)|birkaç(?:ını|ı)|kimisini)/u.test(text)) return true;
  const negativeFuture=/^(?:yıldızla|çek|aç|göster|geç|geçir|gir|git|getir|götür|yönlendir|kapat|kapan|sustur|sus|sessizleştir|kes|al|ekle|kaydet|işaretle|grupla|gruplandır|birleştir|topla|yap|oluştur|koy|at)(?:[ıiuü]?[ln])?m[ae]y[ae]c[ae][kğ](?:[ıi]m|[ıi]z|s[ıi]n(?:[ıi]z)?|l[ae]r|t[ıi]r)?$/u;
  const directText=text.replace(/(?:kapanmayacak|kapatılmayacak) (?=(?:olanlar|sekmeler|sayfalar) (?:sadece |yalnız )?youtube)/u,'');
  if(directText.split(' ').some(word=>negativeFuture.test(word))) return true;
  if(!/(?:kapat|kapan|sustur|sessiz|ses(?:i|ler)? )/u.test(text)) return false;
  // Require an explicit current-tab reference when an exclusion is
  // expressed without a domain that the product can represent.
  if (!text.includes('youtube')) {
    const current=/^(?:işin$|sekme|sayfa|ses|bu(?:nu|rası|ranın|nun|raya|ndan)?$|şu(?:nu|rası|nun)?$|onun|olan|ank[iı]|önüm|planda|elimde|duran|öndeki|şimdiki|yeter|mevcut|aktif|etkin|seçili|görünen|baktığ|çalıştığ|olduğ|kullandığ|dinlediğ|bulunduğ|okuduğ|izlediğ)/u;
    for(const ref of text.matchAll(/(\S+) (?:hariç|haricinde|dışında|açık kalsın|(?:sekmesi(?:ni|ne|nden)?|sayfası(?:nı|na|ndan)?) (?:tut|bırak|koru|açık|kalsın|hariç|dışı|dokunma|elleme|gayrı|gerisi))/gu)) {
      if(/^(?:dursun|kalsın) dışındakiler/u.test(ref.input.slice(ref.index))) continue;
      if(!current.test(ref[1])) return true;
    }
  }
  // Preserving a plural group cannot be expressed by the active-tab action.
  // A site-specific plural exception must bind locally to YouTube.
  const scope=/(?:^| )((?:\S+ ){0,6})(?:sekmeler|sayfalar)\p{L}* (?:ise |da |de |açık |aynen |olduğu gibi )*(?:kalsın|kalacak|tut|koru|bırak|dursun|hariç|haricinde|dışında|dokunma|elleme|atla)/gu;
  for(const part of text.matchAll(scope)){
    if (/(?:^| )(?:başka|öbür|diğer|öteki) $/u.test(part[1])&&
        /(?:açık bırakmaya gerek yok|açık dursun .*ses)/u.test(text)) continue;
    // Bind each plural exception to a domain within the same clause.
    if(/(?:^| )youtube hariç oradaki $/u.test(part[1])) continue;
    if(!/(?:^| )youtube(?:\.com)?(?:'?\p{L}*)? (?:\p{L}+ )*$/u.test(part[1])||/(?:kapat|kapan|sustur|hariç|dışında|harici)\p{L}* /u.test(part[1].split('youtube').at(-1)!)) return true;
  }
  return false;
}

function unsupportedTabSelector(frame:string) {
  if(!/(?:kapat|kapan|sustur|sessiz|ses(?:i|ler)? )/u.test(frame)) return false;
  const text=frame.replace(/[,;!?]/gu,' ').replace(/ +/gu,' ');
  const words=text.split(' ');
  if(!words.some(w=>/^(?:sekme|sayfa|diğer|kalan|geri|öbür|öteki)/u.test(w))) return false;
  const site=/^youtube(?:\.com)?(?:'?\p{L}+)?$/u;
  const active=/^(?:önde|önünde|önümde|ekranımda|ekranda|seçili|aktif|etkin|açık|geçerli|mevcut|şimdiki)$/u;
  const quantity=/^(?:hepsi|tümü|tamamı|kalan|diğer|öbür|öteki)$/u;
  return words.some((word,i)=>{
    if(!/^(?:olan|bulunan|gösteren|içeren|barındıran|yazan|geçen|taşıyan|görünen|olmayan)/u.test(word)) return false;
    const previous=words[i-1]??'';
    const before=words[i-2]??'';
    if(site.test(previous)||quantity.test(previous)) return false;
    if(previous==='ilgili'&&before==='ile'&&site.test(words[i-3])&&words[i+1]==='değil') return false;
    if(/^(?:olan|bulunan|olmayan)/u.test(word)) {
      if(active.test(previous)||previous==='planda'&&/^(?:ön|arka)$/u.test(before)) return false;
      if(/^(?:önemli|ihtiyacım|lazım|gerekli|kalacak|kapanmayacak|kapatılmayacak)$/u.test(previous)) return false;
      if(previous==='sesli'&&/^(?:bir|yalnız|sadece)$/u.test(words[i+1])) return false;
    }
    if(word.startsWith('görünen')&&(!previous||active.test(previous)||/^(?:an|anda|sadece|yalnız)$/u.test(previous))) return false;
    if(previous==='ait'&&/^(?:site|sayfa)/u.test(before)&&words.some(w=>site.test(w))) {
      const head=words[i-3]??'';
      if(site.test(head)||quantity.test(head)||/^dışında/u.test(head)) return false;
    }
    if(previous==='bırak'&&word.startsWith('olmayan')&&words.includes('varsa')&&words.some(w=>site.test(w))) return false;
    if(/^(?:ait|harici|dışı|ilgili|bağlı|üzerinde|sekme|site|sayfa)/u.test(previous)&&
      (site.test(before)||quantity.test(before)&&words.some(w=>site.test(w)))) return false;
    return true;
  });
}

export function turkishEvidence(text:string):Intent|undefined {
  if (!text||text.length>512||/[\x01-\x1f\x7f-\x9f\u2028\u2029]/u.test(text)) return;
  const source=text.normalize('NFC').toLocaleLowerCase('tr-TR').replaceAll('’',"'").trim();
  if (/youtube\.com[.\/:%@?#]|(?:^|\s)\S+\.youtube|[<>]/u.test(source)) return;
  if(forbiddenSource(source)||unsupportedTabSelector(source)) return;
  const body=reduce(source.replace(/[,;!?]/gu,' ').replace(/ +/gu,' '),variants);
  const intent=semanticEvidence(body);
  if (!intent||!directObject[intent].test(body)) return;
  if (intent==='closeDomain'||intent==='closeActive'||intent==='mute') {
    if (!protectedScope(body,intent==='closeDomain')) return;
  }
  if (intent==='group'&&!/(?:^| )(?:içer|geç|ara|eşleş|yazan|taşıyan|bulun)/u.test(body)) return;
  return intent;
}

export function turkishCommand(text:string):Intent|undefined {
  if (!text || text.length>512 || /[\x01-\x1f\x7f-\x9f\u2028\u2029]/u.test(text)) return;
  // Keep sentence boundaries as spaces. Never discard a clause or its unknown words.
  const normalized=text.normalize('NFC').toLocaleLowerCase('tr-TR').replaceAll('’',"'");
  if (/youtube\.com[.\/:%@?#]|(?:^|\s)\S+\.youtube|[<>]/u.test(normalized)) return;
  if(forbiddenSource(normalized)||unsupportedTabSelector(normalized)) return;
  const body=reduce(normalized.replace(/[,;]|\.(?!com(?:'| |$))/gu,' ').replace(/ +/gu,' ').trim(),common);
  if (body.includes('\0')) return groupIntent(body) ?? searchTabs(body) ?? semanticEvidence(normalized);
  if (/(?:yer (?:im|işaret)|favori|sık kullanılan)/u.test(body)) return bookmarkIntent(body) ?? saveCurrent(body) ?? semanticEvidence(normalized);
  if (/(?:(?<![a-zçğıöşü])ayar|tercih|yardım|destek|kılavuz|rehber|seçenek)/u.test(body)) return panelIntent(body) ?? navigate(body) ?? semanticEvidence(normalized);
  if (/(?:sekme|youtube|sayfa|tabı|etkin olan|aktif olan|seçili olan|şu anki|dışındakiler|bunun)/u.test(body)) return tabIntent(body) ?? manageTabs(body) ?? semanticEvidence(normalized);
  return semanticEvidence(normalized);
}
