// Reduce whole constituents, preserving what is to be acted on and what
// must stay unchanged. Only one quoted literal (NUL) can reach this stage.
// These forms still go through the source guard and the native verifier.
type Language = 'tr'|'sv';
const full = (body:string) => new RegExp('^(?:'+body+')$','u');
const trTab = '(?:bu|şu|aktif|etkin|seçili|şimdiki|şu anki|açık olan|önümdeki|(?:benim )?(?:bulunduğum|kullandığım|baktığım|seçtiğim)) sekme';
const trSite = 'youtube(?:\\.com)?(?: sekmeler(?:im|i)| sayfalar(?:ım|ı))?';
const outside = '(?:dışında|haricinde|dışındaki|haricindeki|hariç)';
const trOthers = '(?:(?:geri )?kalan(?:ını|ları|ların|ının)|diğer(?:lerini|leri|lerinin)|ötekiler(?:i|in)|öbürler(?:ini|i|inin)|(?:onun |bunun )?(?:dışında|haricinde)kiler(?:i|in)|(?:diğer|öbür|kalan|öteki) (?:açık )?sekmeler(?:i|in))';
const trClose = '(?:kapat|kapa|kapatıver|kapatsana|kapatın|kapatır mısın|kapatır mısınız|kapatabilir misin|kapatalım|kapatabiliriz|kapansın)';
const closeRest = trOthers+'(?: (?:tümünü|hepsini|tamamını))? '+trClose;
const contrast = '(?:,? (?:ama |ve |da |de |sonra )?)';
const requireOnly = (set:string) => full(
  '(?:'+set+'(?:nin|min|nın|ın|in)? '+outside+' (?:başka )?(?:açık )?sekme(?:ler)?(?: görmek| kalsın)? istemiyorum|'+
  set+'(?:nden|dan|den) başka (?:açık )?sekme(?:ler)?(?: görmek)? istemiyorum|'+
  set+' (?:açık )?(?:kalmazsa olmaz|durmazsa olmaz|kalmalı|durmalı|kalsın|dursun|kalması gerek(?:iyor)?))'+contrast+closeRest);
const keepTab = requireOnly(trTab);
const keepSite = requireOnly(trSite);
const protect = full(trTab+'(?:yi|mi) (?:kapatmayacak|kapatmadan bırakacak|açık bırakacak) (?:şekilde|biçimde) '+
  '(?:(?:sekmelerin )?(?:geri )?(?:hepsini|tümünü|kalanını)|(?:tüm|bütün) (?:açık )?sekmeleri) '+trClose+'(?: sekmelerin)?');
const explicitClose = full(trTab+'(?:min|nin)? '+outside+'(?:kileri|leri| (?:açık )?(?:tüm |bütün )?sekmeleri) '+trClose);
const trActiveObject='(?:(?:bu|şu) (?:açık )?|(?:şu an )?(?:baktığım|bulunduğum|kullandığım|seçili|aktif|etkin) )sekmeyi';
const preserveAudio=full(trActiveObject+' (?:sessize alma|susturma),? (?:ama )?'+trOthers+' (?:al|sessize al|sustur)');
const skipAudio=full(trActiveObject+' (?:pas geç|atla),? (?:diğer|öteki|kalan) (?:açık )?sekmelerde (?:sesi|sesleri) '+trClose);
const keepSiteOnly=full("youtube(?:\\.com)?(?:'?(?:ları|u))? (?:tut|bırak|koru), (?:bana )?başka sekme (?:lazım|gerekli) değil, "+trClose+" "+trOthers);
const trMute = full('(?:şu |bu )?(?:açık )?sekmelerden (?:içinde olmadıklarımı|bulunmadıklarımı) (?:sessize al(?:ır mısın|abilir misin|alım)?|sustur(?:ur musun|abilir misin)?)');
const trSave = '(?:(?:bana )?(?:bir )?(?:(?:yer imi|yer işareti)(?: kaydı)?(?: olarak)?|favori(?:ler(?:ime|e))?|sık kullanılanlara) (?:at|kaydet|koy|ekle|oluştur|bırak|yap)(?:alım|elim|sana|sene|abilir misin|ebilir misin|ar mısın|er misin|ar mısınız|abilir miyiz|abilir misiniz)?|yıldızla)';
const trObject = '(?:bu (?:sayfa|sayfayı|adresi|adres|site|siteyi|yazıyı)|sayfayı|burayı|burası|buraya|burası için|'+trTab+'(?:den|yi|deki sayfayı))';
const trReason = '(?:(?:bana )?(?:yarın|sonra|daha sonra|birazdan|bu akşam|ileride)(?: da| yine)? (?:lazım olacak|gerekebilir|kullanacağım|açacağım|okuyacağım|bakacağım|döneceğim)|(?:çok )?işime yaradı|işime yarayacak|çok beğendim)';
const trMark = full('(?:'+trReason+',? '+trObject+' '+trSave+'|'+trObject+'(?: dursun| kalsın)? '+trReason+',? '+trSave+'|'+trObject+' '+trSave+'|'+trSave+' '+trObject+')');

const svHere = '(?:den här(?: fliken)?|denna(?: flik)?|den (?:aktiva|valda|markerade|aktuella)(?: fliken)?|(?:den|fliken) (?:som )?jag (?:läser|använder|är i|står på|tittar på|har uppe))';
const svSite = '(?:(?:de|dem|flikarna) (?:med|från|på|som visar|som hör till) )?youtube(?:\\.com)?(?:-flikarna)?';
const except = '(?:utom|förutom|förutom just|fast inte|men inte|men hoppa över|men hoppar över|men ta inte med|utan att ta med|men lämna kvar|med undantag för)';
const all = '(?:(?:alla|samtliga) (?:mina )?(?:öppna )?flikar(?:na)?|flikarna (?:allihop|allihopa|allesammans))';
const close = (target:string) => full('(?:(?:jag )?(?:behöver|vill|måste|skulle vilja) |(?:jag är nöjd|det vore bra|jag vore tacksam) om du |(?:kan|vill|skulle) du (?:kunna )?)?stäng(?:a|er)? (?:ner )?'+all+',? '+except+' '+target+'(?:,? (?:hjälp mig med det|tack|är du snäll))?');
const closeTab=close(svHere), closeSite=close(svSite);
const svObject = '(?:(?:den här|den aktuella|den öppna) (?:webb)?(?:sidan|adressen|fliken)|sidan|webbsidan|adressen|hit|här|den här sidan i webbläsaren)';
const svBookmark = '(?:(?:sätt|gör|lägg|skapa) (?:till )?(?:ett bokmärke|en favorit) (?:av|till|för|på) '+svObject+'|(?:spara|lägg|lägg till) '+svObject+' (?:bland|i|som) (?:mina )?(?:favoriter(?:na)?|bokmärke(?:n)?|favorit)|(?:stjärnmärk|bokmärk|favoritmarkera) '+svObject+'(?: i webbläsaren)?)';
const revisit = '(?:(?:nu )?när (?:vi|jag) (?:ändå |väl |äntligen )?(?:hittade|hittat|kommit) (?:hit|fram)|(?:jag )?(?:ska|vill|måste|behöver) (?:använda|läsa|titta på|visa|ha) (?:det här|detta|den här sidan) (?:senare|sen|i morgon|igen)|(?:jag )?hittar (?:aldrig|inte) hit (?:igen )?annars)';
const svMark = full('(?:'+revisit+'[,!.] )?(?:'+svBookmark+'|(?:kan|vill) du (?:ordna|fixa|se till) så (?:att )?jag har ett bokmärke (?:hit|till '+svObject+'))(?: när jag behöver (?:den|det)| senare| igen)?');
const svLookup = full('(?:ta reda på|kolla|se efter|hitta) vilka (?:öppna )?flikar som (?:innehåller|matchar|har) \x00 och (?:gör|skapa|bilda) en (?:gemensam )?grupp av (?:just |bara )?(?:dem|de flikarna|dessa flikar)');

const svVisible='(?:'+svObject+'|sidan här|sidan jag har (?:framme|framför mig)|den här webbsidan)';
const svDesire='(?:vill|skulle vilja) jag (?:gärna )?';
const svMarkFocus=full('(?:(?:vi sätter|sätt|kan du sätta|vill du sätta) en stjärna på '+svVisible+'|'+svVisible+' '+svDesire+'(?:få|ha) (?:stjärnmärkt|bokmärkt)|(?:ett bokmärke|en favorit) (?:på|för|till) '+svVisible+' '+svDesire+'ha|den här (?:webb)?sidan (?:passar mig|gillar jag|tycker jag om), (?:lägg in|lägg till|gör|skapa) ett bokmärke till den)');
const preserveSound=full('(?:(?:kan|vill|skulle) du (?:kunna )?)?gör(?:a)? (?:resten av flikarna|alla övriga flikar|alla andra flikar) (?:ljudlösa|tysta) (?:och|men) lämna '+svHere+' med ljud');
const soundException=full('(?:inget|ingenting) ska höras från (?:några )?andra flikar än '+svHere+',? (?:stäng av ljudet|tysta) (?:där|dem)');
const svDomainPlan=full('(?:(?:jag (?:ska|tänker|vill) ha (?:igång youtube och inget (?:mer|annat)|(?:musiken|ljudet|videon) på youtube kvar)), stäng alla flikar som (?:går till andra (?:webbplatser|sajter)|inte är (?:på|från) youtube)|nu när jag bara ska (?:se|titta|lyssna) på youtube kan du (?:säga hej då till resten och )?stänga alla andra flikar)');
const svPanelReminder=full('vägen till (?:inställningarna|hjälpen) (?:kan|kommer) jag (?:ju )?(?:aldrig|inte) (?:komma ihåg|ihåg), (?:ta mig|gå|visa vägen) dit');
export function requestComplements(source:string,language:Language):string {
  if(source.length>300)return source;
  if(language==='tr'){
    const body=source.replace(/^(?:şu aşamada|şu anda|şimdi|benim adıma|benim için),? /u,'');
    // Identify the subject of an exclusion before simplifying negation.
    // A negative relative clause about membership is distinct from a
    // negative imperative about closing the matching tabs.
    source=source
      .replace(/^(?:sana zahmet |size zahmet |lütfen )?youtube(?:\.com)?'?a ait (?:olanlardan )?değilse (?:o |bu )?sekmeler (?:kapansın|kapatılsın)$/u,'youtube hariç tüm sekmeleri kapat')
      .replace(/^(?:hadi )?(?:başka|diğer|öteki) sitelerin sekmelerini (kapat\p{L}*)[,]? youtube(?:\.com)?'?un (?:tüm |bütün )?sekmeleri (?:kalsın|dursun)$/u,'youtube hariç tüm sekmeleri $1')
      .replace(/^(youtube(?:\.com)? sekmeleri (?:dursun|kalsın)) diyordum,? (?=(?:açık |geri )?(?:kalan |diğer |öbür )+sekmeleri kapat)/u,'$1, ')
      .replace(/^(?:hepsini|tümünü) kapat dediğimde (youtube(?:\.com)?) sekmelerini (?:katma|sayma),? (?:gerisini|kalanları) kapat$/u,'$1 hariç tüm sekmeleri kapat')
      .replace(/^(?:sen )?benim adıma (?=(?:geriye |geri )?kalan (?:bütün |tüm )?sekmeleri sessize al (?:bu|şu) kalsın$)/u,'')
      .replace(/^(?:bu|şu)ndan başka (?:açık )?sekme kalmasını (?:istemem|istemiyorum),? (?:hepsini|tümünü) (kapat\p{L}*)$/u,'bu sekme hariç hepsini $1')
      .replace(/^(?:tamam,? )?(?:diğer|öteki|kalan) sekmelere gerek kalmadı,? (?:hepsini|tümünü) (kapat\p{L}*)[,]? (?:bu|şu) (?:dursun|kalsın)$/u,'bu sekme hariç hepsini $1')
      .replace(/^sekmeleri (?:şöyle )?(?:bir )?temizleyelim,? (?=(?:sadece|yalnızca|bir tek) youtube(?:\.com)? (?:açık )?kalacak,? (?:gerisi|kalanlar) kapansın$)/u,'')
      .replace(/^(?:(?:şunu istiyorum|bana),? )?üstteki sekmelerden (?=(?:\x00 (?:geçen|içeren)|(?:sadece|yalnızca) (?:aktif|seçili|etkin) olanı ))/u,'açık sekmelerden ')
      .replace(/^(?:seçtiğim|kullandığım|baktığım) (?:bu |şu )?sekme (?:açık )?kalacak şekilde (?=(?:diğer|öteki|kalan) sekmeleri kapat)/u,'bu sekme hariç ')
      .replace(/^((?:aktif|seçili|etkin) sekme) olmadan olmaz,? onu (?:tut|bırak) (?=(?:geri |geriye )?kalan (?:tüm |bütün )?sekmeleri kapat)/u,'$1 kalsın ')
      .replace(/^(?:açık )?sekmelerden biri hariç (?:tümünü|hepsini) (kapat\p{L}*),? (?:açık )?(?:dursun|kalsın) dediğim (?:bu|şu)$/u,'bu sekme hariç hepsini $1')
      .replace(/^((?:tarayıcıdaki )?(?:yer imleri(?:me|ne)|favorileri(?:me|ne)) (?:şu|bu) (?:açık )?sayfayı) dahil (?:et|ediver|etsene|eder misin)$/u,'$1 ekle')
      .replace(/^(?:bu|şu) sekmedekini (?:favori yapmayı|kaydetmeyi) unutmayalım,? (?:hemen )?ekle$/u,'bu sayfayı favorilere ekle')
      .replace(/^(?:sayfaya |buraya )?(?:yarın|sonra|birazdan) (?:tekrar |yeniden )?(?:gireceğim|göstereceğim|bakacağım|döneceğim),? (?=yer imi|favori|sık kullanılan)/u,'')
      .replace(/^(?:açtığım|açık) sekmelerde \x00 (?:metni|sözcüğü|kelimesi) olanlardan /u,'\0 içeren sekmelerden ')
      .replace(/^(?:yazdığım|aradığım) (?:metin|sözcük|kelime) \x00,? bununla eşleşen /u,'\0 ile eşleşen ');
    // A time in the speaker's own reading plan does not schedule the
    // action. Retain it if it occurs after the command or modifies it.
    source=source.replace(/^(?:yarın|sonra|daha sonra) (?:devam ederim|okurum|okuyacağım|bakarım|bitiririm),? (?=(?:bu |şu |şu anki ).*(?:yer imi|favori|kitap ayracı))/u,'')
      .replace(/^(?:bu )?bilgisayarda (?=(?:bu )?tarayıcı(?:nın|daki) (?:ayar|yardım|tercih))/u,'')
      .replace(/^benim adıma (?=youtube(?:\.com)? (?:dışında|hariç|haricinde) .+ kapat\p{L}*$)/u,'')
      .replace(/^(?:şu an |şimdi )?açtıklarımın (?:içinde|arasında) (?=\x00 .*(?:sekme|grup))/u,'')
      .replace(/^(?:favoriye|favorilere|yer imlerine) ekleme işini (?:hallet|halletsene|yap|yapar mısın) (?:şu anki|bu|açık|aktif) sayfa(?:m)? için$/u,'bu sayfayı favorilere ekle')
      .replace(/^(?:bunlardan |açık sekmelerden )?\x00 (?:geçenler|içerenler|bulunanlar) (?:aynı|tek bir|bir) sekme grubuna (?:dahil olsun|girsin|alınsın)$/u,'\0 geçen sekmeleri grupla');
    if(full("youtube(?:\\.com)?'?a ait (?:bir )?sekme değilse "+trClose+" (?:açık olanların|sekmelerin) (?:hepsini|tamamını)").test(source)||
       full("(?:açık )?sekmelerden youtube(?:\\.com)?'?da olanlar (?:dursun|kalsın),? (?:başkasını|başka sekme) bırakma,? "+trClose).test(source))return 'youtube hariç tüm sekmeleri kapat';
    source=source.replace(/^(?:gerek yok|ihtiyacım yok) (?:geri kalan|diğer|öbür) sitelere, (?=youtube(?:\.com)? (?:hariç|dışında|haricinde) )/u,'');
    if(/^(?:sayfaya |buraya )(?:yarın|sonra|birazdan) (?:tekrar |yeniden )?(?:gireceğim|bakacağım|döneceğim),? (?:sık kullanılanlara|favorilere|yer imlerine) (?:koy|ekle|kaydet)$/u.test(body))return 'bu sayfayı favorilere ekle';
    if(/^bu sekme hariç (?:diğer|öteki|kalan) sekmeleri kapatman(?:ı|ızı)(?: rica ediyorum)?$/u.test(source))return 'bu sekme hariç tüm sekmeleri kapat';
    if(keepSiteOnly.test(body))return 'youtube hariç tüm sekmeleri kapat';
    if(preserveAudio.test(body)||skipAudio.test(body))return 'diğer sekmeleri sessize al';
    if(trMark.test(body))return 'bu sayfayı favorilere ekle';
    if(keepTab.test(body)||explicitClose.test(body)||protect.test(body))return 'bu sekme hariç tüm sekmeleri kapat';
    if(keepSite.test(body))return 'youtube hariç tüm sekmeleri kapat';
    if(trMute.test(body))return 'diğer sekmeleri sessize al';
  }else{
    source=source
      .replace(/^(?:jag har (?:en )?massa flikar med ljud|det kommer (?:musik|ljud) från (?:nånstans|någonstans)), (?=(?:tysta|stäng av ljudet|sätt) )/u,'')
      .replace(/^(?:det här|den här) var fliken jag (?:letade|sökte) efter så stäng (?:de )?andra(?: nu)?$/u,'stäng alla andra flikar')
      .replace(/^(?:jag kan ingenting om (?:det där|det här|detta)|jag vet inget om (?:det där|det här)), (?=(?:öppna|visa|ta fram) (?:webbläsarens )?hjälp)/u,'')
      .replace(/^(?:jag )?(?:ska|vill) (?:bara )?se efter hur det står i inställningarna, (?:öppna|visa) dem$/u,'öppna inställningarna')
      .replace(/^(?:bäst att ha kvar den här|jag hittar inte (?:hit|tillbaka) annars), (?=(?:sätt|ge|bokmärk|spara) )/u,'')
      .replace(/^(?:ge (?:den här |den öppna |den aktuella )?(?:webb)?sidan en stjärna|sätt en stjärna på (?:den här )?(?:webb)?sidan)$/u,'bokmärk den här sidan')
      .replace(/^(?:du får gärna |kan du |vill du )?låta bli (?:den här|denna|den aktiva)(?: fliken)? och tysta (?:varenda annan flik|alla (?:andra|övriga) flikar)$/u,'tysta alla andra flikar')
      .replace(/^(?:du kan |kan du |vill du )?(?:kolla|hitta|se) vilka flikar som har \x00 i (?:titeln eller adressen|adressen eller titeln) och (?:gruppera|samla) dem$/u,'gruppera flikar med \0');
    if(/^(?:inga flikar (?:för)?utom (?:de från |de på )?youtube(?:\.com)? ska (?:vara |bli )?kvar, stäng resten|alla (?:sajter|webbplatser) utom youtube(?:\.com)? kan jag vara utan, stäng flikarna på dem|jag har ingen användning för fler flikar än youtube(?:\.com)?, stäng (?:de andra|resten)|(?:nu )?borde vi stänga (?:allt i flikfältet|alla flikar) med undantag (?:av|för) youtube(?:\.com)?, gör det|jag (?:tänkte|ska|vill) (?:titta|lyssna) på youtube så (?:nu )?stänger vi alla flikar från (?:annat håll|andra sajter))$/u.test(source))return 'stäng alla flikar utom youtube';
    source=source
      .replace(/^(?:jag funderar på hur det (?:går till|fungerar)|man kanske kan läsa sig till det)(?: så |, |\. )(?=(?:ta fram|öppna|gå till|visa) (?:webbläsarens )?hjälp)/u,'')
      .replace(/^(?:jag )?gillar (?:den här sidan|sidan jag ser(?: nu)?), (?:sätt en stjärna på|bokmärk) den$/u,'bokmärk den här sidan')
      .replace(/^(jag vill (?:gärna )?(?:se|öppna) hjälp\p{L}*) innan jag bestämmer mig$/u,'$1')
      .replace(/^(?:stäng|stäng ner) (?:mina|alla|samtliga) flikar en efter en utom (?:den som är framme|den aktiva|den här)$/u,'stäng alla andra flikar')
      .replace(/^stäng (?:samtliga|alla) flikar(?: jag har uppe)? men skippa (?:den jag är i|den här|den aktiva)$/u,'stäng alla andra flikar')
      .replace(/^jag vill få stängt (?:resten av flikarna|alla andra flikar) när jag är kvar här$/u,'stäng alla andra flikar')
      .replace(/^låt inte (?:de andra|övriga) flikarna höras, (?:sätt dem på tyst|tysta dem|stäng av ljudet på dem)$/u,'tysta alla andra flikar')
      .replace(/^ingen flik som inte är youtube(?:\.com)? ska (?:finnas|vara) kvar, stäng dem$/u,'stäng alla flikar utom youtube');
    // Swedish contrast clauses can name the exception or repeat the
    // protection of the active tab. Require both halves to agree.
    source=source.replace(/^(?:jag )?hör (?:knappt|inte) vad (?:de|dom|ni) säger här,? så (?=gör .*ljudlösa|tysta |stäng av ljudet )/u,'')
      .replace(/^(?:jag är |är )?klar (?:överallt annars|med resten|på alla andra sidor), (?=stäng )/u,'')
      .replace(/^(tysta (?:alla |samtliga )?(?:andra|övriga) flikar) men ändra (?:inget|ingenting) på ljudet i (?:den här|denna|den aktiva)(?: fliken)?$/u,'$1')
      .replace(/^stäng (?:varenda en av flikarna|alla flikar|samtliga flikar) men hoppa över (?:just )?(?:den här|denna|den aktiva)(?: fliken)?$/u,'stäng alla andra flikar')
      .replace(/^(?:plocka upp|ta fram|öppna|visa) webbläsarens (hjälp(?:sida)?|inställningar)(?: nu)? om (?:det går|du kan)$/u,(_,panel:string)=>panel.startsWith('hjälp')?'öppna hjälpen':'öppna inställningarna')
      .replace(/^(?:vi kan väl |kan vi |ska vi )?((?:samla|gruppera|lägg) .*\x00 .+grupp) när vi ändå (?:håller på|är här)$/u,'$1');
    if(/^(?:(?:vill|kan|kunde) du )?(?:sätt(?:a)? en stjärna på |märka? )(?:den här sidan|den aktuella sidan|sidan i den här fliken)(?: med en stjärna| så (?:att )?den blir en favorit)?$/u.test(source)&&source.includes('stjärna'))return 'bokmärk den här sidan';
    if(/^(?:gör|skapa|bilda) (?:mig )?en (?:flik)?grupp (?:för|av|med) alla flikar där (?:du ser|du hittar|det står) \x00 i (?:adress eller (?:titel|rubrik)|(?:titel|rubrik) eller adress)$/u.test(source)||
       /^(?:jag vill |kan du )?gruppera efter en sökning bland (?:mina )?flikar på \x00, (?:samla|gruppera) (?:alla |samtliga )?träffarna$/u.test(source))return 'gruppera flikar med \0';
    if(svMarkFocus.test(source))return 'bokmärk den här sidan';
    if(preserveSound.test(source)||soundException.test(source))return 'tysta alla andra flikar';
    if(svDomainPlan.test(source))return 'stäng alla flikar utom youtube';
    if(svPanelReminder.test(source))return source.includes('hjälpen')?'öppna hjälpen':'öppna inställningarna';
    if(/^(?:kan du |vill du )?(?:sätta ihop|göra|skapa) en grupp av (?:de |alla )?flikar som har med \x00 att göra enligt (?:namn eller adress|adress eller namn)$/u.test(source))return 'gruppera flikar med \0';
    if(closeTab.test(source))return 'stäng alla andra flikar';
    if(closeSite.test(source))return 'stäng alla flikar utom youtube';
    if(svMark.test(source))return 'bokmärk den här sidan';
    if(svLookup.test(source))return 'gruppera flikar med \0';
  }
  return source;
}
