import {requestFrame} from './request-register';
import {swedishGoals} from './swedish-goals';
import {blockedFrame} from './source-guard';
import {swedishParticles,unsupportedSwedishTarget} from './swedish-command';

type Intent='help'|'bookmark'|'closeActive'|'closeDomain'|'mute'|'settings'|'group';

// Closed vocabulary for adjuncts. Unknown compounds do not inherit authority
// from a known suffix (e.g. a site's own settings or a different bookmark).
const adjuncts=new Set(`
jag mig min mitt mina du dig vi oss vår våra kan kunde kunna vill ville vilja skulle ska får få
vore behöver behöva behövs tänkte den det denna detta de dem en ett sin sitt här där dit hit nu
just tack snälla snäll gärna väl då så är blir bli vara var gör göra görs på i från med för
genom vid av åt ur hos till via under in ut om framför bakom upp fram undan bort ner över inne
ute uppe rakt rätt direkt att som och men när därigenom därifrån härifrån eget egen egna bara
endast enbart precis alltså helt verkligen snabbt kort lite bra fint toppen klart har ha finns
finnas stå står handlar gäller ligger ligga hamna hamnar sitter sitta ser se visas syns går gå
komma kommer vidare dyker ta tar tag ge ger visa hämta öppna öppnar öppnas öppnad öppnat
öppnade plocka klicka välj kika kolla titta titt läs läsa läser letar leta hittar hitta jobbar
jobba använder använda besöker besöka lyssnar lyssna tänker ordna ordnar fixa fixar ny nytt
samma gemensam tillsammans ihop samman samlade samlas hela alla samtliga varje varenda allt
allting rubbet allihop enda annat övrigt resten återstoden andra övriga annan utom förutom
utöver frånsett bortsett undantag undantaget undanta än kvar behåll behålla behåller låt låta
lämna fortsätta fortsätter ifred orörd öppen öppet förgrunden bakgrunden aktiv aktiva aktuell
aktuella nuvarande vald valda valt sida sidan sidor sidorna webbsida webbsidan webbplatsen
webbplatser sajter adressfältet skärmen menyn meny panelen avsnittet delen webbläsare
webbläsaren webbläsarens sapifortis texten ordet sökordet sökfrasen söktexten någonstans bland
gemensamt hand själv tjänst klar färdig nöjd nytta användning behov dags stund stunden medan
pågår igen senare tillbaka sen idag kväll också fortfarande ofta lätt enkelt viktigt tid gång
lugn ro koncentrera borta låter höra hör hörs höras slå slår stoppa sätt sätta bilda bildar
skapa placera bygga bygg bunta samla samlar markera sparad sparas lägg lägga lägger tillagd
inlagd matchar matchande innehåller innehållande nämner nämns förekommer träff träffar
träffarna räcker räcka spelar spela avstängt ljud ljudet adressen webbadressen artikeln
användarguiden användarhandboken handboken handbok guiden inbyggd inbyggda förstasida lista rad
stanna framme såna sådana sätter stannar stannat söka tittar återvända återvänder försöker återkomma sparar åter hitta fönstret youtube youtubes läsaren före länge längre fråga överallt grej börja tycker
sig använd sök söker sökning genomför sortera ordnat
består omfattar innehåll resultat resultaten samlade sökträffar träff sökningen
läst klart färdig färdiga färdigt fortsätt återstående återstår övrig kvarvarande resterande utanför samtliga
varit hade kan gärna sida sida ställen stället plats sajter hjälp handbok enbart sådan
tystat dämpa dämpade tystas hålla lämnade lämnas valda medföljande aktuell används
besökt besöker besök sparat ordnat fixat favoritmarkera favoritmarkeras favoritmarkerad läge färdigt sak dra läget håller håll flikväg behövt borde redo
`.trim().split(/\s+/u));

// Word-bound inflections rather than substring matching. Keep the inflected
// verb distinct from the name of the object or a related adjective.
const roles={
  settings:/^(?:webbläsar)?inställning(?:ar(?:na)?|s(?:meny|panel|sida|ruta|vy|fönster)(?:n|en|t|et)?)$/u,
  help:/^(?:(?:webbläsar)?hjälp(?:en|(?:center|centr|meny|avsnitt|sektion|del|panel|funktion|sid|guide|fönster|ruta)(?:a|an|or|orna|en|n|et|ets)?)?|(?:användar)?(?:handbok|handboken|guiden))$/u,
  tab:/^(?:flik(?:en|ar|arna|arnas|raden|fältet|väg|träffar(?:na)?)?|bakgrundsflik(?:ar|arna)|youtube-?flik(?:ar|arna)?)$/u,
  close:/^stäng(?:a|er|s|as|da|d|t)?$/u,
  mute:/^(?:tyst(?:a|as|ar|ad|ade)?|ljudlös(?:a|t)?)$/u,
  bookmark:/^(?:bokmärk(?:e|et|en|ena|eslista|eslistan)|favorit(?:er|erna|lista|listan)?)$/u,
  save:/^(?:favoritmarkera(?:s|d)?|bokmärk(?:a|as|er)?|spar(?:a|as|ar|ad|at))$/u,
  group:/^(?:flik)?grupp(?:en|er(?:a|ar|as|ade|ad|at)?)?$/u,
};

// A polite carrier introduces the predicate, but supplies no object or scope.
// A first-person reason can appear on either side of an independent request.
const polite=/^(?:(?:skulle |det skulle )?vara (?:bra|fint|snällt) om du (?:kunde|ville)|(?:kan|vill|skulle|kunde) du (?:vara snäll|hjälpa till) och|(?:får|kan) jag be om att|hjälp mig (?:att|med(?! (?:en |ett )?(?:flikgrupp|grupp|bokmärke)))) /u;
const purpose=[
  /^jag (?:har glömt|minns inte|vet inte) (?:riktigt )?hur (?:jag|man) (?:gör|går vidare|fortsätter)$/u,
  /^jag (?:kommer inte längre|har fastnat|behöver mer hjälp|behöver vägledning)$/u,
  /^jag (?:vill inte|är rädd att) (?:tappa bort|förlora|glömma) (?:det här|den här sidan|sidan|länken|adressen)$/u,
  /^jag (?:vill|ska|tänker|behöver) (?:kunna )?(?:se|kolla|titta|läsa|leta|höra)(?: efter)?(?: om)? (?:jag|det) (?:går att|står|finns|hittar) (?:ändra|svaret|mer|något|det|rätt)$/u,
  /^jag slipper (?:leta|söka|hitta)(?: upp| efter)? (?:den|den här|sidan|det här)(?: igen| senare)?$/u,
  /^jag (?:hinner inte|har inte tid att) (?:läsa|titta|kolla)(?: klart| mer| allt| färdigt)?$/u,
  /^(?:här|hit) vill jag (?:kunna )?(?:börja|fortsätta|komma tillbaka|återvända)(?: nästa gång| igen| senare)?$/u,
];
function requestClause(source:string){
  // Do not discard an antecedent needed by a following pronoun.
  if(/^(?:jag (?:är|har läst|har jobbat) (?:färdig(?:t)?|klar|inte intresserad) (?:med|i|av)) (?:resten av|övriga|de andra) flikarna(?: längre)?[,!.] /u.test(source)){
    const action=source.slice(source.search(/[,!.] /u)+2);
    if(/^(?:stäng|tysta) dem(?: åt mig| tack| gärna)?$/u.test(action))return action.replace('dem','andra flikar');
    if(/^(?:stäng|tysta) alla (?:för)?utom den (?:här|aktiva)(?: fliken)?$/u.test(action))return action.replace('alla ','alla flikar ');
  }
  const parts=source.split(/(?:[,!.] |,? så (?:att )?)/u);
  if(parts.length!==2)return source;
  const reason=parts.findIndex(p=>purpose.some(rule=>rule.test(p.replace(/^(ska|vill|tänker|behöver) jag /u,'jag $1 '))));
  return reason===-1?source:parts[1-reason];
}

// Keep complements that refer to the active tab separate from the scope
// being acted on. Relative negatives specify a complement, never a verb.
function scopeRoles(frame:string){
  return frame
    .replace(/^hjälp mig (?=slippa ljud)/u,'')
    .replace(/^hjälp mig med (?:en |ett )?(?=flikgrupp|grupp|bokmärke)/u,'skapa ')
    .replace(/^(?:webbplatser|sajter|flikar) (?:för)?utom youtube behöver jag inte[,.] stäng (?:deras flikar|dem)$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:jag (?:vill|ska) )?(?:se|kolla|titta) om det (?:finns|står) i (hjälpen|handboken|inställningarna)[,.]? så (?:gå dit|visa den|öppna den)(?: åt mig)?$/u,'gå till $1')
    .replace(/(?:varenda|varje) flik som inte är den (?:valda|aktiva|nuvarande)/u,'alla andra flikar')
    .replace(/flikar(?:na)? (?:som )?jag inte (?:är i|är på|står i|använder|läser i)(?: just nu| för tillfället)?$/u,'bakgrundsflikarna')
    .replace(/där (?:det|jag) inte (?:är|har) youtube (?:öppet|framme)$/u,'utom youtube')
    .replace(/men hoppa över (?:varenda en|alla|flikarna) (?:på|från) youtube$/u,'utom youtube')
    .replace(/(?:stäng|slå) av allt som hörs från /u,'tysta ')
    .replace(/(?:^|[,!.] )slå igen /u,' stäng ')
    .replace(/stå öppna stäng /u,'stå kvar stäng ')
    .replace(/^(?:slippa|slipp) ljudet (?:i|på|från) (.+?)[,.] tysta dem/u,'tysta $1')
    .replace(/ (?:som förut|som den är|som vanligt)(?= och | men |$)/u,'')
    .replace(/^(?:ta|välj) ([^,.!?]+) och (stäng|tysta) dem$/u,'$2 $1');
}

// Make topicalisation and auxiliaries independent of target recognition.
// Exclusion by "låt bli" is meaningful only with a named object and an
// independent positive predicate applied to all remaining tabs.
const accommodation=[
  /^(?:(?:kan|skulle|vill|kunde) du (?:kunna )?)?(?:hjälpa mig|hjälp mig|hjälpa till|hjälp till|hjälp oss|ta hand om|se till) (?:genom )?att /u,
  /^(?:tar du hand om|jag behöver hjälp med|jag behöver hjälp|jag vill ha hjälp med) att /u,
  /^(?:var snäll|var så snäll|sätt igång|gör mig en tjänst|var vänlig) och /u,
  /^(?:får|kan) man (?:få )?(?=se (?:sidan|menyn|panelen) )/u,
];
function constituents(source:string){
  if(source.includes('\x00')){
    source=source
      .replace(/^om du (?:söker|letar) (?:på|efter) (\x00 (?:bland|i) (?:mina )?flikar(?:na)?) (?:vill jag att du|ska du) (?:grupperar?|samlar?) (?:träffarna|det som kommer upp)$/u,'gruppera $1')
      .replace(/ om du (?:får|hittar) träffar på \x00 när du (?:söker|letar) (?:bland|i) flikarna$/u,' med flikarna som matchar \x00');
  }
  for(const carrier of accommodation)source=source.replace(carrier,'');
  return source
    .replace(/^jag (?:hittar|kommer) (?:nog )?inte (?:hit|tillbaka hit) igen(?: annars)?[,!.] (?=.*bokmärke)/u,'hit ')
    .replace(/^jag har inget kvar att göra utanför youtube[,!.] (?=stäng .*andra (?:sajter|webbplatser))/u,'behåll youtube ')
    .replace(/som inte är en youtube-flik(?= är du snäll| tack|$)/u,'utom youtube')
    .replace(/^från ((?:de |alla )?(?:andra|övriga) flikarna) vill jag inte höra (?:något|mer)[,.] (?:sätt dem på ljudlöst|tysta dem)$/u,'tysta $1')
    .replace(/^(?:(?:kan|vill|kunde|skulle) du )?låta? bli ((?:mina |alla )?youtube-?flikar(?:na)?|(?:den här|den aktiva) fliken|fliken (?:som )?jag (?:läser|ser|använder)(?: här| nu)?) (?:men|och) (?=(?:stäng|slå igen|tysta))/u,'behåll $1 och ')
    .replace(/^(?:jag )?(?:ska|vill|tänker) bara (?:se|titta|lyssna) på youtube[,!.] (?=.*youtube)/u,'')
    .replace(/ (?:innan jag|före det att jag) (?:går vidare|fortsätter|går härifrån)$/u,'')
    .replace(/ (?:hade varit|skulle vara|skulle sitta) (?:bra|fint|perfekt)$/u,' vore bra')
    .replace(/(^| )(?:sidan|menyn|panelen) (?:med|för) (?:den |de |det )?(?:inbyggda )?(?=(?:webbläsar)?(?:inställning|hjälp))/u,'$1')
    .replace(/(?:där|dit) (?:man|jag|vi) (?:kan )?ställ(?:a|er) in (?:saker för )?(?:den här )?webbläsaren/u,'till inställningarna')
    .replace(/^visa hur jag får hjälp genom att (?=öppna )/u,'')
    .replace(/(?:youtube-sidor(?:na)?|youtube-flikar(?:na)?)/gu,'youtube-flikar')
    .replace(/(?:som|där) (?:de )?inte är (?:valda|aktiva)(?: nu)?/u,'i bakgrunden')
    .replace(/(?:^| )när du (stänger|tystar) (?=.*(?:kvar|behåll|höras))/u,'$1 ')
    .replace(/(?:^| )(?:slå|stäng) av (?:allt )?(.+?)flikarnas ljud$/u,' tysta $1flikarna')
    .replace(/(?:^| )slå igen /u,' stäng ')
    .replace(/^(?:jag )?(?:vill|ska) slippa (?:allt )?ljud(?:et)? /u,'ljudet ')
    .replace(/(?:^| )inga ljud från /u,' tysta ')
    .trim();
}

function reading(frame:string){
  if(!frame||frame.length>240||/[^a-zåäöé ,.!?\x00-]/u.test(frame))return;
  frame=constituents(requestClause(frame).replace(polite,'')).trim();
  if(/(?:^| )(?<!så |jag tänkte )att (?:du|jag|vi) (?:kan|kunde) /u.test(frame))return;
  if(/^(?:hur|vad|var|vart|är|finns|ska jag|kan jag (?!få )|skulle jag (?!kunna få )|varför) /u.test(frame))return;
  if(/(?:^| )(?:låt(?:a|er)? bli|(?:sidan|sajten|texten|webbplatsen|webbsidan|den|det) (?:vill|ber|ska) (?:att|du)|det går att|jag kan |det är bra att|det är dags att|du vill|du behöver|du får välja)(?: |$)/u.test(frame))return;
  // Resolve only descriptive clauses with a fixed participant and relation.
  // In particular, generic conditions, cancellation and arbitrary negative
  // clauses never become affirmative predicates.
  const phrase=scopeRoles(frame)
    .replace(/^(?:jag har inte tid att (?:läsa|titta|läsa klart)|jag (?:vill|ska) läsa vad (?:hjälpen|handboken) säger|bra (?:grejer|saker|tips))[,!.] /u,'')
    .replace(/[,!.] jag vet inte (?:hur jag ska göra|vad jag ska göra|hur jag går vidare)$/u,'')
    .replace(/ så (?:att )?jag slipper (?:leta|söka)(?: efter (?:den|sidan|det här))?(?: igen| senare)?$/u,'')
    .replace(/^(?:kan|får) jag be om (?:ett |en )?(?=bokmärke |favorit )/u,'skapa ett ')
    .replace(/^in med (?=(?:den här )?(?:sidan|fliken|webbsidan) )/u,'lägg ')
    .replace(/^(?:jag )?behöver inga (?:andra|övriga) flikar(?: längre)?(?:,| så) stäng dem /u,'stäng alla andra flikar ')
    .replace(/ (?:men inte|utan att (?:röra|ändra) ljudet (?:på|i|från)) (den här|den aktiva|den jag [a-zåäö]+ [a-zåäö]+)(?: fliken)?$/u,' men behåll $1')
    .replace(/^(?:om det är en|är det en) youtube-flik (?:ska|får) den (?:vara|ligga|stå) kvar[,!.] /u,'behåll youtube ')
    .replace(/^jag är (?:klar|färdig) (?:på|med) alla (?:sajter|webbplatser|flikar) utom youtube[,!.] (?=stäng .*utom .*youtube$)/u,'')
    .replace(/^(?:jag (?:ska|vill) (?:fortsätta|stanna|vara kvar) på youtube)(?: så|,) (?=stäng .*utom .*youtube$)/u,'')
    .replace(/(?:det|allt) som inte är (?:från|på) youtube bland (?:mina |de )?(?:öppna )?flikar(?:na)?$/u,'alla flikar utom youtube')
    .replace(/som inte har youtube (?:framme|öppet)$/u,'utom youtube')
    .replace(/^(?:när|om) du hittar \x00 i (?:namnet|titeln|rubriken) eller (?:adressen|webbadressen) på en flik,? (?:samla|lägg|placera) alla (?:såna|sådana) flikar i /u,'samla flikar med \x00 i ')
    .replace(/^(?:sök på|hitta) (\x00 bland (?:mina |alla |öppna )?flikar) och (?:lägg|använd) alla (?:träffar|som matchar) (?:till|i) /u,'samla $1 i ')
    .replace(/^(?:leta|sök|ta|plocka) fram ([^,.!?]+) och visa (?:mig )?(?:den|dem)$/u,'visa $1')
    .replace(/^hjälp mig få (?=.*\x00.*grupp)/u,'lägg ')
    .replace(/där det står \x00/u,'med \x00')
    .replace(/^ljudet (?:behöver|ska|måste) vara av (?:i|på|för) /u,'tysta ')
    .replace(/^hjälp mig (?:att )?(?=öppna |visa |gruppera |stäng |tysta |spara |bokmärk |in på )/u,'')
    .replace(/(?:som|flikarna) inte (?:är|ligger) (?:i förgrunden|aktiva)$/u,'i bakgrunden')
    .replace(/^(?:det vore (?:bra|fint) om du kunde |gör mig en tjänst och )/u,'')
    .replace(/(?:som inte (?:visar|är (?:på |från )?)|om de inte är (?:från|på) )youtube$/u,'utom youtube')
    .replace(/^(?:slå igen) /u,'stäng ')
    .replace(/^(?:ta|hämta) ((?:den här )?(?:sidan|webbsidan)) och (lägg|bokmärk|spara) den /u,'$2 $1 ')
    .replace(/^(?:ta bort|bort med) ljudet /u,'tysta ')
    .replace(/(?:ska|vill) (?:slippa höra) /u,'hör ')
    .replace(/youtube\.com/gu,'youtube')
    .replace(/(?:titeln|namn|namnet|rubriken|fliknamn|fliknamnet) eller (?:adressen|adress|länken|webbadressen|webbadress)|(?:adressen|webbadressen|länken) eller (?:titeln|rubriken)/u,'texten')
    .replace(/[,!?.]+/gu,' ').replace(/ +/gu,' ').trim();
  if(/(?:^| )(?:och|men|så) (?:tysta|stäng|slå av|stänga)/u.test(phrase)&&!/(?:behåll|låt |låta |lämna |ska vara|vill ha|kvar|öppen|räcker|öppna |lyssnar|nytta)/u.test(phrase))return;
  if(/(?:och|men) (?:den aktiva|den här|youtube)|(?:och|men) (?:gå|ta|visa|gör|öppna|bokmärk|lägg|spara|avsluta) |(?:utom|förutom) .* (?:utom|förutom) /u.test(phrase))return;
  if(/(?:^| )(?:öppna hjälpen|visa inställningarna)$/u.test(phrase)&&/[.!] /u.test(frame))return;
  const words=phrase.split(' ');
  if(/^(?:när|om) /u.test(phrase))return;
  if(words.some(w=>w!=='\x00'&&!adjuncts.has(w)&&!Object.values(roles).some(rx=>rx.test(w))))return;
  if(/(?:^| )(?:om|några|alltid|först|när jag|som du|du vill|du ska|det står|sidan vill(?! jag )|annan sida|den andra|andra sidan|ta bort|bort med|ska du|kan jag själv)(?: |$)/u.test(phrase))return;
  if(/(?:och|men|sedan|så) (?:visa |gå |öppna |ta bort |lägg |bokmärk |spara |den här |den aktiva |youtube)|(?:ett|andra|alla|nytt) fönst/u.test(phrase))return;
  return {phrase,words};
}

// Local panel names occur both as compounds and as noun complements
// ("hjälpmenyn", "menyn för hjälp"). Keep courtesy clauses at the edge
// of a complete navigation request so a conditional cannot supply a target.
function localDestination(frame:string):Intent|undefined{
  const request=frame
    .replace(/^ska jag (?:komma vidare|hitta rätt|komma igång) får du /u,'')
    .replace(/^(?:jag (?:kommer (?:aldrig|inte) ihåg|glömmer alltid|hittar inte) (?:vägen|menyn|knappen|var det är))[,!.] /u,'')
    .replace(/^(?:nu |då )?(?:(?:tar vi|ta) och |(?:du får|kan (?:vi|du)|vill du|skulle du kunna|ska vi) (?:ta och )?|snälla )/u,'')
    // Only the local browser can resolve a capability qualifier. In
    // particular, never discard a condition before checking a tab action.
    .replace(/ (i (?:den här )?webbläsaren|i sapifortis),? om (?:du kan|det går)$/u,' $1')
    .replace(/ ((?:webbläsarens|sapifortis) (?:hjälp|inställning)\p{L}*)(?: nu)?,? om (?:du kan|det går)$/u,' $1')
    .replace(/,? (?:är du snäll|tack|kanske)$/u,'')
    .replace(/ (?:här|åt mig|för mig|nu|i (?:den här )?(?:webb)?läsaren|i sapifortis)$/u,'');
  const move=/^(?:öppna|visa(?: mig)?|ta (?:fram|upp)|plocka (?:fram|upp)|(?:skicka|ta|för|led) mig till|går? (?:in på|till|över till)) /u.exec(request);
  if(!move)return;
  const destination=request.slice(move[0].length)
    .replace(/^(?:(?:webb)?läsarens |sapifortis )?(?:egna |inbyggda )?/u,'')
    .replace(/^(?:sidan|menyn|avsnittet|panelen|rutan) (?:med|för) /u,'');
  if(/^(?:webbläsar)?inställning(?:ar(?:na)?|s(?:panel|ruta|meny|sida)n?)$/u.test(destination))return 'settings';
  if(/^(?:webbläsar)?hjälp(?:en|(?:sida|meny|ruta)n?|panel(?:en)?|avsnitt(?:et)?|center|centret)?$/u.test(destination))return 'help';
}

// Keep true background status separate from a pronoun that refers back to a
// retained set. In particular, "bakgrundsflikarna" after YouTube must never
// become "all tabs outside YouTube".
function retainedTabScope(input:string):Intent|undefined{
  const roles=input
    .replace(/(?<!\S)youtube(?:\.com)?(?!\S)/gu,'SITE')
    .replace(/(?<!\S)(?:(?:alla |samtliga )?(?:mina )?flikar(?:na)? (?:på|från|med)|de (?:som är |jag har )?(?:på|från)|allt (?:på|från)) SITE(?!\S)/gu,'SITE')
    .replace(/(?<!\S)(?:den här fliken|den (?:aktiva|valda|aktuella) fliken|(?:den|fliken) som är (?:aktiv|vald|markerad)|(?:sidan|fliken) jag (?:ser|använder|tittar på)(?: just nu| nu)?)(?!\S)/gu,'FOCUS')
    .replace(/(?<!\S)(?:slå igen|kryssa (?:ner|ned|bort|igen)|stäng(?:a|er)?(?: ner| ned)?)(?!\S)(?! av )/gu,'CLOSE')
    .replace(/(?<!\S)(?:tysta|(?:(?:slå|stäng) av|koppla bort) ljudet (?:på|i|för|från))(?!\S)/gu,'MUTE')
    .replace(/(?<!\S)(?:(?:varenda en av |var och en av |alla |samtliga )?(?:de )?(?:andra|övriga|återstående)(?: flikar(?:na)?)?|resten(?: av flikarna)?)(?!\S)/gu,'REST')
    .replace(/(?<!\S)(?:alla|samtliga|var och en av)(?: mina)? flikar(?:na)?(?!\S)/gu,'ALL')
    .replace(/(?<!\S)(?:utom|förutom|bortsett från|med undantag för)(?: just)? (FOCUS|SITE)(?!\S)/gu,'EXCEPT $1');
  if(roles.includes('SITE')&&roles.includes('FOCUS'))return;
  const retained=roles
    .replace(/^(?:spara|behåll|låt|lämna) (SITE|FOCUS) (?:öppna|öppen|vara kvar|uppe|ligga kvar) (?:och |men )?/u,'KEEP $1 ')
    .replace(/^jag är (?:färdig|klar) med allt EXCEPT (SITE|FOCUS) /u,'KEEP $1 ')
    .replace(/^för youtubes del får allt (?:vara som det är|vara kvar|ligga kvar) (?:men |och )?/u,'KEEP SITE ')
    .replace(/^(?:det räcker med FOCUS|FOCUS (?:räcker|får (?:spela vidare|fortsätta(?: spela)?)(?: som vanligt)?)) (?:men |och )?/u,'KEEP FOCUS ')
    .replace(/^ALL EXCEPT (SITE|FOCUS) (?:får|kan|ska) du (CLOSE|MUTE)$/u,'$2 ALL EXCEPT $1')
    .replace(/^KEEP SITE CLOSE ALL som (?:inte hör dit|inte hör till den sidan|är på andra sajter)$/u,'KEEP SITE CLOSE REST');
  if(/^(?:KEEP SITE CLOSE REST|CLOSE ALL EXCEPT SITE)$/u.test(retained))return 'closeDomain';
  if(/^(?:KEEP FOCUS CLOSE REST|CLOSE ALL EXCEPT FOCUS)$/u.test(retained))return 'closeActive';
  if(/^(?:KEEP FOCUS MUTE REST|MUTE ALL EXCEPT FOCUS)$/u.test(retained))return 'mute';
}

// Colloquial commands often place the affected set before an audio result,
// or refer to it with "resten" after explicitly retaining a single target.
// Keep the entire utterance: these reductions may never license an unknown
// context, a second exception, or a site exclusion for a mute operation.
function spokenTabResult(frame:string):Intent|undefined{
  if(!frame.includes('flik')||/[^a-zåäöé ,.!?-]/u.test(frame))return;
  const input=frame.replace(/[,.!] +/gu,' ').replace(/[.!?]$/u,'').trim()
    .replace(/ (?:tack|är du snäll|så är du snäll|(?<!är )nu|åt mig|i det här fönstret)$/u,'')
    .replace(/ (?:kan du (?:ordna|fixa) det|fixa det|gör det)$/u,'')
    .replace(/^(?:(?:skulle du kunna|kan du|vill du|kan vi|du kan|jag vill att du) )/u,'')
    .replace(/^jag (?:vill|ska) börja om (?:här|härifrån) /u,'');
  const retained=retainedTabScope(input);
  if(retained)return retained;
  const audio=input.replace(/^(?:(?:jag )?hör (?:knappt vad (?:de|dom) (?:säger|pratar om)|(?:två|flera) (?:saker|röster|ljud) samtidigt|någon annans (?:ljud|musik))|det (?:stör när det låter från flera håll|kom (?:musik|ljud) från en annan flik|går inte att höra (?:nåt|något) här)) /u,'')
    .replace(/ jag (?:ska höra vad (?:dom|de) säger|lyssnar i den)$/u,'');
  const roles=audio
    .replace(/^(?:det (?:spelas|hörs) (?:musik|ljud) (?:nånstans|någonstans)|ge mig (?:lite )?lugn och ro) (?:kan du |vill du )?(?=(?:gör|sätt|tysta))/u,'')
    .replace(/(?<!\S)(?:den flik(?:en)? jag har framför mig|fliken jag tittar på)(?!\S)/gu,'A')
    .replace(/(?<!\S)(?:de flikar som är på|allt jag har (?:uppe |öppet )?på|(?:precis )?alla från) youtube(?!\S)/gu,'Y')
    .replace(/(?<!\S)(?:fliken som visas(?: just nu)?|(?:den |fliken )(?:framför mig|jag (?:använder(?: nu)?|har aktiv|står på))|den här(?: fliken)?|denna(?: flik)?|den (?:aktiva|valda|nuvarande)(?: fliken)?|(?:min )?(?:aktiv|nuvarande|vald) flik)(?!\S)/gu,'A')
    .replace(/(?<!\S)(?:(?:alla |samtliga )?(?:de |mina )?(?:andra|övriga)(?: öppna)? flikar(?:na)?|resten av flikarna|flikarna i bakgrunden|(?:alla )?bakgrundsflikar(?:na)?)(?!\S)/gu,'O')
    .replace(/(?<!\S)(?:(?:alla|samtliga|mina)(?: öppna)? flikar(?:na)?(?: som är öppna)?|(?:varje|varenda) flik|flikarna)(?!\S)/gu,'T')
    .replace(/(?<!\S)(?:T|alla|allt|allihop) (?:utom|förutom|utöver|men gå förbi|bortsett från) A(?!\S)/gu,'O')
    .replace(/(?<!\S)(?:stäng(?:a|er)?(?: du)? av|slå av|ta bort) ljud(?:et)? (?:på|från|i)(?!\S)/gu,'M')
    .replace(/(?<!\S)(?:gör|göra) O (?:tysta|ljudlösa)(?!\S)/gu,'M O')
    .replace(/(?<!\S)(?:tysta|muta)(?!\S)/gu,'M')
    .replace(/(?<!\S)(?:tyst(?: läge)?|ljudlöst?)(?!\S)/gu,'S')
    .replace(/(?<!\S)(?:kryssa (?:bort|igen)|slå igen|stäng(?:a|er)?)(?!\S)(?! av )/gu,'C');
  if(/^(?:(?:i|på|för) O (?:koppla bort|slå av|stäng av) ljudet|det behövs (?:inget|inte något) ljud (?:på|i|från) O (?:slå|stäng) av det(?: där)?)$/u.test(roles))return 'mute';
  if(/^(?:M O(?: utan att ändra ljudet där jag är nu)?|gör O ljudlösa|(?:på|i) O ska ljudet vara av|O ska vara på S|sätt O på S(?: låt A ha kvar ljudet)?|ljud(?:et)? från O behöver jag inte stäng av det|(?:se till att )?(?:bara|endast) A hörs och M resten|ingen av O ska kunna föra oväsen M O)$/u.test(roles))return 'mute';
  if(audio!==input||input.includes('resten av flikarna'))return;
  // A bare remainder can be resolved only by the explicitly retained tab.
  // Keep true background predicates separate from a site's complement.
  const complement=roles.replace(/ (?:alla |samtliga )?(?:de )?(?:återstående|övriga|andra)$/u,' R')
    .replace(/^det var A jag (?:letade efter|sökte|behövde) /u,'A ')
    .replace(/^A (?:räcker(?: för (?:mig|min del))?|ska du inte röra(?: men)?) /u,'A ')
    .replace(/^jag vill slippa O (?=C )/u,'A ')
    .replace(/^C T så att jag har kvar Y och inga R$/u,'behåll Y och C resten');
  if(/^(?:A C (?:nu )?(?:R|O)|ta bort O från flikraden genom att C dem)$/u.test(complement))return 'closeActive';
  if(/^(?:(?:behåll Y och|Y rör du inte) C (?:varenda annan flik|resten|T utanför youtube)|(?:vi kan )?C T(?: nu)? så länge vi sparar Y öppna)$/u.test(complement))return 'closeDomain';
  if(/^(?:C O|behåll A och C resten|O ska bort C dem|C T men (?:se till att du )?lämnar? (?:just )?A öppen|jag står på rätt flik C alla (?:de )?andra)$/u.test(roles))return 'closeActive';
  if(/^(?:C T (?:med|på|från) annat än youtube|T jag har på youtube får du lämna i fred C resten|jag (?:använder bara|går vidare med) youtube(?: nu)? (?:kan du )?C T (?:utom (?:just )?de på youtube|som hör till något annat)|finns det flikar (?:öppna )?på annat än youtube så C (?:varenda en av dem|dem alla|allihop))$/u.test(roles))return 'closeDomain';
}

// Local destination and matching requests require both a complete target and
// an action. Keep this path independent of the permissive lexical evidence.
function focusedObject(frame:string):Intent|undefined{
  if(/[^a-zåäöé ,.!?\x00-]/u.test(frame))return;
  const clause=frame.replace(/[,.!] +/gu,' ').replace(/ (?:tackar|tack|åt mig|är du snäll)$/u,'')
    .replace(/^(?:kan du|vill du|skulle du kunna|var snäll och) /u,'');
  if(clause.includes('\0')){
    const search=clause.replace(/^(?:försök |jag får ingen ordning på det här )/u,'')
      .replace(/(?<!\S)(?:(?:alla|samtliga) )?(?:mina )?(?:öppna )?flikar(?:na)? (?:med (?:sökträffen |ordet )?|som (?:har|innehåller|matchar) )\0(?: (?:någonstans )?i (?:rubriken|titeln|namnet) eller (?:i )?(?:webbadressen|adressen))?(?!\S)/u,'MATCH')
      .replace(/(?<!\S)(?:en (?:enda |ny )?|samma )(?:flik)?grupp(?!\S)/u,'GROUP');
    if(/^(?:GROUP för MATCH|(?:få in|lägg|samla|sätt) MATCH i GROUP|(?:skapa|bilda|gör) GROUP (?:av|med|för) MATCH|gruppera MATCH)$/u.test(search))return 'group';
    // This conditional is a field criterion, never a trigger or instruction
    // about a future event. Both title and address must be present.
    const criterion=clause.replace(/^om (?:det står \0|\0 (?:står|finns)) i flikens (?:namn|rubrik|titel) eller (?:adress|webbadress) (?:så )?ska den (?:med|ingå) i gruppen /u,'MATCH ');
    if(/^MATCH (?:skapa|bilda|gör) en (?:sådan|sån) (?:flik)?grupp$/u.test(criterion))return 'group';
    return;
  }
  const page=clause.replace(/^(?:låt mig slippa leta (?:nästa gång|igen) och |jag kommer aldrig ihåg adressen hit )/u,'')
    .replace(/(?<!\S)(?:den här (?:webb)?sidan|sidan i den (?:aktiva|valda) fliken|(?:sidan|den sida) jag (?:är (?:inne )?på|besöker|läser) nu)(?!\S)/u,'PAGE');
  if(/^(?:(?:se till att det finns )?ett bokmärke till PAGE|bokmärk PAGE|lägg PAGE bland (?:mina )?(?:favoriterna|bokmärkena)|märk PAGE med en stjärna så att den blir ett bokmärke)$/u.test(page))return 'bookmark';
  if(/^(?:visa|visa mig|öppna) (?:vyn|menyn|sidan) där jag kan ställa in (?:sapifortis|webbläsaren)$/u.test(clause))return 'settings';
  if(/^(?:leta dig fram till och )?(?:visa|öppna|ta fram) (?:hjälpmenyn|hjälpsidan|hjälpen) i (?:webbläsaren|sapifortis)$/u.test(clause))return 'help';
}

export function swedishRoles(frame:string):Intent|undefined{
  // A positive relative clause after the object describes the tabs to close.
  // A previously mentioned site is not an exception to that operation.
  if(/youtube/u.test(frame)&&/(?:^| )(?:stäng(?:a|er)?|kryssa (?:bort|igen|ner)|slå igen) (?:alla |samtliga )?(?:de )?flikar(?:na)? som (?:hör dit|är där|ligger där|hör till den (?:sidan|sajten|webbplatsen))(?=[,.!? ]|$)/u.test(frame))return;
  if(/^(?:kan|kunde|skulle|får) (?:jag|man|vi) (?:kunna )?(?:skriva|säga|formulera|uttrycka) /u.test(frame))return;
  frame=frame.replace(/^jag har letat (?:överallt|så länge|länge)[,!.] (?=öppna |visa |ta fram |spara |bokmärk )/u,'');
  if(unsupportedSwedishTarget(frame))return;
  const spoken=spokenTabResult(frame)??focusedObject(frame);
  if(spoken)return spoken;
  if(/^det är lätt att (?:glömma|tappa bort|missa) /u.test(frame))return swedishGoals(frame);
  const panel=localDestination(frame);
  if(panel)return panel;
  if(/^det var hjälp\p{L}* jag menade[,!.] (?:visa|öppna) den(?: för mig| åt mig)?$/u.test(frame))return canonicalRequest(frame);
  frame=swedishParticles(frame);
  // Only a complete demonstrative result clause can use "att du kan"
  // to request bookmarking rather than describe someone's capability.
  if(/^den här är (?:så pass|så) (?:bra|intressant|användbar|viktig) att du kan (?:lägga|spara) (?:in |till )?den (?:bland|i) (?:mina )?(?:favoriter|bokmärken)$/u.test(frame))return canonicalRequest(frame);
  if(/(?:tyst läge|slår? igen) .* (?:och|men) (?:stäng|tysta|slå av)/u.test(frame))return;
  if(/(?:fick|fått|läste) (?:en )?(?:uppmaning|order|instruktion)|hjälp (?:med )?att (?:ändra|justera|byta|redigera)/u.test(frame))return;
  frame=frame.replace(/(stäng(?:a|er)? av) (?:det|allt) som (?:hörs|låter|spelas) (?=i |från |på )/u,'$1 ljudet ');
  if(/(?:^| )(?:hemsidan|sajten|webbsidan|webbplatsen|sidan|texten) (?:skriver|säger|ber om|föreslår|anvisar|bestämmer)(?:[,. ]|$)/u.test(frame))return;
  if(/(?:ljud\p{L}* (?:behöver|ska) vara av|slår? av ljud\p{L}*) .* (?:och|men) (?:tysta|stäng)/u.test(frame))return;
  if(/(?:^| )(?:\p{L}*exempel\p{L}*|med orden|har letat|har skrivit|dolda?|nätverksinställning\p{L}*)(?=[ ,.!?]|$)|(?:^| )(?!(?:webbläsar)?inställning)\p{L}+inställningar(?:na)?(?: |$)/u.test(frame))return;
  if(/(?:^| )(?:(?<!vet inte )hur (?:man|jag|du|vi) (?:kan|ska|skulle|bör|kunde)|(?<!så |jag tänkte |jag tänker )att (?:du|man|jag|vi) (?:kan|kunde|brukar|får lov att)|det är (?:möjligt|enkelt|lätt|svårt|tillåtet|förbjudet) att|veta om du kan) |på tyst(?: läge)? .* (?:och|men) tysta /u.test(frame))return;
  if(/(?:på nätet|på internet|bara (?:titeln|adressen|namnet|rubriken)|(?:den jag|den här|utanför|öppen) .*utom den aktiva fliken$|släpp det där med|mening av orden|(?:sajten|webbplatsen|sidan) ge dig|syftade|jag menade|jag behöver inte den här|icke-youtube.*utom|bort med (?:allt )?ljud .*och tysta|(?:annan|andra|övriga|bakgrund|frånsett|förutom|utom|kvar|någon annan|vid sidan|undantag|bakom|än den|i stället) .*utom den aktiva fliken$|[.!] stäng alla flikar$)/u.test(frame))return;
  if(/^(?:kommer|hittar|når) jag .*inställning|(?:fixa till|justera|ordna om|(?<!där jag kan |där man kan )ändra|ställa om|rätta till|förbättra) (?:mina |lite )?inställning|(?:behöver|vill ha) (?:lite )?hjälp med (?:en sak|något|det här)|inställning\p{L}* för (?:stavning|behörighet)|avsnittet för \p{L}+ under inställningar/u.test(frame))return;
  if(/(?:^|[ .,])(?:håll (?:dig|er) från|om (?:det|du|vi|jag|man) (?:kan|går|behövs|vill|ska|passar|får|behöver)$|slipp(?:a|er)? att|vänta med)(?=[ ,.?!]|$)/u.test(frame))return;
  const direct=explicitRoles(frame)??signals(frame);
  if(direct)return direct;
  const result=spokenRequest(frame)??canonicalRequest(frame)??swedishGoals(frame);
  if(result)return result;
  const core=requestFrame(frame,'sv');
  if(core!==frame&&!blockedFrame(core,'sv'))return canonicalRequest(core);
}

// Reduce grammatical constituents to symbols, retaining their order.
// Unconsumed words, extra predicates and extra exceptions prevent a match.
// The input alphabet excludes uppercase letters, so the caller cannot
// supply a constituent directly. Quoted query content only appears as NUL.
const constituentsByRole:Array<[string,RegExp]>=[
  // Bind the holder of the requested result before processing demonstratives.
  ['ACQUIRE',/(?:se till|ordna|fixa) (?:så )?att jag (?:har|får)/u],
  ['BOOK',/en (?:favorit|bokmärkes)länk/u],
  ['STAR',/sätta en stjärna på|(?:skulle (?:jag )?vara|vore jag) tacksam om du (?:favoritmarkerade|bokmärkte|stjärnmärkte)/u],
  ['PAGE',/det här(?= (?:i|bland|som) (?:ett |mina |en )?(?:bokmärk|favorit))/u],
  ['SITE',/(?:dem|de|flikarna) som (?:hör till|visar|tillhör|kommer från) youtube/u],
  ['EXCEPT',/utan att (?:röra|stänga|påverka)|som inte är(?= den (?:aktiva|aktuella|markerade|valda|nuvarande))/u],
  ['HERE',/den markerade(?: fliken)?/u],
  ['ALL',/(?:alla |samtliga )?webbflikar(?:na)?/u],
  ['KEEP',/nöj(?:a)? (?:oss|mig|dig) med|(?:behöver|vill) (?:jag )?komma (?:ner |ned )?till bara|(?:vill )?(?:koncentrera|fokusera) mig på|(?:och|men) (?:bara )?ha(?= den )/u],
  ['KEEP',/vill inte ha (?:fler|andra) (?:sajter|webbplatser|flikar) än/u],
  ['OPEN',/uppe(?= stäng)/u],
  ['CLOSE',/(?:få|ta) bort(?= (?:samtliga |alla |de )?(?:andra|övriga|resten|återstående))/u],
  ['REST',/(?:hela )?resten av (?:dem|flikarna)|(?:alla )?flikar från andra (?:sajter|webbplatser)/u],
  ['SILENT',/inte (?:ger ifrån sig|spelar|avger) (?:något |nåt |några )?ljud/u],
  ['QUIET',/vill (?:jag )?(?:slippa|inte ha) (?:allt |några |något |nåt )?ljud(?:et)?/u],
  ['CONFIRM',/(?:fixa|ordna) det/u],
  ['NAV',/leta upp och visa(?: mig)?|gå in i/u],
  ['SEARCH',/(?:leta upp|hitta|sök efter)/u],
  ['FIELDS',/(?:titlar|rubriker|adresser|webbadresser) eller (?:titlar|rubriker|adresser|webbadresser)/u],
  ['MATCHES',/(?:motsvarande|matchande) flikar(?:na)?/u],
  ['PAGE',/den (?:öppna|aktiva|aktuella|nuvarande) (?:webb)?sidan/u],
  ['ENDORSE',/(?:jag )?(?:gillar|tycker om|älskar)/u],
  ['ADD',/märk(?:a)?|tryck på stjärnan|klicka på stjärnan/u],
  ['RESULT',/se till att|ordna så att|fixa så att/u],
  ['BECOME',/blir|ska bli|hamnar bland/u],
  ['TAKE',/tar vi(?= (?:ett |en )?(?:bokmärke|favorit))/u],
  ['RECOMMEND',/(?:det är )?bäst att vi|vi (?:borde|bör)/u],
  ['CONFIRM',/gör det/u],
  ['HERE',/den som (?:visas|är aktiv|är i fokus)|den här som är (?:viktig|aktuell)/u],
  ['KEEP',/spara(?= (?:just )?(?:den här|denna) flik(?:en)? öppen)|kör vi på/u],
  ['CLOSE',/stäng(?:a|er)? av(?= (?:alla |samtliga )?(?:mina |de )?flikar)/u],
  ['MUTE',/få det tyst|slippa? höra|slipper höra/u],
  ['SILENT',/sluta låta|bli tysta|sluta höras/u],
  ['AUDIBLE',/hörs|låter$/u],
  ['OTHER',/någon annan flik än/u],
  ['SOUND',/inget ljud/u],
  ['OFF',/slå av det|stäng av det/u],
  ['REST',/allt annat i (?:flikraden|flikfältet)|de (?:andra|övriga) allihop(?:a)?/u],
  ['OPEN',/i fred/u],
  ['ONLY',/så att (?:det bara är|bara|endast)/u],
  ['RULE',/(?:min |den )?enda (?:regel|villkor) när/u],
  ['KEEP',/skona|spara(?= (?:mina |alla )?youtube)|låt bli(?= youtube)|nöjer mig med/u],
  ['ALL',/(?:alla|allt) i (?:flikraden|flikfältet|fönstret)/u],
  ['PAGE',/den här webbplatsens (?:aktuella|nuvarande) sida|(?:kul|bra|intressant|användbar|fin) (?:webb)?sida/u],
  ['NAV',/sätt mig på|vore jag tacksam om du (?:visade|öppnade|tog fram)|visa mig/u],
  ['REFERENCE',/det var|jag menade/u],
  ['DOC',/(?:webb)?läsarens egen hjälp(?:sida|meny)?|webbläsarhjälp(?:en)?/u],
  ['GROUP',/släng in|stoppa in|för ihop|bunta samman/u],
  // A benefit or preference is not itself a command. Bind a request for
  // possession to a page locator and an explicit bookmark object.
  ['ACQUIRE',/(?:skulle|vill|behöver|önskar) (?:jag )?(?:gärna )?(?:vilja )?(?:få |kunna )?ha|låt mig (?:få )?ha|se till att jag får|fixa så att jag får/u],
  ['LOCATOR',/(?:en )?länk (?:som går |som leder )?till|som (?:går|leder|tar mig) till/u],
  ['TAKE',/ta(?= (?:ett |en )?(?:bokmärke|favorit))/u],
  ['INSERT',/in (?:i|bland)(?= (?:mina )?(?:bokmärken|favoriter))/u],
  ['PRESENT',/(?:det|den|sidan|webbsidan) (?:som )?jag (?:just nu )?(?:tittar på|besöker|läser|är inne på|har (?:öppen|uppe|framme)|har i (?:den |min )?(?:aktiva|aktuella|nuvarande) flik(?:en)?)|(?:sidan|webbsidan|artikeln) (?:här|som (?:är framme|är öppen|syns))(?: nu| i fliken)?/u],
  ['VALUED',/är (?:så pass |så |riktigt |väldigt )?(?:bra|intressant|användbar|viktig) att/u],
  ['REMEMBER',/(?:vill|ska) inte (?:glömma|tappa bort|förlora)/u],
  ['LOOKUP',/(?:låt mig |jag vill )?(?:se|kolla|titta) om jag (?:hittar|finner) (?:något|svaret|det) i/u],
  ['INCLUDED',/som (?:följer med|ingår i|är inbyggd i) (?:webb)?läsaren/u],
  ['OPENREF',/(?:öppna|visa|hämta|ta fram) (?:den|det|dem)|gå dit/u],
  ['UNFAMILIAR',/(?:är inte (?:så |särskilt )?van|har aldrig (?:hittat|kommit) till|är ny här|vet inte hur det fungerar)/u],
  // Personal objectives supply the protected target only in combination
  // with a separate action on the remainder. They cannot initiate work.
  ['USE',/(?:tänker|tänkt|ska|vill|behöver) (?:jag )?(?:fortsätta |bara )?(?:läsa|lyssna|titta|se|arbeta|jobba|kolla|stanna)(?: färdigt| klart| vidare)?/u],
  ['SOLE',/och (?:inget annat|ingenting mer|inga andra)|och bara (?:den|det)|som enda flik/u],
  ['SPARE',/vill inte (?:stänga|tysta)|stäng inte|tysta inte|rör inte|undanta just/u],
  ['UNUSED',/(?:har inte (?:längre )?(?:behov|nytta|användning) av|behöver inte längre|är (?:färdig|klar) med)/u],
  ['OBJECT',/(?:det|den|dem)(?: allihop)?/u],
  ['OTHER',/där jag inte är(?: just nu)?|flikarna som inte är aktiva/u],
  ['UNAVAILABLE',/(?:får inte (?:upp|fram)|kommer inte åt|hittar inte|lyckas inte få upp)/u],
  ['MUTE',/(?:stäng(?:a|er)?|slå(?:r)?) av (?:allt |alla |deras )?ljud(?:et|en)?|(?:se till att )?ljudet (?:ska vara|är) av|(?:få |gör det )?tyst(?:a|ar|as|ade)?(?: ner)?|(?:ta|tar|få) bort (?:allt )?ljud(?:et)?|sätt(?:a)? (?:på )?ljudlöst/u],
  ['SINGLE',/(?:de enda|den enda|bara en) (?:jag (?:har|ska ha|vill ha) (?:kvar|efteråt)|kvar vill jag ha|som (?:ska |får )?(?:vara|bli|finnas) kvar)/u],
  ['PRESERVE',/ska (?:vara|bli|förbli) (?:som den är|oförändrad|orörd)|ska lämnas (?:ifred|orörd)/u],
  ['AROUND',/(?:de )?flikar(?:na)? (?:som )?(?:ligger |är )?(?:öppna )?(?:runtom|runt|kring|vid sidan av)/u],
  ['NONE',/ingen annan flik än|inga andra flikar (?:ska|behöver) vara öppna/u],
  ['AUDIBLE',/(?:ska|får|behöver) (?:kunna )?(?:höras|låta|spela ljud)/u],
  ['CLOSE',/stäng(?:a|er|as|s|da|de|t)?(?: ner)?|slå(?:r)? igen|(?:ta bort|bort med|lägg ner)(?= (?:alla|flikar|andra|övriga|samtliga))/u],
  ['STAR',/stjärnmärk(?:a|er|as)?|favoritmarkera(?:r|s)?|sätt en stjärna på/u],
  ['MUTE',/muta(?:r|s)?|(?:får|tar) du bort (?:allt )?ljud(?:et)?/u],
  ['HERE',/(?:min |den )?aktuell(?:a)? flik(?:en)?|fliken här|den jag valt/u],
  ['PRESERVE',/ska inte (?:röras|stängas)|ska lämnas i fred/u],
  ['PAGE',/(?:webb)?sidan jag (?:läser|är på|tittar på)/u],
  ['NAV',/skicka mig (?:direkt )?till|gå över till/u],
  ['SITE',/(?:alla|de|dem) som (?:är inne|ligger|finns) på youtube|(?:en )?youtube-?flik/u],
  ['EXCEPT',/så när som på|bortsett från|med (?:ett )?undantag (?:av|för)|förutom|utom|utöver|frånsett|med undantag för|men inte|hoppa(?:r)? över|undanta(?:r)?/u],
  ['KEEP',/behåll(?:a|er)?|låt(?:a|er)?|lämna(?:r)?|ta inte|spara undan|håll(?:a|er)? kvar/u],
  ['OPEN',/(?:vara|stå|bli|ligga|ha)? ?(?:öppna|öppet|öppen|kvar|ifred|orörd|framme)|fortsätt(?:a|er)?/u],
  ['HERE',/(?:min |den )?(?:valda|aktiva|nuvarande|aktuella)(?: flik(?:en)?)?|(?:den här|denna)(?: flik(?:en)?)?|(?:fliken|den) (?:som )?jag (?:är (?:inne )?(?:i|på)|står på|använder|läser i|tittar på|har (?:uppe|framme|valt|aktiv))|här/u],
  ['SITE',/(?:(?:de|dem|flikar(?:na)?|sidor(?:na)?) (?:(?:som )?(?:kommer|är|ligger) |jag har )?(?:på|från|hos|med|för) )?youtube(?:-?(?:flikar|sidor)(?:na)?)?/u],
  ['REST',/(?:(?:alla |samtliga )?(?:de |mina )?)(?:andra|övriga|resterande|återstående)(?: (?:öppna )?(?:sajters )?flikar(?:na)?)?|resten(?: av (?:mina |de )?(?:öppna )?flikar(?:na)?)?|flikar(?:na)? (?:i bakgrunden|jag inte har (?:aktiva|framme)|för allt annat)|bakgrundsflikarna|allt annat|återstoden/u],
  ['ALL',/(?:(?:alla|samtliga) )?(?:mina |de )?(?:öppna )?flikar(?:na)?(?: allihop)?|var(?:enda|je) flik|alla|allt|allting|samtliga/u],
  ['MARK',/bokmärk(?:a|er)?|favoritmarkera|spara|lägg(?:a)?(?: till| in)?|sätt(?:a)?(?: upp)?|skapa|gör(?:a)?|fixa|ordna/u],
  ['PAGE',/(?:den här |nuvarande |denna )?(?:webb)?(?:sida|sidan|artikeln|adressen|fliken)|(?:det|den) som (?:är uppe|visas|syns|är framme)(?: i (?:webb)?läsaren| på skärmen)?|länken hit|hit/u],
  ['LOCATION',/(?:rätt|aktuell|nuvarande) (?:adress|sida|webbsida)/u],
  ['BOOK',/(?:ett |mina )?bokmärk(?:e|en|ena)|(?:en av |en )?(?:mina )?favorit(?:er|erna)?/u],
  ['GROUP',/gruppera(?:r|s)?|samla(?:r|s)?|bunta(?: samman| ihop)?|för samman|lägg samman/u],
  ['NAV',/öppna (?:den |det )?(?:menyn|panelen|sidan)|visa|gå till|ta mig till|gå in på|få fram|plocka (?:fram|upp)|ta(?:r)? (?:du )?(?:fram|upp)|hämta(?: upp)?/u],
  ['DOC',/(?:sidan )?(?:(?:webb)?läsarens |webbläsar)?hjälp(?:en|sidan?|panelen|avsnitt(?:et)?|center|centret|menyn?)?/u],
  ['SETTINGS',/(?:den )?(?:sida|sidan|menyn|stället) där (?:jag|man) (?:kan )?ställ(?:a|er) in (?:den här )?(?:webb)?läsaren|(?:sidan med )?(?:webbläsar)?inställning(?:ar(?:na)?|s(?:menyn?|panelen|sidan?))/u],
  ['SET',/(?:en )?(?:gemensam |enda |samma )?(?:flik)?grupp(?: ihop| tillsammans)?/u],
  ['FOUND',/flikträffar(?:na)?|träffarna i flikarna|(?:jag )?sök(?:er)? (?:i|bland) (?:mina )?flikar(?:na)?/u],
  ['QUERY',/\x00/u],
];
const optionalSyntax=/^(?:då|nu|snälla|gärna|bara|endast|just|du|jag|vi|kan|kunde|vill|skulle|kunna|vilja|får|ska|åt|mig|tack|i|på|från|för|med|som|där|att|till|in|är|bland|och|men|så|av|snäll|väl|ha|har|det|dem)$/u;
function canonicalRequest(source:string):Intent|undefined{
  if(source.length>240||/[^a-zåäöé ,.?!\x00-]/u.test(source))return;
  if(source.includes('youtube')&&/bakgrund|andra flikar utom|flikarna jag inte har|flikarna för allt annat .*utom/u.test(source))return;
  let rest=source.replace(/youtube\.com/gu,'youtube')
    .replace(/^(?:jag )?(?:hinner inte (?:läsa|titta)(?: färdigt| klart)?|är (?:klar|färdig) där borta|vet inte hur det (?:funkar|fungerar))[,!.] /u,'')
    .replace(/ så (?:ser|kollar) (?:vi|jag) om det går att (?:fixa|lösa|ordna)$/u,'')
    .replace(/^jag fortsätter på youtube (?:och|men) ber dig (?:att )?stänga /u,'behåll youtube och stäng ')
    .replace(/^(hjälp\p{L}*|inställning\p{L}*) för (?:webb)?läsaren /u,'$1 ')
    .replace(/^(visa|gå in i|öppna) (hjälp\p{L}*|inställning\p{L}*) här$/u,'$1 $2')
    .replace(/^jag (?:tänker|ska|vill|kommer(?: vilja)?) (?:återkomma|komma tillbaka|läsa om (?:det här|detta|den här sidan))(?: senare| igen)?[,!.] /u,'')
    .replace(/ kvar hos mig$/u,' kvar')
    .replace(/^vilken flik det än är[,!.] stäng den om den inte är (?:på|från) youtube$/u,'stäng alla flikar utom youtube')
    .replace(/^öppna (?=inställningar)/u,'visa ')
    .replace(/^(?:jag (?:kommer inte vidare|fattar inte (?:riktigt|alls)|behöver höra vad som sägs här)|tänk om jag (?:tappar|glömmer) den|innan jag glömmer(?: det)?)[,.!] /u,'')
    .replace(/ (?:så får vi höra vad de säger här|så letar jag själv)$/u,'')
    .replace(/[,!.] (?:jag )?hittar inte (?:dit|den|dem)$/u,'')
    .replace(/^sätt igång och (?=stäng |tysta |öppna )/u,'')
    .replace(/^det räcker med ljud i den här fliken[,!] stäng av i de (?:andra|övriga)$/u,'tysta alla andra flikar')
    .replace(/^ingen av (?:de |mina )?(?:andra|övriga) flikarna får höras[,!] tysta dem$/u,'tysta alla andra flikar')
    .replace(/^stäng av (?:alla|samtliga) flikar som inte (?:tillhör|är på|hör till) youtube(?: är du snäll| tack)?$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:ta bort|stäng) resten av flikarna så jag (?:bara har|har bara) den här kvar$/u,'stäng alla andra flikar')
    .replace(/resten av (?:mina |de )?öppna flikar(?:na)?/u,'resten av flikarna')
    .replace(/flikar jag har öppna$/u,'flikar')
    .replace(/^(?:jag får ingen överblick|jag hör knappt vad de säger|jag behöver instruktionerna)[,.!] /u,'')
    .replace(/ så är du snäll$/u,'')
    .replace(/^(?:kan vi|kan du) gå över till (hjälp\p{L}*)(?: nu)? kanske$/u,'gå till $1')
    .replace(/^(?:gör så|se till) att det inte kommer (?:något|nåt) ljud från /u,'tysta ')
    .replace(/^ingen annan flik ska (?:låta|höras)[,.] sätt alla utom den (?:aktuella|aktiva) på ljudlöst$/u,'tysta alla andra flikar')
    .replace(/^(?:om|när) det står \x00 i (?:titeln|rubriken|namnet) eller (?:adressen|länken) ska de flikarna grupperas(?: ihop)?$/u,'gruppera flikar med \x00')
    .replace(/(?:varenda|varje) (?:öppen )?flik som inte är en youtube-?flik/u,'alla flikar utom youtube')
    .replace(/(?:från annat håll än|från andra sajter än) youtube/u,'utom youtube')
    .replace(/flikarna tack[,!.] hoppa över /u,'flikarna utom ')
    .replace(/låt (.+) bli en av mina favoriter$/u,'lägg $1 bland mina favoriter')
    .replace(/webbläsarens inställningar/u,'inställningar')
    .replace(/^(?:ta|gå) och öppna (?=hjälp|inställning)/u,'visa ')
    .replace(/^jag är på rätt (?:sida|ställe)[,.] (?:ta och )?(?=lägg|spara|bokmärk)/u,'')
    .replace(/^jag (?:får|måste|ska) fortsätta (?:en annan gång|senare)[,.] /u,'')
    .replace(/^(?:nu )?(?:fattar jag inte vad jag ska göra|jag får inte till det|det kanske går att läsa sig till)[,.] /u,'')
    .replace(/ så (?:kan jag läsa vad som står|jag kan se om de skriver något om det)$/u,'')
    .replace(/^(?:kan|vill|kunde) du lösa det med ljudet och (?=tysta )/u,'')
    .replace(/^det är något som (?:hörs|låter) i bakgrunden[,!.] tysta alla (?:flikar )?(?:utom|utöver) den aktiva$/u,'tysta alla andra flikar')
    .replace(/^spara (?:mina |alla )?youtube-flikar som de är (?:och|men) /u,'behåll youtube och ')
    .replace(/ (?:bara|om) du lämnar youtube öppet(?: i sina flikar)?$/u,' förutom youtube')
    .replace(/^ta alla flikar (?:som jag har öppna )?med annat än youtube och stäng dem/u,'stäng alla flikar utom youtube')
    .replace(/^det är (?:en del|många) flikar (?:här )?jag inte behöver[,!.] stäng (?:precis )?alla utom /u,'stäng alla flikar utom ')
    .replace(/^bara en flik vill jag ha kvar så stäng alla utom den som är aktiv/u,'stäng alla flikar utom den aktiva')
    .replace(/^(?:jag )?är inte (?:färdig|klar) med fliken jag står på men stäng de andra(?: allihopa)?$/u,'stäng alla andra flikar')
    .replace(/^jag vill inte ha de andra flikarna uppe medan jag läser här[,!.] stäng dem$/u,'stäng alla andra flikar')
    .replace(/^få tyst på (?:varenda en av )?flikarna jag inte använder just nu[,!.] alltså alla utom denna$/u,'tysta alla andra flikar')
    .replace(/^jag är ute efter \x00[,!.] gruppera de flikar där det står så i (?:rubriken|titeln) eller webbadressen$/u,'gruppera flikar med \x00')
    .replace(/^det här kan vi samla i en grupp[,!.] de (?:öppna )?flikarna där \x00 ingår menar jag$/u,'gruppera flikar med \x00')
    .replace(/^du får öppna (?=hjälp|inställningar)/u,'visa ')
    .replace(/^gör det till en grupp bland flikarna[,!.] allt som matchar \x00(?: menar jag)?$/u,'gruppera flikar med \x00')
    .replace(/^(?:är|vore) du (?:så )?snäll och /u,'')
    .replace(/^(?:nu )?är jag (?:klar|färdig) (?:för)?utom på youtube[,!.] (?=stäng .*utom .*youtube)/u,'')
    .replace(/^håll kvar youtube när du rensar bland flikarna[,!.] (?=stäng )/u,'behåll youtube och ')
    .replace(/flikar(?:na)? som inte har (?:någon |en )?sida från youtube(?: uppe| öppen)?/u,'flikar utom youtube')
    .replace(/^(?:vi|jag) kanske får (?:kolla|titta|leta) i (inställningarna|hjälpen)[,.] (?:ta fram|visa|öppna) (?:den|dem)/u,'visa $1')
    .replace(/^tänkte läsa vad de säger i (hjälp\p{L}+)[,.] ta mig dit/u,'visa $1')
    .replace(/ (?:när jag ändå har den uppe|så (?:ska jag se om jag hittar det|blir det lättare att förklara|jag kan se om de har någon förklaring))$/u,'')
    .replace(/[,!.] jag hittar inte (?:menyn|knappen)$/u,'')
    .replace(/^(?:jag blir )?(?:lätt )?distraherad av (?:de )?andra flikarna[,!.] stäng dem allihop /u,'stäng alla flikar ')
    .replace(/ (?:i (?:adressfältet|adressen|länken) eller (?:titeln|namnet)|i texten på fliken eller i länken)/u,'')
    .replace(/^(?:om det är|om du hittar) (?:några )?träffar på \x00 i flikarna så samla dem /u,'samla flikträffar på \x00 ')
    .replace(/(?:alla |de )?flikar som har \x00/u,'flikar med \x00')
    .replace(/[,!.] alltså /u,', ')
    .replace(/^(?:jag )?(?:ska (?:se|titta|lyssna) (?:färdigt|klart)|är inte (?:klar|färdig)) på youtube(?:[,!.] | så )(?:gör så att )?/u,'behåll youtube och ')
    .replace(/^(?:alla flikar kommer jag inte behöva|jag behöver inte alla flikar)[,.] (?=stäng .*utom )/u,'')
    .replace(/^jag vill slippa ljud(?:et)? (?:i|från) bakgrunden[,!.] (?=tysta )/u,'')
    .replace(/^här vill jag (?:komma in|läsa|börja) igen[,!.] (lägg|spara) länken /u,'$1 länken hit ')
    .replace(/^kan jag få det jag ser när (?=jag söker )/u,'samla ')
    .replace(/^jag (?:ska försöka läsa på|har letat överallt)[,.] /u,'')
    .replace(/^jag har (?:inget mer|inte mer) att göra på andra (?:sajter|webbplatser)(?: så |[,!.] )(?=stäng .*utom youtube)/u,'')
    .replace(/^(?:jag (?:blir inte klok på (?:det här|detta)|har (?:lite |några )?frågor)|hur var det man gjorde(?: nu)?(?: igen)?)[,.] (?=.*hjälp)/u,'')
    .replace(/ så (?:får jag se|ser jag om (?:jag hittar (?:svaren|svaret)|det står något där)|fortsätter jag (?:i morgon|en annan dag))$/u,'')
    .replace(/ längre[,!.] (?:ta och )?(?=stäng |tysta )/u,', ')
    .replace(/[,!.] alltså (?:i |på |från )/u,', ')
    .replace(/ så (?:jag inte glömmer den|kollar jag om jag hittar rätt|ska jag se där)$/u,'')
    .replace(/^gå in i (?=hjälp)/u,'gå till ')
    .replace(/^öppna (?=hjälp)/u,'visa ')
    .replace(/ (?:om det går|om möjligt)[,.] (?=öppna den menyn$)/u,' ')
    .replace(/[,!.] inte (?:den här|den aktiva)(?: fliken)?$/u,' men behåll den här')
    .replace(/[,!?.]+/gu,' ').replace(/ +/gu,' ').trim()
    .replace(/^(?:då |nu )?(?:ta och |kan du ta och |snälla ta och |vill du ta och )/u,'')
    .replace(/^ta och /u,'').replace(/ i (?:webb)?läsaren(?= tack|$)/u,'')
    .replace(/^gör så att /u,'').replace(/(?:^| )när jag söker i /u,' söker i ').trim();
  if(/^(?:kan jag (?!få )|ska jag|är |jag kan|jag får(?! inte (?:upp|fram))|du vill)| (?:och|men) (?:den här|den aktiva|youtube)|(?:^| )med ljud/u.test(rest))return;
  const tags:string[]=[];
  while(rest){
    let size=0;
    let role='';
    for(const [tag,rule] of rolePatterns){
      const match=rule.exec(rest);
      if(!match||match[0].length<=size)continue;
      role=tag;
      size=match[0].length;
    }
    if(role)tags.push(role);
    if(!size){
      const [word]=rest.split(' ');
      if(!optionalSyntax.test(word))return;
      size=word.length;
    }
    rest=rest.slice(size).trimStart();
  }
  const order=tags.join(' ');
  if(order==='UNAVAILABLE SETTINGS OPENREF')return 'settings';
  if(order==='MARK HERE OPEN CLOSE REST'&&/^spara /u.test(source))return 'closeActive';
  if(order==='SEARCH QUERY FIELDS MARK SET MATCHES'&&/(?:titlar|rubriker) eller (?:webb)?adresser|(?:webb)?adresser eller (?:titlar|rubriker)/u.test(source))return 'group';
  if(source.includes('flik')){
    if(/^(?:RESULT REST SILENT|QUIET REST (?:CONFIRM|MUTE OBJECT))$/u.test(order))return 'mute';
    if((order==='CLOSE REST SPARE HERE'||order==='CLOSE REST EXCEPT HERE'&&/hela resten av flikarna (?:för)?utom den här$/u.test(source))&&!source.includes('youtube'))return 'closeActive';
  }
  if(/^(?:ADD (?:PAGE|HERE|PRESENT) BOOK|RESULT (?:PAGE|PRESENT|HERE) BECOME BOOK|ENDORSE PAGE ADD MARK OBJECT|RECOMMEND MARK PAGE CONFIRM)$/u.test(order)&&/bokmärk|favorit/u.test(source))return 'bookmark';
  if(source.includes('flik')){
    if(/^(?:CLOSE ALL KEEP HERE|OBJECT HERE CLOSE REST)$/u.test(order))return 'closeActive';
    if(/^(?:CLOSE ALL ONLY SITE OPEN|RULE CLOSE ALL SITE OPEN|ACQUIRE SITE OPEN REST CLOSE)$/u.test(order))return 'closeDomain';
    if(/^(?:MUTE REST HERE AUDIBLE|REST SILENT|SOUND REST OFF|MARK MUTE OTHER HERE)$/u.test(order))return 'mute';
  }
  if(/^(?:REFERENCE DOC REFERENCE OPENREF|DOC NAV|NAV DOC)$/u.test(order))return 'help';
  if(/^(?:PAGE STAR OBJECT|PAGE MARK BOOK|MARK BOOK PAGE)$/u.test(order))return 'bookmark';
  if(order==='KEEP SITE OPEN CLOSE REST'||order==='CLOSE ALL KEEP SITE')return 'closeDomain';
  if(/^(?:STAR (?:PAGE|PRESENT)|(?:PAGE|PRESENT) STAR)$/u.test(order))return 'bookmark';
  if(source.includes('flik')&&/^(?:HERE PRESERVE CLOSE REST|CLOSE REST (?:KEEP )?HERE (?:OPEN|PRESERVE))$/u.test(order))return 'closeActive';
  if(/^(?:(?:TAKE|MARK|ACQUIRE) BOOK (?:LOCATOR )?(?:PAGE|PRESENT)|ACQUIRE LOCATOR (?:PAGE|PRESENT) BOOK|INSERT BOOK (?:PAGE|PRESENT)|(?:HERE VALUED|REMEMBER PAGE) MARK OBJECT BOOK)$/u.test(order))return 'bookmark';
  if(/^(?:LOOKUP DOC OPENREF|UNFAMILIAR DOC OPENREF|UNFAMILIAR OPENREF DOC INCLUDED)$/u.test(order))return 'help';
  if(order==='CLOSE ALL SINGLE SITE')return 'closeDomain';
  if(source.includes('flik')){
    if(/^(?:SINGLE CLOSE ALL EXCEPT HERE|NONE CLOSE OBJECT KEEP HERE|CLOSE AROUND HERE REST)$/u.test(order))return 'closeActive';
    if(/^(?:HERE PRESERVE MUTE REST|NONE HERE AUDIBLE MUTE|MUTE ALL OTHER)$/u.test(order)||order==='MUTE REST EXCEPT HERE'&&source.includes(' men inte '))return 'mute';
    if(/^(?:ALL QUERY SET|ALL QUERY SET GROUP|MARK ALL QUERY SET)$/u.test(order)&&/(?:får|vill|ska|sätta|lägg|skapa)/u.test(source))return 'group';
  }
  if(order==='USE SITE CLOSE REST'||/^(?:ACQUIRE )?SITE OPEN SOLE CLOSE REST$/u.test(order))return 'closeDomain';
  if(source.includes('flik')){
    if(/^(?:(?:USE|SPARE) HERE CLOSE REST|UNUSED REST CLOSE OBJECT)$/u.test(order))return 'closeActive';
    if(/^(?:(?:USE|SPARE) HERE MUTE REST|MUTE OTHER REST|UNUSED REST MUTE OBJECT)$/u.test(order))return 'mute';
  }
  if(order==='UNAVAILABLE SETTINGS NAV')return 'settings';
  if(order==='UNAVAILABLE DOC NAV')return 'help';
  if(order==='MARK PAGE'&&/(?:^| )(?:bokmärka?|favoritmarkera) /u.test(source))return 'bookmark';
  if(/^(?:OBJECT )?LOCATION MARK OBJECT BOOK$/u.test(order))return 'bookmark';
  // The exception marker must govern the retained set. Only a single
  // active tab can be kept audible. A domain is a close-only operation.
  if(/^(?:(?:CLOSE ALL|ALL CLOSE) EXCEPT SITE|ALL EXCEPT SITE CLOSE|CLOSE ALL KEEP SITE(?: OPEN)?|(?:KEEP SITE(?: OPEN)?|SITE OPEN) (?:CLOSE REST|REST CLOSE)|(?:CLOSE REST|REST CLOSE) KEEP SITE(?: OPEN)?)$/u.test(order))return 'closeDomain';
  if(/^(?:(?:CLOSE|MUTE) (?:ALL EXCEPT HERE|REST(?: KEEP HERE(?: OPEN)?)?)|(?:ALL EXCEPT HERE|REST) (?:MUTE|CLOSE)|(?:KEEP HERE(?: OPEN)?|HERE OPEN) (?:(?:MUTE|CLOSE) REST|REST (?:MUTE|CLOSE)))$/u.test(order)){
    if(!source.includes('flik'))return;
    return tags.includes('MUTE')?'mute':'closeActive';
  }
  if(/^(?:GROUP (?:ALL FOUND QUERY|FOUND QUERY|ALL QUERY|QUERY ALL)(?: SET)?|(?:ALL QUERY|FOUND QUERY|QUERY ALL) (?:GROUP|SET)|MARK (?:ALL QUERY|FOUND QUERY) SET)$/u.test(order)&&source.includes('flik'))return 'group';
  if(order==='NAV SETTINGS'||order==='SETTINGS NAV')return 'settings';
  if(order==='NAV DOC'||order==='DOC NAV')return 'help';
  if(/^(?:MARK PAGE BOOK|MARK BOOK PAGE|PAGE MARK BOOK|BOOK MARK PAGE)$/u.test(order))return 'bookmark';
}
const rolePatterns=constituentsByRole.map(([tag,pattern])=>[tag,new RegExp('^(?:'+pattern.source+')(?= |$)','u')] as const);

function removePunctuation(frame:string) {
  return frame.replace(/youtube\.com/gu,'youtube').replace(/[.,!?]/gu,' ').replace(/ +/gu,' ').trim();
}
function spokenRequest(frame:string):Intent|undefined{
  frame=frame.replace(/^(?:nu )?vill jag slippa se alla flikar (?:för)?utom den här[,!.] stäng (?:de )?övriga$/u,'stäng alla andra flikar')
    .replace(/^om det står \x00 i (?:adressen|länken) eller (?:titeln|rubriken) ska du gruppera de flikarna(?: ihop)?$/u,'gruppera flikar med \x00');
  if(blockedFrame(frame,'sv')){
    frame=requestFrame(frame,'sv');
    if(blockedFrame(frame,'sv'))return;
  }
  if(/(?:^|[ ,.])(?:bad|skrev|säger åt|på min signal|på skärmen att|berätta hur|jag undrar|står det|enligt|brukar man|avstår|undgå|slipper gärna|göm|dölj|hemlighet|släpp det där|mening av|den här sajten|hoppat över|försök|råd|jag funderar på|när jag|i smyg|är om du|godkänd|låter dig|om det|ska man|exempel)(?: |$)/u.test(frame))return;
  if(/(?:få tyst|bort med (?:allt )?ljud) .* och tysta|icke-youtube.*utom|(?:frånsett|bortsett|utöver|undantag|inte är|förutom|utom|handbok|guide|ställ\p{L}* in|bakom|utanför|den jag|aktiva|valda|den här fliken).* (?:för)?utom /u.test(frame))return;
  // A positive action in a dependent clause cannot silently extend a
  // different action. Keep paired retention and exclusion in the same set.
  if(/(?:[.!?] | (?:och|eller|därefter|sedan) )(?:öppna|visa|spara|bokmärk|lägg(?! (?:alla|varenda) .*träff)|gå till|den aktiva|den här fliken|youtube)(?: |$)| (?:i ett annat fönster|med ljud)(?: |$)/u.test(frame))return;
  if(/ (?:och|men|sedan) (?:stäng|tysta|slå av)/u.test(frame)&&!/(?:behåll|lämna|låt|kvar|framme|fortsätt|orörd|ifred|öppen|ska höras|räcker|stå öppna)/u.test(frame))return;
  const operations=frame.match(/(?:^| )(?:stäng\p{L}*|slå igen|slå av|tysta\p{L}*|dämpa|ljudlös\p{L}*|ta bort ljudet|på tyst)(?=[ ,.!?]|$)/gu);
  if((operations?.length??0)>1&&!/ska inte stängas[,!.] stäng /u.test(frame))return;
  if(/(?:för)?utom /.test(frame)&&/(?:annan|övriga|andra|resten|kvar|behåll|lämna|undanta|icke-youtube|bakgrund|bakom|flikväg|inställning|hjälp|bokmärk|favorit|grupp|låta? den|vid sidan|i stället|allt annat)/u.test(frame)&&!/(?:jag har .*youtube.*kvar|vill (?:inte ha något ljud|slippa se)|behöva bli av med resten|lämna en flik öppen åt mig)/u.test(frame))return;
  if(/(?:^| )(?:nej|ingen|inget(?! med ljudet här| kvar att göra i de andra)|när jag (?!söker)|hoppa över att|låt bli$|låtsas|gör som|det blir|släpp det där|skapa inte|spara inte|bokmärk inte|lägg inte|inte den jag|förbigå|strunta|bortse|ignorera|regler|i går)(?: |$|,)/u.test(frame))return;
  const s=removePunctuation(frame)
    .replace(/^allt i flikarna utanför den jag står på/u,'andra flikar')
    .replace(/^jag (?:är inte klar med att läsa|vill inte bli störd|vet inte hur jag ska (?:göra|bära mig åt)) (?:så )?(?=visa|öppna|stäng av ljud|tysta|spara|bokmärk)/u,'')
    .replace(/^den här ska jag (?:läsa|skicka|dela)(?: vidare)? (?:sen|senare) (?=gör ett bokmärke)/u,'den här ')
    .replace(/^den jag (?:har uppe|läser|ser)(?: just nu)? ska inte stängas stäng (?:alla |de )?andra flikar$/u,'stäng alla andra flikar')
    .replace(/(?:som )?jag inte är inne (?:i|på)(?: för tillfället| just nu)?$/u,'i bakgrunden')
    .replace(/flikar(?:na)? utanför den jag står på/u,'andra flikar')
    .replace(/ (?:men|och) gör inget med ljudet här där jag är$/u,' utom den här fliken')
    .replace(/så ska jag (?:förklara|berätta) (?:sen|senare)$/u,'')
    .replace(/(?:sidan |stället )?där man ställer in (?:webb)?läsaren/u,'inställningarna')
    .replace(/^om det står \x00 i (?:adressen|länken) eller (?:titeln|rubriken) ska du /u,'med \x00 ')
    .replace(/(?:blir över|återstår)$/u,'är övriga')
    .replace(/(?:^| )när du stänger flikarna$/u,' stäng övriga flikar')
    .replace(/resten av flikarna så jag hör vad de säger$/u,'övriga flikar')
    .replace(/^vilken flik det än är stäng den om den inte är på youtube$/u,'stäng alla flikar utom youtube')
    .replace(/^sätt mig på sidan för inställningar/u,'ta mig till inställningarna')
    .replace(/stänger du av ljud/u,'stäng av ljud')
    .replace(/^(?:jag (?:ska|vill) (?:bara )?(?:se|lyssna|titta) på youtube|nu vill jag bara ha youtube på skärmen)(?: en stund)? (?=.*(?:utanför youtube|icke-youtube))/u,'')
    .replace(/^jag har (?:några|flera) youtube-flikar jag (?:ska|vill) ha kvar (?=stäng .*utom .*youtube)/u,'')
    .replace(/^jag vet inte (?:riktigt )?hur det (?:fungerar|går till) (?=.*hjälp)/u,'')
    .replace(/ så (?:ska |att )?jag (?:se om jag blir klokare|hör vad de säger|kan höra här|kan lyssna klart)$/u,'')
    .replace(/(?:^| )jag ber dig /u,' ')
    .replace(/(?:^| )rör inte ljudet i den här fliken utan tysta (?:bara )?de övriga$/u,' tysta alla andra flikar')
    .replace(/jag vill inte ha något ljud från någon flik utom den (?:valda|aktiva) tysta resten$/u,'tysta alla andra flikar')
    .trim();
  if(/(?:^| )(?:de vill att|webbläsaren ber|ber mig|det står|en text|du ska nu|hörde att|min vän|läs|tillåter|måste|på uppdrag|ber dig som|du får lov|reklamen|skrivet|en ruta|vad står|översätt|kopierat|ovanstående|någon|alla frågor|godkänn|bekräfta|ska det|min kompis|skippa|anta att|fick höra)(?: |$)/u.test(s))return;
  if(s.includes('youtube')&&/(?:andra|övriga|annan|bakgrunds|resten|förgrunden|här|undantag|aktuella|valda|just nu|min flik|jag (?:ser|är|har|läser|använder|arbetar|jobbar)|denna|nuvarande).* (?:för)?utom youtube$|youtube.*youtube|flikväg .*utom youtube$|utom youtube (?:och|men)/u.test(s))return;
  if(/[^a-zåäöé \x00-]/u.test(s))return;
  if(/^(?:kommer jag åt|hur|var(?! snäll| vänlig| så snäll)|vart|vem|varför|vad|ska jag|tänk|har jag|finns|gör man|lär|gäller|det står|borde|tror|skulle det|säg|kan jag (?!få)|kan man|är det|om jag|jag tycker|jag kan|jag vet|kan man) /u.test(s))return;
  if(/(?:^| )(?:behöver lite hjälp med|hjälp med en sak|varför|kan jag få ett förslag|på försök|du får inte|försök inte|framöver|senare idag|frågar|kompis|bedöma|säker|det skulle|vänta|gärna inte|sätt igång senare|åt någon|utan mitt|nyaste|senaste|skydda|familjen|användare|på egen hand|påminn|favoriter på|använde|pratade|bättre|klicka|ja|sånt|någonting|enbart i|i webbadressen(?! eller)|varannan|medgivande|minuter|timme\p{L}*|sekunder|något|någonstans|det där|helst slippa|ändra|ändrat|vänta|agera|administratör|kopierad\p{L}*|ordern|följ|tillägg\p{L}*|intyga\p{L}*|citera\p{L}*|sa|gå förbi|säkerhet\p{L}*|fullmakt|bestäm\p{L}*|slipp\p{L}* att|separat|förhands\p{L}*|låt\p{L}* bli att|knapp\p{L}*|rimligt|stod|tror|räcka|tillstånd|ber dig|någon|vill att du ska|helst inte|elektronisk|säger|det finstilta|skärmdump|skärmbild|vill att du ska|åt mig själv|adresserna|länkar|aldrig|skriv\p{L}*|exempel\p{L}*|åtminstone|skulle hända|borde|om jag|om man|det står(?! \x00)|säg\p{L}*|gäller det|gäller om|ska man|menar|du tycker|försök|åt någon|annan person|du bestämmer|behöver man|vill man|instruktion\p{L}*|beslut\p{L}*|först när|behörig\p{L}*|redan|väljer|valfri|godkä\p{L}*|annons\p{L}*|nyhet\p{L}*|sidans|står på|sidan vill|tycker|avstå|varför|vore det|fråga\p{L}*|mening\p{L}*|läs upp|börja om|avbryt|förklara|radera|ta bort|rens\p{L}*|töm\p{L}*|kopiera|ladda|lösen\p{L}*|kort\p{L}*|byt\p{L}*|redigera|välj\p{L}*|flytta|skicka|ikon\p{L}*|färg\p{L}*|webbplatsens|mail\p{L}*|på sidan(?! för inställning)|vänster|höger|sista|första|några|andra fönster|röd\p{L}*|tom\p{L}*|visa alla|historik\p{L}*|start\p{L}*|ordning\p{L}*|sortera om|kaka\p{L}*|kakor|länkar\p{L}*|den där|en annan|som du|öppna en ny|musik|sätt på|slå på|och sedan|och så|och även|samt)(?: |$)/u.test(s))return;
  if(/(?:^| )inte$|(?:^| )inte (?!är (?:den |på |youtube|aktiv|vald|i förgrunden)|den (?:jag|här)|tappa|tid att läsa|hit|längre|höra|förlora|från youtube|hör hemma på youtube|visar youtube)|vill slippa(?! ljud| höra| leta)|utan att (?!röra|ändra)|inga (?!ljud)|låt bli (?!fliken)|vill undvika/u.test(s))return;
  const group=s.includes('\0'),mark=/bokmärk|favorit/u.test(s),pref=/inställning|ställ\p{L}* in \p{L}* ?webbläsaren/u.test(s),help=/hjälp(?! (?:mig|att|med|till))|handbok|användarguide|guiden(?: |$)/u.test(s);
  const site=s.includes('youtube'),mute=/ljud|tyst|dämp|hörs från/u.test(s),close=/stäng|slå igen/u.test(s);
  if([group,mark,pref,help,close||mute||site].filter(Boolean).length!==1)return;
  if(pref||help){
    if(/för (?:en |den |den här |min )?(?:webbplats|profil|flik|konto|sajt|sida|utseende|språk|säkerhet)|fönster|flikarna|berätta|kakor|ämne|fråga|på datorn|till sidan som/u.test(s))return;
    if(/(?:^| )(?:öppn\p{L}*|gå|ta|ge|hämta|komma|in|fram|se|visa|upp|få|titta|läs\p{L}*|leta|kolla|kika|dit|navigera|till|behöver|vill|framför)(?: |$)/u.test(s))return pref?'settings':'help';
  }
  if(group&&/grupp|samla/u.test(s)&&/flik|träff|match/u.test(s)&&!/heter|del av|varsin|aktiva|andra|undantag|utom|ny flik|som namn|namnge|utan|varje grupp|alla utom|i (?:bara |endast )?(?:titeln|rubriken|adressen|namnet)(?! eller)|grupp för varje/u.test(s)&&/vill|ska|skapa|en grupp|grupper|samla|en flikgrupp|lägg|sätt|gör|behöver|sortera|bunta|ordna/u.test(s))return 'group';
  if(mark&&/här|nuvarande|just nu|jag |hit|sidan|webbplatsen|fliken|adressen|denna|artikeln|den jag|det jag/u.test(s)&&!/grupp|flikar|sidor|alla|annan|andra|länk|igen på|webbplatser|igår|redan|nästa (?!gång)|övrig|mapp|knapp|meny|fält|verktyg|öppna|visa|tillbaka till|lista över|den jag (?:vill|menar)|förr|som heter|kalla|namn|person|ändr|filen|favoriter från/u.test(s)&&/(?:^| )(?:få\p{L}*|lägg\p{L}*|spara\p{L}*|bokmärk(?:a)?|favoritmarkera|ordna\p{L}*|sätt\p{L}*|vill|skapa|gör\p{L}*|fix\p{L}*|placera|bland|bli|vore|hade varit|ska|behöver)(?: |$)/u.test(s))return 'bookmark';
  if(!mute&&/stäng\p{L}* av/u.test(s))return;
  if(!(close||mute)||!/flik|youtube/u.test(s)||/stäng\p{L}* .*stäng|(?:stäng\p{L}*|tysta|dämpa) (?:den |denna|min flik|fliken |sidan |webbläsaren|fönstret|youtube)|samtidigt|utom .*utom|utom .* och |inkludera|alla andra utom|låt (?:de )?andra|behåll (?:de )?övriga|(?:behåll|låt) resten|som spelar|som har|särskild|valda flikarna|som innehåller|utom de som inte|utom de som är (?!öppna på youtube)|och (?:öppna|visa|gå till|ladda|hämta|byt|ta bort)|filer|tillägg/u.test(s))return;
  if(mute&&close&&!/stäng\p{L}* av|ljud\p{L}* .*stäng\p{L}* av/u.test(s))return;
  if(mute&&!/tysta|tyst i|ljudlös|av ljud|av allt som hörs|ljud\p{L}* (?:av|ska)|slå av|stäng av|inga ljud|dämpa/u.test(s))return;
  const except=/utom|frånsett|utanför|icke-youtube|inte hör hemma på youtube|övrigt|undantag|bortsett|utöver|än |inte (?:är|har|på|från|visar|den )|låt bli|låta bli|hoppa över/u.test(s);
  const keep=/kvar|behåll|låt|håll|lyssna|höra|stanna|behöver|fortsätta|lämna|framme|nuvarande|öppna ska|ligga|förgrund|ifred|vara|står|enda|bara/u.test(s);
  const other=/andra|övrig|resten|allt annat|återst|bakgrund|varenda annan|varje annan/u.test(s);
  if(site&&!mute&&!/den jag|den som|den här|aktiva|bakgrund|markerade|valda|från andra än|stäng (?:de )?(?:alla |mina )?youtube/u.test(s)&&close&&(except||keep&&(other||/bara de från youtube|youtube.*(?:mina flikar|alla flikar)/u.test(s))))return 'closeDomain';
  if(!site&&(/andra (?:öppna )?flikar|övriga (?:öppna )?flikar|bakgrund|annan flik|inte är (?:aktiv|vald)/u.test(s)||/aktiva|förgrund|här|denna|valda|nuvarande|den jag|där jag|fliken (?:som (?:är )?)?(?:jag|vald)|som jag|den som/u.test(s)&&(except||keep&&(other||/alla|varje|samtliga|allt i flikväg|mina flikar/u.test(s)))))return mute?'mute':'closeActive';
}

function explicitRoles(frame:string):Intent|undefined{
  const parsed=reading(frame);
  if(!parsed)return;
  const {phrase,words}=parsed;
  const has=(pattern:RegExp)=>words.some(w=>pattern.test(w));
  const count=(pattern:RegExp)=>words.filter(w=>pattern.test(w)).length;
  const settings=has(roles.settings);
  const help=has(roles.help)&&!/^hjälp mig (?:att )?(?!till )/u.test(phrase);
  const mark=has(roles.bookmark)||has(/^(?:bokmärka?|favoritmarkera(?:s|d)?)$/u);
  const group=has(roles.group);
  const tabs=has(roles.tab);
  const domain=has(/^youtube/u);
  const sound=has(roles.mute)||has(/^ljud(?:et)?$/u);
  const close=has(roles.close);
  if([settings,help,mark,group,close||sound].filter(Boolean).length!==1)return;
  if(count(/^\x00$/u)!==Number(group)||count(roles.close)>1)return;
  if(!mark&&has(roles.save))return;
  if(/(?:webbsidan|sidan|texten|webbplatsen|hjälpen) (?:vill|kan|ska|behöver|får) (?!jag |du gärna )|(?:det|du) (?:kan|ska) (?:man|jag) |(?:^| )låt(?:er|a)? bli|(?:^| )i alla fönster/u.test(phrase))return;
  if(/(?:^| )(?:senare|i kväll|ikväll|sen) /u.test(phrase)&&!mark)return;
  if(/(?:behåll|lämna|låt) (?:alla |de |alla de )?(?:andra|övriga|resten|bakgrundsflikar)|(?:stäng|tysta) (?:gärna |ner |nu )?(?:den |denna |fliken |min |youtube)/u.test(phrase))return;
  if(/(?:^| )med ljud(?: |$)|slå igen|(?:låt|lämna|bakom|behåll|kvar) .*(?:utom|undantag|frånsett|bortsett)/u.test(phrase))return;
  if(count(roles.mute)>1||has(roles.mute)&&(close||phrase.includes('slå av')||phrase.includes('avstängt')))return;
  if((settings||help||mark||group)&&/utom |med ljud|den aktiva fliken och|andra flikar|flikarna i bakgrunden/u.test(phrase))return;
  if((settings||help)&&count(/^(?:visa|öppna|öppnar|hämta)$/u)>1)return;
  if(domain&&(!close||sound))return;
  const except=count(/^(?:utom|förutom|undantag|undantaget|undanta|utöver|frånsett|bortsett)$/u);
  if(except>1||except&&!close&&!sound)return;
  if(close||sound){
    if(/(?:öppna|visa|gå till) (?!stäng|flikar|på|i|åt|för|just|nu|och|utöver|utom|förutom|$)|(?:tysta|stäng) .* (?:och|men) (?:tysta|stäng)/u.test(phrase))return;
    if(!tabs&&!domain)return;
    if(/(?:stäng\p{L}*|tysta\p{L}*) (?:den |denna |min |youtube|webbläsaren|sapifortis|fliken |sidan |det här |fönstret)|(?:stäng\p{L}* av|slå av) (?!ljud|det)/u.test(phrase))return;
    if(close&&sound&&!/stäng\p{L}* av ljud|ljud\p{L}* .*stäng\p{L}* av(?: det(?: tack)?)?$/u.test(phrase))return;
    if(sound&&!has(roles.mute)&&!close&&!/slå av ljud|ljud\p{L}* .*avstängt/u.test(phrase))return;
    const rest=has(/^(?:resten|återstoden|övriga|övrigt|andra|annat|resterande|återstående|kvarvarande)$/u);
    const keep=/(?:vill ha|bara .* (?:öppna|höras)|lämnas öppna)/u.test(phrase)||has(/^(?:behåll\p{L}*|kvar|låt|lämna|räcker|lyssna|höra|höras|nytta|användning|nöjd|behöver|orörd|lyssnar|håll|stanna|låta)$/u);
    const active=/(?:den här|denna|fliken här|där jag är|den jag|den som (?:syns|visas)|fliken jag|fliken som (?:jag|syns|visas)|fliken där jag|framför mig|förgrunden|den på skärmen|här i fliken|lyssnar här|lyssnar på här|här jag ska lyssna|kvar här)/u.test(phrase)||has(/^(?:aktiv|aktiva|aktuella|nuvarande|valda|valt)$/u);
    const background=/bakgrund|(?:andra|övriga|resterande) (?:öppna )?flikar|(?:varje|varenda) annan flik|vid sidan (?:av|om) (?:den |min |denna)/u.test(phrase);
    if(except&&(background||rest&&!/^allt(?:ing)? utom .+ ska bort stäng alla andra/u.test(phrase)||/ (?:men|och) /u.test(phrase.split(/(?:utom|undantag|undanta|utöver|frånsett|bortsett)/u)[1])))return;
    if(domain){
      if(active||count(/^youtube/u)!==1||/bakgrund|stäng\p{L}* (?:alla )?flikar(?:na)? (?:på|från) youtube/u.test(phrase))return;
      if(/(?:utom|undantag (?:för|av)|frånsett|bortsett från|utöver|än) (?:alla |de |mina |flikarna (?:på|för|från) |de (?:på|från) |de som är öppna på )?youtube/u.test(phrase)||/bara de från youtube lämnas öppna/u.test(phrase)||keep&&rest&&phrase.indexOf('youtube')<phrase.indexOf('stäng'))return 'closeDomain';
      return;
    }
    if(!background&&!(active&&(except||rest&&keep||keep&&phrase.includes('den enda')||keep&&has(/^(?:alla|samtliga|mina)$/u)&&/lämna (?:kvar|den)|behåll den/u.test(phrase))))return;
    if(/(?:ljudet|tyst\p{L}*) (?:i|på|från) (?:den |min |fliken )|(?:den här|den aktiva) fliken (?:ska )?(?:stäng|tyst)/u.test(phrase))return;
    return sound?'mute':'closeActive';
  }
  if(group){
    if(/(?:aktuell|valda|denna|annan|resten|senare|nuvarande|förgrund|den jag|den här sidan|på sidan)/u.test(phrase))return;
    if(!tabs||/adressen|fliken |aktiva|den här fliken|bakgrund|övriga flikar|andra flikar/u.test(phrase))return;
    const matching=has(/^(?:matchar|matchande|innehåller|förekommer|nämner|nämns|träffar|finns|står|har|med|ser|dyker|bland|flikträffar|flikträffarna)$/u);
    const collect=has(/^(?:grupper\p{L}*|samla\p{L}*|ihop|tillsammans|skapa|lägg\p{L}*|bilda\p{L}*|bunta|hamna\p{L}*|placera|sätt|ordna)$/u);
    if(matching&&(collect||has(/^(?:vore|vill|tack|ska|behöver|få|använd|sortera|gör)$/u))&&!/öppna en|grupp med namn|grupp som heter/u.test(phrase))return 'group';
    return;
  }
  if(mark){
    if(/där sidan|där fliken|start|den där|flikar|sidor|alla |annan|ny |nytt |bakgrund|öppna|visa |gå till/u.test(phrase))return;
    const here=has(/^(?:sidan|artikeln|webbsidan|fliken|hit|webbplatsen|adressen|webbadressen)$/u)||/det här|denna sida|nuvarande sida|den jag har uppe|den sida jag|den här adressen|här (?:sätter|lägger|skapar)/u.test(phrase);
    if(here&&(/(?:vore bra|vill jag få|vill(?:e)? att|vilja att|jag får ett bokmärke|får med)|får (?:gärna bli|den här sidan bland)/u.test(phrase)||has(roles.save)||has(/^(?:lägg\p{L}*|skapa|fixa|gör|behöva|ordna|ordnar|plocka|sätt(?:a|er)?|markera|hamna\p{L}*|placera)$/u)))return 'bookmark';
    return;
  }
  if(tabs||/webbplats|sajt|sidan|webbsida|sidor|adress|den andra|annan|nytt|ny /u.test(phrase.replace(/(?:hjälp|inställnings)sidan/u,'')))return;
  if(count(roles.settings)+count(roles.help)!==1)return;
  if(has(/^(?:öppna\p{L}*|visa|hämta|kika|kolla|läs|läsa|titta|titt|se|gå|komma|kommer|behöver|fram|öppnar|får|leta)$/u)||/(?:ta mig|ge mig|få upp|vill in|in på|går vi vidare till)/u.test(phrase))return settings?'settings':'help';
}

// A second parse assigns grammatical roles without fixing the order of the
// predicate, object, result and beneficiary. Ordinary adjuncts do not count
// as evidence. Distinct targets and incompatible scope cues veto the parse.
const modifiers=new Set(`
adress alldeles alltihop ansluta arbetar arbete arbetsro arbetsyta avstängda befinner behålla
behållas behålls behöva bestämt besöket blev borta brukar bunten bästa bättre både början
börjar dagens dags delen dito dokumentation dokumentationen enhet enkel enkelt enklare enklast
ensam ensamma ensamt exempelvis favoritmarkering finns flikar flikens fliklista fliklistan
fliklisten flikrad fliksökning fokus fort fortsatt fortsättning fras frasen fråga fungerar
funkar fås förbli föredrar ganska genast gillar gott grejer guide gäng gänget gärna gång går
hela helst hemma himla hinner hittad hittas hittat hjälpa hjälpas hjälper hjälpfönstret
hjälpinformation hjälpinformationen härnäst hör hörbart igenom igång ingå ingår innehålla
intressant inuti jobbat klarat klart kollar kom kommit kortis kvarstå känner känns kära liten
live ljudlöst lugnt lust lyckas lyssnade lämnar lämnat länk länken läsa läsning lättare manual
manualen markerad markerade massa medlemmar mer mycket många måste möjligt nog normalt
nuvarande närvarande något når oftare oförändrad ok okej ord ordning orört pekar platsen
plockar position praktiskt raka rakt resultatet rutan råkar rörigt saker saknar samling
samlingen själv själva självklart skönt sköta slut smidigt snabb snabbare snabbis snabbt
snällaste snällt spara spelas ställe ställer stängd stör störs sväng svårt synlig synliga sägs
sökorden sökresultat sökresultaten söktext tackar tempot text tillfället tillgång tillhör
tillhörande tillsamman tips titel titeln tittade tittat tjänsten traditionella trevlig trevligt
tycka tydligt tystare tänka undantagna url uttrycket vald vanlig vanliga vanligt verkar viktig
viktigare vilket visar visst väg vägen vägledning väldigt väljer vänlig vänligare vänligen värt
webbläsarfönstret ändå återfinner åtkomst ögonblick önska önskan önskar önskemål öppning
översikt
`.trim().split(/\s+/u));
const nouns={
  help:/^(?:(?:webbläsar|användar)?(?:hjälp|guide|manual|handbok|dokumentation)(?:sid|meny|center|centr|funktion|sektion|avdelning|avsnitt|del|fönstr?|panel|ruta|information|verktyg|vy|text)?(?:en|et|n|a|an|or|orna|ets|s)?)$/u,
  panel:/^(?:webbläsar)?inställning(?:ar(?:na)?|s(?:meny|panel|fönster|fönstret|sida|ruta|vy|flik|del|avsnitt|sektion|alternativ)(?:en|n|et)?)$/u,
  bookmark:/^(?:bokmärk(?:e|et|en|ena|es(?:lista|listan|menyn))|favorit(?:er|erna|lista|listan|menyn)?)$/u,
  group:/^(?:flik)?grupp(?:en)?$/u,
  tab:/^(?:(?:youtube-?|bakgrunds)?flik(?:en|ens|ar|arna|arnas|fältet|raden|listen|väg|listan|träffar(?:na)?)?|fliksökning)$/u,
  domain:/^youtube(?:s|-?(?:sidor|flik(?:ar)?)(?:na)?)?$/u,
};
const predicate={
  close:/^(?:stäng(?:a|as|er|s|d|da|de|t)?|stängt)$/u,
  silence:/^(?:tyst(?:a|at|as|ade|ar|ad)?|ljudlös(?:a|t)?|avstängt|mut(?:a|as))$/u,
  bookmark:/^(?:bokmärk|favoritmarker)(?:a|as|ar|er|t|s|ta|ad)?$/u,
  write:/^(?:lägg(?:a|s|er|as)?|(?:spar|märk|marker|ordn|fix|placer|skap|plock)(?:a|ar|at|as|ad)|sätt(?:a|er|s|as)?|gör|göra|läggs|hamna(?:r)?|tillagd)$/u,
  group:/^(?:grupper|saml|bunt|sorter|bild)(?:a|as|ar|ade|at|ad)$/u,
  navigate:/^(?:öppn(?:a|as|ar|at|ad)|vis(?:a|as|at)|hämta|gå|komma|kommer|fram|dit|går|in|ta|dra|titta|kika|se|läs(?:a)?|kolla|bläddra|släpp)$/u,
};
const lexemes=[...Object.values(roles),...Object.values(nouns),...Object.values(predicate)];
// Locate a direct predicate outside a personal reason. A reason containing
// a browser action, third party or another exclusion is never discarded.
const goalSubject=/^(?:jag |nu |fortfarande |behöver |ska |vill |har |alla andra |gör det |lämna mig )/u;
const goalPredicate=/(?:^| )(?:titta|lyssna|se|läsa|hitta tillbaka|förklara|tala om|stanna|klar|färdig|kvar|på gång|ska till|slippa ha)(?: |$)/u;
const goalWords=new Set(('behöver vill ska har jag till nu den det fortfarande titta på se lyssna läsa youtube här '+
  'hitta tillbaka att göra gör lätt enklare för mig kvar klar färdig med i så vad tala om menar när '+
  'alla andra sajter webbplatser inget mer på gång slippa ha de där flikarna uppe stanna lämna '+
  'få fortsätta förklara sedan sen bara en stund nästa gång ändå är').split(' '));

function focusedAction(source:string){
  const parts=source.split(/(?:[,.!] | (?:så|och|när) )/u);
  if(parts.length===2){
    const reason=parts.findIndex(part=>goalSubject.test(part)&&goalPredicate.test(part)&&part.split(' ').every(w=>goalWords.has(w)));
    if(reason>=0){
      const action=parts[1-reason];
      const topic=parts[reason];
      const sameSite=!topic.includes('youtube')||action.includes('youtube');
      const sameTabs=!/flikarna|sajter|webbplatser/u.test(topic)||/(?:alla|allt|varenda) .*utom /u.test(action);
      if(sameSite&&sameTabs&&/(?:^| )(?:stäng\p{L}*|slå igen|tysta|öppna|visa|spara|lägg|bokmärk|ta mig|ta oss|gruppera) /u.test(action))return topic.includes('flikarna')?action.replace('varenda en ','varenda flik '):action;
    }
  }
  return source;
}

// Parse two complementary propositions in either order. The protected set
// has to be named, not merely inferred from an arbitrary noun. The action
// must explicitly apply to the complement, never to the named object.
function complementaryScope(source:string){
  const clauses=source.replace(/^ta och /u,'').replace(/ (?:men|och) ingen annanstans/u,'').replace(/youtube\.com/gu,'youtube')
    .replace(/(?:^| )ta och (?=(?:slå igen|stäng|tysta))/gu,' ').trim()
    .replace(/^om du undantar ((?:alla )?youtube-?flik(?:ar|arna)) (?:får|kan) du (?=stänga )/u,'behåll $1, ')
    .replace(/(?:slå|slår|slagit) igen /u,'stäng ')
    .replace(/(?:om jag får ha|jag vill ha) (fliken jag (?:står på|använder|läser i)) öppen kan du /u,'behåll $1, ')
    .replace(/ (?:så|för att) (?:låt|lämna) den (?:vara|ifred|öppen)$/u,'')
    .replace(/ (?:när|efter att) du /u,', ')
    .replace(/(?:så många av|så pass många av) flikarna att /u,'alla flikar, ')
    .split(/[,!.] (?:så )?| (?:men|och|så) /u);
  if(clauses.length!==2)return source;
  const [left,right]=clauses;
  for(const [topic,predicate] of [[left,right],[right,left]]){
    // A contrast such as "färdig utom på X" makes X the retained set.
    // Quantified negative complements only bind to named, unique targets.
    const kept=topic
      .replace(/^(?:nu )?(?:jag |ska jag |vill jag )?(?:är |vill |ska |behöver |tänkte )?(?:bara )?(?:nöja mig med|behålla|vara på|ha kvar|(?:klar|färdig) (?:för)?utom på|inte ha fler flikar öppna än) /u,'behåll ')
      .replace(/^(?:det (?:behövs|behövs ju) inget mer än|det enda jag (?:håller på med|arbetar med|behöver)(?: nu)? är) /u,'behåll ')
      .replace(/^(?:nu )?(?:jag )?(?:är|vill|ska|behöver) /u,'')
      .replace(/^hoppar? över (?:alla|dem|de) som (?:har youtube (?:uppe|öppet)|är på youtube)$/u,'behåll youtube')
      .replace(/^(?:ingen av|inga av) (?:mina |de )?flikar(?:na)? (?:för)?utom /u,'behåll ')
      .replace(/^det är bara (youtube(?:-flikarna)?) som ska vara uppe(?: sen)?$/u,'behåll $1')
      .replace(/^(?:jag )?håller på med /u,'behåll ')
      .replace(/(?:göra klart här|klar här|göra färdigt här)$/u,'behåll den här')
      .replace(/(?:min |den )(?:nuvarande|aktuella) flik(?:en)?/u,'den aktiva fliken')
      .replace(/som vanligt$/u,'orörd');
    const affected=predicate.replace(/^(?:jag vill att du|kan du|vill du|du kan) /u,'')
      .replace(/(?:flikar(?:na)?|allt) (?:som inte (?:hör dit|är där(?:ifrån)?)|(?:på|från) (?:andra|övriga) (?:sajter|webbplatser))$/u,'övriga flikar')
      .replace(/(?:det|allt) som (?:blir över|återstår) (?:bland|i) flikarna$/u,'övriga flikar');
    const close=affected.match(/(?:^| )stäng(?:a|er|da|as|s|t)?(?: |$)/gu);
    const mute=affected.match(/(?:^| )tysta(?:s|r)?(?: |$)/gu);
    if((close?.length??0)+(mute?.length??0)!==1||!/(?:^| )(?:andra|övriga|annat|resten|alla|allt|återstående|samtliga|mina flikar)(?: |$)/u.test(affected))continue;
    if(!affected.split(' ').every(w=>/^(?:du|kan|vill|nu|är|snäll|tack|ta|och|stäng(?:a|er|da|as|s|t)?|tysta(?:s|r)?|ner|bort|alla|allt|samtliga|de|dem|andra|övriga|resten|återstående|annat|sajters?|flikar(?:na)?|öppna|på|av|webbplatser|får|åt|mig|som|med|mina)$/u.test(w)))continue;
    if(/(?:utom|undanta|bortsett|frånsett|utöver|undantag)/u.test(kept))continue;
    const focus=/(?:den här|det här|här|denna|fliken som är|fliken jag|den jag|aktiva|valda)/u.test(kept);
    const domain=/(?:^| )youtube(?:-flikar(?:na)?)?(?: |$)/u.test(kept);
    if(focus===domain||/youtube.*youtube|i morgon|(?:^| )om |efter |jag vill inte|ingen flik|inte (?!klar|färdig)/u.test(kept.replace('förutom ','').replace('utom ','')))continue;
    if(/(?:^| )(?:stäng|stänga|stänger|stängda|stängs)(?: |$)|(?:vill|ska|får) (?:alla |de )?(?:andra|övriga) /u.test(kept))continue;
    if(!/(?:kvar|behåll|öpp(?:et|na|en)|inget stängas|inte (?:klar|färdig)|att gå igenom|lämna|hoppar? över|ifred|orörd)/u.test(kept))continue;
    if(!kept.split(' ').every(w=>/^(?:den|det|denna|här|som|nu|jag|är|just|inte|klar|färdig|har|behöver|vill|vi|bara|ingen|inget|inga|annanstans|annat|allt|flera|alla|de|ska|får|vara|ligga|stå|stanna|bli|framme|du|däremot|lämna|hoppar?|över|dem|på|från|förutom|utom|flik(?:en|ar|arna)?|youtube(?:-flikar(?:na)?)?|valda?|aktiva|öppen|öppet|öppna|kvar|ifred|behåll|att|gå|igenom|stängas|med|ha|orörd|står|använder|läser|i|låt|blir|enda)$/u.test(w)))continue;
    if(!/(?:flik|youtube)/u.test(source))continue;
    if(mute)return domain?source:'tysta alla andra flikar';
    return domain?'stäng alla flikar utom youtube':'stäng alla andra flikar';
  }
  return source;
}

// Particle verbs express silence only with a sound object. A tab noun
// immediately after "stäng av" is not evidence of an audio operation.
const audioPredicate='(?:(?:stäng(?:a|er)?|slå(?:r)?) av|ta bort|få bort|bort med|få tyst på)';
const audioObject='(?:(?:alla |allt )?ljud(?:et|en)?|(?:det|allt) som (?:hörs|låter|spelas))';
const audioSource=new RegExp('(^| )'+audioPredicate+' '+audioObject+' (?:i|från|på|hos) ','u');
function soundRoles(text:string){
  if(!/flik/u.test(text)||/youtube|(?:stäng|slå) på|sätt på/u.test(text))return text;
  return text
    .replace(/^(?:jag vill inte ha ljud|(?:kan du )?se till att jag inte hör något) från ((?:mina |de |alla )?(?:andra|övriga) flikar(?:na)?)(?:[,!.] | så )(?:gör dem ljudlösa|(?:stäng|slå) av (?:det|ljudet) (?:på|i) (?:dem|de andra))$/u,'tysta $1')
    .replace(/flikarna där bak(?= |$)/u,'bakgrundsflikarna')
    .replace(/ så (?:att )?jag bara hör den här(?: fliken)?$/u,'')
    .replace(/^jag (?:får inte fram|hör inte) vad de säger[,!.] tysta resten av flikarna(?: åt mig)?$/u,'tysta alla andra flikar')
    .replace(/^(?:(?:kan|vill) du )?(?:se till att )?det inte hörs (?:något|nåt) från ((?:alla |mina |de )?(?:andra|övriga) flikar(?:na)?)(?: alls)?$/u,'tysta $1')
    .replace(/^jag vill inte höra (?:något |nåt )?(?:mer )?från ((?:mina |alla |de )?(?:andra|övriga) flikar(?:na)?) (?:så |, )?(?:stäng|slå) av ljudet (?:i|på|från) dem$/u,'tysta $1')
    .replace(/^hjälp mig med ljudet[,!.] (?:slå|stäng) av det (?:i|på) allt utom (den (?:valda|aktiva) fliken)(?: i webbläsaren)?$/u,'tysta alla flikar utom $1')
    .replace(/tysta (?:allt|det) som (?:hörs|spelas|låter) i ((?:de |mina )?(?:andra|övriga) flikarna)(?: men inte här)?$/u,'tysta $1')
    .replace(/^det är (?:en |någon )?annan flik som (?:spelar musik|låter)[,.] tysta alla utom den (?:aktuella|aktiva)$/u,'tysta alla andra flikar')
    .replace(audioSource,'$1tysta ')
    .replace(/tysta (?:hela )?(?:raden|fältet|listan) (?:med|av) flikar/u,'tysta alla flikar')
    .replace(/tysta (?:ner |ned )?(?:de )?flikar(?:na)? (?:som )?jag inte har (?:framme|i fokus)/u,'tysta bakgrundsflikarna')
    .replace(/tysta (?:webbläsaren |sapifortis )?utanför (?:fliken|den) jag /u,'tysta alla flikar utom den jag ')
    .replace(/tysta resten av (?:mina |de )?flikarna så (?:att )?jag kan (?:höra|lyssna) här$/u,'tysta alla andra flikar')
    .replace(/^(?:det ska inte komma något ljud|inget ljud) från någon annan flik än (?:min|den) (?:aktiva|valda)(?: flik(?:en)?)?[,!] tysta dem$/u,'tysta alla andra flikar');
}

function argumentRoles(text:string){
  text=soundRoles(text)
    .replace(/^(?:jag (?:undrar över en (?:sak|grej)|känner inte igen mig|har aldrig gjort det här)|det här hinner jag inte med (?:nu|i dag))[,!.] /u,'')
    .replace(/^klicka fram (?=(?:webbläsarens )?(?:hjälp|inställningar))/u,'öppna ')
    .replace(/^(?:det vore|det skulle vara) (?:snällt|fint|bra) om du (?:visade|öppnade|hämtade) /u,'visa ')
    .replace(/^(?:vi tar och |ta och )?slår? igen /u,'stäng ')
    .replace(/utom (?:mina |alla )?flikar med youtube(?: i| uppe)?$/u,'utom youtube')
    .replace(/^(?:lämna öppet bara här|det finns bara en flik som jag vill ha kvar|det är en massa flikar jag inte behöver|gör så jag slipper de andra flikarna)[,.!] stäng (?:alla flikar|alla|dem allihop) (?:för)?utom (?:den här|den aktiva|den jag är (?:på|i))(?: tack)?$/u,'stäng alla andra flikar')
    .replace(/^(?:jag vill )?stänga? (?:allt|alla flikar) utom youtube[,!.] alltså alla flikar som inte (?:visar|hör till) youtube$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:får|kan) jag be dig (?:att )?/u,'')
    .replace(/(?:sidan|menyn|panelen) där (?:man ställer in (?:den här )?(?:webb)?läsaren|webbläsaren ställs in)/u,'inställningarna')
    .replace(/^finns det flikar som inte är (?:på|från) youtube så stäng (?:alla )?sådana(?: åt mig)?$/u,'stäng alla flikar utom youtube')
    .replace(/flikar som är på (?:någon |en )?annan (?:sida|sajt|webbplats) än youtube/u,'flikar utom youtube')
    .replace(/^(?:det är )?bara youtube som ska vara (?:uppe|öppet)(?: sen)?[,!.] (?=stäng .*utom youtube)/u,'')
    .replace(/^stäng alla utom flikarna på youtube(?:\.com)?(?: är du snäll)?[,!.] där är jag inte (?:klar|färdig)$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:då var det klart )?så när som på (?:den här|den aktiva) fliken[,!.] stäng (?:alla )?andra(?: tack)?$/u,'stäng alla andra flikar')
    .replace(/^så att jag slipper (?:börja om|leta|söka)(?: sen| igen)? (?=får du )/u,'')
    .replace(/[,!.] jag ska (?:fortsätta )?läsa (?:efter lunch|senare|sen|i kväll)$/u,'')
    .replace(/^jag ska tipsa om den (?:sen|senare)[,.] /u,'')
    .replace(/ så (?:att jag inte (?:tappar bort|glömmer) (?:länken|sidan)|kan jag slå upp det jag undrar över)$/u,'')
    .replace(/^är det möjligt att få (?:upp|fram) (?=.*(?:hjälp|inställningar))/u,'visa ')
    .replace(/^(?:jag )?skulle uppskatta (?:ett )?(?=bokmärke)/u,'skapa ett ')
    .replace(/^(?:jag )?behöver inga (?:fler|andra) flikar än (den jag (?:är|står|tittar) på)[,.] (?:kan du )?stänga? resten$/u,'stäng alla flikar utom $1')
    .replace(/som inte (?:går|leder) till youtube(?= |$)/u,'utom youtube')
    .replace(/^(?:det är )?bara på youtube jag ska vara(?: nu)?[,!.] stäng (?:varje|varenda) flik som visar något annat$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:jag )?tänkte (?:ta och )?stänga (?:allt|alla flikar) utom youtube(?: nu)?[,!.] (?=stänger du alla flikar (?:för)?utom (?:dem på )?youtube$)/u,'')
    .replace(/^(?:det är )?(?:de )?(?:andra|övriga) (?:sajterna|webbplatserna) jag är klar med[,!.] (?=stäng .*utom youtube$)/u,'')
    .replace(/^(?:jag vill inte ha allt uppe|jag (?:ska|vill|behöver) höra vad de säger|det kanske står där|jag kommer inte på hur man gör|bra att ha när jag behöver det)[,.!] /u,'')
    .replace(/ (?:nu när jag har den framme|så jag kan se om det finns där|så jag hittar den lätt nästa gång|så letar jag vidare där)$/u,'')
    .replace(/^hoppa över till (?=hjälp|inställning)/u,'gå till ')
    .replace(/^märk (.+) som favorit$/u,'favoritmarkera $1');
  text=complementaryScope(text);
  // An explicit query must bind to tab search, including when it precedes
  // the requested grouping and when it modifies the tabs after the verb.
  if(text.includes('\x00')){
    text=text.replace(/^om \x00 (?:finns|förekommer|står) i (?:flikens )?(?:namn|rubrik|titel) eller (?:adress|webbadress) (?:vill jag ha|ska) den (?:grupperad|grupperas) med (?:de )?(?:andra|övriga) träffarna$/u,'gruppera flikar med \x00');
    text=text.replace(/^(?:gå igenom|titta igenom) (?:mina |alla )?flikar och lägg alla där du hittar \x00 i (?:samma |en )?(?:flik)?grupp$/u,'gruppera flikar med \x00')
      .replace(/^(?:titta på|kolla) flikarnas (?:namn|titlar) och adresser och gruppera alla flikar där \x00 finns i något av dem$/u,'gruppera flikar med \x00')
      .replace(/^när jag säger \x00 är det alla flikar med det ordet jag vill ha i en grupp[,!.] gör det(?: tack)?$/u,'gruppera flikar med \x00');
    text=text.replace(/(?:om|när) jag (?:söker|letar) (?:på|efter) \x00 (?:i|bland) (?:mina |alla )?flikar(?:na)?/u,'med \x00 bland flikarna');
  }
  return text
    .replace(/^(?:det (?:blir|vore|är) (?:bra|fint|toppen) om du (?:bara )?|hjälp mig (?=få ihop))/u,'')
    .replace(/^(?:vilken|det var en) (?:bra|fin|intressant) (sida|artikel)[!. ,]+(spara|bokmärk|lägg) den /u,'$2 den här $1n ')
    .replace(/^jag (?:vill|tänker|ska) (?:börja|fortsätta|läsa) här (?:nästa gång|senare)[,.] /u,'')
    .replace(/^(?:vi|jag) kanske får (?:läsa|leta|titta)(?: lite)? i (hjälpen|handboken)[,.] öppna den /u,'öppna $1 ')
    .replace(/^det står (?:nog|säkert|kanske) i (hjälp\p{L}+|handboken)[,.] (?:kan vi gå|ta mig) dit$/u,'gå till $1')
    .replace(/ så (?:att )?jag kan (?:se|kolla) om det finns (?:ett )?svar där$/u,'')
    .replace(/ nu när jag (?:är|sitter) här$/u,'')
    .replace(/^ta (.+?) och lägg (?:det|den) (?:i|bland) (?:mina )?(favoriter|bokmärken)$/u,'lägg $1 i $2')
    .replace(/(?:om|när) det står \x00 på en flik eller i adressen ska du /u,'med \x00 ')
    .replace(/(?:när|om) jag (?:söker|letar) (?:efter|på) \x00$/u,'med \x00')
    .replace(/(?:stäng|stänga) av allt som (?:låter|hörs) /u,'tysta ')
    .replace(/^stäng av (?:de |alla )?andra flikar(?:na)? så (?:att )?jag bara har (?:den jag står på|den här) kvar$/u,'stäng alla andra flikar')
    .replace(/ så slipper jag ha (?:de )?(?:andra|övriga) öppna$/u,'')
    .replace(/ utom (youtube(?:-flikarna)?)[,.] stäng dem som inte är youtube$/u,' och stäng alla flikar utom $1')
    .replace(/ om de inte hör till youtube[,!.] bara youtube ska få (?:vara|ligga) kvar$/u,' utom youtube')
    .replace(/^(?:jag )?behöver inget annat öppet än (?:det här|den här fliken)[,.] (?=låt den här fliken )/u,'')
    .replace(/^jag vill ha en flik kvar (?:på skärmen|i fönstret)[,.] stäng (?:allt|alla) utom (?:den här|den aktiva)$/u,'stäng alla andra flikar')
    .replace(/^nu när jag (?:ändå |redan )?är här /u,'')
    .replace(/^ta (.+?) och (lägg till|spara|bokmärk) (?:den )?som /u,'$2 $1 som ')
    .replace(/(?:men|fast) inte (?:i|på|från) (denna|den här|den aktiva)(?: fliken)?$/u,'men behåll $1')
    .replace(/låt bli ((?:alla )?flikar(?:na)? (?:som hör till|från|på) youtube) (?:och|men) (?=slå igen|stäng)/u,'behåll $1 och ')
    .replace(/(?:flikar|flik) som inte (?:visar|har) en sida (?:på|från) youtube(?:\.com)?/u,'flikar utom youtube')
    .replace(/((?:övriga|andra) flikar(?:na)?) inte hörs(?: alls)?[,!.] tysta dem$/u,'$1 blir tysta')
    .replace(/^jag (?:vill|tänker|ska) inte (?:använda|ha|behålla) ((?:de )?(?:andra|övriga) flikarna)(?: mer| längre)?[,!.] stäng dem$/u,'stäng $1')
    .replace(/(?:sidan|stället) (?:i (?:webbläsaren|sapifortis) )?där (?:jag|man) kan (?:ändra|justera|ställa in) (?:mina |sina )?inställningar(?:na)?/u,'inställningarna')
    .replace(/ genom att stänga (?:resten|de andra|övriga)$/u,' genom att stänga')
    .replace(/ (?:så |för att )?jag (?:hör|lyssnar) här$/u,' med min aktiva flik kvar');
}

function evidenceWords(text:string){
  if(!text||text.length>240||/[^a-zåäöé ,.!?\x00-]/u.test(text))return;
  // Keep an explicit polarity marker unless it modifies a relative clause
  // specifying the complement of the named protected set.
  const s=scopeRoles(constituents(requestClause(argumentRoles(focusedAction(text))).replace(polite,'')))
    .replace(/^(?:jag )?(?:är (?:lite |helt )?(?:ny|vilse|osäker|förvirrad|fast)|behöver (?:tips|instruktioner|råd|hjälp|vägledning)|har (?:för )?(?:många|en massa) flikar(?: uppe| öppna)?)[,.!] (?:så )?/u,'')
    .replace(/(?:^| )(?:slå|slår|slått) (?:av|ifrån) (?:allt )?ljud(?:et)? /u,' tysta ')
    .replace(/(?:^| )sök(?:a|er)? efter \x00/u,' sök på \x00')
    .replace(/(?:^| )ställ (.+?) på ljudlöst/u,' sätt $1 på ljudlöst')
    .replace(/(?:^| )rensa (?:bland|i) (?:mina |alla )?flikar(?:na)? genom att /u,' ')
    .replace(/(?:^| )(?:som|där) (?:inte |jag inte )(?:är|ligger|finns) (?:på|från) youtube/u,' utom youtube')
    .replace(/(?:som|där) inte (?:hör till|tillhör|visar) youtube/u,'utom youtube')
    .replace(/(?:på|från) andra (?:webbplatser|sajter|sidor) än youtube/u,'utom youtube')
    .replace(/(?:gör|se till att) (?:det blir|så att) /u,'')
    .replace(/(?:i|på|från) (?:alla |de |mina )?öppna flikar/gu,'i flikar')
    .replace(/ (?:så |för )?(?:att )?jag (?:slipper|kan|vill) (?:leta|söka|hitta|läsa|lyssna|höra|kolla)(?: efter| upp)?(?: den| sidan| hit| det här| den här| här| igen| tillbaka| senare| mer| ett svar){0,4}$/u,'')
    .replace(/^hjälp mig (?:med |att )?(?=en flikgrupp|ett bokmärke)/u,'skapa ')
    .replace(/youtube\.com/gu,'youtube').replace(/[,!.?]+/gu,' ').replace(/ +/gu,' ').trim()
    .replace(/^(?:kan|skulle|vill|kunde) du (?:vilja |kunna )?(?:hjälpa mig (?:med |genom )?att )?/u,'')
    .replace(/^(?:hjälp mig|jag behöver hjälp) (?:med |att )?(?=grupp|samla|stäng|slå|spara|tysta|lägg|öppna|visa|bokmärk)/u,'')
    .replace(/(?:namnet|namn|fliknamnet|fliknamn|rubriken|rubrik|titeln|titel) eller (?:adressen|webbadressen|adress|länken)|(?:adressen|webbadressen|länken) eller (?:namnet|rubriken|titeln)/u,'texten')
    .replace(/(?:flikar(?:na)?|flik) som inte (?:visar|är (?:från |på )?|hör till |tillhör )youtube/u,'flikar utom youtube')
    .replace(/flikar(?:na)? som inte är (?:aktiva|valda)/u,'bakgrundsflikar')
    .replace(/(?:^| )slå igen /u,' stäng ').trim();
  const tokens=s.split(' ');
  if(tokens.some(w=>w!=='\x00'&&!adjuncts.has(w)&&!modifiers.has(w)&&!lexemes.some(rx=>rx.test(w))))return;
  return {s,tokens};
}

function signals(text:string):Intent|undefined{
  const parse=evidenceWords(text);
  if(!parse)return;
  const {s,tokens}=parse;
  const count=(rx:RegExp)=>tokens.filter(w=>rx.test(w)).length;
  const has=(rx:RegExp)=>tokens.some(w=>rx.test(w));
  if(/^(?:jag brukar|jag önskar att jag|jag skulle kunna|brukar du|du brukar|gör som|hör du|hur|var|vart|vad|varför|är|vore det|finns|ska jag|brukar|borde|jag kan|kan jag (?!få )|du vill|du ska|jag ser|jag vet|när jag|om|någon|det går|det är möjligt) /u.test(s))return;
  if(/(?:^| )(?:låt(?:a|er)? bli|om(?! att få)|det står(?! \x00)|att (?:du|man) kan|det går att|du vill|som du vill|när jag|som vanligt|med ljud|i morgon|i ett|annan sida|den andra|nästa|byta|ta bort (?!ljud)|annan (?:sida|plats)|visa hur|kanske|gör som)(?: |$)/u.test(s))return;
  if(/(?:^| )(?:texten|webbplatsen|webbsidan|sidan|fliken|webbläsaren) (?:vill|visar|kan|behöver) (?!jag |nu |här )/u.test(s))return;
  if(/ (?:och|men|samt) (?:öppna|visa|lägg(?! dem)|spara|bokmärk|den här|den aktiva|youtube|gå till|ta bort|gör) /u.test(s+' '))return;
  if(/(?:sidan|webbplatsen|fliken|texten) (?:tycker|vill(?! jag )|säger|önskar)|(?:slå av|bort (?:med |allt )?ljud\p{L}*|avstängt) .* (?:och|men) (?:tyst|stäng)|(?:[.!?] )(?:öppna hjälpen|visa inställningarna)$/u.test(text))return;
  const settings=has(nouns.panel);
  const help=has(nouns.help)&&!has(/^hjälpa$/u);
  const mark=has(nouns.bookmark)||has(predicate.bookmark);
  const group=has(nouns.group)||has(predicate.group);
  const tabs=has(nouns.tab);
  const domain=has(nouns.domain);
  const silence=has(predicate.silence);
  const sound=has(/^ljud(?:et)?$/u);
  const close=has(predicate.close);
  const desire=/(?:skulle jag|jag skulle) gärna ha/u.test(s)||has(/^(?:vill|önskar|behöver|behöva|vilja|vore|ska|tack|får|få)$/u);
  const write=has(predicate.write);
  if([settings,help,mark,group,close||silence||sound].filter(Boolean).length!==1)return;
  if(count(/^\x00$/u)!==Number(group)||count(predicate.close)+count(predicate.silence)>1)return;
  const except=count(/^(?:utom|förutom|förutan|undantag|frånsett|bortsett|utöver|undanta|undantaget)$/u);
  if(/(?:^| )(?:från|med|på) (?:min|deras|vår) (?!aktiva|nuvarande|valda|andra|övriga)/u.test(s)&&tabs)return;
  if(except>1||!close&&!sound&&!silence&&(domain||except))return;
  if(close||sound||silence){
    if(/(?:slå|stäng) av (?!ljud|allt ljud)/u.test(s))return;
    if(!tabs&&!domain||write&&!has(/^(?:sätt(?:a)?|gör|göra|ordna|fixa)$/u))return;
    if(/(?:öppna (?!flikar|just|nu|och|i|på|stäng|men|åt|så)|visa |webbläsare|sapifortis|stäng(?:a|er)? av (?!ljud)|(?:tysta|stäng[a-z]*) (?:nu |gärna |ner )?(?:den |min |fliken |denna|youtube))/u.test(s))return;
    const rest=has(/^(?:övrig[at]|andra|resten|annat|kvarvarande|återstående|återstoden|resterande)$/u);
    const current=has(/^(?:denna|aktiv|aktiva|vald|valda|valt|aktuella|nuvarande|markerad|markerade|fokus|förgrunden)$/u)||/(?:den här|det här|(?:den|fliken) (?:som )?(?:jag|där|som|här)|framför mig|lyssnar här)/u.test(s);
    const retain=/(?:förbli|vill ha|bara .*öppna|enda .*öppen)/u.test(s)||has(/^(?:behåll(?:a|er|s)?|lämna(?:s)?|låt(?:a)?|nytta|kvar|orörd|oförändrad|lyssna(?:r)?|höra(?:s)?|behöver|räcker|fortsätta|ifred|stå|stanna)$/u);
    const background=/bakgrund|bakom den|vid sidan (?:av|om)|(?:övriga|andra|resterande) (?:öppna )?flik|(?:varenda|varje) annan flik/u.test(s);
    if(except&&(rest||background||/behåll|lämna|låt |kvar|bakom|och den|men den/u.test(s)))return;
    if(/(?:behåll|lämna|låt) (?:alla |de )?(?:andra|övriga|resten|bakgrund)|(?:den här|den aktiva) fliken (?:ska )?(?:stäng|tyst)(?!a? (?:alla|resten|övriga|de andra))|(?<!låt |behåll )(?:ljud|tyst)\p{L}* (?:i|på|från) (?:den |min |fliken )/u.test(s))return;
    if(domain){
      if(silence||sound||current||count(nouns.domain)!==1||/bakgrund|stäng\p{L}* (?:alla )?flikar(?:na)? (?:från|på|med) youtube/u.test(s))return;
      const exclusion=/(?:utom|undan(?:tag|ta)|frånsett|utöver|bortsett|än|utanför) (?:[a-zåäö]+ ){0,5}youtube/u.test(s);
      if(exclusion||rest&&retain&&(!/stäng\p{L}* (?:alla |övriga )?(?:flikar|sidor) (?:med|på|från) youtube/u.test(s)))return 'closeDomain';
      return;
    }
    const muted=silence||sound&&/(?:slå|slår|stäng\p{L}*) av|avstängt|ta bort (?:allt )?ljud|bort med ljud|få bort (?:allt )?ljud/u.test(s);
    if(sound&&!muted||!background&&!(current&&(except||rest&&retain)))return;
    return muted?'mute':'closeActive';
  }
  if(group){
    if(!tabs&&!has(/^(?:träffar|träffarna|flikgrupp)$/u)||/titel|namn|rubrik|adress|länk|fokus|aktiva|valda|andra flikar|övriga|bakgrund|den här fliken|en annan|ny flik |öppna en /u.test(s))return;
    const match=has(/^(?:match\p{L}*|innehåll\p{L}*|träff\p{L}*|sök\p{L}*|förekommer|nämn\p{L}*|dyker|står|finns|har|med|där|bland)$/u);
    if(match&&(has(predicate.group)||write||desire||/ta med/u.test(s)||has(/^(?:ihop|tillsammans|gemensam|ingå|samlas|hamna|ordna)$/u)))return 'group';
    return;
  }
  if(mark){
    if(/(?:favorit|bokmärk)\p{L}* (?:på|i) en |länk(?:en)? (?:i|på) |spara (?:en|ett) (?!bokmärke|favorit)/u.test(s))return;
    if(/(?:öppna(?! sidan| fliken)|visa(?!s)|ta bort|alla |flikar|sidor|annan|andra|den där|ny |nytt |bakgrund|länk på|länken i|gå till)/u.test(s))return;
    const current=/länken jag (?:är inne på|har uppe|tittar på)/u.test(s)||has(/^(?:sidan|artikeln|webbsidan|webbplatsen|fliken|adressen|webbadressen|hit|här)$/u)||/(?:den|det) här|denna|framför mig|här i fliken|där jag är|(?:den|det|sida) (?:som |där )?jag (?:läser|har|ser|tittar|besöker|är)|här (?:i|på|vill|ska)|nuvarande sida|länken hit/u.test(s);
    if(current&&(write||/ta med|in med|finnas (?:bland|i)|med i|läggas till/u.test(s)||has(predicate.bookmark)||desire))return 'bookmark';
    return;
  }
  if(write&&!has(/^(?:ordna|fixa|gör|göra|plocka)$/u))return;
  if(tabs||count(nouns.panel)+count(nouns.help)!==1||/(?:^| )(?:webbplats|sajt|adress|länk|annan|andra|nytt|ny flik|på sidan|för sidan|webbsida|startsida|sidor)/u.test(s))return;
  if(has(predicate.navigate)||/(?:ordna|fixa|gör) så (?:att )?jag (?:hamnar|kommer)/u.test(s)||desire&&/(?:upp|fram|in |till |på skärmen|behöver|få |vill ha|vill åt)/u.test(s))return settings?'settings':'help';
}
