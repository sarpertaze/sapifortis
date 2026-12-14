type Intent='group'|'closeActive'|'closeDomain'|'mute'|'settings'|'help'|'bookmark';

// The grammar consumes every token. Fragments are combined at startup,
// never interpolating user input into a pattern. Subjects and purposes
// may frame a request, but cannot provide a missing action or target.
const one=(...parts:string[])=>'(?:'+parts.join('|')+')';
const opt=(part:string)=>'(?:'+part+')?';
const match=(part:string)=>new RegExp('^'+part+'$','u');
const courtesy=one('gärna','tack','är du snäll','för mig','åt mig','nu','direkt','på en gång','snälla','har du lust','här i webbläsaren','här i programmet');
const modal=one('kan','kunde','vill','skulle','ska');
const peer=one('du','vi');
const soften=one('vara snäll och','vara så snäll och','göra mig en tjänst och','hjälpa mig att','ta och','tänka dig att','passa på att');
const lead=new RegExp('^'+opt(one('nu','då','så','snälla','hörru','hördu','okej','du,')+',? ')+
  opt(one(modal+' '+peer+opt(' kunna'),'du får','får du','jag vill att du','jag skulle vilja att du','hjälp mig att','vore du snäll och','får jag be dig att','jag ber dig(?: att)?','skulle vilja','går det att')+' ')+
  opt(one('gärna','väl','bara(?! den | fliken )','snälla')+' ')+opt(soften+' '),'u');
const end=new RegExp('(?:,? '+courtesy+'){1,3}$','u');
const personal=one('jag','vi');
const plan=one('ska','vill','tänker','behöver','måste','skulle vilja');
const focus=one('läsa','titta','kolla','lyssna','arbeta','jobba','fortsätta','koncentrera mig','fokusera');
const later=one('senare','sedan','sen','i morgon','imorgon','i kväll','ikväll','en annan gång','lite senare');
const reasons=match(opt(personal+' ')+one(
  one('vet inte','minns inte','funderar på')+' '+one('hur det går till','vart jag ska gå','var jag ska leta','hur jag ska göra'),
  one('får inte','behöver')+' '+one('ro','lugn och ro','arbetsro')+opt(' här'),
  one('kan behöva','tänker','vill','behöver')+' '+one('komma hit','hitta hit','komma tillbaka','gå tillbaka')+opt(' igen'),
  'man '+opt('kanske ')+'kan läsa sig till '+one('det','svaret','lösningen'),
  'kan '+one('ingenting','inte mycket','väldigt lite')+' om '+one('det','det här','det där','detta'),
  'har inte tid att '+focus+opt(' klart| färdigt'),
  plan+' '+one('höra','lyssna på')+' vad '+one('som sägs','de säger','som händer')+opt(' här'),
  'det går inte att '+one('höra','lyssna','koncentrera sig','läsa','arbeta'),
  'måste '+one('rusa','gå','sticka','skynda mig'),
  one('det här','det där','det')+' '+one('förstår','fattar','begriper')+' jag inte',
  one('hur var det','hur gör man')+opt(' nu')+' igen',
  one('det här','det där','det')+' borde stå i '+one('manualen','handboken','instruktionerna'),
  'finns säkert '+one('en förklaring','ett svar')+' där',
  'får inte ihop '+one('det här','det','det där'),
  'kommer att glömma var jag '+one('såg','läste','hittade')+' det',
  'vill läsa '+one('instruktionerna','manualen')+' som hör till webbläsaren',
  'hör ju inte vad de säger '+one('här','på den här sidan'),
  'vill ha lugn och ro när jag '+one('läser','lyssnar','arbetar')+' här',
  'måste ha missat '+one('något','nåt')+' när jag ställde in allt',
  one('behöver','vill ha','behöver ha','vill spara')+' '+one('länken','adressen','webbadressen','sidan')+' '+later,
  one('kommer inte på','minns inte','vet inte')+' hur '+one('man','jag')+' '+one('gör','kommer dit','gör det','ska göra'),
  one('hör knappt','hör inte','kan knappt höra')+' vad '+one('de säger','som sägs','som spelas')+opt(' här'),
  one('saknar','behöver')+' '+one('instruktioner','anvisningar','vägledning','lite vägledning'),
  'vet inte hur '+personal+' '+one('ska','kan')+' '+one('komma vidare','göra','komma igång','gå vidare','hitta rätt'),
  opt('kanske ')+'kan läsa '+one('mig','oss')+' till '+one('det','svaret','lösningen'),
  'hittar '+one('aldrig','inte')+' '+one('hit','tillbaka','den','sidan')+opt(' igen')+opt(' annars'),
  one('vilken röra','vilket kaos','vad mycket')+' '+opt('med ')+one('ljud','oljud','flikar'),
  one('förstår','fattar','hänger')+' '+opt('fortfarande |ändå |riktigt ')+'inte'+opt(' med'),
  one('vill','ska','behöver')+' '+one('hitta','läsa','se','kolla')+' '+one('det här','den här sidan','den här artikeln')+' '+one('när jag kommer hem','efter jobbet',later),
  one('det där','det här','det')+' '+one('får','måste','behöver')+' jag '+one('läsa om','läsa på om','kolla upp'),
  one('lär','kommer att','kommer säkert att')+' '+one('glömma','tappa bort')+' '+one('namnet','adressen','sidan','länken'),
  one('tänkte','behöver','vill')+' '+one('läsa','kolla','se')+' '+one('instruktionerna','manualen','anvisningarna','guiden'),
  'hittar '+one('ingen lösning','inget svar','inga svar'),
  plan+' '+one(focus+opt(' '+one('färdigt','klart','vidare','i fred','i lugn och ro','ostört','här','nu','på det här')),
    'hitta tillbaka','komma tillbaka','återvända','läsa klart','läsa den igen','spara tid','hitta rätt','få lite ordning','få lite lugn och ro')+opt(' '+later),
  'har '+one('lite bråttom','ont om tid','för många flikar','kört fast','tappat bort mig','svårt att hitta','svårt att koncentrera mig'),
  'är '+one('klar','färdig','vilse','osäker','ny här','lite lost','lite osäker','lite förvirrad','trött på allt ljud'),
  'hinner inte '+one('nu','just nu','läsa','läsa klart','läsa färdigt','läsa allt'),
  'hittar inte '+one('dit','rätt','knappen','menyn','var det är')));
const purpose=match(one('så','så att','för att')+' '+personal+' '+opt(one('kan','får','ska kunna','lättare kan','bara kan')+' ')+
  one(focus+opt(' '+one('klart','vidare','färdigt','ostört','i fred','i lugn och ro','på det här','här','i den här','i den aktiva fliken')), 'hittar? tillbaka','komma tillbaka','hitta hit','hitta rätt','hitta den igen','leta vidare','se vad det står','se vad som står där','slipper bli störd')+opt(' '+later));
const inspection=match('så '+one(
  one('får','kan','ska')+' '+personal+' '+one('se vad de säger','höra vad de säger','återkomma','hitta tillbaka','komma tillbaka'),
  personal+' '+one('kommer ihåg den','får höra vad de säger','kan se vad de säger'),
  one('ska','kan','får')+' '+personal+' '+one('se','kolla','titta','leta')+' om '+one('det finns','det står','jag hittar','vi hittar','jag hittar det','vi hittar det')+' '+one('där','något','nåt','något där','nåt där'),
  one('säger','hojtar')+' '+personal+' till '+later));
// Polite conditional requests describe a benefit to the speaker. Require
// the second person to own the requested action in the subordinate clause.
const benefit=new RegExp('^'+one(
  'det '+one('blir','vore','skulle bli')+' '+one('lättare','bättre','enklare','bra'),
  'jag '+one('är','blir','vore')+' '+one('nöjd','glad','tacksam'),
  'jag kan '+one('ordna','fixa','sköta','lösa')+' det själv')+' om du ','u');
function core(text:string):string {
  // Personal timing clauses are not scheduling instructions. Only a
  // simultaneous purpose can qualify a request in this grammar.
  text=text.replace(/ (?:medan (?:jag|vi) kommer ihåg (?:den|det)|innan (?:jag|vi) går vidare|innan jag bestämmer mig|innan jag går (?:nån|någon) annanstans)$/u,'')
    .replace(/^vi kan (?=avsluta |visa |ta fram |öppna |stänga |tysta )/u,'')
    .replace(/ nu (?=med undantag för |förutom |utom |bortsett från )/u,' ');
  text=text.replace(/^(?:jaha|oj|ojdå), här hittar jag inget[.!] /u,'')
    .replace(/^du kan (?=skicka|visa|ta fram|öppna)/u,'')
    .replace(/^(?:skicka|för|ta) mig vidare till /u,'ta mig till ')
    .replace(/ (?:härifrån|som första steg|nu när vi ändå håller på)$/u,'');
  const prefix=/^(.{1,90}?)(?:[,.!] | så | och därför | därför )(.+)$/u.exec(text);
  if(prefix&&reasons.test(prefix[1]))text=prefix[2];
  text=text.replace(end,'');
  const suffix=/^(.+?),? ((?:så att|så|för att) .+)$/u.exec(text);
  if(suffix&&(purpose.test(suffix[2])||inspection.test(suffix[2])))text=suffix[1].replace(/ du$/u,'');
  return text.replace(benefit,'').replace(lead,'').replace(end,'');
}

const browser=one('webbläsaren','sapifortis','den här webbläsaren','läsaren','programmet');
const box=one('sidan','menyn','panelen','rutan','avsnittet','fönstret','sektionen','delen');
const navigate=one('öppna(?: upp| åt mig)?','vis(?:a|ar)(?: mig| oss)?','ta(?:r)? (?:upp|fram)','plocka (?:upp|fram)','får? upp','släpp in (?:oss|mig) i',
  '(?:gå|hoppa|växla|navigera) (?:till|in i|in på|över till)','(?:ta|visa|led|skicka|släpp) (?:oss|mig) (?:till|in på|in i)','(?:sätt|ställ) mig (?:på|i)');
const desire=one('jag '+plan,'jag vill gärna','jag vill bara','jag skulle gärna vilja');
const panelHead=one(navigate,'fram med','upp med','är det okej att du '+one('öppnar','visar','tar fram'),desire+' '+one('åt','till','se','få fram','ha upp','in på','in i','komma åt','komma till','titta på','gå till','öppna','titta i','kika i'));
// Resolve anaphora only against an explicit local panel in the same
// request. A search verb by itself is not a navigation request.
const panel=(name:string)=>{
  const target=opt(one('webbläsarens','den här webbläsarens','sapifortis','läsarens','den')+' ')+opt(one('inbyggda','egna')+' ')+
    opt(box+' '+one('med','för')+' ')+name+opt(' '+one('här',opt('här ')+one('i','för','hos')+' '+browser));
  return match(one(
    target+' '+one('borde','bör','lär','ska')+' '+one('ha svaret','innehålla svaret','ha lösningen')+', '+one('öppna','visa','ta fram')+' '+one('det','den','dem')+opt(' i '+browser),
    'vägen till '+target+' kan jag '+opt('ju ')+'aldrig komma ihåg, ta mig dit',
    panelHead+' '+target,
    one('leta upp','leta rätt på','hitta','sök upp')+' '+target+' och '+one('öppna','visa','ta fram')+' '+one('den','det','dem'),
    desire+' '+one('komma åt','hitta','få fram','se')+' '+target+opt(' utan att leta')+', '+one('gå dit','ta mig dit','visa den','öppna den','öppna dem')));
};
// Swedish definite articles attach to the last noun of a compound.
const surface=one('(?:meny|ruta|sida)n?','(?:panel|del|sektion)(?:en)?','(?:avsnitt|fönster)(?:et)?');
const settings=panel('(?:webbläsar)?inställning'+one('ar(?:na)?','s'+surface));
const help=panel('(?:webbläsar)?hjälp'+opt(one('en','center','centret',surface)));

const current=one('den här','denna','den aktuella','den nuvarande','den aktiva','den markerade','den valda','min nuvarande','min aktiva');
const pageNoun=one('sidan','webbsidan','artikeln','adressen','webbadressen','fliken');
const relative=one('jag '+opt('just nu ')+one('är inne på','tittar på','har uppe','har framför mig','läser','håller på att läsa','besöker','har öppen','är på','ser','står på','befinner mig på'),
  'visas nu','är uppe nu','är öppen nu','syns här','visas i den aktiva fliken','är framme');
const page=one(current+' '+pageNoun,current+' (?:webb)?sidans (?:länk|adress)','den öppna (?:webb)?sidan','(?:webb)?sidan i '+current+' fliken','det här','länken hit','hit',
  one('det jag har öppet','det som visas','det jag läser','det jag har uppe')+' i '+current+' fliken',
  one('webbadressen','adressen','länken')+' här',
  one('det','den',pageNoun)+' '+opt('som ')+relative+opt(' just nu'));
const mark=one('bokmärke','favorit','favoritlänk');
const collection=one('mina ','')+one('bokmärken(?:a)?','favoriter(?:na)?');
const asMark=one('som '+opt('ett |en ')+mark,'som en av '+collection,'(?:i|bland|till) '+collection);
const make=one('gör(?:a)?','skapa','lägg(?:a)? till','ordna','fixa','sätt(?:a)?','ge mig');
const ensure=one('se till att',one('gör','ordna','fixa')+' så'+opt(' att'));
const write=one('spara','lägg(?:a)?(?: in| till)?','stoppa in','placera','ta med','ta in','lägg undan','sätt(?:a)? upp','för in','registrera','märka?(?: upp)?');
const bookmark=match(one(
  one('bokmärk','stjärnmärk','favoritmarkera')+' '+one('adressen','webbadressen','sidan','webbsidan'),
  'ge '+page+' '+one('en stjärna','ett bokmärke')+opt(' så '+personal+' hittar '+one('den','det')+opt(' igen')),
  'bäst att '+one('ha kvar','spara','behålla')+' '+one(current,page)+', '+one('sätt en stjärna på','bokmärk','stjärnmärk')+' '+pageNoun,
  page+' '+one('vill','skulle vilja')+' jag '+opt('gärna ')+'få '+one('stjärnmärkt','bokmärkt','sparad som favorit'),
  one('vi sätter','sätt')+' en stjärna på '+one('sidan här','webbsidan här',page),
  one('lägg','sätt','skapa')+' ett bokmärke här innan jag '+one('går ifrån datorn','går härifrån','går hem'),
  'låt länken till '+opt('just ')+page+' bli '+one('ett av mina bokmärken','en av mina favoriter'),
  opt('gå gärna in och ')+write+' '+page+' i '+one('bokmärkeslistan','favoritlistan'),
  'märk(?:a)? '+page+' med '+one('en stjärna','ett bokmärke'),
  'ta '+page+' och '+write+' '+opt('den |det ')+asMark,
  'jag tar '+opt('gärna ')+one('ett bokmärke','en favoritlänk')+' '+one('till','som går till','som leder till')+' '+page,
  'det är lätt att '+one('glömma','tappa bort','missa')+' '+page+', '+one(make,'spara')+' ett bokmärke '+one('till','för')+' '+one('den','det'),
  ensure+' jag '+one('har','får')+' '+one('ett bokmärke','en favorit','en favoritlänk')+' '+opt('till |för ')+page+opt(' när jag behöver '+one('det','den','sidan')),
  make+' '+one('ett bokmärke','en favorit')+' av (?:webb)?sidan',
  opt('ett ')+'nytt bokmärke '+one('till','för','av')+' '+page,
  'ta '+one('länken','adressen')+' till '+page+' och '+write+' den '+asMark,
  make+' (?:webb)?sidan till '+opt('en |ett ')+mark,
  one('bokmärk(?:a|er)?','stjärnmärk(?:a|er)?','favoritmarkera(?:r)?','sätt(?:a)? en stjärna på')+' '+page,
  write+' '+one(page,'webbsidan','sidan')+' '+asMark,
  make+' '+page+' till '+opt('ett |en ')+mark,
  one(make,desire+' '+one('ha','få','ha kvar'),'se till att jag har')+' '+one('ett bokmärke','en favorit','en favoritlänk')+' '+opt('(?:till|för|av|på) ')+page,
  one(desire+' ha','se till att jag har','se till att jag får')+' '+page+' '+asMark,
  one(desire+' att','se till att','gör så att')+' '+page+' '+one('blir','läggs till som','sparas som')+' '+one('en favorit','ett bokmärke','en av '+collection)));

const tabs=opt('(?:alla|samtliga|hela (?:bunten|raden) (?:med|av)) ')+opt('(?:mina|de) ')+opt('öppna ')+'flikar(?:na)?';
const here=one(current+opt(' fliken'), 'fliken här',one('den','fliken')+' '+opt('som ')+'jag '+opt('just nu ')+one('tittar på','har framme','har uppe','är i','är på','använder','står på','står i','läser i','läser','jobbar i','har vald','befinner mig i','klickat in på'));
const site=one(opt('(?:alla|mina|samtliga) ')+'youtube(?:-?flikar(?:na)?)?',tabs+' '+one('på','med','från','hos','som visar','som hör till','som tillhör')+' youtube','de som (?:tillhör|visar|hör till) youtube');
const others=one(opt('(?:alla|samtliga) ')+opt('(?:de|mina) ')+one('andra','övriga','resterande','kvarvarande','återstående')+' '+opt('öppna ')+'flikar(?:na)?','resten av '+tabs);
const rest=one('resten','allt annat','övriga','de andra','alla andra','varenda annan flik','varje annan flik',others);
const except=one('utom','förutom','med undantag för','bortsett från','frånsett','förutom just','men inte','fast inte','så när som på');
const close=one('stäng(?:a|er)?(?: ner| ned| igen)?','slå(?:r)? igen','kryssa (?:igen|bort)','avsluta','få stängt','ta bort');
const mute=one('tysta(?: ner| ned)?','muta','ljuddämpa','få tyst på','sätt(?:a)? på ljudlöst','(?:stäng(?:a)? av|slå av|få bort|ta bort|koppla bort|stäng ned) (?:allt |alla )?ljud(?:et|en)? (?:i|på|från|för)');
const keep=one('behåll(?:a)?','skona','spara','lämna','låt','håll kvar','ha kvar','ha bara kvar');
const join=one(', ','. ',' och ',' men ', ', men ', ', och ',' så ');
const exclusive=(target:string)=>one(tabs+' '+except+' '+target, tabs+' som inte '+one('är','hör till','tillhör')+' '+target);
const allTabs=one('alla','samtliga',tabs,one('varenda','varje')+' en av '+tabs);
const only=one('bara','endast','enbart');
const leave=one('behåll(?:a)?','låt(?:a)?','ha kvar','spara');
// An affirmative exception binds a single target. Resolve pronouns only
// when a preceding clause identifies a unique retained set.
function retained(target:string){
  const keepGoal=one(
    'jag behöver bara '+target+opt(' nu'),
    'jag '+one('klarar mig','nöjer mig')+' med '+target+opt(' ensam'),
    'jag vill inte ha '+opt('kvar ')+'några andra flikar än '+target,
    'jag är nöjd om '+one('allt','alla flikar')+' '+except+' '+target+' är '+one('stängt','stängda'),
    desire+' '+only+' '+one('se','behålla','ha','ha kvar')+' '+target,
    'jag kan vara utan '+tabs+' '+except+' '+target,
    'jag vill inte ha '+one('nåt','något','något annat','nåt annat')+opt(' mer')+' öppet '+one('bland','i')+' flikarna än '+target);
  return match(one(
    close+' '+tabs+' men att du lämnar '+target+' '+one('öppen','öppet','öppna','kvar'),
    close+' de flikar jag har öppna, '+target+' ska '+opt('förstås ')+opt('få ')+'vara kvar',
    keepGoal+join+opt('ta och ')+close+' '+rest+opt(' du'),
    close+' '+allTabs+' men '+one('hoppa','hoppar')+' över '+opt('just ')+target,
    one(close,'ta bort')+' allt annat i '+one('flikraden','flikfältet')+join+one('låt','håll')+' '+opt(only+' ')+target+' '+opt('stå |vara ')+one('öppet','öppen','öppna','kvar'),
    one(close,'plocka bort','ta bort')+' '+others+join+opt(only+' ')+leave+' '+target,
    opt('jag ')+'behöver '+close+' '+exclusive(target)+', hjälp mig med det',
    'låt '+one('inget','ingenting')+' annat vara öppet i '+one('flikfältet','flikraden')+join+close+' '+allTabs+' '+except+' '+target));
}
const retainedSite=retained(one(site,'youtubes','de med youtube'));
const retainedHere=retained(here);
function closeScope(target:string){
  const protectedSet=one(keep+' '+opt('bara |endast |just ')+target+opt(' (?:vara |stå |ligga )?(?:öppen|öppna|öppet|kvar|ifred|i fred|orörd)'),
    desire+' '+one('ha kvar','ha bara kvar','behålla','bara behålla')+' '+target,
    target+' '+one('ska','får')+' '+one('vara kvar','stå kvar','vara öppen','vara öppna','vara öppet'));
  return match(one(close+' '+exclusive(target),close+' '+one(tabs,rest)+join+protectedSet,protectedSet+join+close+' '+rest));
}
const domainClose=closeScope(site);
const siteResult=match(one(
  'när jag '+only+' ska '+one('se','titta','lyssna')+' på youtube kan du '+opt('säga hej då till resten och ')+close+' '+others,
  close+' '+tabs+' '+except+' '+one('dem','de')+' som '+one('är på','hör till','ligger på')+' youtube',
  tabs+' kan stängas '+except+' '+one('dem','de')+' som '+one('är på','hör till')+' youtube',
  one('vi behöver inte de andra sajterna','det finns en massa flikar jag inte behöver')+opt(' nu')+join+close+' '+allTabs+' '+except+' '+site,
  site+' är jag inte '+one('färdig','klar')+' med'+opt(' än')+join+close+' allt annat i '+one('flikraden','flikfältet'),
  one('vi sparar på','vi behåller','jag behåller')+' '+site+join+'allt annat i '+one('flikraden','flikfältet')+' kan du stänga',
  desire+' ha '+one('musiken','filmen','videon')+' på youtube kvar'+join+close+' '+tabs+' som inte är från youtube',
  desire+' ha igång youtube och inget mer'+join+close+' '+tabs+' som går till andra webbplatser',
  ensure+' de enda flikar som lämnas öppna när du stänger är youtubes',
  close+' '+tabs+' som '+one('ligger på','visar','kommer från','är på')+' annat än youtube',
  'bort med '+one('de andra','övriga','alla andra')+' '+one('sajterna','webbplatserna')+join+close+' '+exclusive(site),
  'jag '+one('har kvar att','ska fortsätta','tänker fortsätta','vill fortsätta')+' '+one('titta','kolla','lyssna')+' på youtube'+join+close+' '+tabs+' '+except+' '+one('dem där','dem','de där'),
  'ingen annan (?:sida|flik|webbplats) än youtube (?:ska|får) vara kvar'+join+close+' '+others,
  'finns det flikar som inte (?:visar|tillhör) youtube så '+close+' dem'+opt(' allihop'),
  tabs+' (?:kan du |får du )?'+close+' så länge du (?:hoppar över|skonar|undantar) youtube',
  close+' '+tabs+opt(' nu')+join+'de (?:på|från) youtube ska du '+opt('däremot ')+'låta vara'));
const activeClose=closeScope(here);
const activeResult=match(one(
  desire+' få stängt '+others+' när jag är kvar '+one('här','i den här fliken'),
  desire+' ha '+one('det jag läser','det jag tittar på',here)+' kvar när du stänger '+others,
  others+' behöver jag inte'+join+opt('kan du ')+close+' allihop(?:a)?',
  one(close,'ta bort')+' '+others+' '+one('så det bara är','så att det bara är','och bara ha','och behåll')+' '+one(here,'den jag valt')+' '+one('uppe','kvar','öppen'),
  close+' allt i '+one('flikraden','flikfältet')+' som inte är '+here,
  'rör inte '+here+join+close+' '+others+opt(' allihop(?:a)?'),
  'jag '+plan+' ha kvar '+here+' och ber dig '+opt('att ')+close+' '+others));
const otherClose=match(one(close+' '+others,one(desire+' att','se till att','gör så att')+' '+others+' '+one('stängs','blir stängda','stängs ner')));
const audible=one('hörs','låter','spelar ljud','får '+one('höras','låta','spela ljud','ge ljud ifrån sig'));
const sound=one('det som hörs','det som låter','ljudet','allt ljud');
const off=one('stänga av','slå av','ta bort','koppla bort');
const silent=match(one(mute+' '+one(others,exclusive(here),'bakgrundsflikarna','flikarna i bakgrunden'),
  ensure+' '+here+' är den enda flik(?:en)? som '+audible,
  desire+' få '+opt('helt ')+'tyst i '+one(others,'flikarna som inte är i fokus','bakgrundsflikarna'),
  sound+' '+one('i','på','från')+' '+others+' vill jag ha '+one('av','avstängt','bort')+opt(' helt och hållet'),
  one('inget','ingenting')+' ska höras från '+others+' än '+here+join+'stäng av ljudet där',
  one('gör','göra')+' '+one(others,'bakgrundsflikarna')+' '+one('ljudlösa','tysta')+opt(' och lämna '+here+' med ljud'),
  'sätta på ljudlöst för de flikar som inte ligger främst',
  'gör det tyst på '+tabs+', '+opt('ja ')+'alla '+except+' '+here+opt(' förstås'),
  'slippa höra det som spelas i flikarna bakom '+here,
  sound+' '+one('från','i','på')+' '+others+' '+one('får','kan','vill')+' du '+off,
  one('får jag be om','jag vill ha','jag behöver')+' '+one('tyst läge','ljudlöst')+' '+one('på','i','för')+' '+others+opt(' än '+here),
  desire+' ha '+one('ljud','ljudet')+' kvar '+one('i','på')+' '+here+join+one('av','avstängt','stängt','tyst')+' '+one('i','på','för')+' '+rest,
  mute+' '+others+' men '+one('ändra inget på','rör inte','låt bli')+' ljudet '+one('i','på')+' '+here,
  ensure+' '+only+' '+here+' '+audible,
  desire+' att '+here+' '+audible+' och '+opt('att ')+'du '+one('tystar','mutar')+' '+rest,
  one('stäng av','slå av')+' så '+opt('att ')+'det inte hörs '+one('nåt','något','ljud','något ljud')+' från '+others,
  one('sätt','sätter','ställ','ställer')+' '+one(allTabs+' '+except+' '+here,others)+' på '+one('tyst','ljudlöst','tyst läge'),
  one('sätt(?:a)?','ställ(?:a)?')+' ljudet på av '+one('i','för','på')+' '+one(others,exclusive(here)),
  'gör '+others+' än '+here+' '+one('tysta','ljudlösa'),
  'få tyst på flikarna jag inte använder'+opt(' nu')+', alla '+except+' '+here,
  desire+' slippa '+one('allt ljud','ljudet')+' '+one('från','i','på')+' '+others+join+opt('kan du ')+'ta bort det',
  opt('jag ')+'vill inte höra '+opt('några ')+others+join+mute+' dem',
  one('gör','göra','få')+' '+others+' '+one('tysta','ljudlösa','att bli tysta','att sluta låta'),
  one(desire+' att','se till att','gör så att')+' '+others+' '+one('blir tysta','tystas','blir ljudlösa','är tysta','slutar låta','inte spelar ljud','inte hörs')));
const fields=one('titeln','rubriken','fliknamnet');
const url=one('adressen','webbadressen','länken');
const pair=one(fields+' eller '+url,url+' eller '+fields);
const query=tabs+' '+one('med','som innehåller','som matchar','där det står','som har')+' '+opt('(?:ordet|texten|frasen) ')+'\0'+opt(' i '+pair);
const groupedState=one('inlagda','samlade','placerade','ihop','tillsammans','grupperade')+' i '+one('samma','en','en enda','en gemensam')+' (?:flik)?grupp';
const selectMatches=one(
  one('välj ut','ta','hitta')+' allt som '+one('innehåller','matchar')+' \0 '+one('bland','i')+' '+tabs,
  one('sök','leta','kolla')+' i '+one('flikraden','flikfältet',tabs)+' efter \0');
const collectMatches=one('lägg','samla','placera')+' '+opt(one('flikarna du hittar','träffarna','dem','alla träffar')+' ')+'i '+one('en','samma','en enda','en gemensam')+' (?:flik)?grupp';
const group=match(one(one('gruppera','bunta ihop','samla ihop','för samman')+' '+query,
  selectMatches+' och '+collectMatches,
  'finns det \0 i flikens '+one('titel eller adress','adress eller titel','namn eller adress')+' tar du med den, '+one('gruppera','samla ihop')+' dessa flikar',
  one(desire,'jag skulle behöva')+' '+one('få','ha')+' '+query+' '+groupedState,
  tabs+' '+one('ska','bör')+' '+one('ligga','vara','hamna')+' '+groupedState+' om '+one('det står \0 i dem','de innehåller \0','de matchar \0'),
  one('sätt(?:a)? ihop','gör','skapa')+' en grupp av '+tabs+' som har med \0 att göra enligt '+one('namn','titel','rubrik')+' eller '+one('adress','webbadress'),
  'ta '+tabs+' där \0 '+one('förekommer','finns','står')+' och '+one('lägg','samla')+' alla '+opt('tillsammans ')+'i en grupp',
  one('få ihop','samla','bunta ihop','för ihop','för samman')+' '+query+' till '+one('en','en enda','en gemensam')+' (?:flik)?grupp',
  'ta '+one('varje flik','varenda flik',tabs)+' som '+one('ger träff på','innehåller','matchar')+' \0 och '+one('lägg','samla','placera')+' '+one('alla','dem','träffarna')+' i '+one('samma','en','en enda')+' (?:flik)?grupp',
  one('kolla','se','titta')+' om det finns '+query+join+one('lägg','samla','placera')+' dem '+opt('i så fall ')+'i '+one('en','samma','en gemensam')+' (?:flik)?grupp',
  'gör en sökning i '+tabs+' '+one('på','efter')+' \0 och '+one('lägg','samla','placera')+' '+one('resultaten','träffarna')+' i '+one('en','samma','en gemensam')+' (?:flik)?grupp',
  'har jag \0 i '+opt('några av ')+tabs+' så '+one('gör','skapa','bilda')+' en '+opt('gemensam ')+'(?:flik)?grupp av dem',
  'gör så '+opt('att ')+'det blir en grupp av allt du '+one('hittar','får fram')+' på \0 i '+one('flikfältet','flikarna','flikraden'),
  'när jag har '+one('många','så många','en massa')+' flikar, gruppera alla med \0',
  'det (?:blir|vore) (?:lättare|enklare|bättre) om '+query+' (?:grupperas|samlas i en grupp)'+join+'(?:gör|fixa|ordna) det',
  one('samla','lägg(?:a)?','placera','för ihop','sortera in','gruppera','bunta ihop')+' '+query+' i '+one('en','samma','en enda','en gemensam')+' (?:flik)?grupp',
  one('skapa','gör','bilda','ordna')+' en (?:flik)?grupp '+one('av','med','för')+' '+query));

// Pair two complete clauses instead of discarding one as context. Each
// relation binds a retained set and an operation on its complement. The
// same predicate may appear before or after the scope, but a different
// target, modality or additional command prevents a match.
const row=one('flikraden','flikfältet','flikarna');
const remainder=one(rest,'alla de andra','allt annat '+one('i','bland','på')+' '+row,'flikarna på dem');
const closeRest=match(one(
  opt('ta och |du kan |du får ')+close+' '+remainder,
  opt('de ')+remainder+' '+one('kan','får','ska')+' du '+close));
const silenceRest=match(one(
  mute+' '+rest,
  one('stäng av','slå av')+' '+one('i','för','på')+' '+others,
  mute+' dem'));
const speaker=opt('jag |vi ');
const web=one('sajter','webbplatser','sidor');
const otherSites=tabs+' från '+one('övriga','andra')+' '+web;
const onlyDomain=one(site,'de från youtube','de på youtube');
const leaveDomain=match(one(
  speaker+one('behöver inte','vill inte ha')+' '+one('nåt','något','något annat')+' '+one('utöver','förutom','än')+' '+onlyDomain,
  speaker+one('nöjer mig','nöjer oss','klarar mig','klarar oss')+' med '+onlyDomain,
  tabs+' som '+one('går till','visar','hör till','är på')+' youtube '+one('ska','måste')+' '+one('undantas','vara kvar','vara öppna'),
  keep+' '+one('alla','de')+' som är '+one('från','på')+' youtube '+one('öppna','kvar'),
  'inga flikar '+except+' '+onlyDomain+' ska '+one('vara kvar','vara öppna','lämnas öppna'),
  'alla '+web+' '+except+' '+onlyDomain+' kan jag vara utan',
  speaker+'har ingen '+one('användning','nytta')+' för fler '+one('flikar',web)+' än '+onlyDomain));
const foundCurrent=one(speaker+one('har hittat','är i')+' rätt flik','är det rätt flik','det här är rätt flik')+opt(' nu');
const leaveCurrent=match(one(
  foundCurrent,
  desire+' '+one('klara mig','nöja mig')+' med '+here,
  speaker+one('klarar mig','nöjer mig')+' med '+here,
  one('det här','det där','det')+' var fliken jag '+one('letade efter','sökte','behövde'),
  one('låt(?:a)? bli','rör inte','behåll')+' '+here));
const keepAudio=match(one(one('låt(?:a)? bli','rör inte','behåll')+' '+here,only+' '+here+opt(' nu')+' '+audible));
const noOtherAudio=match(speaker+'vill inte att '+others+' '+one('låter','hörs','spelar ljud'));
const dropOthers=match(one('plocka bort','ta bort',close)+' '+others);
const leaveOpen=match(opt('att ')+only+' '+here+' '+one('är','förblir','ska vara')+' '+one('öppen','kvar')+opt(' sen| sedan'));
const dropSites=match(opt('kan jag ')+one('få bort','ta bort',close)+' '+otherSites);
const keepSites=match(keep+' '+onlyDomain+opt(' öppet| öppna| kvar')+opt(' bara'));
const noSurplus=match(speaker+'vill inte ha '+one('alla','alla flikar')+' '+one('uppe','öppna','kvar')+opt(' nu'));
const closeExceptHere=match(close+' '+one('allt',allTabs)+' '+except+' '+here);
const rowQuiet=match(one('låt det vara tyst','gör det tyst','få tyst')+' '+opt('överallt ')+'i '+row+' '+except+' '+opt('i ')+here);
const otherPages=match(close+' '+tabs+' som '+one('har','visar')+' annat än youtube'+opt(' uppe| öppet'));
const closeOtherSites=match(close+' '+tabs+' '+one('från','på')+' '+opt('alla ')+'andra '+web);
const siteFocus=match(speaker+one('har inte tid','har ingen tid')+' för annat än youtube');
const siteExceptPronoun=match(close+' '+allTabs+' '+except+' '+one('de där','dem','dem där'));
const negativeSiteSet=match('ingen flik som inte är youtube '+one('ska','får')+' '+one('finnas kvar','vara kvar','vara öppen'));
const closeAnaphora=match(close+' '+one('dem','dessa flikar','dem alla'));
const allFrame=one(allTabs+opt(' jag har uppe| jag har öppna'),'hela flikraden','hela flikfältet');
const skipTarget=one('skippa','hoppa över','undanta','behåll');
const spareHere=match(close+' '+allFrame+' men '+skipTarget+' '+here);
const passiveClose=match(allFrame+' kan stängas'+opt(' ned| ner')+' så länge du låter '+onlyDomain+' '+opt('stå |vara ')+'kvar');
const foundBookmark=match(one(foundCurrent,opt('jag ')+'gillar '+page+opt(' nu')));
const markReference=match(one(write+' '+one('den','det')+' '+asMark,'sätt en stjärna på '+one('den','det')));
const quieter=match(one('gör det','ordna det')+' '+opt('lite ')+one('lugnare','tystare')+opt(' åt mig| för mig'));
const muteByResult=match('låt inte '+others+' '+one('höras','spela ljud','låta'));
const muteAnaphora=match(one('sätt dem på tyst','sätt dem på ljudlöst','tysta dem','slå av ljudet där'));
// An explanation of means must describe the same operation and exception,
// followed by explicit confirmation. Ordinary conditionals remain refused.
const closeRestatement=match('får du bort '+others+' om du stänger '+allTabs+' '+except+' '+here+join+'gör det');
function pairedIntent(body:string):Intent|undefined{
  if(rowQuiet.test(body))return 'mute';
  if(otherPages.test(body)||passiveClose.test(body))return 'closeDomain';
  if(spareHere.test(body))return 'closeActive';
  // "ta och" is one verb marker, not a clause boundary.
  const clauses=body.split(/(?:[,.!] | så |(?<!ta) och | men |(?<=flik nu) (?=du kan ))/u);
  if(clauses.length!==2)return;
  const [left,right]=clauses;
  if(foundBookmark.test(left)&&markReference.test(right))return 'bookmark';
  if(negativeSiteSet.test(left)&&closeAnaphora.test(right))return 'closeDomain';
  if(siteFocus.test(left)&&siteExceptPronoun.test(right))return 'closeDomain';
  if(quieter.test(left)&&silenceRest.test(right)||muteByResult.test(left)&&muteAnaphora.test(right))return 'mute';
  if(dropSites.test(left)&&keepSites.test(right))return 'closeDomain';
  if(dropOthers.test(left)&&leaveOpen.test(right))return 'closeActive';
  if(noSurplus.test(left)&&closeExceptHere.test(right))return 'closeActive';
  if(noOtherAudio.test(left)&&silenceRest.test(right))return 'mute';
  for(const [scope,action] of [[left,right],[right,left]]){
    if(closeOtherSites.test(action)&&leaveDomain.test(scope))return 'closeDomain';
    if(closeRest.test(action)){
      if(leaveDomain.test(scope))return 'closeDomain';
      if(leaveCurrent.test(scope))return 'closeActive';
    }
    if(keepAudio.test(scope)&&silenceRest.test(action))return 'mute';
  }
}

export function swedishGoals(text:string):Intent|undefined{
  if(text.length>240||/[^ a-zåäöé,.\x00!-]/u.test(text))return;
  if(closeRestatement.test(text))return 'closeActive';
  const body=core(text.replace(/youtube\.com/gu,'youtube'));
  if(body.includes('\0'))return group.test(body)?'group':undefined;
  if(settings.test(body))return 'settings';
  if(help.test(body))return 'help';
  if(bookmark.test(body.replace(/ innan jag (?:råkar )?(?:klicka bort|tappar bort|glömmer|stänger) (?:den|sidan)$/u,'').replace(/ i (?:webbläsaren|sapifortis)$/u,'')))return 'bookmark';
  const paired=pairedIntent(body);
  if(paired&&(body.includes('flik')||paired==='bookmark'))return paired;
  if(!body.includes('flik'))return;
  if(body.includes('youtube'))return domainClose.test(body)||siteResult.test(body)||retainedSite.test(body)?'closeDomain':undefined;
  if(activeClose.test(body)||otherClose.test(body)||activeResult.test(body)||retainedHere.test(body))return 'closeActive';
  if(silent.test(body))return 'mute';
}
