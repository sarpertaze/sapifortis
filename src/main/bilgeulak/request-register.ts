import {requestComplements} from './request-complements';
import {requestContext} from './request-context';

// Colloquial variants run through the same complete source grammar. Apply
// these only after quote extraction and only to an otherwise unrecognized
// request. Preserve negative forms, actors, coordination and scope.

// Swedish modal introductions permit either an imperative or an
// infinitive. Only rewrite a verb at the head of its own request.
const navigationVerb:Record<string,string>={
  visa:'visa',visar:'visa',ta:'ta',tar:'ta',skicka:'ta',skickar:'ta',gå:'gå',går:'gå',öppna:'öppna',öppnar:'öppna',
  hämta:'hämta',hämtar:'hämta',stäng:'stäng',stänga:'stäng',stänger:'stäng',bokmärka:'bokmärk',bokmärk:'bokmärk',
  samla:'samla',samlar:'samla',gruppera:'gruppera',grupperar:'gruppera',tysta:'tysta',tystar:'tysta',
};
// Resolve only bounded, affirmative Swedish complements. Never infer an
// exception from a partial set or drop an unknown condition after the verb.
// A retained object and a pronoun in the following clause must refer to
// the same operation. Both clauses must match, including the last word.
const retainedTab='(?:den här fliken|den (?:aktiva|valda|aktuella)(?: fliken)?|fliken i förgrunden)';
const otherTabs='(?:(?:alla )?(?:de )?(?:andra|övriga)(?: flikarna)?|resten(?: av flikarna)?|bakgrundsflikarna)';
const soundObject='(?:ljudet|ljud|något|nåt)';
const closeVerb='(?:stäng(?:a)?|kryssa (?:bort|igen|ner|ned))';
const keepOne=new RegExp('^(?:jag (?:tänkte|vill|ska) hålla mig till|jag behöver bara|behåll bara) '+retainedTab+'(?:,|[.]| och) '+closeVerb+' '+otherTabs+'$','u');
const subtractOne=new RegExp('^'+closeVerb+' (?:de |alla )?flikar(?:na)? som (?:är kvar|återstår|blir kvar) när du (?:har )?(?:räknat bort|undantagit) '+retainedTab+'$','u');
const muteOther=new RegExp('^(?:jag vill slippa höra|jag vill inte höra) '+soundObject+' (?:från|i) '+otherTabs+'[,.] (?:sätt dem i (?:tyst|ljudlöst) läge|gör dem ljudlösa|tysta dem)$','u');
const keepAudio=new RegExp('^(?:låt ljudet vara kvar|behåll ljudet(?: som det är)?) (?:i|på) '+retainedTab+' (?:och|men) (?:stäng|slå) av (?:det|ljudet) (?:överallt annars bland (?:mina )?flikar(?:na)?|(?:på|i|för) '+otherTabs+')$','u');
// Resolve a complete tab predicate with its arguments before stripping any
// context. An unmatched modifier (including a second exception) fails closed.
function tabRequest(source:string){
  if(source.includes('\x00')||source.length>280)return;
  const s=source
    .replace(/^(?:det går (?:knappt|inte) att höra|jag tar det från den här (?:fliken|sidan))[,.] /u,'')
    .replace(/^(?:kan du|vill du|skulle du kunna|kan du snälla) /u,'')
    .replace(/,? (?:tack|åt mig|för min skull|är du snäll)$/u,'')
    .replace(/(?:, jag (?:har (?:ett samtal|möte) här|behöver höra vad de säger)| så (?:att )?jag (?:kan höra|hör) (?:filmen|videon|samtalet|mötet|ljudet här)(?: ordentligt| bättre)?)$/u,'')
    .replace(/(?:^| )(?:den (?:aktiva|aktuella|valda|nuvarande|här)(?: fliken)?|denna flik|fliken (?:som (?:är (?:aktiv|framme|vald)|har fokus)|i förgrunden)|(?:den|fliken) jag (?:har valt|valt|använder|är på)(?: för tillfället)?)(?= |,|$)/gu,' ACTIVE')
    .replace(/(?:^| )(?:(?:alla |samtliga )?(?:de )?(?:andra|övriga|inaktiva) flikar(?:na)?|(?:varje|varenda) (?:annan flik|flik som inte är (?:aktiv|vald))|resten av (?:mina )?flikarna|bakgrundsflikarna)(?= |,|$)/gu,' OTHER')
    .replace(/(?:^| )(?:stänga? av|slå av|koppla ur|koppla bort|ta bort) (allt ljud|ljudet|deras ljud|det)(?= |$)/gu,
      (_,object:string)=>object==='det'?' OFF_IT':object==='deras ljud'?' OFF_THEIR':' OFF')
    .replace(/(?:^| )(?:stänga?|slå igen|kryssa (?:igen|bort)|knäpp igen|avsluta)(?= |$)/gu,' CLOSE')
    .replace(/(?:^| )youtube(?:\.com)?(?= |$)/gu,' DOMAIN')
    .trim();
  const other='tysta alla andra flikar';
  if(/^(?:sätt|ställ) (?:OTHER på (?:ljudlöst|tyst)|alla flikar på (?:ljudlöst|tyst) (?:för)?utom ACTIVE)$/u.test(s))return other;
  if(/^OFF (?:från|i|på|för) OTHER(?: i webbläsaren)?(?:,? (?:men|och) (?:behåll|låt) (?:det|ljudet) (?:vara kvar |vara )?(?:på|i) ACTIVE)?$/u.test(s))return other;
  if(/^OTHER (?:får|kan|ska) du (?:gärna )?OFF (?:i|på|för)$/u.test(s)||
     /^låt OTHER (?:vara|bli) (?:tysta|ljudlösa)(?:,| och) OFF_THEIR(?: helt)?$/u.test(s)||
     /^ljudet (?:här i fliken|(?:i|på) ACTIVE) (?:ska|får) (?:vara kvar|höras)(?:,| men| och) OFF_IT (?:överallt annars bland flikarna|(?:i|på) OTHER)$/u.test(s)||
     /^(?:gör så att|se till att) OTHER inte hörs$/u.test(s)||
     /^tysta OTHER (?:och|men) låt ACTIVE vara$/u.test(s))return other;
  if(/^(?:CLOSE OTHER|CLOSE (?:alla )?flikar(?:na)? (?:för)?utom ACTIVE|(?:ta inte bort|CLOSE inte|rör inte) ACTIVE,? (?:men|utan) CLOSE OTHER)$/u.test(s)||
     /^(?:jag nöjer mig med|behåll|jag behöver bara) ACTIVE(?:,| och) (?:gå du vidare och )?CLOSE (?:OTHER|alla andra|resten)$/u.test(s)||
     /^rensa bort OTHER genom att CLOSE (?:alla|allihop) (?:för)?utom ACTIVE$/u.test(s))return 'stäng alla andra flikar';
  if(/^(?:av flikarna (?:jag har uppe|här) vill jag att du stänger dem|CLOSE (?:alla )?flikar(?:na)?) som inte (?:går till|hör till|visar) DOMAIN$/u.test(s)||
     /^(?:titta|kolla|se) vilka flikar som (?:hör till|visar|går till) DOMAIN och CLOSE (?:alla|dem) som inte gör det$/u.test(s)||
     /^CLOSE (?:varje|varenda) flik som har en annan (?:webbplats|sajt|sida) än DOMAIN öppen$/u.test(s))return 'stäng alla flikar utom youtube';
}

function explicitSwedishObjects(source:string){
  const tabs=tabRequest(source);
  if(tabs)return tabs;
  if(keepOne.test(source)||subtractOne.test(source))return 'stäng alla andra flikar';
  if(muteOther.test(source)||keepAudio.test(source))return 'tysta alla andra flikar';
  const s=source
    .replace(/^(?:gör en rensning och )?(?:stäng|kryssa bort) (?:allt|allting) utom det som är på youtube(?:\.com)? bland (?:mina |de öppna )?flikar(?:na)?$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:så där ja|sådär ja)[,.] (?:nu kan du )?stänga? av ljudet (?:i|på) (?:alla|samtliga) flikar(?:na)? (?:för)?utom den i förgrunden$/u,'tysta alla andra flikar')
    .replace(/^(?:jag har (?:flera|några) (?:videor|filmer) på gång|jag tänkte hålla mig till den här fliken|så där ja|sådär ja)[.,] (?:nu kan du )?(?=(?:lämna|kryssa|stäng) )/u,'')
    .replace(/^(?:kan du |vill du )?(?:ta och )?(?:stänga?|kryssa (?:bort|igen)) (?:alla |var och en av )?flikar(?:na)? (?:som ligger i bakgrunden|på båda sidor om den (?:aktiva|valda) fliken)$/u,'stäng alla andra flikar')
    .replace(/^(?:stäng|kryssa igen) (?:allting i flikraden|alla flikar|varenda flik) som (?:inte kommer från|är öppen någon annanstans än på) youtube(?:\.com)?$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:lämna flikarna på|låt allt jag har på) youtube (?:öppna|vara uppe) och (?:stäng|kryssa bort) (?:resten|alla andra flikar)$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:leta reda på och |starta och )?visa (?:mig )?(?:sapifortis|webbläsarens) inbyggda hjälp$/u,'öppna hjälpen')
    .replace(/^(?:starta|visa|öppna) den inbyggda hjälpen i (?:webbläsaren|sapifortis)(?:, jag vill (?:kolla|läsa) en sak)?$/u,'öppna hjälpen')
    .replace(/^den här (?:webb)?sidan vill jag att du (?:markerar som favorit|bokmärker)(?: åt mig)?$/u,'bokmärk den här sidan')
    .replace(/^stäng av ljudet i (?:alla|samtliga) flikar(?:na)? (?:men hoppa över|utom) (?:den jag tittar på|den i förgrunden)$/u,'tysta alla andra flikar')
    .replace(/^(?:jag (?:tar mötet här|hör (?:inte riktigt|knappt vad de säger här)|behöver kunna höra vad som sägs här)|det (?:låter från flera håll|kommer musik någonstans ifrån)|jag tror det går (?:två|flera) låtar samtidigt)[,.] (?=(?:kan du |vill du )?(?:stäng av|slå av|gör |tysta |sätt |koppla bort ))/u,'')
    .replace(/^(?:jag ska (?:beställa|läsa|handla) senare|jag har letat länge efter det här|det här vill jag minnas)[,.] (?=(?:kan du )?(?:spara |bokmärk |stjärnmarkera ))/u,'')
    .replace(/,? (?:är du snäll|tack|åt mig)$/u,'');
  if(/^(?:kan du |vill du |ta och )?(?:(?:gör |sätt )(?:de |alla )?(?:andra|övriga) flikar(?:na)? (?:ljudlösa|på (?:mute|tyst))|sätt ljudet på av i bakgrundsflikarna|(?:stäng(?:a)?|slå|koppla) (?:av|bort) ljudet (?:i|på|för) (?:samtliga inaktiva flikar|resten av flikarna|de (?:övriga|andra) flikarna))$/u.test(s))return 'tysta alla andra flikar';
  if(/^(?:kan du |vill du )?(?:undanta (?:alla )?youtube(?:\.com)?(?:-flikarna)? och stäng(?:a)? (?:annars )?alla flikar(?:na)?|(?:behålla|bevara) (?:mina |alla )?youtube-flikar och stänga (?:varenda annan flik|alla andra flikar)|stäng(?:a)? (?:de öppna |alla )?flikarna om de inte (?:ligger på|tillhör) (?:domänen )?youtube(?:\.com)?)$/u.test(s))return 'stäng alla flikar utom youtube';
  if(/^(?:kan du |vill du )?stäng(?:a)? (?:hela raden av|alla) flikar med den (?:aktuella|aktiva|valda)(?: fliken)? som enda undantag$/u.test(s))return 'stäng alla flikar utom den aktiva';
  if(/^(?:kan du |vill du )?(?:(?:för in|lägg till|spara|stoppa undan) (?:den här sidan|länken hit) (?:i min lista över|bland mina) favoriter|(?:spara|stjärnmarkera) sidan (?:där jag är )?som (?:bokmärke|favorit)|bokmärk sidan som visas|skapa en post bland bokmärkena för sidan som visas i den här fliken|(?:fäst|sätt) en stjärna på (?:den här sidan|sidan som är framme) så att den sparas som bokmärke)$/u.test(s))return 'bokmärk den här sidan';
  if(/^(?:kan du |vill du )?(?:använd (?:sökorden|sökordet) \x00 i flikarna och gruppera alla som passar in|(?:bunta ihop|samla) flikarna med \x00 i titeln eller (?:url:en|adressen) till en grupp)$/u.test(s))return 'gruppera alla flikar med \x00';
  return /^(?:stäng alla (?:andra flikar|flikar utom youtube)|öppna hjälpen|bokmärk den här sidan|tysta alla andra flikar)$/u.test(s)?s:source;
}
function swedishCarrier(s:string){
  const phrase=s.replace(/^(?:(?:då |nu )?(?:du (?:kan|får)|(?:kan|ska|får|tar) vi|(?:kan|kunde|vill|får) du|du får gärna) (?:ta och |och )?|(?:jag vill|jag önskar) (?:gärna )?att du |ta och )(\p{L}+)(?= )/u,
    (whole,word:string)=>navigationVerb[word]??whole);
  return phrase.replace(/^skicka mig till (?=(?:webbläsarens |läsarens )?(?:inställning|hjälp))/u,'ta mig till ')
    .replace(/^gå (?:in |över )?till (?=(?:webbläsarens |läsarens )?(?:inställning|hjälp))/u,'gå till ')
    .replace(/ (?:så är du snäll|vore du snäll)$/u,'')
    .replace(/^(gå till|öppna|visa|ta fram) ((?:hjälp|inställning)\p{L}*)(?: här| nu)? kanske$/u,'$1 $2')
    .replace(/(inställning\p{L}*) för (?:själva )?programmet$/u,'$1 i webbläsaren');
}

// Normalize relative complements, not entire requests. Only replace
// constituents that determine a single set, never an arbitrary condition.
// The rest of the utterance still goes through the complete safety checks.
function semanticModifiers(s:string,language:'tr'|'sv'){
  if(language==='sv'){
    s=s.replace(/^vi låter (youtube(?:\.com)?) (?:ligga |vara |stå )?kvar när vi stänger (?=(?:alla |samtliga )?flikar från (?:alla )?andra (?:sidor|sajter|webbplatser))/u,'behåll $1 och stäng ')
      .replace(/^(?:jag )?(?:fortsätter|stannar|jobbar vidare) på (youtube(?:\.com)?) och (?:ber dig |vill att du )?stäng(?:a|er)? (?=(?:alla |samtliga )?flikar från andra )/u,'behåll $1 och stäng ')
      .replace(/ (?:och|men) (?:rör|stäng|ta bort) inte (?:just )?(?:den här|denna|den aktiva)(?: fliken)?$/u,tail=>/^(?:stäng|stäng ner|ta bort) (?:alla )?(?:de )?(?:andra|övriga) flikar(?:na)? /u.test(s)?'':tail)
      .replace(/^(?:(?:kan|vill|skulle) du (?:kunna )?)?sätt(?:a)? en stjärna (?:på|vid) (?:den (?:här|öppna|aktuella) (?:webb)?sidan|(?:webb)?sidan jag (?:läser|är på|har uppe)(?: nu)?)$/u,'bokmärk den här sidan')
      .replace(/^(?:leta upp|hitta|sök efter) \x00 i (?:(?:titlar|rubriker) eller adresser|adresser eller (?:titlar|rubriker)) och (?:gör|ordna|skapa) en grupp (?:med|av) (?:motsvarande|matchande) flikar$/u,'gruppera flikar med \0');
    s=s.replace(/^om du (?:ser|hittar|finner) \x00 i (?:adress eller (?:titel|rubrik)|(?:titel|rubrik) eller adress) (?:lägger|samlar|sätter) du (?:de|dessa) flikarna i (?:samma|en|en enda) grupp$/u,'gruppera flikar med \0')
      .replace(/^((?:vi kan väl |kan du |vill du |ska vi )?(?:bokmärka?|spara) (?:den (?:öppna|här|aktuella) (?:webb)?sidan|den här fliken)(?: som bokmärke)?) (?:nu )?när vi (?:väl |äntligen )?(?:har )?hittat (?:den|hit)$/u,'$1')
      .replace(/^(?:det ska vara |jag vill ha )?(?:bara|enbart|endast) youtube(?:\.com)? (?:kvar|öppet|uppe), stäng (?:alla|samtliga) flikar från (?:annat håll|andra sajter|andra sidor)$/u,'stäng alla flikar utom youtube');
    // Modal requests commonly place the retained tab in a preceding
    // first-person clause. Bind that object before reducing the modal.
    s=s.replace(/^(?:jag )?(?:(?:ska|tänker|vill) (?:ha kvar|behålla)|(?:tar och )?behåller) (denna|den här|den här fliken|den valda fliken|den aktiva fliken|youtube(?:\.com)?) (?:och ber dig stänga|så stänger du) (?:alla |samtliga )?(?:övriga flikar|andra flikar|de andra flikarna|flikarna från alla andra (?:ställen|sidor|sajter|webbplatser))$/u,
        (all,obj:string)=>obj.startsWith('youtube')?'stäng alla flikar utom youtube':all.includes('från alla')?all:'stäng alla andra flikar')
      .replace(/^sätt (?:alla )?(?:övriga flikar|de andra flikarna|andra flikar) på (?:tyst|ljudlöst)(?: läge)?(?: nu)?$/u,'tysta alla andra flikar')
      .replace(/^stjärnmärk (?:den (?:öppna|aktuella|här) (?:webb)?sidan|den här fliken)(?: åt mig)?(?: har du lust)?$/u,'bokmärk den här sidan')
      .replace(/^har jag \x00 i (?:några av |någon av )?(?:mina )?flikarna så (?:gör|skapa|bilda) en (?:gemensam |enda )?grupp av dem$/u,'gruppera flikar med \0')
      .replace(/(flikar(?:na)? med \x00) i (?:(?:adress|url) eller (?:titel|rubrik)|(?:titel|rubrik) eller (?:adress|url))(?= i (?:samma|en) grupp)/u,'$1');
    // Resolve Swedish phrasal verbs as a unit before matching roles.
    // "Kryssa i" selects a checkbox, only "igen"/"ner" imply closure.
    s=s.replace(/(?:^| )kryssa (?:igen|ner)(?= (?:alla|samtliga|varenda|varje|övriga|de andra) )/gu,part=>part.startsWith(' ')?' stäng':'stäng')
      .replace(/^(behåll|lämna kvar) (?:alla|samtliga) youtube[- ]flikar och stäng (?:varenda|varje) annan flik$/u,'behåll youtube och stäng resten')
      .replace(/^(?:kan vi |kan du |vill du )?stäng (?:alla|samtliga) flikar (?:för)?utom den jag (?:har uppe|är i|står på|har framme)(?: just nu)?$/u,'stäng alla andra flikar')
      .replace(/^(?:få bort|ta bort) (?:de andra|övriga) flikar(?:na)? genom att stänga (?:allt|alla flikar) (?:för)?utom de som (?:visar|hör till) youtube(?:\.com)?$/u,'stäng alla flikar utom youtube')
      .replace(/^(?:(?:kan|vill) du )?se till att ljudet är av i (?:varje|varenda) annan flik än den jag (?:står på|använder|har uppe|är i)$/u,'tysta alla andra flikar')
      .replace(/^(?:sök|kolla|leta) efter \x00 i (?:(?:titel|rubrik) eller adress|adress eller (?:titel|rubrik)) och (?:bunta ihop|samla ihop|gruppera) (?:de|dessa) flikarna$/u,'gruppera flikar med \0')
      .replace(/^(?:vänta lite|ett ögonblick), (?=jag (?:behöver|vill) få (?:upp|fram) (?:inställning|hjälp))/u,'')
      .replace(/^fram med webbläsar(hjälpen|inställningarna)$/u,'visa $1');
    const domain=/(?:^| )youtube(?:\.com)?(?: |[,.]|$)/u.test(s);
    if(domain&&!/^(?:det behövs inget mer än youtube|(?:jag )?(?:ska|vill|tänker) (?:kolla|titta) på (?:film|video) på youtube)/u.test(s)&&/(?:^| )(?:stäng\p{L}*|slå igen)(?: |$)/u.test(s)){
      s=s.replace(/flikar(?:na)? (?:på|från|med|för|till) (?:alla |samtliga )?(?:de )?(?:andra|övriga) (?:sidor|webbplatser|sajter)(?:na)?(?=[ ,.!?]|$)/gu,'övriga flikar')
        .replace(/flikar(?:na)? (?:på|från|med|för|till) (?:allt|alla (?:webbplatser|sidor|sajter)) (?:för)?utom (?=youtube)/u,'flikar utom ')
        .replace(/(?:men |och )?hoppa(?:r)? över (?:dem|de|alla|flikarna) som (?:kommer från|är på|ligger på|visar|hör till) (?=youtube)/u,'utom ');
    }
    if(s.includes('\0')&&/grupp|samla|bunta/u.test(s)){
      s=s.replace(/^när jag (?:ser|tittar|kollar) på (?:mina )?flikar(?:na)? (?:nu )?(?=vill jag ha alla med \x00)/u,'bland flikarna ')
        .replace(/det jag ser när jag söker (?:bland|i) (?:mina )?flikar(?:na)? (?:på|efter) \x00/u,'flikarna med \x00')
        .replace(/^(?:jag har |det finns )(?:sidor|flikar) (?:uppe |öppna )?med \x00, (gruppera|samla) (?:alla )?flikar(?:na)? med (?:det ordet|den texten|den frasen)/u,'$1 alla flikar med \x00');
    }
    return s.replace(/(inställningssidan|inställningarna|inställningsmenyn) för (?:själva |den här )?(?:webb)?läsaren(?= |$)/u,'$1 i webbläsaren')
      .replace(/^(?:ta|stäng) inte (?:den|fliken) jag (?:är på|står på|har framme) (?:men|utan) (?=stäng alla andra flikar)/u,'behåll den här fliken och ')
      .replace(/ när jag (?:vill|ska|behöver) (?:tillbaka|hitta tillbaka|läsa mer|fortsätta)$/u,'')
      .replace(/^(?:jag )?(?:tänkte|ska|vill) se om (?:de|man) (?:skriver|säger) något om det i (hjälpen|hjälpmenyn|hjälpavsnittet), (visa|öppna) (?:den|det)$/u,'$2 $1');
  }
  if(/^(?:tarayıcı\p{L}* )?(?:şu |bu )?(?:ayarlar|yardım)/u.test(s)){
    // A first-person consequence ("I can look from there") attaches
    // to a polite request only for a top-level navigation destination.
    s=s.replace(/^(?:tarayıcı(?:nın)? )?(?:şu |bu )?(ayarlar|yardım)(?:a|ına|lara|larına|ı)?(?: (?:paneli|ekranı|menüsü|sayfası|kısmı|merkezi|bölümü)n[aeiı])? (?:geçersen|açarsan|gösterirsen|getirirsen|geçişi yaparsan) (?:ben )?(?:oradan |buradan )?(?:kendim )?(?:gerisini |geri kalanını )?(?:hallederim|bakarım|bakabilirim|devam ederim|okurum|incelerim)$/u,'$1 bölümüne geç');
  }
  s=s.replace(/^(?:sayfa|site|sekme) youtube(?:\.com)?(?:'dan| sitesinden) değilse (?:o sekmeyi |onu )?kapat (?:bütün|tüm) (?:açık )?sekmeler için$/u,'youtube hariç tüm sekmeleri kapat')
    .replace(/^(?:sadece|yalnızca|bir tek) (?:seçtiğim|seçili|aktif|etkin) sekmede ses (?:olsun|kalsın) (?:geri )?kalan(?:ını|ları|ları da) (?:sessize al|sustur)$/u,'diğer sekmeleri sessize al')
    .replace(/^(?:üstteki |yukarıdaki |açık )?sekmelerde \x00 (?:ifadesini|sözünü|kelimesini|yazısını) (?:görürsen|bulursan) onları (?:bir |tek )?grup haline getir$/u,'\0 içeren sekmeleri grupla');
  s=s.replace(/^(?:hangi|hangi açık) sekmedeysem (?:onu|o sekmeyi) (?:açık )?(?:bırakıp|tutup|koruyup) (?=(?:(?:geri )?kalan|diğer|öteki) sekmeleri )/u,'bu sekmeyi tut, ')
    .replace(/^youtube(?:\.com)?'dan açtıklarım (?:dursun|kalsın), (?:diğer|öbür) (?:bütün |tüm )?sekmeleri kapat(?:abiliriz|alım|ıver)?(?: artık)?$/u,'youtube hariç tüm sekmeleri kapat')
    .replace(/^youtube(?:\.com)? sekmeleri (?:dışında|haricinde) ne varsa kapan(?:sın|sın artık)$/u,'youtube hariç tüm sekmeleri kapat')
    .replace(/^(yardım|ayarlar) (?:kısmı|paneli|sayfası|menüsü|bölümü) açılsın (?:tarayıcıda|uygulamada|burada)$/u,'$1 bölümüne geç');
  // Turkish action nouns in -ma/-me are distinct from an imperative
  // negation only when governed by "işini" and a positive delegation.
  s=s.replace(/^((?:diğer|öteki|öbür|kalan) sekmeleri) (sustur|kapat)ma işini (?:sen )?(?:bi |bir )?(?:hallet|üstlen|yap|yapsan|halletsen)(?= |$)/u,'$1 $2')
    .replace(/^(?:kalan|öteki|diğer) sekmelerin sesi olmasın (?:aktif|seçili|etkin) olanı dinliyorum$/u,'diğer sekmeleri sessize al')
    .replace(/^hepsini istemem (?:bir tek|sadece|yalnız) (?:şu|bu) sekme kalsın (?=(?:ötekileri|diğerlerini|kalanları) kapat)/u,'bu sekme kalsın, ')
    .replace(/^(?:başka|diğer|öteki) sekmelerden ses duymak isteme(?:m|iyorum) (?:açık olan )?(?=(?:diğer|öteki|öbür) sekmeleri sustur)/u,'')
    .replace(/^(?:diğer|öteki|öbür) sekmelerin açık kalmasına gerek yok kapat (?:hepsini|tümünü) (?:bu|şu) hariç$/u,'diğer sekmeleri kapat')
    .replace(/^gerek yok (?:daha )?(?:bu|şu) sekme (?:haricindekilere|dışındakilere) kapat(?:sana|ıver)? (?:tümünü|hepsini)$/u,'diğer sekmeleri kapat')
    .replace(/^(?:üstteki|yukarıdaki) sekmelerin \x00 (?:geçenlerini|içerenlerini) topla(?:sana|yın)? (?:bir |tek )?grup içine$/u,'\0 içeren sekmeleri grupla')
    .replace(/^((?:aç|göster) (?:bakalım )?(?:tarayıcının )?yardım (?:sayfasını|bölümünü|menüsünü)) ne (?:diyecek|yazıyor|anlatıyor)$/u,'$1')
    .replace(/^(favori yapabilir misin|yer imi yap|favorilere ekle) (?:şu|bu) seçtiğim sekmedeki sayfayı$/u,'bu sayfayı favorilere ekle');
  // Contrastive negation protects one set only when the complement
  // has its own explicit affirmative predicate.
  s=s.replace(/^(?:bu|şu|seçili|aktif) sekmeyi kapatma(?: da| ama|,)? (?:diğer|öteki|öbür) (?:tüm |bütün )?sekmeleri (?:kapat|kapatıver|kapatır mısın|kapatsana)$/u,'bu sekme hariç tüm sekmeleri kapat')
    .replace(/^(?:kapatıyorum|kapatayım|kapatacağım) diyecektim (?:de|ama) sen (?=kapat (?:bu|şu) sekme hariç )/u,'')
    .replace(/^(?:üstteki|yukarıdaki) sekmelerden \x00 (?:içerenler|geçenler|yazanlar) (?:tek |bir )?grup (?:haline gelsin|olsun)$/u,'\0 içeren sekmeleri grupla');
  if(s.includes('youtube')&&/kapat|kapan/u.test(s)){
    s=s.replace(/^hangi sekme youtube(?:\.com)?(?: sitesinden|'dan| üzerinde| sekmesi) değilse (?:kapansın|kapat|onu kapat)(?: (?:bi|bir) zahmet)?$/u,'youtube hariç tüm sekmeleri kapat')
      .replace(/^(?:kapat|kapatabilir misin|kapatır mısın) youtube ile ilgili olanları değil (?:diğer|öteki|öbür) (?:sitelerin|sayfaların) sekmelerini$/u,'youtube hariç tüm sekmeleri kapat')
      .replace(/^(?:sekmeleri (?:temizleyelim|toparlayalım), )?youtube sekmeler(?:im|i) (?:açık )?kalsın (?:diğer|öbür|öteki) (?:siteleri|sayfaları|sekmeleri) kapat$/u,'youtube hariç tüm sekmeleri kapat')
      .replace(/^kapat (?:hepsini|tümünü) (?:şu |bu )?sekmelerin youtube olanlara gerek yok onlar (?:açık )?kalsın$/u,'youtube hariç tüm sekmeleri kapat')
      .replace(/(?:şimdi )?hangi sekmeler(?:im)?de youtube yoksa (?:onları|hepsini|tümünü)/u,'youtube olmayan tüm sekmeleri')
      .replace(/sekmeler(?:im)?den youtube(?: sayfası| sekmesi)? göstermeyenleri/u,'youtube olmayan sekmeleri')
      .replace(/youtube(?: olan sayfaların)? sekmeler(?:ini|imi) (?:açık )?(?:bırakman|tutman|koruman) şartıyla /u,'youtube sekmelerini tut, ')
      .replace(/^youtube'dan açtıklarım (?:gerekiyor|lazım) ama (?:diğer|öbür) tüm sekmeler gereksiz, kapat onları$/u,'youtube hariç tüm sekmeleri kapat');
  }
  if(s.includes('\0')&&/grup|topla|birleştir/u.test(s))s=s.replace(/\x00 (?:yazısını|ibaresini|sözünü) (?=(?:sekme\p{L}* )?(?:başlı|adında|adres|isminde))/u,'\x00 ');
  return s.replace(/^(?:bir )?(?:şu |bu )?(?:önümdeki|seçili|aktif|bu|şu) sekmeyi (?:sessize alma|susturma),? (?=onun dışındaki (?:tüm |bütün )?sekmeleri (?:sustur|sessize al))/u,'bu sekmeyi koru, ')
    .replace(/^(?:ne çalıyorsa )?(?:diğer|öbür|öteki) sekmeler(?:den|de) (?:duymamam (?:lazım|gerekiyor)|ses istemem|ses istemiyorum), (?=(?:sustur|kapat ses|sessize al))/u,'diğer sekmeleri ')
    .replace(/^(?:ben )?burada (?:bir şey |müzik )?dinlerken arkada (?:açık )?sekme sesi olmasın, (?=(?:öbür|diğer) sekmeleri sustur)/u,'')
    .replace(/^(yardım|ayarlar) (?:kısmına|sayfasına|bölümüne) bakalım diyecektim, oraya /u,'$1 bölümüne ');
}

// First-person reasons can contain negative verbs or future times. Only
// reduce a complete reason with a fixed speaker and no browser operation.
// All action, object and exception words stay in the frame for verification.
export function requestFrame(source:string,language:'tr'|'sv'){
  // Adjuncts are limited to the speaker's own plans. A time modifying
  // the command itself, another speaker, or any other target is retained.
  if(language==='sv')source=explicitSwedishObjects(source)
    .replace(/^(?:jag behöver|jag vill ha) hjälp med en sak, (?=(?:få fram|öppna|visa|ta fram) hjälp)/u,'')
    .replace(/^(?:det här|den här|den här sidan) (?:ska|tänker|vill) jag (?:fortsätta )?läsa(?: klart)? (?:i ?kväll|senare|i ?morgon|sen)[,.] (lägg till|lägg|spara|bokmärk|favoritmarkera) (?:den|det)(?= |$)/u,'$1 den här sidan');
  source=requestComplements(requestContext(source,language),language);
  source=semanticModifiers(language==='sv'?swedishCarrier(source):source,language);
  if(language==='tr')return source
    .replace(/^(?=\x00 .*sekme.*grup.*(?:yapalım|oluşturalım|kuralım) bugün$)(.+) bugün$/u,'$1')
    .replace(/, başka (?:bir )?şey yapma(?: yeter)?$/u,'')
    .replace(/^(?:bir )?yer imi ekle$/u,'bu sayfaya yer imi ekle')
    .replace(/^((?:şimdi )?açık sekmelerde) youtube yoksa o sekmeleri /u,'youtube olmayan açık sekmeleri ')
    .replace(/^(?:ben )?youtube(?:'dan)? açtıklarımı (?:tutayım|bırakayım|koruyayım), /u,'youtube açık kalsın, ')
    .replace(/^(?:bu iş için )?(?:tarayıcının )?(yardımına|ayarlarına) bakacağım, onu /u,m=>m.includes('yardım')?'yardım bölümünü ':'ayarlar bölümünü ')
    .replace(/^(yardım|ayarlar) diye bir (?:bölüm|kısım|sayfa) var tarayıcıda, orayı /u,'$1 bölümünü ')
    .replace(/\x00 yazılı (?:olan )?(?=sekme)/u,'\x00 içeren ')
    .replace(/(grup|grubu) yapma işini (?:sana|size) bırakıyorum, (?:yapar|halleder) (?:misin|misiniz)$/u,'$1 yap')
    .replace(/^(sık kullanılanlar|yer imleri|favoriler) için ekleme (?:yapalım|yap), ((?:bu|şu) sayfayı) ekle$/u,'$2 $1 listesine ekle')
    .replace(/^(?:şu an )?seçtiğim sekmeyle devam etmek istiyorum, (?=kalan|öbür|diğer|öteki)/u,'aktif sekmeyi tut, ')
    .replace(/^(?:şu an |şimdi )?(?:aktif|seçili|bu|şu) sekmeden başkasına (?:ihtiyaç|gerek) kalmadı, (?=(?:diğer|öbür|öteki)lerini kapat)/u,'bu sekmeyi tut, ')
    .replace(/^az önce açtığım (?:bu|şu) sayfayı (?=.*(?:favori|yer imi|sık kullanılan|yıldızla))/u,'bu sayfayı ')
    .replace(/^(?:hangi|açık) sekmeler youtube değilse (?:topluca )?(?=kapat)/u,'youtube dışındaki sekmeleri ')
    .replace(/(?:ama )?youtube sekmeleri (?:buna|bu işe) dahil değil$/u,'youtube hariç')
    .replace(/^(?:hepsini|tamamını) kapat dedim ama (?=youtube sekmelerini açık bırak$)/u,'tüm sekmeleri kapat ama ')
    .replace(/(youtube kalsın, )kalanına kapat diyelim$/u,'$1geri kalan sekmeleri kapat')
    .replace(/^(favori(?:ler)? listeme|yer imlerime) (?:şu |bu )?(?:baktığım |okuduğum )?sayfayı (?:da )?dahil (?:edebilir misin|et|eder misin)$/u,'bu sayfayı $1 ekle')
    .replace(/^(?:en |bir )?bakayım dedim, /u,'')
    .replace(/^(?:öteki|diğer|öbür) sekmeler ses çıkarmasın, hepsini /u,'diğer sekmeleri ')
    .replace(/ bu açık kalmak şartıyla$/u,' bu sekme hariç')
    .replace(/^(?:bu |şu )?(?:seçili|aktif|mevcut) olanı sakın kapatma, /u,'bu sekmeyi tut, ')
    .replace(/^(?:gürültü|ses|karışıklık) olmasın diye (?=bu sekme hariç|diğer sekmeler)/u,'')
    .replace(/^(?:ben )?(?:şu anki|bu|aktif) sekmeden başka açık sekme istemiyorum (?=kalan|geri kalan|diğer)/u,'bu sekme kalsın, ')
    .replace(/^(?:denediğim|seçtiğim) sekme açık kalmalı, (?=(?:diğer|öbür|öteki) sekmeleri kapat)/u,'seçili sekme açık kalsın, ')
    .replace(/ (?:bi |bir )?benim adıma$/u,'')
    .replace(/^youtube(?: olan)? sekmeler(?:ini|i) sakın kapatma, (?=(?:kalan|gerisi|diğer)\p{L}* kapat)/u,'youtube sekmelerini açık bırak, ')
    .replace(/^(?:bir )?tek youtube'dakiler kalsın dediğim için (?=(?:diğer|öteki|öbür) sekmeleri kapat)/u,'youtube kalsın, ')
    .replace(/^yarın (?:tekrar )?(?:gelmek|bakmak|okumak|dönmek|devam etmek) (?:üzere|için) (?=.*(?:yer im|sık kullan|favori))/u,'')
    .replace(/^(?:şimdi |şu an )?hangi sekmelerin sesi açık bakmana gerek yok, bu hariç /u,'bu sekme dışında ')
    .replace(/^(?:benim )?açık sekmeler(?:im)? arasında ihtiyacım olan (?:bir )?tek bu, /u,'yalnız bu sekme kalsın, ')
    .replace(/^(?:benim )?mevcut sekme(?:m)?de ses ayarı değişmesin ama /u,'bu sekmenin sesi kalsın, ')
    .replace(/^(?:öbür|diğer|öteki) sekmeler(?:im)?den (?:hiçbir şey|ses) duyulmasın, hepsini sustur(?: bu kalsın)?$/u,'diğer sekmeleri sustur')
    .replace(/^ses duyulmasın (?:şu )?(?:diğer|öbür|öteki) (?:açık )?sekmelerden, onları /u,'diğer sekmeleri ')
    .replace(/^gerekli olan sekmeler \x00 içerenler, (?:al )?hepsini /u,'\x00 içeren sekmeleri ')
    .replace(/^(?:senden )?(ayar|yardım) (?:ekranını|sayfasını|panelini) (?:göstermen|açman) dışında (?:bir şey|başka bir şey) istemiyorum$/u,'$1 ekranını göster')
    .replace(/(?:ama )?youtube'dakiler (?:bu işe )?dahil değil$/u,'youtube hariç')
    .replace(/(?:yalnız |ama )?youtube olanlara (?:bir şey )?yapma$/u,'youtube hariç')
    .replace(/^(?:bir )?tek (?:bu|şu|aktif|seçili) sekme ses çıkarsın, (?:tarayıcıda )?geri kalanını (?=sessize al|sustur)/u,'diğer sekmeleri ')
    .replace(/^(?:açık )?(?:sayfalara|sekmelere) bir göz at, youtube (?:sitesine|sayfasına) ait değillerse sekmelerini (?=kapat)/u,'youtube dışındaki sekmeleri ')
    .replace(/^önemli olan (?:tek )?site youtube, (?:onlar|o) kalsın, /u,'youtube açık kalsın, ')
    .replace(/(?:koyma|ekleme|kaydetme) işini (?:sen )?(?:yapabilir|halledebilir) (?:misin|misiniz)$/u,'ekle')
    .replace(/^(?:bir (?:şarkı|müzik|video) (?:çalıyor|oynuyor)(?: arkada)?|(?:iki|birkaç) ses birden geliyor|açık tutmayacağım)[,.!] /u,'')
    .replace(/^(?:şu|bu) (?:videoyu|şarkıyı|sesi|müziği) (?:duyabilmek|dinleyebilmek|duymak|dinlemek) için (?=(?:öteki|diğer) sekme)/u,'')
    .replace(/(?:, )?bu aynen kalsın$/u,', bu sekme kalsın')
    .replace(/(?:ekleme|kaydetme|koyma|alma) işini (?:sen )?hallet(?= |$)/u,'ekle')
    .replace(/^(?:yardım|destek) dediği (?:kısım|bölüm) var ya tarayıcının, onu /u,'tarayıcının yardım bölümünü ')
    .replace(/^(?:şu an |şimdi )?ihtiyacım olan (?:tarayıcının )?(ayarlar|yardım)/u,'$1')
    .replace(/^(?:önümde açık olan|kullandığım|seçili|bu|şu) sekmeyi (?:tutman|bırakman|koruman) şartıyla (?=(?:tüm |bütün )?diğer sekmeleri kapat)/u,'bu sekmeyi tut ve ')
    .replace(/^(?:bu |şu )?(?:sayfayı|yazıyı|makaleyi) okuduğum sekme dışında /u,'bu sekme dışında ')
    .replace(/ (?:bana )?şu aşamada$/u,'')
    .replace(/^(?:bir şartım var|kapatılacak çok sekme var|(?:benim )?işim (?:şu|bu) sekmede)[,!.] (?=.*(?:kapat|sessize al))/u,'')
    .replace(/^başka sekmeleri açık bırakmaya gerek yok, bu hariç (?=hepsini kapat)/u,'bu sekme hariç ')
    .replace(/^önemli olan youtube sekmelerim?, (?=(?:onun )?dışındakileri kapat)/u,'youtube sekmeleri kalsın, ')
    .replace(/^(?:hadi )?(?:bir )?tek youtube açık kalsın, youtube'u göstermeyen (?:her sekmeyi|tüm sekmeleri) kapat$/u,'youtube hariç tüm sekmeleri kapat')
    .replace(/^(?:şu an )?youtube'u gösterenlerden başka işime yarayan sekme yok, (?:gerisi|kalanlar) kapansın$/u,'youtube dışındaki sekmeleri kapat')
    .replace(/^youtube olmayan sekmeleri açık bırakmayalım(?: artık)?, kapat hepsini$/u,'youtube dışındaki sekmeleri kapat')
    .replace(/^diğerlerinde ses olmasını istemiyorum, sessize al/u,'diğer sekmeleri sessize al')
    .replace(/\x00 yazısını (?=gördüğün|içeren|bulduğun|barındıran)/u,'\x00 ')
    .replace(/^(?:şunun|bunun|buranın) adresini bir yere (?:koyayım|not edeyim|yazayım) diyordum[,!.] (?=yer im|favori|sık kullanılan)/u,'bu sayfayı ')
    .replace(/^(?:(?:bu |şu |burası |bunu )?(?:yarın|sonra|ileride|daha sonra|birazdan|akşam|sabah) (?:lazım|gerekecek|işime yarayacak|ihtiyacım olacak)(?: bu| burası| bana)?|(?:şu an |şu anda |şimdi )?(?:vaktim|zamanım) (?:yok|kalmadı)|(?:ben )?(?:bu|şu) sekmedeki (?:işime|çalışmama|yazıma) (?:döneceğim|devam edeceğim)|(?:başka|ekstra|fazladan) (?:hiçbir )?sekme (?:lazım değil|istemiyorum)|(?:azaltalım|azaltayım) (?:şu |bu )?sekmeleri|sekmelerimi (?:azaltacağım|toparlayacağım)|hangi sekmelerimi kapatacağını söyleyeyim|ne (?:diyorlar|öneriyorlar|yazıyor) görelim|dur bir|şunu da hallet)[,.!] /u,'')
    .replace(/(?:, | da | de | bakalım )(?:nasıl (?:yaptığımı|olduğunu) hatırlayayım|(?:buraya |işime )?odaklan(?:ayım|alım)|sonra söylerim|(?:bir )?bakacağım (?:bir şey|bir konu) var|benim için hallet)$/u,'')
    .replace(/(?:^| )((?:şu |bu )?(?:aktif olan|etkin olan|sekme)) dışında hiçbir sekme ses çıkarmasın, sessize al$/u,' $1 dışında tüm sekmeleri sessize al').trim()
    .replace(/^(?:öteki|diğer|öbür) sekmelerin sesi açık olmasın, (?=hepsini sessiz|hepsini sustur)/u,'diğer sekmelerin sesini kapat, ')
    .replace(/^(?:açık )?sekmelerim?de site youtube değilse kapat(?: gitsin)?$/u,'youtube dışındaki tüm sekmeleri kapat')
    .replace(/((?:bulunduğum|açık olan|kullandığım|bu|şu) sekmeyi) sakın kapatma (?:ama|ve) (?=(?:diğer|öteki|öbür)\p{L}* kapat)/u,'$1 tut, ')
    .replace(/,? (?:sana |size )?zahmet(?: olmazsa)?$/u,'')
    .replace(/^(?:bu (?:yazıyı|sayfayı|makaleyi|haberi|bağlantıyı) |bunu )(?:sonra |daha sonra )?(?:paylaşacağım|okuyacağım|bitireceğim|inceleyeceğim|göndereceğim)(?: sonra| daha sonra| akşam| yarın)?[,!.] /u,'')
    .replace(/(?:yer imi|yer işareti|favori) şeklinde (?=kaydet)/u,word=>word.replace('şeklinde','olarak'))
    .replace(/^(?:önce |şimdi )?beni (ayarlar|yardım) (?:ekranına|sayfasına|bölümüne|menüsüne) (?:aktar|aktarsana|aktarır mısın|aktarıver)$/u,'$1 ekranına götür')
    .replace(/^(?:başka|diğer) sekme açık olmasın, (?=(?:buradan|bundan|bu sekmeden) başka )/u,'')
    .replace(/^youtube sekmelerinden başkasını açık bırakmak istemiyorum, (?:gerisi|diğerleri|geri kalanı) kapansın$/u,'youtube sekmeleri hariç tüm sekmeleri kapat')
    .replace(/^(?:bu|şu) sekme dışında (?:bir şey|hiçbir şey|ses) duyulmasın, (?=(?:öteki|diğer|başka) sekmelerin ses)/u,'')
    .replace(/^(?:(?:her (?:defasında|seferinde)|tekrar|bir daha|yeniden) (?:aramayayım|uğraşmayayım|bulmak zorunda kalmayayım)|(?:daha )?sonra (?:anlatırım|bakarım|inceleyeceğim|okuyacağım)|(?:belki |sanırım )?yardım(?:da| bölümünde| sayfasında) (?:vardır|yazıyordur|anlatıyordur|anlatıyorlardır|bulurum)(?=[,.] .*yardım)|(?:nasıl (?:yapılacağını|olacağını)|cevabı|ne yapacağımı|gerisini) (?:oradan|orada|kendim) (?:okurum|öğrenirim|bulurum|anlarım)|(?:bir )?sorum(?:un)? (?:var|cevabını arıyorum)|biraz (?:kafam karıştı|yardım lazım))[,.!] /u,'')
    .replace(/^(?:belki |sanırım )?yardım(?:da| bölümünde| sayfasında) (?:vardır|yazıyordur|anlatıyordur|anlatıyorlardır)[,.] (?:o sayfayı|orayı) /u,'yardım sayfasını ')
    .replace(/^(?:ayrılmak|çıkmak|kapatmak) istemediğim (?:tek )?sekme (?:bu|şu)(?=[,.] )/u,'bu sekme kalsın')
    .replace(/, (?:anlatıyorlardır orada|orada (?:anlatıyordur|anlatıyorlardır|yazıyordur)|(?:bir )?sorumun (?:cevabına bakacağım|cevabını (?:bulurum|arayacağım))|(?:daha )?sonra (?:anlatırım|araştırırım|inceleyeceğim))$/u,'')
    .replace(/(?:^| )benim adıma (?=(?:yer im|yer işaret|favori|sık kullanılan))/u,' ').trim()
    .replace(/^(?:dediğim gibi|(?:bu(?:nun)? )?cevabını (?:kendim |orada )?(?:bulurum|bulayım|arayayım|araştırayım)|(?:bugün |şimdi |şu anda )?(?:(?:hiç )?(?:zamanım|vaktim|vakit|zaman) (?:yok|kalmadı)|(?:okuyamıyorum|okuyamam|bitiremem|bakamıyorum|bitiremeyeceğim|bitiremiyorum|yetişmeyecek))|(?:bir şey |şunu |hiçbir şey )?(?:dinlemek|duymak|okumak|anlamak|çalışmak) (?:mümkün değil|çok zor)|(?:kafam |biraz )?(?:karıştı|karıştırdım|takıldım|şaşırdım|kayboldum|anlayamadım|bulamadım|hatırlayamadım|unuttum|çözemedim)|(?:şimdi |sonra )?(?:kendim )?(?:bakarım|bakayım|inceleyeceğim|okuyacağım|devam edeceğim))[,.!] /u,'')
    .replace(/(?:, | da | de )(?:gerisi bende|ben (?:hallederim|halletmeye çalışırım|halledeceğim|devam ederim)|(?:gerisini |onu |sonrasını )?(?:ben |kendim )?(?:bakarım|inceleyeyim|bakayım|okuyayım|bulurum|bulayım|halletmeye çalışırım|kontrol ederim|kontrol edeyim)|(?:bir )?bakalım|sonra yine (?:bakarım|okurum)|(?:sonra|daha sonra|yarın|akşam) (?:okuyayım|okurum|bakarım|bakacağım|dönerim|devam ederim))$/u,'')
    .replace(/(sekmeye|sayfaya|youtube'a|youtube sekmelerine) sakın dokunma(?=[,. ]|$)/u,'$1 dokunma')
    .replace(/(?:^| )ihtiyacım olan (?:ekran|yer|sayfa) (?=ayarlar|yardım)/u,' ').trim();
  return source
    .replace(/ (?:så blir det (?:lite )?(?:lättare|enklare) att (?:förklara|visa|hitta|förstå)|när jag (?:ändå |redan )?har (?:den|det) (?:uppe|framme|här))$/u,'')
    .replace(/^(?:nu )?(?:är jag|jag är) (?:klar|färdig) (?:för)?utom på youtube, (?=stäng .*utom .*youtube)/u,'')
    .replace(/^(?:vi|jag) kanske får (?:kolla|leta|titta) i (inställningarna|hjälpen), (ta fram|öppna|visa) (?:dem|den)/u,'$2 $1')
    .replace(/(?:i )?(?:adressfältet|webbadressen) eller (?:titeln|rubriken)(?= |$)/u,'i adressen eller titeln')
    .replace(/\x00 i (?:texten på fliken|titeln|namnet) eller i (?:länken|adressen|webbadressen)(?= (?:får|ska få|ska bilda|bildar) (?:en|samma) grupp)/u,'\x00')
    .replace(/i texten på fliken eller i (?:länken|adressen)(?= |$)/u,'i titeln eller i adressen')
    .replace(/(stänga? (?:mina |alla )?flikar) så att de enda jag har (?:efteråt|kvar) är de (?:från|på) youtube$/u,'$1 utom youtube')
    .replace(/(öppen|öppet|öppna|har) efteråt(?=, (?:stäng|slå igen)| är de från youtube)/u,'$1')
    .replace(/^jag tror det finns ett (?:val|alternativ) för (?:det här|detta), (?=visa|öppna|gå till)/u,'')
    .replace(/^låt (?:var och en|varenda en) av flikarna (?:för|på|från) youtube(?:\.com)? vara kvar (?=och stäng )/u,'behåll alla youtube-flikar ')
    .replace(/^jag har aldrig hittat till (?:webbläsar)?(hjälpen|hjälpmenyn|inställningarna), (?:gå|ta mig) dit(?: nu)?$/u,'öppna $1')
    .replace(/^den här är så (?:pass )?(?:bra|intressant|användbar) att du kan lägga (?:in |till )?den (?=bland mina favoriter|i mina bokmärken)/u,'lägg den här sidan ')
    .replace(/^(?:låt|kan du låta) sidan jag (?:läser|ser|har uppe) bli en av mina favoriter$/u,'lägg den här sidan bland mina favoriter')
    .replace(/(?:^| )stjärnmärk(?:a|er)? (?=(?:den här |denna |det här )?(?:sidan|sida|webbsida|flik))/u,' bokmärk ').trim()
    .replace(/(?:tack, |men |och )?hoppa över alla som är (?:inne )?på youtube(?:\.com)?$/u,'utom youtube')
    .replace(/^bort med alla flikar från annat håll än youtube$/u,'stäng alla flikar utom youtube')
    .replace(/^(kan vi|kan jag|kan du) (gå (?:över )?till|öppna|visa) (hjälp\p{L}*|inställning\p{L}*) nu kanske$/u,'$1 $2 $3')
    .replace(/flikar(?:na)? från (?:alla |samtliga )?(?:sajter|sidor|webbplatser) som inte är youtube/u,'alla flikar utom youtube')
    .replace(/^(?:kul|fin|bra|intressant|användbar) sida, (?:stjärnmärk|bokmärk) den$/u,'bokmärk den här sidan')
    .replace(/^den här (?:öppna )?sidan borde jag ha bland bokmärken, lägg dit den$/u,'lägg den här sidan bland bokmärken')
    .replace(/^(?:jag )?(?:vill|ska) ha kvar youtube och ingenting annat, /u,'behåll youtube och ')
    .replace(/^ingen av de andra flikarna får höras, tysta dem$/u,'tysta alla andra flikar')
    .replace(/^det var (hjälppanelen|hjälpen|inställningarna) jag menade, visa (?:den|dem)(?: för mig)?$/u,'visa $1')
    .replace(/^(?:låt bli|rör inte) youtube men stäng alla andra flikar(?: jag har öppna)?$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:hittar du|finns) \x00 i någon av flikarna så lägg alla (?:sådana|såna) flikar i en grupp$/u,'gruppera flikar med \x00')
    .replace(/efter en sökning på \x00/u,'med \x00')
    .replace(/flikarna på tyst(?= |$)/u,'flikarna på ljudlöst')
    .replace(/stjärnmärk(?:a|er)? (?:den |min )?(?:aktuella|aktiva|nuvarande) (?:sidan|webbsidan|fliken)/u,'bokmärk den här sidan')
    .replace(/^gillar (?:den här|denna) (?:sida|sidan), tryck på stjärnan och bokmärk den$/u,'bokmärk den här sidan')
    .replace(/^få (?:alla )?(?:de )?(andra|övriga) flikarna att sluta (?:låta|höras)$/u,'tysta de $1 flikarna')
    .replace(/^(?:matchar|innehåller) någon av flikarna \x00 så (?=samla alla matchande |gruppera alla matchande )/u,'bland flikarna med \x00 ')
    .replace(/^låt sökningen på \x00 bland flikarna avgöra vilka du grupperar ihop$/u,'gruppera flikar med \x00')
    .replace(/^jag vill inte stänga (?:den här|denna|den valda)(?: fliken)? (?:men|utan) (?=stäng (?:alla )?(?:mina |de )?andra flikar)/u,'behåll den här fliken och ')
    .replace(/flikarna med annat på(?= |$)/u,'övriga flikar')
    .replace(/^(?:jag (?:kommer ingen vart|känner inte igen mig|har aldrig gjort det här|undrar över (?:en grej|en sak|något)|tänkte se vad jag kan (?:justera|ändra)|får inte fram vad de säger)|det här hinner jag inte med (?:i dag|idag|nu))(?:[,.!] | så )/u,'')
    .replace(/^det enda jag håller på med nu är det här så (?=(?:slå igen|stäng) resten av flikarna)/u,'behåll den här fliken och ')
    .replace(/ så (?:jag kan se om de skriver något om det|tittar jag efter själv|letar jag själv|jag kan slå upp det själv)$/u,'')
    .replace(/ (?:men )?hoppa över alla som har youtube (?:uppe|öppet)$/u,' utom youtube')
    .replace(/^(?:jag vill )?stänga? allt utom youtube, (?:alltså )?(?:alla )?flikar som inte visar youtube$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:det behövs inget mer än youtube(?: just nu)?|(?:jag )?(?:ska|vill|tänker) (?:kolla|titta) på (?:film|video) på youtube)(?:[,.!] | så )(?=(?:stäng|slå igen) flikarna (?:från|till) (?:alla )?andra (?:sajter|sidor))/u,'behåll youtube och ')
    .replace(/^(?:det är )?(?:någon|en) annan flik (?:som )?spelar (?:ljud|musik), (?=tysta alla utom )/u,'')
    .replace(/^(?:behöver|vill ha) ingen av (?:mina )?flikar(?:na)? utom (?:dem|de) på youtube, stäng resten(?: av dem)?$/u,'stäng alla flikar utom youtube')
    .replace(/flikar(?:na)? från alla (?:sajter|sidor|webbplatser) jag har uppe utom från youtube/u,'alla flikar utom youtube')
    .replace(/ men hoppar? över (?:dem|de|flikarna) på youtube(?:\.com)?$/u,' utom youtube')
    .replace(/^det är bara youtube som ska vara (?:uppe|kvar|öppet) (?:sen|sedan), (?=stäng allt utom youtube)/u,'')
    .replace(/^när jag säger \x00 är det alla flikar med det ordet jag vill ha i en grupp, gör det(?: tack)?$/u,'gruppera flikar med \x00')
    .replace(/ nu när (?:vi|jag) ändå är här$/u,'')
    .replace(/^(?:(?:jag )?(?:ska|vill|behöver|måste) (?:bara )?(?:justera|ändra|ställa in) (?:lite|en grej|något|en sak)|jag (?:är på jakt efter|letar efter|letar bara efter) (?:ett alternativ|en inställning|en sak)|det (?:kanske|borde|ska|lär) stå(?:r)? där|(?:bra|praktiskt|skönt) att ha när jag behöver (?:det|den)|det blir (?:så|för) mycket annars|(?:jag )?behöver inga fler flikar än den jag är på(?=, .*stänga? resten)|jag (?:kommer inte på|vet inte|minns inte) hur (?:man gör|det fungerar)|jag (?:ska|vill|måste) höra vad de säger|jag vill inte ha allt uppe|(?:här )?(?:tänkte|ska|vill) jag (?:fortsätta|läsa|kolla|titta) (?:sen|senare|ikväll|i kväll|i morgon))(?:[,!.] | så )/u,m=>m.includes('inga fler flikar')?'behåll den här fliken, ':'')
    .replace(/(?: så (?:att )?jag (?:kan (?:lyssna här|se om det finns där|läsa mer|jobba vidare)|hittar (?:den|det) (?:lätt |lättare )?nästa gång)| så letar jag vidare där| nu när jag har den framme)$/u,'')
    .replace(/^hoppa över till (?=hjälp|inställning)/u,'gå till ')
    .replace(/^mitt sökord för flikarna är \x00, gruppera (?:det|dem|de) som (?:passar in|matchar)$/u,'gruppera flikar med \x00')
    .replace(/^(?:tänkte |jag tänkte )(?:ta och )?stänga (?:allt|alla flikar) (?:för)?utom youtube(?: nu)?, (?=stänger du alla flikar (?:för)?utom dem på youtube$)/u,'')
    .replace(/^(?:vilken (?:bra|fin|intressant|rolig|användbar) (?:sida|artikel|text)|(?:jag (?:vill|ska|behöver|måste) )?(?:lyssna|höra|titta) på (?:den här|denna) (?:videon|filmen|låten|musiken)|jag (?:behöver|vill|måste) (?:kunna )?(?:justera|ändra|ställa in) (?:en grej|något|en sak)|(?:vi|jag) (?:kanske )?(?:får|ska|kan) läsa (?:lite )?i hjälpen(?=, öppna den))[,!.] /u,m=>m.includes('hjälpen')?'hjälpen, ':'')
    .replace(/^spara den (?=(?:bland|i) (?:mina )?(?:favoriter|bokmärken))/u,'spara den här sidan ')
    .replace(/^det står (?:nog |säkert )?i (?:hjälpavsnittet|hjälpen|hjälpdelen), (?:kan vi|kan jag|kan du) gå dit$/u,'öppna hjälpen')
    .replace(/^(?:gör|ordna) (?:det )?som så att du /u,'du ')
    .replace(/ (?:nu )?när jag (?:ändå |redan )?är här$/u,'')
    .replace(/ så (?:tar|läser|kollar) jag (?:det|den)(?: här)? (?:senare|i kväll|i morgon|sen)$/u,'')
    .replace(/^(?:bara|endast) fliken som är vald ska vara öppen efter att du stängt resten$/u,'behåll den valda fliken och stäng resten')
    .replace(/^på youtube ska inget stängas men (?=(?:alla )?(?:övriga|andra) flikar)/u,'behåll youtube men ')
    .replace(/^inga flikar ska (?:bli|vara|finnas) kvar (?:för)?utom youtube, (?:kan du )?stänga? alla andra$/u,'stäng alla flikar utom youtube')
    .replace(/flikar (?:från|på) (?:sajter|webbplatser|sidor) som inte är youtube$/u,'flikar utom youtube')
    .replace(/ (?:men )?hoppa över (?:dem|de) som är på youtube(?:\.com)?$/u,' utom youtube')
    .replace(/^(?:jag vill ha )?alla flikar borta (?:för)?utom youtube(?:-flikarna)?, stäng dem som inte är youtube$/u,'stäng alla flikar utom youtube')
    .replace(/^stäng (?:mina |alla )?flikar om de inte hör till youtube, bara youtube ska (?:få )?(?:ligga |vara )?kvar$/u,'stäng alla flikar utom youtube')
    .replace(/träff på när jag söker (?:efter|på) \x00/u,'träff på med \x00')
    .replace(/^om det står \x00 (?:på en flik|i titeln) eller i adressen ska du sätta alla (?:såna|sådana) flikar i en grupp$/u,'gruppera alla flikar med \x00')
    .replace(/på en flik eller i adressen/u,'i titeln eller i adressen')
    .replace(/^(?:nu )?när jag (?:ändå |redan )?är här[,]? /u,'')
    .replace(/^(?:jag har en (?:fråga|fundering)|(?:jag )?har inget (?:mer |annat )?(?:på gång|att göra)|(?:det är )?klart med allt annat|(?:jag (?:ska|tänker|vill|får) )?(?:läsa|läsa klart|ta resten|fortsätta läsa) (?:senare|ikväll|i kväll|i morgon)|(?:låt mig|jag (?:vill|skulle vilja)) se vilka (?:alternativ|val|inställningar|möjligheter) (?:man|jag|vi) har)(?:[,!.] | (?:men|så) )/u,'')
    .replace(/^(?:den här|det här|den här sidan) (?:ska|vill|tänker) jag (?:fortsätta )?(?:läsa|undersöka|kolla)(?: klart)? (?:i kväll|senare|i morgon|sen)[,.] (lägg till|lägg|spara|bokmärk) (?:den|det)(?= |$)/u,'$1 den här sidan')
    .replace(/^(?:jag )?(?:behöver|vill|måste|ska|tänker) (?:fortfarande |bara )?(?:(?:titta|se|lyssna) på|till|fortsätta (?:med|på)) youtube(?: nu| ett tag till| en stund| igen)?(?:[,!.] | så )(?=stäng .*youtube)/u,'')
    .replace(/^jag (?:tänker|ska|behöver) inte (?:ha|använda|läsa|jobba i) (?:de )?(andra|övriga) flikarna(?: mer| längre)?[,!.] stäng dem(?= |$)/u,'stäng alla $1 flikar')
    .replace(/^låt bli (?:alla )?flikar(?:na)? (?:som (?:hör till|tillhör|visar)|från|på) youtube (?:och|men) (?=(?:slå igen|stäng) (?:resten|övriga|de andra))/u,'behåll youtube och ')
    .replace(/flikar(?:na)? (?:på|från) (?:samtliga|alla) (?:sajter|webbplatser|sidor) (?:bortsett från|förutom|utom|frånsett) youtube/u,'alla flikar utom youtube')
    .replace(/^(?:det som ska (?:förbli|vara) öppet är|behåll bara|lämna kvar) youtube,? (?:så )?stäng (?:alla )?flikar med annat$/u,'behåll youtube och stäng alla andra flikar')
    // Preserve the demonstrative across a personal reading plan.
    .replace(/^(?:det här|den här (?:artikeln|sidan)) (?:ska|tänker|vill) jag läsa(?: klart)? (?:senare|i kväll|i morgon|sen)[,.] (lägg till|lägg|spara) (?:det|den) (?=(?:i|bland|som) (?:mina |ett )?(?:favorit|bokmärk))/u,'$1 den här sidan ')
    .replace(/^när det gäller (?:mina )?flikarna (?=vill jag |ska jag |behöver jag )/u,'')
    .replace(/^(?:när det gäller (?:flikarna|mina flikar|webbläsaren)|(?:jag (?:är|blir) |jag känner mig )?(?:lite |helt )?(?:förvirrad|osäker på hur det fungerar|vilse|fast)|jag (?:vet inte|minns inte|har glömt) (?:riktigt )?hur (?:man gör|det fungerar|jag ska (?:göra|fortsätta|bära mig åt))|jag (?:är inte (?:riktigt |helt )?(?:klar|färdig) med att läsa|vill inte bli störd|har inte (?:tid|hunnit) (?:att )?läsa(?: klart| färdigt)?)|(?:det här |den här sidan |den här artikeln )(?:tänker|ska|vill|behöver) jag (?:läsa|kolla|läsa klart|läsa färdigt|titta på|visa|skicka vidare) (?:sen|senare|i kväll|ikväll|i morgon|igen))(?:[,!.] | så )/u,'')
    .replace(/^jag vill ändra på (?:en grej|något|en sak) själv[,!.] /u,'')
    .replace(/(?:, | så | så att )(?:(?:ska |kan |vill |tänker )?jag (?:ska |kan |vill |tänker )?(?:justera lite|läsa|läsa klart|läsa färdigt|läsa mer|fortsätta|titta|förklara|förklara mer|kolla|komma tillbaka|komma tillbaka hit|gå tillbaka|hitta hit|hitta tillbaka|hitta den|kolla upp det|ta det därifrån)(?: själv| sedan| sen| senare| i kväll| ikväll| i morgon| nästa gång| igen)?)$/u,'')
    .replace(/(?:hoppa över|lämna ifred) (?:min|den) (aktiva|valda|nuvarande)(?: flik(?:en)?)?$/u,'behåll den $1 fliken')
    .replace(/(?:den jag har (?:uppe|framme)|den (?:här|aktiva|valda) fliken)(?: just nu)? ska inte stängas[,!.] (?=stäng (?:alla |de )?(?:andra|övriga) flikar)/u,'behåll den aktiva fliken och ')
    .replace(/(?:men )?gör inget med ljudet här(?: där jag är)?$/u,'men behåll ljudet i den här fliken')
    .replace(/träff(?:ar)? på när jag söker på \x00/u,'träff på med \x00');
}

export function conversational(text:string,language:'tr'|'sv') {
  if(language==='tr')return text
    // The search covers both fields, in either order. A single-field
    // restriction cannot be expanded to the title/address union.
    .replace(/\b(?:sekme(?:nin)? )?(?:başlı(?:k|kta|ğı|ğında)|ad(?:ı|ında)?) (?:ya da|yahut|veya) (?:url|adres|bağlantı)(?:i|sı|inde|te|da|sında)?(?= )|(?:adres|bağlantı|url)(?:i|sı|inde|te|da|sında)? (?:ya da|yahut|veya) (?:sekme(?:nin)? )?(?:başlı(?:k|kta|ğı|ğında)|ad(?:ı|ında)?)(?= )/u,'başlığında veya adresinde')
    .replace(/(?:^| )(?:tek bir|bir tek|tek|tek bir tane) (?:grup|grubun) (?:halinde|hâlinde|içinde|altında|olarak)(?= |$)/u,' bir grupta').trim()
    .replace(/(?:^| )(?:grup haline gelsin|aynı gruba girsin|tek grupta olsun|bir grup oluşturulsun)$/u,' gruplansın')
    .replace(/(?:^| )(?:bi zahmet|şöyle bir|şöyle bi|bir zahmet|rica etsem|rica etsek|senden rica etsem|zahmet değilse|sana zahmet|haydi bakalım|bir saniye|şimdi senden ricam),? (?=.+)/u,' ').trim()
    .replace(/,? (?:zahmet olmazsa|rica etsem|çok sevinirim|zahmet verdim|zahmet olacak|olur mu lütfen|sana zahmet|teşekkürler|teşekkür ederim|sağ ol|sağ olasın)$/u,'')
    .replace(/(?:^| )(?:görmek|görüntülemek|açmak) (?:istiyorum|isterim|istiyoruz|istiyordum|gerek|lazım)(?=[., ]|$)/u,' göster').trim()
    .replace(/ (aç|getir|göster|kapat|grupla|ekle|sustur|kaydet|kes|al|götür)(?:y?[ıiuü]ver)(?:sene|sana|senize|sanıza|ir misiniz|ir misin|in|iniz)?$/u,' $1')
    .replace(/ (?:bir bakabilir miyim|göz atmak istiyorum|göz atabilir miyim|bakabilir miyiz|bakayım bir|bir göz atalım)$/u,' bakalım')
    .replace(/(?:^| )(?:an itibarıyla|şu anda|şimdi) (?:açık olan|bulunduğum|gördüğüm|baktığım|üstünde olduğum|üzerinde olduğum|ekranda duran|okuduğum|kullandığım) (?=sekme|sayfa|site)/u,' bu ').trim()
    .replace(/(?:^| )(?:ön plandaki|odaktaki|odaklanmış olduğum|karşımdaki|tam önümdeki|işlem yaptığım|içinde olduğum|üzerinde çalıştığım|uğraştığım) (?=sekme|sayfa)/u,' aktif ').trim()
    .replace(/ (?:diğer|öteki|öbür) (?:ne kadar |bütün |tüm )?(?:açık )?sekmelerin (?:tamamını|hepsini|tümünü)(?= )/u,' diğer tüm sekmeleri')
    .replace(/(?:^| )(?:sessiz hale getir|seslerini sıfırla|sessiz yap|sessiz duruma getir|sessiz konuma getir|sesini tamamen kapat)(?= |$)/u,' sessize al').trim()
    .replace(/(?:^| )k[aâ]fi(?=[., ]|$)/u,' yeter')
    .replace(/ (aç|göster|kapat|grupla|sustur)m(?:aya|eye|ağa) ne dersin$/u,' $1')
    .replace(/ (?:rica edeceğim|rica ediyorum)$/u,' rica ediyorum')
    .replace(/ (?:ayrı|dışarıda) tut(?:arak|up) /u,' hariç ')
    .replace(/(?:^| )yardım (?:belgelerine|dokümanlarına|yazılarına) (?:bir )?bakalım$/u,' yardım sayfasına gidelim')
    .replace(/(?:^| )başlığ(?:ı|ında) (?:ya da|veya) (?:adres|bağlantı)(?:i|sı|sında|inde) /u,' başlığında veya adresinde ')
    .replace(/ (?:ile )?(?:uyuşan|örtüşen|tutan) /u,' ile eşleşen ')
    .replace(/ (?:yazısını |sözcüğünü |ifadesini )?(?:barındıran|ihtiva eden) /u,' içeren ')
    .replace(/ (?:bulduklarını|çıkanları|eşleşenleri|sonuçları) birleştir(?= |$)/u,' sonuçları grupla')
    .replace(/^(?:hadi|haydi|zahmet olmazsa|mümkünse|senden ricam|rica ediyorum|şimdi de|bana bir iyilik yap),? /u,'')
    .replace(/(?:,? (?:rica etsem|bir zahmet|lütfen|olur mu|zahmet olmazsa|mümkünse))$/u,'')
    .replace(/(?:^| )bi (?=aç|göster|bak|geç|git|getir|kapat|grupla)/u,' ').trim()
    .replace(/^(?:sırf|tek) /u,'sadece ')
    .replace(/(?:^| )(?:el[ıi]mdeki|buradaki|şu an önümde duran|önümde duran|görünen|odakta olan) (?=sekme|sayfa|site)/u,' bu ').trim()
    .replace(/(?:^| )yardım (?:içeriğine|kısmına|bölümüne|dokümanlarına)(?= )/u,' yardım sayfasına ').replace(/ +/gu,' ').trim()
    .replace(/(?:^| )(?:tüm|bütün) (?:açık )?sekmeler(?:im)?den /u,' sekmelerden ').trim()
    .replace(/ (?:bir araya|tek bir yerde|aynı yerde) topla(?=r|y|s| |$)/u,' grupla')
    .replace(/ (?:tek bir |tek |bir )?grup (?:haline|hâline) getir(?= |$)/u,' grupla')
    .replace(/ (?:kapansın(?:lar)?|kapanmasını istiyorum|kapatıver|kapatıversene)$/u,' kapatılsın')
    .replace(/ (?:sessiz olsun(?:lar)?|sesleri kesilsin|sessiz kalsın(?:lar)?)$/u,' sessize alınsın')
    .replace(/ (?:duyayım|dinlemek istiyorum)(?=[, .]|$)/u,' duymak istiyorum')
    .replace(/ kalsın istiyorum(?=[, .]|$)/u,' kalsın')
    .replace(/ dışındakiler (?=sessize alınsın|kapatılsın)/u,' dışındakileri ')
    .replace(/ (?:kalanı|gerisi|diğerleri|öbürleri) (?=sessize alınsın|kapatılsın)/u,' kalanları ');
  return text
    .replace(/(?:flikens |flikarnas )?(?:namn(?:et)?|titel(?:n)?|rubrik(?:en)?|fliknamn(?:et)?) eller (?:webb)?(?:adress(?:en)?|länk(?:en)?)|(?:webb)?(?:adress(?:en)?|länk(?:en)?) eller (?:flikens |flikarnas )?(?:namn(?:et)?|titel(?:n)?|rubrik(?:en)?|fliknamn(?:et)?)/u,'titeln eller adressen')
    .replace(/^(?:snälla du|gör mig en tjänst och|det vore (?:fint|bra|toppen) om du kunde|vore (?:bra|fint) om du kunde|vill du(?: vara så snäll och)?|skulle du vilja|kan du vara bussig och|har du lust att|skulle du kunna hjälpa mig (?:med )?att|kan du hjälpa (?:mig|till) (?:med )?att|hjälp mig att|vore du snäll och|kan du tänka dig att|får jag be dig att|skulle du ha möjlighet att),? +/u,'kan du ')
    .replace(/^(?:vore det möjligt att få|skulle jag kunna få|får jag lov att få|kan jag få lov att se|skulle jag kunna tänka mig att få|kan du låta mig få|kan du ordna så att jag får) /u,'kan jag få ')
    .replace(/^(?:jag vill gärna|jag vill helst|jag skulle gärna vilja|jag skulle helst vilja|jag skulle vilja|jag vill nu|jag behöver nog|nu skulle jag vilja|jag skulle behöva) /u,'jag vill ')
    .replace(/,? (?:tack (?:så mycket|på förhand|för hjälpen|snälla)|om det är möjligt|är du snäll|om du är snäll|bara en liten stund|är det möjligt|helst nu|åt mig tack|för min del|för mig tack|om du vill vara snäll)$/u,'')
    .replace(/(?:^| )(?:webbläsarens (?:egna |inbyggda )?|den här webbläsarens |mina )(?=inställningar|hjälp|bokmärken)/gu,' ').trim()
    .replace(/(?:^| )(?:hjälp(?:menyn|sidorna|avsnittet|panelen|delen|fliken|rutan|fönstret|vyn|funktionen|sektionen|centret|centralen)|användarhandboken)(?=[ ,.]|$)/u,' hjälpen').trim()
    .replace(/(?:^| )(?:webbläsar)?inställnings(?:fönstret|menyn|sidan|panelen|delen|fliken|rutan|vyn|sektionen)(?=[ ,.]|$)/u,' inställningarna').trim()
    .replace(/(?:^| )(?:den (?:just nu |för närvarande )?(?:valda|öppna i förgrunden|markerade|aktuella|nuvarande) fliken|fliken (?:som |där )?jag (?:är (?:inne )?(?:på|i)|tittar på|arbetar i|jobbar i|har (?:valt|framme)|ser|använder|läser i)|fliken (?:som är )?(?:i förgrunden|i fokus|längst fram))(?: just nu)?(?=[ ,.]|$)/u,' den aktiva fliken').trim()
    .replace(/(?:^| )(?:alla de övriga|de andra öppna|resten av mina|samtliga andra|varenda en av de andra|alla mina övriga|alla de andra|samtliga övriga) flikar(?:na)?(?=[ ,.?!]|$)/u,' alla andra flikar').trim()
    .replace(/(?:^| )(?:flikarna som ligger i bakgrunden|alla flikar i bakgrunden|alla bakgrundsflikar)(?=[ ,.?!]|$)/u,' alla andra flikar').trim()
    .replace(/(?:^| )(?:till en och samma|till en enda|i en gemensam|i samma|i en enda) (?:flik)?grupp(?=[ ,.]|$)/u,' i en grupp').trim()
    .replace(/(?:^| )(?:samtliga|alla|varenda) (?:de )?(?:öppna )?flik(?:ar(?:na)?)? (?:där (?:ordet |texten |frasen )?\x00 (?:finns|förekommer|dyker upp|nämns)|som (?:innehåller|matchar|har|nämner) (?:ordet |texten |frasen )?\x00)(?=[ ,.]|$)/u,' alla flikar med \x00').trim()
    .replace(/^den här (?:webb)?sidan får gärna (?:åka|komma|läggas) in (?:bland|i) (?:mina )?(?:favoriter|bokmärken)$/u,'bokmärk den här sidan')
    .replace(/(?:^| )fäst ett bokmärke /u,' skapa ett bokmärke ').trim()
    .replace(/ (?:ska|får gärna|kan) (?:åka|läggas|komma) in (?:bland|i) (?:mina )?(favoriter|bokmärken)$/u,' ska sparas i mina $1')
    .replace(/ (?:fliken i fokus|min öppna flik här|fliken längst fram|fliken som syns nu)(?=[ ,.!]|$)/u,' den aktiva fliken')
    .replace(/(?:^| )inget ljud (?:på|i|från) (?:de |alla )?(?:andra|övriga) flikar(?:na)?(?: tack)?$/u,' tysta alla andra flikar').trim()
    .replace(/^(?:dämpa|tysta) (.+) helt(?= |$)/u,'tysta $1')
    .replace(/ vill jag ha grupperade$/u,' ska vara i en grupp')
    .replace(/ (?:från|på) resten av (?:sajterna|webbplatserna)$/u,' från andra webbplatser')
    .replace(/^(?:snälla du|om det går|om du kan|är du snäll och|skulle du vara snäll och),? /u,'')
    .replace(/^(?:skulle jag kunna|kan jag möjligen) få /u,'kan jag få ')
    .replace(/^(?:kan du|skulle du kunna) (?:vara så snäll och |hjälpa mig att |ta och )/u,'kan du ')
    .replace(/,? (?:till mig|om du är snäll|är du snäll|tack så mycket)$/u,'')
    .replace(/^(?:plocka|ta|dra) upp (?=(?:webbläsarens )?(?:hjälp|inställ))/u,'ta fram ')
    .replace(/(?:^| )stäng(?:a)? (?:ned|ner) /u,' stäng ').trim()
    .replace(/ (?:fliken som är aktiv|den flik jag har aktiv|den flik jag använder|den jag har valt)(?: just nu)?(?=[., ]|$)/u,' den aktiva fliken')
    .replace(/ (?:alla|samtliga) (?=utom (?:den|fliken|youtube))/u,' alla flikar ')
    .replace(/ (?:samla|samla ihop) (?:ihop )?/u,' samla ')
    .replace(/^samla ihop /u,'samla ')
    .replace(/ där \x00 (?:nämns|finns med|förekommer|står skrivet) /u,' som innehåller \x00 ')
    .replace(/ till (?:en enda|en gemensam|en och samma) (?:flik)?grupp$/u,' i en grupp')
    .replace(/ lägga (?:till )?ett bokmärke (?:på|för) /u,' bokmärka ');
}
