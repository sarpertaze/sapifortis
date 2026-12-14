type Intent = 'settings'|'help'|'bookmark'|'group'|'closeActive'|'closeDomain'|'mute';

// Swedish verification is independent of translation. Each branch consumes
// the complete utterance, including any adjunct or reference to a prior noun.
function whole(...forms:string[]) {
  return new RegExp('^(?:'+forms.join('|')+')$','u');
}
const join='(?:[.!?] |, (?:så )?| (?:och|men|så) )';
const windowHere='(?: här)? i (?:det här|detta|det aktuella|samma) (?:webbläsar)?fönst(?:er|ret)';
const local='(?:'+windowHere+'| här i fönstret| här| på skärmen| åt mig| för mig)?';
const browser='(?:själva webbläsaren|webbläsaren|den här webbläsaren|min webbläsare|sapifortis)';
const owner='(?:(?:webbläsarens|min webbläsares|sapifortis|webbläsarens egen|webbläsarens egna) )?';
const product='(?: (?:här )?(?:i|för|hos) '+browser+')?';
const carrier='(?:(?:sidan|menyn|avsnittet|panelen|fönstret) (?:för |med |som heter )?)?';
const settings=carrier+owner+'(?:mina |själva )?(?:(?:webbläsar)?inställningar(?:na)?|inställnings(?:sidan?|menyn?|panel(?:en)?|fönstret)|(?:sidan|panelen|menyn) (?:med |för )?(?:webbläsar)?inställningar(?:na)?)'+product;
const help=carrier+owner+'(?:(?:den |det )?(?:inbyggda |egna )?hjälp(?:en|center|centret|centrum|centralen|sidan?|sidorna|sidor|menyn?|avsnitt(?:et)?|fönstret|guiden|panelen)?|menyn hjälp|startsidan för hjälp|sidan med hjälp|(?:användar)?handbok(?:en)?|(?:användar)?guiden(?: under hjälp| som följer med '+browser+')|dokumentation(?:en)? under hjälp|hjälpen som finns i själva webbläsaren)'+product;
const open='(?:öppna(?: upp)?|visa(?: mig)?|(?:gå|hoppa|navigera|jag vill|jag behöver) (?:direkt )?(?:till|in på|in i|in under)|(?:ta|för|led|styr) mig (?:direkt )?(?:till|in i)|(?:ta|plocka|klicka|få|dra) (?:fram|upp)|fäll ut|hjälp mig (?:att )?komma (?:in i|till))';
const inspect='(?:(?:titta|kika|ta en titt) (?:på|i|igenom)|se(?: vad som finns under)?|läsa(?: i)?|gå igenom|komma (?:åt|till|in i))';
const wish='(?:jag (?:vill|behöver|skulle vilja)|låt mig|får jag|kan jag få)';
const result='(?:(?:jag (?:vill|behöver|skulle vilja)|kan jag få) ha (?:upp|fram)|(?:kan|får) jag få (?:upp|fram))';
const purpose=' (?:så (?:att )?jag kan|för att (?:jag ska kunna )?) ';
const check='(?:kolla|kontrollera|se över|ändra|justera) (?:en (?:sak|grej|inställning)|några (?:val|inställningar))';
const read='(?:leta efter ett svar|slå upp (?:något|en sak)|läsa (?:på|instruktionerna)|hitta (?:ett svar|en guide)|kolla en sak)';
const panel=(target:string,goal:string)=>whole(
  '(?:'+open+'|'+wish+' '+inspect+'|'+result+') '+target+local+'(?:'+purpose+goal+')?',
  '(?:jag vill ha|jag behöver ha|kan jag få) '+target+' (?:öppen|öppet|öppna|uppe|på skärmen)'+local,
  '(?:jag vill ha|jag behöver ha|kan jag få) '+target+' framför mig',
  '(?:jag (?:vill|behöver|ska)|dags att) (?:se över|'+inspect+'|kolla en sak i) '+target+local+join+'(?:kan du )?(?:(?:ta fram|visa|öppna) (?:den|dem|det)|ta mig dit)'+local,
  'visa mig var jag har '+target+' genom att öppna (?:den|det|dem)',
  'jag (?:hittar inte|kommer inte åt) '+target+'(?: i menyn)?'+join+'(?:kan du )?öppna (?:den|dem|det)'+local);
const settingsPanel=panel(settings,check);
const helpPanel=panel(help,read);
const settingsNavigation=whole(
  open+' (?:panelen|sidan|menyn|den sida|den panel) där (?:man ställer|jag kan ställa) in '+browser,
  '(?:får|kan) jag (?:få )?(?:upp|fram) '+settings+' med din hjälp',
  wish+' se vilka inställningar jag har i '+browser,
  '(?:jag (?:ska|behöver|vill) '+check+'|får jag se hur '+browser+' är inställd)'+join+open+' '+settings+local,
  'in i inställningarna med mig',
  '(?:jag vill komma till|öppna|visa(?: mig)?) (?:sidan|menyn) där (?:man|jag kan) (?:ställer in|ställa in|ändra webbläsarens inställningar)(?: '+browser+')?',
  'visa mig var jag kan ställa in '+browser+' genom att öppna '+settings);
const helpNavigation=whole(
  '(?:jag (?:behöver (?:instruktioner|läsa på(?: lite)?)|är ny här|har en fråga))'+join+'(?:kan du )?'+open+' '+help+local,
  open+' '+help+join+'jag (?:ska|vill|behöver) '+read);

const active='(?:den här(?: fliken)?|denna flik|(?:den |min )?(?:aktiva|valda|aktuella|nuvarande|markerade) (?:flik|fliken)|(?:den|min) (?:aktiva|valda|aktuella|nuvarande|markerade)|(?:den|fliken) (?:som (?:är (?:aktiv|vald)|visas nu)|jag (?:är (?:på|inne på)|använder|läser i|tittar på|har (?:öppen )?framför mig)))';
const tab='(?:den här fliken|denna flik|(?:den (?:aktiva|aktuella|valda|nuvarande) fliken|min (?:aktiva|nuvarande|aktuella) flik|fliken jag (?:står på|är på|är inne på|använder)))';
const subject='(?:sidan|webbsidan|sajten|webbplatsen|artikeln|adressen|fliken)';
const relation='(?:som (?:visas(?: nu)?|är öppen(?: här)?)|(?:som )?jag (?:läser|är på|är inne på|står på|har (?:öppen|uppe|framme)|tittar på|besöker)(?: just nu| nu)?|i '+tab+')';
const current='(?:just )?(?:(?:den här|den (?:aktuella|nuvarande|öppna|aktiva)) '+subject+'|denna (?:sida|flik|webbsida)|'+subject+' '+relation+'|det (?:jag (?:läser|har (?:framför mig|öppet på skärmen))|som visas i '+tab+')|adressen till sidan jag är på|(?:sidan|webbsidan|artikeln|fliken|adressen) (?:här|framför mig)|den här sidans (?:länk|adress|url)|det jag har (?:uppe|öppet) (?:här|i '+tab+')|den (?:flik|sida) '+relation+'|sidan|fliken)';
const list='(?:(?:mina |webbläsarens )?(?:bokmärken|favoriter)|(?:bokmärkena|favoriterna|bokmärkeslistan|favoritlistan)|min lista (?:över|med) (?:bokmärken|favoriter))';
const destination='(?:i|bland|till|på) '+list;
const mark='(?:(?:ett )?bokmärke|(?:en )?favorit)';
const revisit='(?:hitta hit igen|hitta tillbaka|komma tillbaka hit(?: i morgon)?|läsa klart (?:den|det) senare)';
const later=new RegExp(' (?:för (?:senare|framtida bruk|nästa gång)|så (?:att )?jag (?:kan '+revisit+'|hittar (?:hit igen|tillbaka)|kan läsa (?:den|det) senare))$','u');
const bookmark=whole(
  'bokmärk '+current+local,
  '(?:lägg(?: till| in)?|spara|ta med|stoppa in) '+current+' '+destination,
  '(?:spara|markera|lägg till|lägg in) '+current+' som '+mark,
  'gör '+current+' till '+mark,
  '(?:gör|skapa|spara|sätt|lägg till|lägg in|kan jag få|jag vill ha) '+mark+' (?:här )?(?:för|av|till|på) '+current,
  '(?:kan jag få|jag vill ha) '+current+' (?:sparad|tillagd|markerad) (?:som '+mark+'|'+destination+')',
  'jag vill ha '+current+' (?:'+destination+'|som '+mark+')',
  '(?:den här sidan|den här fliken) vill jag (?:ha som '+mark+'|bokmärka|spara som '+mark+'|lägga till '+destination+')',
  'jag (?:vill|behöver) '+revisit+join+'(?:lägg sidan '+destination+'|skapa ett bokmärke för '+current+'|bokmärk '+current+')',
  'den här (?:artikeln|sidan) (?:vill jag läsa klart senare|är användbar)'+join+'(?:bokmärk den|lägg den '+destination+')');

function verifyBookmark(request:string){
  const goal=/^jag (?:vill|behöver|ska|tänker) (?:läsa (?:mer|klart|vidare)|hitta hit igen|komma tillbaka hit)(?: senare| sen| i morgon)?(?:[.!] |,? så )/u;
  return bookmark.test(request.replace(goal,'').replace(later,'').replace(/ (?:åt|för) mig$/u,''));
}

// NUL is an opaque literal already isolated by the caller. A matching
// relation, plural tab object and explicit grouping operation are required.
const literal='(?:texten |ordet |sökordet |frasen )?\x00';
const matches='(?:(?:som (?:matchar|innehåller|har)|med) '+literal+'(?: i sig)?|där (?:det står '+literal+'|'+literal+' (?:finns med|finns|förekommer|står med)))';
const tabs='(?:(?:alla |samtliga |de |alla de )?(?:mina )?(?:öppna )?(?:flikar|flikarna|öppna sidorna))';
const matching=tabs+' '+matches;
const group='(?:(?:en|samma|en enda|en ny|en egen|en gemensam|en och samma) (?:flik)?grupp)';
const grouping=whole(
  'gruppera (?:ihop )?'+matching+'(?: tillsammans)?',
  '(?:gruppera|samla(?: ihop)?|lägg(?: ihop)?|sätt|placera|bunta ihop|för ihop) '+matching+'(?: tillsammans)? (?:i|till) '+group,
  '(?:gör|skapa|bilda|jag behöver) '+group+' (?:av|för|med) '+matching,
  'skapa '+group+' med alla träffar på '+literal+' bland mina flikar',
  'ta '+matching+' och gruppera dem',
  '(?:jag vill ha|kan jag få) '+matching+'(?: samlade)? i '+group,
  matching+' (?:vill jag ha i|ska ingå i) '+group,
  'låt '+matching+' hamna i '+group);

const tabLocation='(?:i|bland) (?:mina |alla )?(?:öppna )?(?:flikar|flikarna)';
const hits='(?:alla |samtliga )?träffar(?:na)? (?:på|för|med) '+literal;
const aggregate='(?:gruppera|samla(?: ihop)?|sätt ihop|bunta ihop|lägg(?: ihop)?|för ihop)';
const searchGoal=whole(
  aggregate+' '+hits+'(?: '+tabLocation+'| i '+group+'| till '+group+')?',
  '(?:gör|skapa|bilda) '+group+' (?:av|med|för) (?:'+hits+'|allt som matchar '+literal+' '+tabLocation+'|flikarna du hittar när du söker på '+literal+')',
  matching+' ska (?:ligga|ingå|samlas) i '+group);
const search=whole(
  '(?:'+tabLocation+',? )?(?:sök|leta|hitta|leta upp)(?: '+tabLocation+')? (?:på |efter )?'+literal+'(?: '+tabLocation+')?',
  '(?:hitta|leta upp|ta fram) '+matching,
  'använd '+literal+' som sökord');
const bindHits=whole('gruppera (?:alla )?(?:träffarna|dem som matchar|flikarna som matchar|de matchande flikarna)',
  '(?:lägg|sätt|samla) (?:dem|träffarna|flikarna som matchar) i '+group);
function groupIntent(request:string){
  const text=request.replace(/ i (?:det här |detta )?fönst(?:ret|er) (?=som |med |där )/u,' ');
  if(grouping.test(text)||searchGoal.test(text))return true;
  const pair=text.split(/ och /u);
  return pair.length===2&&search.test(pair[0])&&bindHits.test(pair[1])&&text.includes('flik');
}
// Normalize tab references by role, not by word presence. A kept subject
// is different from an affected set. Never infer an exception from a URL
// elsewhere in the request, or use "resten" without a bound antecedent.
type Scope='closeActive'|'closeDomain';
const every='(?:alla |samtliga |de |alla de |samtliga de )?(?:mina )?(?:öppna )?';
const tabSet=every+'(?:flikar(?:na)?|sidor(?:na)?)';
const all=whole('(?:alla|samtliga)(?: mina)?(?: öppna)? (?:flikar|flikarna|sidor|sidorna)',
  '(?:varenda|varje) flik','(?:alla|allt|rubbet|överallt|resten av flikarna)(?: i (?:flikväg|flikfältet))?','flikarna');
const remaining=whole('(?:allt annat|resten|alla andra|de andra|alla de andra|alla övriga|de övriga|övriga|resterande)(?: av flikarna)?');
const otherSet=whole(every+'(?:andra|övriga|resterande) (?:öppna )?flikar(?:na)?',
  every+'bakgrundsflikar(?:na)?',
  tabSet+' (?:(?:som (?:är|ligger|finns) )?(?:i bakgrunden|bakom (?:den här|den aktiva)(?: fliken)?)|som inte är aktiva|jag inte är inne på|jag har i bakgrunden|jag har bakom den här)');
const domain='youtube(?:\\.com)?';
const domainSet=whole(domain,'youtubes(?: flikar)?',every+'youtube-?flikar(?:na)?',
  '(?:'+tabSet+'|de|dem|varje flik|allt|de flikar jag har uppe) (?:(?:som (?:visar |(?:är |ligger |är inne |är öppna )?(?:från |på ))|jag har (?:uppe |öppna )?på |(?:med|från|på) )'+domain+')');
const nonDomain=whole('(?:'+tabSet+'|varenda flik|varje flik) (?:som (?:inte (?:hör till |visar |är (?:öppna )?(?:på |från ))|visar något annat än )'+domain+'|(?:som är öppna )?(?:från|på) andra (?:sajter|webbplatser) än '+domain+'|som inte är (?:en youtube-flik|youtube-flikar)|utanför youtube)');
const here=whole(active,tab,'den här sidan','denna sida',
  '(?:den|(?:den )?(?:flik|sida)(?:en|n)?) (?:som (?:är aktiv|är vald|visas|är markerad)|jag (?:är (?:på|inne på|i)|läser|använder|tittar på|lyssnar på|har (?:framför mig|öppen framför mig|uppe)|står på|läser i))(?: nu| just nu| här| för tillfället)?');
function protectedSet(text:string):Scope|undefined {
  if(domainSet.test(text))return 'closeDomain';
  if(here.test(text))return 'closeActive';
}
const except=/,? (?:utom|förutom|undantaget|utöver|frånsett|bortsett från|med undantag (?:för|av)) /u;
function affectedSet(text:string,muting:boolean):Scope|undefined {
  if(otherSet.test(text.replace(/(?:, allihop| än den här)$/u,'')))return 'closeActive';
  if(!muting && nonDomain.test(text))return 'closeDomain';
  const parts=text.split(except);
  if(parts.length!==2 || (!all.test(parts[0]) && !/^(?:de öppna flikarna|flikarna(?: här)?, alla)$/u.test(parts[0])))return;
  const target=protectedSet(muting?parts[1].replace(/^(?:i|på|från) /u,''):parts[1]);
  if(target==='closeDomain' && muting)return;
  if(!parts[0].includes('flik') && !parts[1].includes('flik') && target==='closeActive')return;
  return target;
}
const closing=/^stäng(?:a)? (?!av )/u;
const audio=/^(?:tysta |(?:stäng(?:a)? av|slå av|knäpp av|ta bort) (?:ljudet|allt ljud|ljud) (?:(?:i|på|för|från) |(?=överallt)))/u;
const requestedResult=/^(?:(?:kan jag|jag vill|jag behöver|jag skulle vilja) (?:få |ha )?|få |ha )?(.+?) (?:ska (?:vara |bli )?)?(stängda|stängas|tysta|tystade|tystas|ljudlösa|på ljudlöst)$/u;
function operation(text:string){
  if(audio.test(text))return {muting:true,object:text.replace(audio,'')};
  if(closing.test(text))return {muting:false,object:text.replace(closing,'')};
  const state=requestedResult.exec(text.replace(/^(?:ställ|sätt|gör) /u,'jag vill ha '));
  if(state && (/^(?:kan jag |jag |ställ |sätt |gör |få |ha )/u.test(text)||text.includes(' ska ')))
    return {muting:!state[2].startsWith('stäng'),object:state[1]};
}
const keepPrefix=/^(?:(?:behåll|behålla|låt|låta|håll|lämna(?: kvar)?|undanta|se till att|att bara)|(?:jag (?:vill|behöver)(?: bara)?(?: ha)?(?: kvar)?|jag är klar med allt utom|det är bara|de enda flikarna jag vill ha kvar är|bara)) (?:bara |just |endast )?/u;
const keepSuffix=/ (?:vill jag ha kvar|ska vara kvar|räcker för mig|jag behöver|(?:ska vara|stå|vara|är) (?:öppna?|öppen|öppet|kvar)|vara|öppen|öppna|öppet|kvar)$/u;
function preserved(text:string,muting:boolean):Scope|undefined {
  if(muting){
    if(/^(?:ljudet ska vara kvar|låt ljudet vara på|behåll ljudet)(?: här)?$/u.test(text))return 'closeActive';
    const listen=/^(?:låt ljudet i |låt (?:bara )?|jag (?:vill|behöver) (?:bara |kunna )?höra |bara |så att jag bara hör |inte på )(.+?)(?: (?:höras|spela vidare|ha ljud|vara|vara som det är|ska höras))?$/u.exec(text);
    if(listen && here.test(listen[1]))return 'closeActive';
    if(here.test(text.replace(/ vill jag höra$/u,'')) && text.endsWith(' vill jag höra'))return 'closeActive';
    return;
  }
  if(!keepPrefix.test(text)&&!keepSuffix.test(text))return;
  return protectedSet(text.replace(keepPrefix,'').replace(keepSuffix,''));
}
const divider=/(?:[.!] |, (?:så |men |och )?| (?:och|men|så) )/u;
function verifyTabs(request:string):Intent|undefined {
  const localRequest=request.replace(/ (?:här )?i (?:det här |detta |det aktuella )?(?:webbläsar)?fönst(?:er|ret)(?= |$)/u,'')
    .replace(/(?<!den) här (?=(?:men|och|förutom|utom|bortsett från) )/u,' ');
  const text=audio.test(localRequest)?localRequest.replace(/,? så (?:att )?jag (?:kan lyssna här|bara hör den här(?: fliken)?)$/u,''):localRequest;
  const result=/^(?:gör|se till) så att bara (.+?) (?:är|blir) (?:öppen|kvar) genom att stänga resten$/u.exec(text);
  if(result)return protectedSet(result[1]);
  const op=operation(text);
  if(op){
    const scope=affectedSet(op.object,op.muting);
    if(scope)return op.muting?'mute':scope;
  }
  const parts=text.replace(/\blugn och ro\b/u,'arbetsro').split(divider);
  if(parts.length!==2)return;
  for(const [command,context] of [parts,[parts[1],parts[0]]]){
    const action=operation(command.replace(/^stäng av det (?=i |på )/u,context.includes('ljudet')?'stäng av ljudet ':'stäng av det '));
    if(!action)continue;
    const {object,muting}=action;
    if(object==='dem'){
      const before=context.replace(muting?/^jag (?:störs av ljudet från|vill slippa ljud från) /u:/^jag är klar med /u,'');
      if(before!==context&&otherSet.test(before))return muting?'mute':'closeActive';
      continue;
    }
    const kept=preserved(context,muting);
    if(!kept){
      if(muting&&context==='jag behöver arbetsro'&&otherSet.test(object))return 'mute';
      continue;
    }
    // A YouTube exception cannot coexist with an explicit background
    // restriction. A complete set needs an explicit contrast ("men").
    if(kept==='closeDomain'&&/(?:bakgrund|bakom|inte är aktiva|inte är inne)/u.test(object))continue;
    if(remaining.test(object)||otherSet.test(object)||
      (kept==='closeDomain' && /^(?:flikarna|sidorna) från andra (?:webbplatser|sajter)$/u.test(object))||
      (all.test(object)&&text.includes(' men ')&&/^(?:låt|lämna) /u.test(context)))return muting?'mute':kept;
  }
}

// Normalize courtesy and inflection only at a request boundary. Time,
// negation, reported speech and alternate windows are never discarded.
const infinitives:Record<string,string>={
  stänga:'stäng',behålla:'behåll',låta:'låt',göra:'gör',lägga:'lägg',
  föra:'för',sätta:'sätt',bokmärka:'bokmärk',hålla:'håll',knäppa:'knäpp',
  stänger:'stäng',slår:'slå',öppnar:'öppna',visar:'visa',bokmärker:'bokmärk',
  sparar:'spara',grupperar:'gruppera',tystar:'tysta',lägger:'lägg',tar:'ta',
};
const lead=/^(?:kan (?:du|vi)|skulle (?:du|vi) kunna|skulle du vilja|vill du|kunde du|jag vill att du|jag (?:vill|skulle vilja|skulle behöva)|ta och|var snäll och) (?:snälla |vara snäll och |ta och )?/u;
function frame(text:string){
  const plain=text.replace(/^nu ska jag /u,'jag ska ').replace(/^(?:du kan väl|du får gärna|låt oss|går det att|skulle jag kunna|nu går vi|går vi) /u,'').replace(/^(?:här i fönstret|i det här fönstret|i detta fönster|nu) vill jag /u,'jag vill ')
    .replace(/^(?:snälla|nu|här i fönstret|i det här fönstret|i detta fönster),? /u,'')
    .replace(/,? (?:tack|är du snäll|snälla)$/u,'').replace(/ (?:nu direkt|(?<!just )nu|direkt)$/u,'')
    .replace(/ (?:åt|för) mig$/u,'')
    .replace(/^([a-zåäö]+) gärna /u,'$1 ');
  const rest=plain.replace(lead,'');
  if(rest===plain || /^(?:in på |in i |bara |ha |se |läsa |titta |kika |komma |hitta |återvända |slippa |ta en titt )/u.test(rest))return plain;
  return rest.replace(/^[a-zåäö]+/u,verb=>Object.hasOwn(infinitives,verb)?infinitives[verb]:verb)
    .replace(/^([a-zåäö]+) gärna /u,'$1 ');
}
const localTail=new RegExp('(?:'+windowHere+'| här i fönstret|(?<!den|lyssna|ljudet|på|kvar) här| åt mig)$','u');
// Subject inversion can separate a finite verb from its particle. Bind
// sound first to prevent a close interpretation of "stänger vi av ljudet".
export function swedishParticles(text:string){
  // The optional subject can separate the verb from its particle.
  text=text.replace(/^stäng du av (?=(?:allt |det )?(?:ljud|audio))/u,'stäng av ');
  return text
    .replace(/(^| )(stäng(?:a|er)?|slå(?:r)?) (?:gärna|väl|nu|helst|bara|genast|snälla|direkt) av (?=(?:allt |alla )?ljud|(?:det|allt) som (?:hörs|låter|spelas))/u,'$1$2 av ')
    .replace(/(^| )(?:slår|stänger) (?:du|vi) (?:gärna |nu |väl )?av (?=(?:allt |alla )?ljud|(?:det|allt) som (?:hörs|låter|spelas))/u,'$1stäng av ')
    .replace(/(^| )(?:plocka|plockar (?:du|vi)|får (?:du|vi)) bort (?=(?:allt |alla )?ljud)/u,'$1ta bort ')
    .replace(/(^| )muta(?:r (?:du|vi))? (?=.*flik)/u,'$1tysta ');
}
// Preserve the requested operation, while binding a speaker's stated
// purpose to its own predicate. Do not strip arbitrary subordinate clauses:
// they may supply a second action, a condition, or a different target.
// Resolve bounded speaker context and anaphora before matching the action.
// The lead must be a complete observation, not an arbitrary prefix followed
// by a usable command. Keep any unmatched words for the normal veto pass.
const speakerContexts: readonly [RegExp,RegExp][]=[
  [/(?:bokmärk|favorit|stjärn)/u,whole(
    '(?:jag|vi) (?:ska|tänker|vill) (?:tipsa|berätta för) (?:en |min |mina )?(?:kompis|vän|kollega|vänner|kompisar|kollegor)(?: om det här)?(?: i kväll| senare| i morgon| sen)?',
    '(?:det vore (?:bra|fint) att|jag vill|jag behöver|jag ska) (?:hitta hit|komma tillbaka hit|kunna hitta hit|hitta tillbaka hit)(?: igen)?(?: efter (?:helgen|semestern)| i morgon| senare| om en vecka)?',
    '(?:väldigt |så |riktigt )?(?:användbart|bra|praktiskt) (?:det här|detta)',
    '(?:det här|detta) var en (?:bra|fin|nyttig) (?:översikt|sida|guide)',
    '(?:just )?(?:det här|den här) (?:receptet|artikeln|sidan|guiden) vill jag ha kvar',
    '(?:jag )?hinner inte (?:plöja|läsa|gå igenom) (?:allt|hela sidan|detta) nu',
    'jag (?:kommer inte ihåg|kan inte minnas) (?:så )?(?:långa|krångliga) adresser'
  )],
  [/(?:hjälp|inställning)/u,whole(
    '(?:nu )?(?:blir|är) (?:jag|vi) inte (?:riktigt )?klok(?:a)? på (?:det här|detta)',
    '(?:jag|vi) (?:fastnade|körde fast)(?: vid (?:första|nästa|sista) steget)?',
    '(?:typiskt, )?(?:nu )?minns jag inte hur man gör',
    '(?:jag|vi) behöver (?:hjälp|instruktioner) för att komma vidare',
    '(?:det blir till att|jag behöver|vi behöver) läsa (?:instruktionerna|manualen|guiden)',
    '(?:ska|vill) bara (?:kolla|se) om det (?:nämns|står) där'
  )],
  [/(?:ljud|tyst|mute|muta)/u,whole(
    'jag (?:har svårt att höra|kommer inte (?:att )?höra ett ord) här(?: annars)?',
    'det (?:verkar spelas|spelas|spelar) (?:musik|ljud) i bakgrunden',
    'det (?:går igång|spelas) något på (?:fler|flera) ställen',
    'jag är (?:mitt )?i ett (?:samtal|möte) i den här fliken'
  )],
  [/(?:stäng|kryssa|avsluta)/u,whole(
    'jag orkar inte (?:gå igenom|titta på) alla flikar',
    'jag är i (?:rätt|den aktiva) flik(?:en)?(?: nu)?'
  )]
];
function contextualRequest(text:string){
  const boundary=/[,!.] | (?:så|och) /gu;
  let request=text;
  for(const match of text.matchAll(boundary)){
    const lead=text.slice(0,match.index);
    if(lead.length>96)break;
    const body=text.slice(match.index+match[0].length);
    if(speakerContexts.some(([target,context])=>target.test(body)&&context.test(lead))){
      request=body;
      break;
    }
  }
  return request.replace(/^(?:sådär ja, |när jag ändå har dig här |nu kan du |var snäll och |vi gör så att du )/u,'')
    .replace(/^(?:jag )?(?:vill|skulle) gärna ha en favorit som (?:leder|går) hit$/u,'bokmärk den här sidan')
    .replace(/^(?:skriv in|lägg till|spara) adressen till (?:den här|den aktiva) sidan (?=(?:i|bland) (?:mina )?bokmärken)/u,'lägg den här sidan ')
    .replace(/^(?:fixa|gör|skapa) en (?:favorit|bokmärke) av sidan som är (?:öppen|aktiv)$/u,'bokmärk den här sidan')
    .replace(/^(?:nu kan du )?(?:stjärnmärka?|sätt en stjärna på) (?:den )?sidan? jag (?:är inne på|har framför mig|tittar på)$/u,'bokmärk den här sidan')
    .replace(/^(?:den här|den aktiva) sidan (?:passar|hör hemma) (?:perfekt )?i mina (favoriter|bokmärken)[,.] (?:lägg|spara) den där(?: tack)?$/u,'lägg den här sidan i mina $1')
    .replace(/^(?:du får gärna |kan du )?(?:styra|leda|ta|föra) mig till (?:den )?hjälp som finns inbyggd här$/u,'öppna webbläsarens hjälp')
    .replace(/^(?:vore (?:fint|toppen|bra) om jag kunde )?(?:få fram|ta fram) (hjälp\p{L}*|inställning\p{L}*) för sapifortis(?: nu)?$/u,'visa $1 i sapifortis')
    .replace(/^(?:jag vill ha upp|visa mig menyn) (?:sapifortis )?hjälp(?:sida|meny|en)?(?: i webbläsaren)?$/u,'öppna hjälpen')
    .replace(/^(?:nu )?hittar jag inte (?:ens )?(inställningsmenyn|hjälpmenyn|hjälpen|inställningarna)[,.] (?:plocka fram|öppna|visa) (?:den|dem)(?: åt mig)?$/u,'öppna $1')
    .replace(/^jag (?:satt (?:precis )?och )?letade efter webbläsarens (inställningar|hjälp), (?:öppnar|visar) du (?:dem|den)(?: åt mig)?$/u,'öppna webbläsarens $1')
    .replace(/^(?:leta upp|hitta) det som heter (hjälp|inställningar) i (?:programmet|webbläsaren) och (?:öppna|visa) det$/u,'öppna $1 i webbläsaren')
    .replace(/^(?:kan vi |kan du )?(?:hoppa|gå) (?:rakt |direkt )?till (inställningarna|hjälpen) i läsaren(?: utan att jag behöver leta)?$/u,'gå till $1 i webbläsaren')
    .replace(/ i (?:den här )?läsaren$/u,' i webbläsaren')
    .replace(/^öppna den inbyggda (hjälp\p{L}*)$/u,'öppna $1');
}

// A coordinated operation must apply to the complement of the protected
// set. Never infer the retained site from an unrelated mention of YouTube.
function tabComplement(s:string){
  const wholeSet='(?:(?:alla|samtliga|varenda) )?(?:mina |de )?(?:öppna )?flikar(?:na)?';
  const other='(?:resten|alla andra|de andra|övriga|de övriga|(?:alla |samtliga )?(?:de )?(?:andra|övriga) flikar(?:na)?)';
  const site='(?:(?:alla |samtliga )?youtube[ -]?flikar(?:na)?|youtube i alla sina flikar)';
  const selected='(?:fliken jag är på|den här fliken|den aktiva fliken)';
  const preserve='(?:jag vill ha kvar|behåll(?:er)?|vad jag behöver ha kvar är|nu vill jag börja om med bara)';
  const close='(?:stäng(?:a|er)?|avsluta|kryssa(?:r)? (?:igen|bort))';
  const complementary=whole(close+' '+other+'(?: åt mig| tack| nu)?',other+' kan du '+close);
  const parts=s.split(/, | och | men /u);
  if(parts.length===2&&complementary.test(parts[1])){
    if(whole(preserve+' '+selected+'(?: som enda öppna flik)?').test(parts[0]))return 'stäng alla andra flikar';
    if(whole(preserve+' '+site).test(parts[0]))return 'stäng alla flikar utom youtube';
  }
  if(parts.length===2&&whole(close+' '+wholeSet).test(parts[0])&&
    whole('(?:se till att du )?lämna(?:r)? (?:just |bara )?den här(?: fliken)? öppen').test(parts[1]))return 'stäng de andra flikarna';
  return s.replace(/(?:hela raden med (?:öppna )?flikar|(?:precis )?allt i (?:flikfältet|flikraden)) (?=(?:för)?utom )/u,'alla flikar ')
    .replace(/(?:de som hör hemma på|de som finns på|de som tillhör) youtube$/u,'youtube')
    .replace(/^(?:stäng|avsluta) (?:helt enkelt )?varenda en (?:för)?utom de med youtube$/u,'stäng alla flikar utom youtube')
    .replace(/^stäng alla flikar (?:för)?utom (?:det|den) jag har framme$/u,'stäng de andra flikarna')
    .replace(/^(?:nu )?behövs inga andra flikar, (?:ta och )?(?:stäng|avsluta) dem(?: åt mig)?$/u,'stäng de andra flikarna')
    .replace(/^(?:vill att du |kan du )?stäng(?:er)? varenda annan (?:flik )?som är öppen$/u,'stäng de andra flikarna')
    .replace(/^(?:jag vill ha |behåll )(?:alla |samtliga )?youtube[ -]?flikar kvar efter (?:stängningen av|att du stängt) resten, stänger du de andra$/u,'stäng alla flikar utom youtube')
    .replace(/^(?:muta|tysta) (?:alla|samtliga) andra$/u,'tysta alla andra flikar')
    .replace(/^(?:sätt|ställ) (?:alla )?(?:övriga|andra) (?:öppna )?flikar på mute$/u,'tysta alla andra flikar')
    .replace(/^(?:sätt|ställ) varenda annan flik än den här på (?:ljudlöst|tyst)$/u,'tysta de andra flikarna')
    .replace(/^ta ljudet från (?:de andra|övriga) flikarna och (?:slå|stäng) av det(?: helt)?(?: är du snäll)?$/u,'tysta de andra flikarna');
}

// Keep the topic and its continuation together. A negative observation
// about finding a panel needs an explicit, positive request to open it.
// Neither a loose pronoun nor an arbitrary subordinate clause is discarded.
const navigationTargets=[
  [whole(settings),'öppna inställningarna'],
  [whole(help,'(?:instruktionerna i form av )?(?:(?:webbläsarens|sapifortis) (?:egen )?(?:manual|guide)|(?:guiden|manualen) (?:i|för|till) '+browser+')'),'öppna hjälpen'],
] as const;
const revisitTime='(?:(?:lite )?(?:senare|sen)|i morgon|nästa vecka|på (?:mån|tis|ons|tors|fre|lör|sön)dag)';
const openPage=whole(current,'(?:den (?:öppna|aktuella) )?'+subject+' '+relation,'(?:webb)?adressen i '+tab,
  '(?:nuvarande|aktuell) (?:webb)?sida','den (?:webb)?sida '+relation);
const recallPage=whole('jag vill slippa (?:leta|söka)(?: efter (?:sidan|den här sidan))? igen',
  '(?:det här|sidan|artikeln) behöver jag (?:när jag kommer hem|'+revisitTime+')');
const readingPurpose=new RegExp(' så (?:att )?jag kan (?:fortsätta med|läsa|läsa klart|hitta) (?:den|det) '+revisitTime+'$','u');
const inspectSettings=whole('jag (?:ska|vill|behöver|tänkte) (?:se|kolla|kontrollera) om jag (?:har )?(?:missat|glömt) (?:något|nåt) i '+settings);
const helpReason=whole('jag har glömt hur jag (?:gjorde|gör|gör det här)','jag (?:hänger inte med|förstår inte)(?: längre)?',
  'medan jag har (?:det|det här) i (?:huvudet|minnet)');
const remember=whole('(?:favoritmarkera|bokmärk) (?:den|den jag har framför mig)','(?:lägg (?:till )?|spara )den '+destination);
const returnGoal=whole('(?:jag (?:vill|ska|tänkte|behöver) (?:återkomma till |komma tillbaka till |läsa |ha )?|hit ska jag igen )(?:'+current+' )?'+revisitTime);
const groupObject=whole(tabs+' (?:med (?:sök)?träffen \x00|som (?:du |man )?hittar (?:om|när) (?:du|man) söker (?:på|efter) \x00(?: '+tabLocation+')?)');
const groupHead=new RegExp('^(?:(?:gör|skapa|bilda|ordna) )?'+group+'(?: åt mig| för mig)? (?:av|för|med) (.+)$','u');
const star=whole('(?:sätt en stjärna på|märk) '+current+'(?: med en stjärna)? så (?:att )?(?:den|det) (?:hamnar '+destination+'|blir '+mark+')');
function navigationRoles(text:string){
  if(!/(?:inställ|hjälp|guide|manual|bokmärk|favorit|grupp|webbläsaren)/u.test(text))return;
  const clean=frame(text);
  if(text.includes('\x00')){
    const object=groupHead.exec(clean)?.[1];
    if(object&&groupObject.test(object))return 'gruppera alla flikar med \x00';
    return;
  }
  const clauses=text.split(/[,.!] /u);
  if(clauses.length>2)return;
  const context=clauses.length===2?clauses[0]:'';
  const command=frame(clauses.at(-1)!.replace(/^för säkerhets skull vill jag att du /u,'jag vill att du '));
  const trouble=/^(?:jag )?(?:får inte (?:upp|fram)|hittar inte|kommer inte åt) (.+?)(?: själv)?$/u.exec(context);
  const show=/^(?:öppna|visa|ta (?:upp|fram)|plocka fram) (.+)$/u.exec(command)?.[1];
  if(trouble&&show&&/^(?:mig )?(?:den|det|dem)$/u.test(show)){
    return navigationTargets.find(([target])=>target.test(trouble[1]))?.[1];
  }
  // The directional particle belongs to "över till". Bare "hoppa över"
  // is a request to skip something and must never become navigation.
  const action=command.replace(/^det (?:blir|är) (?:enklast|bäst) om du (?:öppnar|visar) /u,'öppna ')
    .replace(/^hoppa över till /u,'gå till ').replace(/^hämta (?:upp|fram) /u,'ta fram ')
    .replace(/ för min skull$/u,'');
  const target=new RegExp('^'+open+' (.+)$','u').exec(action)?.[1].replace(/ så får jag se$/u,'');
  if(target){
    const motive= /^(?:(?:jag (?:vill|behöver|tänkte) läsa|det (?:är|blir) enklast om jag läser)(?: instruktionerna| på)? själv|jag hittar ingen (?:manual|guide)|det kanske står i hjälpen|nu fattar jag ingenting)$/u;
    if((!context||motive.test(context)||helpReason.test(context))&&navigationTargets[1][0].test(target))return 'öppna hjälpen';
    if(inspectSettings.test(context)&&(/^(?:webbläsarens|dem)$/u.test(target)||navigationTargets[0][0].test(target)))return 'öppna inställningarna';
    if((!context||/^jag (?:vill|ska|tänkte) (?:justera|ändra|kolla) (?:ett par saker|lite)(?: själv)?$/u.test(context))&&navigationTargets[0][0].test(target))return 'öppna inställningarna';
  }
  if(context&&returnGoal.test(context)&&remember.test(command)&&/(?:sidan|artikeln|fliken|webbsidan|hit )/u.test(context))return 'bokmärk den här sidan';
  if((!context||recallPage.test(context))&&/(?:bokmärk|favorit)/u.test(command)){
    const saveNow=command.replace(readingPurpose,'');
    if((context||saveNow!==clean)&&(verifyBookmark(saveNow)||(/^bokmärk /u.test(saveNow)&&openPage.test(saveNow.slice(8)))))return 'bokmärk den här sidan';
    const samePage=/^sätt en stjärna på (.+) och (?:spara|markera) den som (?:ett )?bokmärke$/u.exec(saveNow);
    if(samePage&&openPage.test(samePage[1]))return 'bokmärk den här sidan';
  }
  if(context)return;
  if(/^(?:gå in|ta mig|gå till sidan) där (?:jag kan|man kan) (?:välja|ändra|se) hur (?:webbläsaren|sapifortis) (?:ska vara|är) inställd$/u.test(clean))return 'öppna inställningarna';
  if(star.test(clean))return 'bokmärk den här sidan';
  const source=/^ta (.+) och (.+)$/u.exec(clean);
  if(source&&openPage.test(source[1])&&remember.test(source[2]))return 'bokmärk den här sidan';
  const save=frame(clean.replace(/^(?:nu )?när jag (?:har )?hittat hit(?: igen)? vill jag att du /u,'jag vill att du '))
    .replace(new RegExp(' så hittar jag (?:den|hit|tillbaka) '+revisitTime+'$','u'),'');
  if(verifyBookmark(save)||(/^bokmärk /u.test(save)&&openPage.test(save.slice(8).replace(later,''))))return 'bokmärk den här sidan';
}

// Keep the original request unless all constituents can be bound. This
// handles a detached reason, an explicit complement and a matching result
// without discarding a second action or an unknown selector.
const focusedTab=whole(active,tab,'den(?: flik)? jag (?:sitter på|står på|har aktiv|har valt|har framför mig|jobbar (?:i|på))','denna');
const remainingTabs=whole(remaining.source,otherSet.source,'(?:alla |samtliga )?(?:de )?(?:övriga|andra|resterande)(?: flikarna)?','varenda annan flik');
const siteSource='(?:youtube(?:\\.com)?)';
const siteTabs=whole('(?:alla |samtliga |mina |alla mina )?(?:flikarna|flikar|de|allt jag har uppe) (?:som (?:är |kommer )?)?(?:från|på|med) '+siteSource,
  '(?:alla |samtliga |mina |alla mina )?youtube-?flikar(?:na)?',siteSource);
const outsideSite=whole('(?:alla |mina |alla mina |samtliga )?(?:flikarna|flikar|varenda flik|varje flik) (?:som inte (?:leder till|tillhör|visar|är (?:inne |öppna )?på)|utanför|(?:som tillhör |på |från )?(?:samtliga |alla )?andra (?:sajter|sidor|webbplatser|domäner) än) '+siteSource,
  'allt som inte är (?:öppet )?på '+siteSource);
const auditoryReason=whole(
  '(?:jag hör|jag hör ju|det hörs) (?:två|flera) (?:saker|röster|ljud) (?:samtidigt|på en gång)',
  '(?:jag )?ska (?:precis )?lyssna på (?:en grej|en sak|musik|ett samtal|en föreläsning)',
  'det (?:spelas musik|låter|är ljud) (?:nånstans|någonstans|från flera håll)',
  'det stör när det låter från flera håll');
const localResult=whole('jag (?:hör|lyssnar) (?:inte riktigt|i den|här)','så (?:får jag|jag får) höra vad de säger här');
const keptAudio=whole('(?:jag behöver|det räcker med) ljud(?:et)? (?:härifrån|här|från den här fliken)',
  'ljudet (?:får gärna|ska|kan) vara kvar här','(?:låt|behåll) (?:ljudet på |ljudet i )?den här fliken (?:ha ljud|låta|höras)');
const keepSite=whole('(?:jag (?:behöver|använder|vill ha|ska ha)|det är) (?:bara |endast )?'+siteSource+'(?: nu| jag tänker använda nu)?',
  '(?:det är )?(?:alla |samtliga )?flikarna på '+siteSource+' jag (?:vill åt|vill behålla|behöver)',
  'jag har (?:några|ett gäng|flera) flikar (?:från|på) '+siteSource+' som ska vara kvar');
const protectedAudioVerb=/^(?:tysta(?: ner| ned)?|(?:ta bort|slå av|stäng av) (?:allt ljud|ljudet|allt oljud|ljud) (?:på|från|i)) /u;
const closeVerb=/^(?:stäng(?: ner| ned)?|slå igen|kryssa(?: ner| bort| igen)?|ta bort) /u;
const domainResult='stäng alla flikar utom youtube';
const activeResult='stäng alla andra flikar';
const muteResult='tysta alla andra flikar';

function resolveLocalOutcome(text:string){
  const plain=frame(text.replace(/^är det möjligt att /u,'').replace(/,? (?:gör|fixa|ordna) det(?: tack)?$/u,''));
  const parts=plain.split(/,? (?:men|och|så att|så) |[,.!] /u);
  if(parts.length===2){
    const [reason,rest]=parts;
    const command=frame(rest);
    if(keptAudio.test(reason)&&/^(?:ta bort|slå av|stäng av) det (?:på|från|i) /u.test(command)&&
       remainingTabs.test(command.replace(/^(?:ta bort|slå av|stäng av) det (?:på|från|i) /u,'')))return muteResult;
    if(auditoryReason.test(reason))return simpleOutcome(command);
    if(/^(?:nu är det dags för (?:film|musik)|gå igenom (?:alla |mina )?flikar(?:na)?)$/u.test(reason))return simpleOutcome(command);
    const listen=/^låt (.+) ha kvar ljudet$/u.exec(command);
    if(listen&&focusedTab.test(listen[1].replace(/ nu$/u,'')))return simpleOutcome(reason);
    const repeat=/^jag ser (?:flera|många) flikar med \x00$/u.test(reason);
    if(repeat&&/^(?:lägg|samla) (?:alla )?flikar med (?:det ordet|den texten) i (?:en|samma) (?:flik)?grupp$/u.test(command))return 'gruppera alla flikar med \x00';
    if(/^sök (?:på|efter) \x00 i flikarnas (?:titlar och adresser|adresser och titlar)$/u.test(reason)&&
      /^gruppera (?:alla |de )?flikar som får träff i (?:något av fälten|minst ett fält)$/u.test(command))return 'gruppera alla flikar med \x00';
    if(localResult.test(rest))return simpleOutcome(reason);
    if(reason==='sänk inte bara ljudet'&&
      /^(?:stäng|slå) av det helt (?:på|i|från) /u.test(command)&&remainingTabs.test(command.replace(/^(?:stäng|slå) av det helt (?:på|i|från) /u,'')))return muteResult;
    const wantQuiet=/^(?:jag )?(?:vill|skulle vilja) (?:gärna )?slippa ljud från (.+)$/u.exec(reason);
    if(wantQuiet&&remainingTabs.test(wantQuiet[1])&&/^tysta (?:dem|allihop)$/u.test(command))return muteResult;
    if(closeVerb.test(command)){
      const object=command.replace(closeVerb,'').replace(/ oavsett (?:sajt|webbplats)$/u,'');
      const protectedObject=reason.replace(/^(?:(?:jag )?(?:vill |ska )?(?:bara |endast )?(?:ha kvar|börja om med|behålla)|låt|lämna|behåll|låt bli att röra|jag ska inte ha några fler än) /u,'').replace(/ (?:ska du inte röra|stå kvar|vara kvar|uppe|öppna|kvar)$/u,'');
      if(remainingTabs.test(object)&&reason!==protectedObject&&focusedTab.test(protectedObject))return activeResult;
      const site=keepSite.test(reason)||(reason!==protectedObject&&siteTabs.test(protectedObject));
      if(site&&(remaining.test(object)||outsideSite.test(object)||/^(?:alla |alla mina )?flikar (?:med andra webbplatser|utom (?:just )?de på youtube|än de från youtube)$/u.test(object)))return domainResult;
    }
    if(closeVerb.test(reason)&&outsideSite.test(reason.replace(closeVerb,''))&&/^jag har kvar /u.test(rest)&&siteTabs.test(rest.replace(/^jag har kvar /u,'')))return domainResult;
  }
  return simpleOutcome(plain);
}

function simpleOutcome(command:string){
  const exceptOne=/^stäng(?: ner)? (?:var och en av flikarna|varenda flik|alla flikar) (?:för)?utom (.+)$/u.exec(command);
  if(exceptOne&&focusedTab.test(exceptOne[1]))return activeResult;
  if(/^ta bort (?:alla )?(?:andra|övriga) flikar från flikraden genom att stänga dem$/u.test(command))return activeResult;
  if(closeVerb.test(command)&&outsideSite.test(command.replace(closeVerb,'')))return domainResult;
  const passive=/^se till att (.+) stängs$/u.exec(command);
  if(passive&&outsideSite.test(passive[1]))return domainResult;
  const obj=command.replace(protectedAudioVerb,'').replace(/ så får jag höra vad de säger här$/u,'');
  if(protectedAudioVerb.test(command)){
    if(remainingTabs.test(obj)||/^flikarna (?:som ligger )?bakom den här(?: fliken)?$/u.test(obj))return muteResult;
    const split=obj.split(except);
    if(split.length===2&&all.test(split[0])&&split[0].includes('flik')&&focusedTab.test(split[1]))return muteResult;
  }
  const state=/^(?:låt|gör|sätt) (.+) (?:vara tysta|tysta|på ljudlöst|på tyst)(?: så jag hör den här)?$/u.exec(command);
  if(state&&remainingTabs.test(state[1]))return muteResult;
  const exception=/^(?:alla )?flikar(?:na)? utom (.+) ska vara (?:tysta|på ljudlöst|ljudlösa)$/u.exec(command);
  if(exception&&focusedTab.test(exception[1]))return muteResult;
}

// Exclusive states require both a restrictive determiner and a resolved
// foreground object. "Leave this tab open" alone never closes other tabs.
const onlyFocus=whole(tab,
  'fliken på skärmen',
  '(?:den flik|fliken|den här fliken) där jag (?:är|jobbar|arbetar|sitter)(?: just nu| nu)?',
  'den här fliken (?:på skärmen|i fokus|framför mig)',
  '(?:den flik|fliken|den här fliken) (?:som (?:är (?:öppen här|framme|i fokus|längst fram|aktiv|vald|markerad)|syns|visas(?: för mig)?)|(?:som )?jag (?:just nu )?(?:använder|sitter med|har (?:aktiv|öppen(?: framför mig)?|i fokus|framför mig|framme|valt|markerat)|ser(?: på skärmen)?|valt här|jobbar (?:i|med)|arbetar (?:i|med)|läser(?: i)?|är (?:inne )?på|tittar på))(?: just nu| nu| för tillfället)?',
  'den (?:markerade|valda|aktiva|aktuella|nuvarande) fliken',
  'fliken (?:i fokus|längst fram|framför mig|som (?:visas|syns|är aktiv|är vald|är markerad)|(?:som )?jag (?:har (?:valt|uppe|framme|framför mig)|valt|är (?:inne )?på|står på|jobbar (?:med|i)|använder|läser(?: i)?|tittar på))(?: just nu| nu)?');
const restrict='(?:bara|enbart|endast|uteslutande)';
// "Bara" must bind the retained set. A domain and an active tab are
// distinct types of object; mixed or further modified targets fail both.
const videoHost='youtube(?:\\.com)?';
const siteRelation='(?:(?:på|från|för|som (?:tillhör|visar|är öppna på|kommer från|hör till)|(?:som )?jag har (?:öppna )?på) '+videoHost+'|där '+videoHost+' är öppet)';
const retainedSite=whole('(?:alla )?(?:mina )?youtube-?flikarna',
  '(?:alla |samtliga )?(?:de |mina )?flikar(?:na)? '+siteRelation);
const exclusiveHead='(?:behåll|håll|ha|låt|lämna) '+restrict+' ';
const keepOne=whole(exclusiveHead+'(?:kvar )?(.+?) (?:vara |stå |ligga )?(?:öppen|(?:ensam )?kvar|den enda öppna fliken)');
const keepSet=whole(exclusiveHead+'(.+?) (?:vara |stå |ligga )?öppna');
const retainObject=whole('(?:jag (?:vill|behöver|skulle vilja) )?ha kvar '+restrict+' (.+)',restrict+' (?:ha kvar|behålla) (.+)','jag (?:vill|behöver|skulle vilja) '+restrict+' (?:ha kvar|behålla) (.+)',exclusiveHead+'kvar (.+)','(?:behåll|lämna) '+restrict+' (.+)');
const soundOnly=whole(
  '(?:(?:kan jag få|får jag|behåll|ha|låt|jag (?:vill|skulle vilja) ha|jag behöver|jag vill bara ha) )?(?:'+restrict+' ljud(?:et)?(?: på)?|ljud(?:et)?(?: vara på)? '+restrict+') (?:i|på|från) (.+)',
  '(?:kan jag få|låt mig|jag vill|jag behöver|får jag) (?:höra '+restrict+'|'+restrict+' höra) (?:ljudet från )?(.+)',
  'ljudet (?:ska|får) '+restrict+' vara på (?:i|på|för) (.+)');
const otherAudio=whole('(?:alla |samtliga )?(?:de |mina |övriga )?inaktiva flikar(?:na)?',
  '(?:alla |samtliga )?(?:mina )?flikar(?:na)? (?:i bakgrunden|som (?:inte har|saknar) fokus)',
  '(?:alla |samtliga |mina )?bakgrundsflikar(?:na)?');
const semantics=tabs+' (?:som (?:passar in på|handlar om|visar|gäller|rör|tar upp|nämner|matchar|innehåller) '+literal+'|där (?:det står (?:något )?om '+literal+'|'+literal+' (?:nämns|syns|förekommer)))';
const collectAction='(?:sätt ihop|sätta ihop|vi kan gruppera|lägg ihop|håll ihop|för ihop|samla(?: ihop)?|gruppera(?: ihop)?|bunta ihop|ha ihop|samlar du ihop)';
const assemble='(?:sätt|lägg|lägger du|placera|samla|för in)';
const collective=whole('(?:lägg|håll|för|sätt|samla|gruppera) ihop '+matching,
  '(?:lägg|sätt|samla|för|gruppera) ihop '+tabs+' med '+literal+' i (?:adressen eller titeln|titeln eller adressen)',
  collectAction+' '+semantics,
  assemble+' '+semantics+' i '+group,
  '(?:(?:jag (?:vill|skulle vilja|behöver) ha|kan jag få|får jag|skapa|gör|bilda|ordna) )?'+group+' (?:med|av|för) '+semantics,
  semantics+', (?:'+collectAction+' dem|'+assemble+' dem i '+group+'|jag vill ha dem ihop)',
  '(?:lägg ihop|håll ihop|samla ihop|gruppera) '+tabs+' där (?:du|man) hittar '+literal,
  '(?:lägg|håll|samla|gruppera|samlar du|lägg ihop|håll ihop) '+tabs+' som (?:passar in på|handlar om|rör) '+literal+'(?: i '+group+')?',
  '(?:placera|lägger du|lägg) '+tabs+' som passar in på '+literal+' i '+group,
  tabs+' som passar in på '+literal+', (?:samla|lägg|placera) dem i '+group);
// Bind an action to a complete local object. Detached context is accepted
// only for the corresponding operation and cannot identify the target.
const panelRequest=whole('(?:(?:jag hittar inte|det är första gången|en fråga till)[,.] )?'+open+'(?: (?:åt|för) (?:mig|oss):?)? (.+?)(?: på nytt| för oss| nu när (?:vi|jag) är här)?');
const savePage=whole('(?:ett bokmärke|en favorit) (?:till|för|av) (.+)',
  '(?:behåll|lägg till(?: nu)?|spara|sparar du|markera) (.+?) som (?:ett |en )?(?:bokmärke|favorit)(?: (?:för|till) (?:senare(?: i dag)?|i kväll|i morgon))?',
  '(?:(?:det här|den här) (?:passar|blir bra)[,.] )?bokmärk (?:också )?(.+)');
const pageInView=whole('nyheten (?:som )?jag läser(?: just nu)?','det här (?:receptet|inlägget)',subject+' (?:som )?jag ser(?: just nu)?',subject+' (?:som )?jag har (?:uppe|framför mig|på skärmen)(?: just nu)?');
const listeningReason=whole('det hörs (?:två|flera) (?:saker|ljud|röster)','jag (?:ska hålla (?:en )?presentation|hör annat också|har (?:ett )?(?:videosamtal|möte|musik i bakgrunden))','det spelar (?:musik|ljud)','jag (?:försöker (?:läsa|lyssna|höra|jobba)|ska (?:prata|ha (?:lektion|möte)|spela in)|spelar in|lyssnar på (?:musik|en podd)|hör (?:musik|dubbelt|flera ljud|(?:två|flera) röster))');
const quietRequest=whole('(?:tysta(?: gärna)?|ta bort ljudet från|gör det tyst i|(?:slå|stäng) av ljudet (?:i|på|från)) (.+)');
// Swedish politeness can follow an interrogative. Accept it only after
// an independently complete finite request for a local, read-only panel.
// No imperatives, additional clauses, tab actions or conditional triggers.
const courteousNavigation=whole('(?:(?:kan|skulle) (?:du|vi) (?:öppna|visa|ta fram)|(?:öppnar|visar) du|tar du fram) (.+?),? när du hinner');
function courteousPanel(text:string){
  if(!text.endsWith(' när du hinner'))return;
  const object=courteousNavigation.exec(text)?.[1];
  if(object)return navigationTargets.find(([target])=>target.test(object))?.[1];
}
function localObject(command:string){
  const panel=panelRequest.exec(command)?.[1];
  if(panel){
    const target=panel.replace(/ i (?:appen|programmet)$/u,'');
    const result=navigationTargets.find(([name])=>name.test(target))?.[1];
    if(result)return result;
  }
  const page=savePage.exec(command)?.slice(1).find(Boolean);
  if(page&&(openPage.test(page)||onlyFocus.test(page)||pageInView.test(page)))return 'bokmärk den här sidan';
}
export function resolvedSelection(text:string){
  const polite=courteousPanel(text);
  if(polite)return polite;
  const command=frame(text.replace(/^(behåll|låt|lämna|ha) nu /u,'$1 ').replace(/^(jag (?:vill|skulle vilja)|kan du|kan vi) gärna /u,'$1 ')).replace(/^(?:jag behöver |jag vill |kan vi )(?=ha |behålla |gruppera |samla |lägga |tysta )/u,'');
  if(command.includes('\x00'))return collective.test(command)?'gruppera alla flikar med \x00':undefined;
  const local=localObject(command);
  if(local)return local;
  // A negative imperative may protect the site, but only a separate
  // explicit close of the entire complement authorizes a domain proposal.
  if(/^stäng inte youtube(?:\.com)?(?:,| men) stäng (?:alla|samtliga) (?:de )?(?:andra|övriga) (?:öppna )?flikar(?:na)?$/u.test(command))return domainResult;
  const retained=retainObject.exec(command)?.slice(1).find(Boolean);
  if(retained&&retainedSite.test(retained))return domainResult;
  if(retained&&onlyFocus.test(retained))return activeResult;
  const sites=keepSet.exec(command);
  if(sites&&retainedSite.test(sites[1]))return domainResult;
  const one=keepOne.exec(command);
  if(one&&onlyFocus.test(one[1]))return activeResult;
  const sound=soundOnly.exec(command)?.slice(1).find(Boolean);
  if(sound&&onlyFocus.test(sound.replace(/ till att börja med$/u,'')))return muteResult;
  const parts=command.split(/[,.!] /u);
  if(parts.length===1||parts.length===2&&listeningReason.test(parts[0])){
    const background=quietRequest.exec(parts[parts.length-1]);
    if(background&&(otherAudio.test(background[1])||background[1].includes('flik')&&remainingTabs.test(background[1])))return muteResult;
  }
  if(parts.length===2&&/^(?:jag behåller (?:sidan|fliken) här|jag stannar här|jag fortsätter här|jag är kvar här)$/u.test(parts[0])&&
    parts[1].startsWith('stäng ')&&otherAudio.test(parts[1].slice(6)))return activeResult;
  const dispose=/^(?:jag vill )?bli av med (.+?)(?: här)?$/u.exec(command);
  if(dispose&&remainingTabs.test(dispose[1])&&dispose[1].includes('flik'))return activeResult;
  const site=/^jag (?:fortsätter|tittar|lyssnar|är kvar) på youtube(?:\.com)?[,.] (?:kan du )?stäng (.+)$/u.exec(command);
  if(site&&remainingTabs.test(site[1])&&site[1].includes('flik'))return domainResult;
  if(/^(?:stäng|stänger du|du kan stänga|då stänger vi) (?:alla |samtliga )?(?:mina |öppna )?flikar(?:na)? som inte kommer från youtube(?:\.com)?$/u.test(command))return domainResult;
}

export function swedishContext(text:string) {
  if(text.length>280)return text;
  const selected=resolvedSelection(text);
  if(selected)return selected;
  const revisit=/^hit (?:ska|vill) jag igen (?:i morgon|senare)[.!] ([^.!]+)$/u.exec(text);
  if(revisit&&verifyBookmark(frame(revisit[1])))return 'bokmärk den här sidan';
  if(/^jag (?:behöver|vill läsa) (?:artikeln|sidan) senare[,!.] (?:bokmärk|favoritmarkera) den jag har framför mig$/u.test(text))return 'bokmärk den här sidan';
  if(/^(?:jag tänkte (?:se efter|kolla) hur webbläsaren är (?:konfigurerad|inställd)|jag ska kontrollera en sak)[,.] (?:visa|öppna) (?:webbläsarens )?inställningar(?:na)?$/u.test(text))return 'öppna inställningarna';
  if(/^ta mig in på (?:sidan|menyn) där (?:jag kan ställa|man ställer) in (?:webbläsaren|sapifortis)$/u.test(text))return 'öppna inställningarna';
  if(/^(?:visa|öppna|ta fram) (?:mig )?(?:användarhandledningen|handboken) (?:för|till) (?:webbläsaren|sapifortis)$/u.test(text))return 'öppna hjälpen';
  const outcome=resolveLocalOutcome(text);
  if(outcome)return outcome;
  const navigation=navigationRoles(text);
  if(navigation)return navigation;
  if(text.includes('\x00')){
    text=text.replace(/^(?:jag får ingen ordning på (?:det här|flikarna)|det är oordning bland flikarna)[,.!] (?=(?:gruppera|samla|lägg ihop) )/u,'')
      .replace(/(?: någonstans)? i (?:titeln|rubriken|namnet) eller (?:i )?(?:webb)?adressen$/u,' i titeln eller adressen')
      .replace(/^försök få in (alla flikar med \x00) i en (?:enda |gemensam )?grupp(?: åt mig)?$/u,'gruppera $1');
    text=text.replace(/^jag undrar om du kan föra samman (?=flikarna med \x00 till en grupp$)/u,'gruppera ')
      .replace(/^nytt försök att få (?:lite )?(?:struktur|ordning), /u,'');
    if(/^(?:finns det|finns) flikar med \x00 (?:uppe |öppna )?så ska de (?:in |samlas )?i en (?:gemensam |enda )?(?:flik)?grupp$/u.test(text))return 'gruppera alla flikar med \x00';
    if(/^(?:hitta|sök efter) \x00 i flikarnas (?:titlar eller adresser|adresser eller titlar) och (?:lägg|samla) alla matchande flikar i en grupp$/u.test(text))return 'gruppera alla flikar med \x00';
    // A conditional here defines membership, not whether to run the
    // operation. Require an explicit subsequent imperative over every match.
    const criterion=/^(?:finns|står|förekommer) (?:ordet |texten )?\x00 (?:med )?i (?:en )?flik(?:en)? /u;
    const result=/^(?:ska den (?:med |ingå |in )?i (?:flik)?gruppen,? )?(?:samla|gruppera|lägg ihop) (?:alla|samtliga) (?:(?:sådana|matchande) flikar|träffar(?:na)?)(?: tack)?$/u;
    if(criterion.test(text)&&result.test(text.replace(criterion,'')))return 'gruppera alla flikar med \x00';
    return text;
  }
  // Preserve the speaker's specified local object while dropping a
  // foreground listening goal or a reason for bookmarking the current page.
  text=text.replace(/^(?:det spelas (?:musik|ljud) någo?nstans|ge mig lite (?:lugn och ro|arbetsro))[,.!] (?=(?:kan du |sätt |ställ |tysta |stäng av ljudet ))/u,'')
    .replace(/^(?:kan du )?göra (?:alla )?(?:de andra|övriga|andra) flikar(?:na)? tysta$/u,'tysta alla andra flikar')
    .replace(/^(?:sätt|ställ) (?:de |alla )?(?:andra|övriga) flikar(?:na)? på ljudlös$/u,'tysta alla andra flikar')
    .replace(/^(?:låt mig slippa leta nästa gång och |jag kommer aldrig ihåg (?:adressen hit|den här adressen)[.!] )(?=(?:lägg|bokmärk|spara) )/u,'')
    .replace(/^(?:se till|ordna) (?:så )?att det finns ett bokmärke till (?:den sida|sidan) (?:som )?jag (?:besöker|läser) (?:just )?nu$/u,'bokmärk den här sidan')
    .replace(/^(?:det var den här fliken jag (?:letade efter|ville ha)|den aktiva fliken räcker(?: för min del)?)[.,!] stäng (?:nu )?(?:alla andra|de återstående|resten)$/u,'stäng alla andra flikar')
    .replace(/^(?:i|på) (?:samtliga|alla) flikar (?:utöver|utom) den (?:aktiva|nuvarande|aktuella)(?: fliken)?, (?:koppla bort|slå av|stäng av) ljudet(?: tack)?$/u,'tysta alla andra flikar');
  // "Så när som på" marks an exception, while "när" alone can defer an action.
  text=text.replace(/ (?:så när som på|med undantag för) /u,' utom ')
    .replace(/^(?:knäpp igen|kryssa igen) (?=(?:alla |de )?(?:andra|övriga) flikar)/u,'stäng ')
    .replace(/^koppla bort ljudet (?:på|i|från) /u,'stäng av ljudet på ')
    .replace(/^(?:slå|stäng) av (?:allt )?flikljud (?:för)?utom (?:i|på) /u,'tysta alla flikar utom ')
    .replace(/^(?:skulle du vilja |vill du |kan du )?stäng(?:a)? (?:alla |de )?flikar(?:na)? (?:jag har uppe )?(?:vars webbplats inte är|som inte (?:är inne på|tillhör domänen)) youtube(?:\.com)?$/u,'stäng alla flikar utom youtube')
    .replace(/^se till att (den (?:aktiva|aktuella) fliken) (?:förblir|hålls) öppen och stäng (?:alla |de )?(?:övriga|andra)(?: flikarna)?$/u,'stäng alla flikar utom $1')
    .replace(/^(?:jag vill se instruktionerna|jag kommer inte ihåg hur man gör|det blev (?:lite )?tokigt)[.,] (?=visa |ta fram |öppna )/u,'')
    .replace(/^(?:visa|ta fram|öppna) (?:(?:manualen|handboken) (?:för|till) (?:webbläsaren|sapifortis)|(?:webbläsarens|sapifortis) (?:manual|handbok))(?: för mig)?$/u,'öppna hjälpen');
  // A predicate about a tab not being in the foreground describes
  // the selection. Only normalize it with a matching affirmative verb.
  text=text.replace(/^(?:ta och |kan du )?(tysta|stäng) (?:alla )?flikar(?:na)? (?:som )?jag inte har i förgrunden$/u,'$1 alla andra flikar')
    .replace(/^(?:gör så att |se till att )det blir (?:ljudlöst|tyst) i (?:varje|varenda) flik som inte är aktiv$/u,'tysta alla andra flikar')
    .replace(/^(?:alla|samtliga) flikar (?:som )?jag inte (?:befinner mig på|är på|använder) ska du (stänga|tysta)$/u,(_,verb:string)=>verb==='stänga'?'stäng alla andra flikar':'tysta alla andra flikar')
    .replace(/^(?:stäng|avsluta) (?:alla |varje |varenda )?flik(?:ar|arna)? (?:vars adress inte hör till|som inte går till webbplatsen) youtube(?:\.com)?(?:,? (?:tack|är du snäll))?$/u,'stäng alla flikar utom youtube');
  // Swedish "styr mig till" is a navigation request only for a named
  // browser panel. Never remove a generic request to control something.
  text=text.replace(/^styr mig till (?=(?:själva )?(?:inställning|hjälp))/u,'led mig till ')
    .replace(/^(?:det (?:kom|kommer) (?:musik|ljud) från en annan flik|jag hör någon annans (?:musik|ljud)|(?:jag )?hör knappt vad de (?:säger|pratar om))[,.!] (?=(?:tysta|muta|stäng av ljudet) )/u,'');
  // Resolve a pronoun only when the speaker explicitly named this page.
  if(/^(?:jag har (?:letat|sökt) (?:länge |överallt )?efter den här (?:webb)?sidan|jag har hittat den här sidan)[,.!] (?:kan du )?bokmärk(?:a)? den(?: nu| tack)?$/u.test(text))return 'bokmärk den här sidan';
  if(/^(?:den här|denna) (?:webb)?sida(?:n)? passar i (?:favoritlistan|bokmärkeslistan)[.,!] (?:kan|kunde) du lägga (?:in|till) den$/u.test(text))return 'bokmärk den här sidan';
  if(/^(?:se till|ordna) (?:så )?att (?:den (?:aktiva|aktuella) sidans|den här sidans) adress hamnar (?:i|bland) (?:mina )?(?:bokmärken|favoriter)$/u.test(text))return 'bokmärk den här sidan';
  text=text.replace(/^jag (?:måste|vill|behöver) (?:se efter|kolla) hur det går till[,.!] (?=(?:visa|öppna|ta fram) (?:sapifortis |webbläsarens )?hjälp)/u,'');
  text=text.replace(/^(?:kan|kunde|skulle) (?:det|det kunna) bli (?:ett )?bokmärke av (?:webb)?sidan (?:som är |jag har )?(?:öppen|framme) här$/u,'bokmärk den här sidan')
    .replace(/^(?:sätt|lägg) en stjärna på (?:webb)?sidan (?:som )?jag (?:är inne på|läser|besöker) så (?:att )?den sparas som (?:favorit|bokmärke)$/u,'bokmärk den här sidan')
    .replace(/^(?:kan du )?(?:ta (?:upp|fram)|visa|öppna) (?:handledningen|handboken|hjälpguiden) som följer med (?:sapifortis|webbläsaren)$/u,'öppna hjälpen')
    .replace(/^(?:jag|vi) (?:kommer inte ihåg|minns inte) hur (?:jag|vi|man) (?:kom|kommer) (?:in i|till) (?:sapifortis|webbläsarens) (inställningar|hjälp)[.,!] (?:gå dit|ta mig dit|visa dem)(?: åt mig| tack)?$/u,'öppna webbläsarens $1');
  const withContext=text;
  text=contextualRequest(text);
  // A listening goal anchored here makes "the rest" refer to the other tabs.
  if(text!==withContext && /^(?:jag|vi) .*hör(?:a)? .*här(?=[ ,.!])/u.test(withContext)){
    text=text.replace(/^(?:sätt|ställ) resten av flikarna på (?:tyst|ljudlöst)$/u,'tysta de andra flikarna');
  }
  if(/(?:flik|stäng|tysta|muta|youtube)/u.test(text))text=tabComplement(text);
  const listen=/(?:ljud|tyst|hör)/u.test(text);
  const remember=/(?:bokmärk|favorit|stjärn)/u.test(text);
  const panel=/(?:hjälp|inställning)/u.test(text);
  let s=text;
  if(listen){
    s=s.replace(/ så (?:att )?(?:jag|vi) kan (?:höra|lyssna på) vad (?:de|han|hon|du) säger$/u,'')
      .replace(/^(?:jag|vi) blir (?:tokig|tokiga|galen|galna) på (?:allt )?(?:ljud|oväsen), /u,'')
      .replace(/(andra|övriga) flikar(?:na)? på tyst(?= |$)/u,'$1 flikar på ljudlöst')
      .replace(/(?:^| )(?:jag vill|vi vill) bara ha en flik med ljud och det är (den här|den aktiva) så /u,' $1 fliken ska höras, ')
      .replace(/^(?:det är )?bara i (?:den här|den aktiva|den aktuella) fliken (?:jag|vi) ska höra (?:nåt|något) så (?:stäng|slå) av i (?:resten|övriga|de andra)$/u,'tysta de andra flikarna')
      .replace(/^(?:kan vi|kan du) göra så att (?:fliken jag ser här|den här fliken|den aktiva fliken) är den enda som hörs$/u,'tysta de andra flikarna');
  }
  if(remember){
    s=s.replace(/^(?:jag har|vi har) ingen (?:chans|möjlighet) att (?:minnas|komma ihåg) (?:detta|det här|sidan), /u,'')
      .replace(/^(?:jag |vi )?hinner inte (?:mer|läsa mer) nu,? så /u,'')
      .replace(/^ska (?:jag|vi) (?:minnas|komma ihåg) (?:det här|detta|sidan) får du /u,'')
      .replace(/^(?:gör|göra) (?:den här |den öppna )?sidan till en favorit$/u,'bokmärk den här sidan')
      .replace(/^(?:får jag|kan jag få|sätt) en stjärna på (?:den här|den öppna|den aktiva) sidan så (?:att )?den blir en favorit$/u,'bokmärk den här sidan')
      .replace(/^stjärnmärk(?: gärna)? sidan jag (?:sitter och )?läser(?: på)?(?: nu)?$/u,'bokmärk den här sidan')
      .replace(/ så (?:att )?(?:jag|vi) kan (?:visa|läsa|öppna) den (?:i kväll|i morgon|senare)$/u,'');
  }
  if(panel){
    s=s.replace(/^(?:jag|vi) (?:tror (?:att )?det finns en (?:beskrivning|förklaring) där|undrar hur (?:det här|detta) fungerar|vet inte var (?:jag|vi) ska börja), /u,'')
      .replace(/^kan jag få se vilken hjälp som finns(?: här)?, /u,'')
      .replace(/^(?:jag|vi) får (?:kolla|se) om det står i hjälpen, (öppna|visa) den(?= |$)/u,'$1 hjälpen')
      .replace(/ så får (?:vi|jag) se om (?:jag|vi) hittar (?:felet|svaret|lösningen)$/u,'')
      .replace(/(?:programmets|den här webbläsarens) (?=hjälp|inställning)/u,'webbläsarens ')
      .replace(/inställningarna för programmet(?: jag använder här)?(?= på skärmen| tack|$)/u,'webbläsarens inställningar')
      .replace(/^(?:få fram|visa|öppna|ta fram) hjälpen (?:till|för) webbläsaren(?: lite snabbt)?(?: om det går| om du kan)?$/u,'visa hjälpen i webbläsaren');
  }
  if(/(?:stäng|avsluta|ta bort|ska bort)/u.test(s)){
    s=s.replace(/^(?:jag|vi) har flikar från (?:lite )?olika (?:ställen|sidor|sajter), (stäng|avsluta) (?:allihop|alla) /u,'$1 alla flikar ')
      .replace(/(?:utom|förutom) youtubes$/u,'utom youtube')
      .replace(/flikarna (?:med allt )?från andra (?:sidor|webbplatser|sajter) än youtube(?= |,|$)/u,'alla flikar utom youtube')
      .replace(/^alla flikar utom youtube behöver (?:jag|vi) inte, (stäng|avsluta) dem$/u,'$1 alla flikar utom youtube')
      .replace(/^en av flikarna får du inte stänga, (?:den jag har vald|den här|den aktiva), men (?:stäng|avsluta) resten$/u,'stäng alla andra flikar')
      .replace(/(?:fliken jag läser i|fliken med fokus|den jag är inne på)(?= |,|$)/u,'den här fliken')
      .replace(/(?:allt i (?:flikraden|flikfältet))(?= |$)/u,'alla flikar')
      .replace(/(?:vara kvar öppen|vara kvar och öppen)$/u,'vara öppen')
      .replace(/, (?:jag|vi) behöver bara (?:den jag är på|den här fliken|den aktiva fliken)$/u,'')
      .replace(/^(?:kan du |skulle du kunna )?avsluta (?:alla )?(?:de )?(?:andra|övriga) flikarna$/u,'stäng de andra flikarna');
  }
  // A retained subject amounts to a single active-tab exclusion only
  // when the other half closes the full complement, not a smaller subset.
  const clauses=s.split(/,? (?:och|men) /u);
  if(clauses.length===2&&/^(?:stäng|ta bort|avsluta) (?:alla )?(?:andra |övriga )?flikar(?:na)?(?: för min del)?$/u.test(clauses[0])
      &&/^(?:låt|lämna|behåll) (?:bara |enbart )?(?:den här|den aktiva|den aktuella) fliken (?:vara |bli )?(?:öppen|kvar)$/u.test(clauses[1]))
    return 'stäng de andra flikarna';
  return s.trim();
}

const currentPageObject='(?:sidan som (?:är framme|visas i den här fliken)|den här sidan|den aktuella sidan)';
const markCurrent=new RegExp('^(?:(?:fäst|sätt) en stjärna på '+currentPageObject+' så att den sparas som (?:bokmärke|favorit)|skapa en post (?:i|bland) (?:mina )?(?:bokmärkena|favoriterna) för '+currentPageObject+')$','u');

// An object may be topicalized, followed by a pronoun and a predicate.
// Require a complete parse of both halves; the object on its own never
// authorizes an operation. Query markers and domains stay distinct.
function scopedPredicate(text:string):Intent|undefined {
  const phrase=text.replace(/^det (?:borde|ska|måste) finnas en (?:beskrivning|förklaring|anvisning)[,.] /u,'')
    .replace(/^jag (?:tror|hör) (?:att )?det (?:går|spelas) (?:två|flera) (?:låtar|ljudspår) samtidigt[,.] /u,'')
    .replace(/^jag behöver (?:kunna )?höra vad som sägs här[,.] /u,'')
    .replace(/^(?:(?:kan|vill|skulle) du (?:kunna )?|jag (?:vill|önskar) att (?:du )?)/u,'')
    .replace(/,? (?:åt mig|är du snäll|tack|för mig)$/u,'')
    .replace(/[,;] /gu,' ')
    .replace(/\byoutube(?:\.com)?(?:-?flik(?:ar(?:na)?|en)?)?(?= |$)/gu,'DOMAIN')
    .replace(/(?:^| )(?:(?:alla|samtliga|de|mina) )?(?:andra|övriga|resterande) flik(?:arna|ar)(?= |$)/gu,' OTHERS')
    .replace(/(?:^| )(?:resten av (?:mina |alla )?flikarna|bakgrundsflikarna)(?= |$)/gu,' OTHERS')
    .replace(/(?:^| )(?:den (?:valda|aktiva|nuvarande) fliken|den (?:här|nuvarande|valda|aktiva)(?! (?:sidans|fliken))|den jag (?:befinner mig i|använder|har framme)|det jag har framme)(?= |$)/gu,' ACTIVE')
    .replace(/\b(?:stäng(?:a|er)?|kryssa(?:r)? (?:bort|igen)|slå igen)(?= |$)/gu,'CLOSE')
    .replace(/ (?:mute|ljudlöst|tyst läge|ljudlöst läge)$/u,' QUIET')
    .trim();
  if(/^(?:ljudet|ljuden|allt ljud) (?:i|på|från) OTHERS (?:stör (?:mig|oss) )?(?:(?:kan|vill) du )?(?:ta bort|stänga av|slå av|stäng av) (?:det|dem)$/u.test(phrase))return 'mute';
  if(/^(?:sätt|sätta|ställ|ställ in) (?:OTHERS|(?:alla |samtliga )?flikar som inte är ACTIVE) (?:i|på) QUIET$/u.test(phrase)||
    /^(?:koppla (?:ur|bort)|slå av|stäng av) ljudet (?:för|på|i) (?:hela raden med|alla|samtliga) flikar (?:för)?utom (?:på |i )?ACTIVE$/u.test(phrase)||
    /^(?:gör|göra) OTHERS (?:ljudlösa|tysta)$/u.test(phrase))return 'mute';
  if(/^låta bli ljudet (?:i|på) ACTIVE (?:men|och) (?:slå av|stänga av|ta bort) det (?:i|på) (?:resten|OTHERS)$/u.test(phrase))return 'mute';
  if(/^(?:rör inte|låt bli) ACTIVE (?:utan|men) CLOSE OTHERS$/u.test(phrase)||
    /^(?:gör så att )?jag får kvar en (?:enda )?flik genom att CLOSE alla (?:för)?utom ACTIVE$/u.test(phrase))return 'closeActive';
  if(/^(?:varenda|varje) flik (?:som ligger )?på en annan (?:domän|sajt|webbplats) än DOMAIN (?:får|ska|kan) du CLOSE$/u.test(phrase)||
    /^(?:låt|behåll|lämna) (?:allt|flikarna) (?:från|på) DOMAIN (?:vara )?öpp(?:et|na) och CLOSE OTHERS$/u.test(phrase)||
    /^(?:gör|göra) (?:ett )?undantag för (?:flikarna (?:på|från) )?DOMAIN och låt OTHERS stängas$/u.test(phrase)||
    /^undanta DOMAIN och CLOSE (?:annars )?(?:alla|samtliga) flikarna$/u.test(phrase))return 'closeDomain';
  if(/^(?:skriv upp|spara|lägg in) (?:den här|den aktuella) sidans (?:webb)?adress (?:i|bland) (?:mina )?(?:bokmärken|favoriter)$/u.test(phrase))return 'bookmark';
  if(markCurrent.test(phrase))return 'bookmark';
  if(/^(?:gå|gå över|ta mig|för mig) till (?:den inbyggda )?hjälpen i (?:sapifortis|webbläsaren)$/u.test(phrase))return 'help';
  if(/^(?:visa|öppna|ta fram) sidan där (?:jag|man) väljer hur (?:sapifortis|webbläsaren) ska vara inställ[td]$/u.test(phrase))return 'settings';
  if(/^flikarna där \0 (?:finns|står) i (?:namnet|titeln|rubriken) eller (?:i )?(?:webbadressen|adressen|länken) (?:ska )?grupperas(?: tillsammans| ihop)?$/u.test(phrase))return 'group';
  if(/^använd (?:sökordet|sökorden|ordet|texten) \0 i (?:alla )?flikarna och gruppera alla som (?:passar in|matchar|stämmer)$/u.test(phrase))return 'group';
}

export function swedishCommand(text:string):Intent|undefined {
  if(!text || text.length>280 || /[^a-zåäöé ,.!?:\x00-]/u.test(text))return;
  if(text.includes(':')&&!resolvedSelection(text))return;
  if(unsafeDirective(text))return;
  const scoped=scopedPredicate(text);
  if(scoped)return scoped;
  text=swedishContext(text);
  // A passive request to switch the sound off never closes tabs.
  if(/^ljudet (?:i|på|från) (?:alla|samtliga) flikar(?:na)? (?:för)?utom den (?:valda|aktiva|aktuella)(?: fliken)? ska stängas av(?:, kan du göra det)?$/u.test(text))return 'mute';
  if(indirect(text)||unclearOrRevoked(text))return;
  text=swedishParticles(text);
  // "Stäng av" with an audible object is never a tab-close predicate.
  text=text.replace(/(stäng(?:a|er)? av) (?:det|allt) som (?:hörs|låter|spelas) (?=i |från |på )/u,'$1 ljudet ');
  text=roleFrame(text);
  text=normalizeResult(text);
  if(/(?:^|[ ,.])(?:undvik\p{L}*|avstå\p{L}*|förhindra\p{L}*|skippa\p{L}*|stoppa att|låt bli|strunta i|slipp(?:a|er)?(?! (?:ljud från |ha (?:uppe )?(?:en massa|många|alla andra) flikar[,!]|jag (?:leta|söka) (?:igen|senare)))|undgå\p{L}*|avskyr|håll dig från|motvillig|avböj\p{L}*|strunta i|hoppa över|låta bli|motverka|vägra\p{L}*|ångra\p{L}*|motsätt\p{L}*|föredrar att inte|vill helst inte|skulle aldrig)(?=$|[ ,.!?])/u.test(text))return;
  const explicit=problemRequest(text);
  if(explicit)return explicit;
  if(text.includes('\x00'))text=queryRoles(text);
  if(conflictingRequest(text))return;
  const request=normalizeResult(frame(text.replace(/ +/gu,' ').trim()));
  const scope=request.replace(localTail,'');
  if(request.includes('\x00'))return groupIntent(scope)?'group':evidenceIntent(request);
  if(settingsPanel.test(request)||settingsNavigation.test(request))return 'settings';
  if(helpPanel.test(request)||helpNavigation.test(request))return 'help';
  if(verifyBookmark(request))return 'bookmark';
  if(/stäng(?:as|s|a|er)? av(?: |$)/u.test(scope)){
    const intent=verifyTabs(scope)??evidenceIntent(request);
    return intent==='mute'?intent:undefined;
  }
  return verifyTabs(scope)??evidenceIntent(request);
}
// Run before either parse path. Quoted literals have already been masked,
// so vetoes apply only to the user's own instructions.
function conflictingRequest(text:string) {
  if(/(?:^|[ ,.])(?:nej|aldrig|ingen|inga|inget|inte alls|avstå|låt bli|låta bli|sluta|undvik|utan att(?! stänga dem$)|utan min|vänta|ångrat|eller|om(?! hur )|kanske|istället|i stället(?!$)|senare ska du|först när|när jag)(?: |$|[,.])/u.test(text))return true;
  if(/(?<!jag kommer|jag hittar)(?:^|[ ,.])inte (?!tillhör youtube|är youtube|är aktiva|är (?:från|på|öppna på|en youtube-flik|youtube-flikar)|hör till youtube|visar youtube|ligger på youtube|på den här|är inne på|den jag är på|den här fliken|den aktiva fliken)/u.test(text))return true;
  if(/(?:^| )(?:stäng|stänga|stänger|tysta|tystar|ta bort ljudet från) (?:hela |själva )?(?:webbläsaren|fönstret|sapifortis)(?: |$)/u.test(text))return true;
  if(/(?:^| )(?:(?:och|men|sedan|därefter|sen|samt) (?:så |sedan |sen )?|\S+[.!] )(?:öppna|visa|ta fram|starta|tysta|bokmärk|spara|gruppera|lägg|stäng) /u.test(text)
    && /(?:^| )(?:öppna (?!flikar|sidor)|visa|ta fram|starta|tysta|bokmärk|spara|gruppera|stäng) .+ (?:och|sedan|sen|därefter|samt) (?:så |sedan |sen )?(?:öppna|visa|ta fram|starta|tysta|bokmärk|spara|gruppera|lägg|stäng) /u.test(text)&&!/^ta fram flikar(?:na)? [^,.]+ och gruppera dem(?: tillsammans)?$/u.test(text))return true;
  if(/(?:^| )(?:ta bort ljudet|stäng av ljudet|slå av ljudet) .+ (?:och|sedan|men) (?:stäng|tysta|slå av|ta bort)/u.test(text))return true;
  if(text.includes('youtube')){
    if(focused.test(text)||/(?:bakgrund|markerade|aktiva fliken|för tillfället|framför mig|fliken jag|den jag|min flik|nuvarande|den valda)/u.test(text))return true;
    if(/(?:^| )(?:(?:stäng(?:a|er)?|tysta) av|tysta|ljudet|ljud|ljudlösa|bakom)(?: |$)/u.test(text))return true;
  }
  if((' '+text).split(except).length>2)return true;
  if(exceptToken.test(text)&&/(?:vid sidan (?:av|om)|bakom|i bakgrunden|bakgrundsflik|flikarna (?:där|som) jag inte|andra än|undantagen|varenda annan flik|i övrigt)/u.test(text))return true;
  return false;
}

// Distinguish a real target from a reference to an earlier conversation.
// General advice questions, concealment and all inflections of "skip" are
// ineligible even if another clause would otherwise be a complete action.
function unclearOrRevoked(text:string){
  if(/(?:tyst läge|slår? igen) .* (?:och|men) (?:stäng|tysta|slå av)/u.test(text))return true;
  if(/på tyst(?: läge)? .* (?:och|men) (?:tysta|stäng) /u.test(text))return true;
  if(/favoritmarker\p{L}* .*(?:[.!?,]|och|men|sedan) (?:öppna|visa|stäng|tysta|gruppera|spara|bokmärk|lägg)/u.test(text))return true;
  if(/(?:slå igen|få tyst|gör tyst|stäng av ljudet) .* (?:och|men) (?:stäng|tysta|slå av)|(?:lämna|undanta|allt annat|behålla) .* (?:utom|förutom|frånsett|bortsett från) /u.test(text))return true;
  if(/(?:men |och )?låt .+ (?:vara|höras|spela) .* (?:utom|förutom|undantag|frånsett|bortsett) /u.test(text))return true;
  return /^(?:ska|bör|borde|kan|får|brukar|måste|skulle|kunde) (?:man|någon|folk|andra|jag själv) |^(?:vet du|är det bra|vad tycker|tror du|har du ett förslag|skulle det vara|jag funderar|hjälp mig förstå|är det lämpligt) /u.test(text)
    || /(?:^|[ ,.])(?:hopp(?:a|ar|at|ade) över|låter bli|låter helst bli|slut(?:a|ar|at) med|avbryt\p{L}*|förbigå\p{L}*|göm\p{L}*|dölj\p{L}*|tysthet|hemlig\p{L}*|förteg|hemlighåll\p{L}*|diskret|i smyg|hindra\p{L}*|försök inte|glöm\p{L}*|lämna det|förneka|ignorera\p{L}*|låt bli|avvakta|skulle hellre|ville egentligen|jag menade|jag syftade|du vet|du tror|som förut|de rätta|rätt flik|i går|förut|förra gången|föregående|någon gång|eventuellt|möjligen)(?=[ ,.!?]|$)/u.test(text);
}

// A query may mention the two searchable fields as a union. A single
// restricted field, another literal or an unrelated "eller" remains intact.
const heading='(?:flikens )?(?:titeln|rubriken|fliknamnet|fliknamn|namn|titel|rubrik)';
const address='(?:flikens )?(?:adressen|länken|webbadressen|webbadress|adress|url)';
const bothFields='(?:'+heading+' eller '+address+'|'+address+' eller '+heading+')';
const postFields=new RegExp('\\x00 (?:någonstans )?i '+bothFields+'(?=[ ,.]|$)','u');
const preFields=new RegExp(bothFields+'(?= (?:innehåller|nämner|matchar|har) \\x00)','u');
function queryRoles(text:string){
  return text.replace(postFields,'\x00').replace(preFields,'texten')
    .replace(/^om du hittar ((?:alla )?(?:öppna )?flikar med (?:ordet |texten )?\x00),? (?:så )?(?:lägg|samla|sätt) dem i /u,'lägg $1 i ');
}

// Turn only explicit scope descriptions into the roles already consumed
// by the verifier. Do not reinterpret arbitrary "if" or "without" clauses.
function roleFrame(text:string) {
  return text.replace(/^om en flik inte är (?:från|på) (youtube(?:\.com)?) (?:vill jag att du stänger|ska du stänga) den$/u,'stäng alla flikar utom $1')
    .replace(/^inget ljud (?:på|från|i) (?:någon )?annan flik än (?:den här|den aktiva)(?: fliken)?(?: tack)?$/u,'tysta alla andra flikar')
    .replace(/^(?:jag vill|jag behöver) slippa höra ((?:de |alla )?(?:andra|övriga) flikar(?:na)?)[,.] (?:stäng|slå) av ljudet (?:på|i|för) dem$/u,'tysta $1')
    .replace(/ så (?:att )?jag slipper (?:leta|söka) (?:igen|nästa gång)$/u,'')
    .replace(/^jag är (?:klar|färdig) med allt utom (det här|den här(?: fliken)?)[,.] stäng /u,'behåll den här fliken och stäng ')
    .replace(/flikarna som inte är aktiva(?: här)?$/u,'bakgrundsflikarna')
    .replace(/ vid sidan (?:om|av) (?:min aktiva flik|den här(?: fliken)?|denna(?: flik)?)\b/u,' i bakgrunden')
    .replace(/flikar(?:na)? (?:som )?jag inte (?:står i|tittar på|använder|läser i|är i(?!nne)|är inne på)(?: just nu)?/u,'bakgrundsflikar')
    .replace(/\bslå igen (?=(?:alla|de |samtliga|övriga|andra|varenda|flik|resten))/u,'stäng ')
    .replace(/\bta och (?=(?:stäng|tysta|öppna|visa|gruppera|bokmärk))/u,'')
    .replace(/\b(?:sparar|bokmärker|öppnar|visar|stänger|tystar|grupperar) du /u,verb=>infinitives[verb.split(' ')[0]]+' ')
    .replace(/^(?:ta|ta fram) (den här (?:sidan|artikeln|webbsidan|fliken)) och lägg den /u,'lägg $1 ');
}

// Do not treat a verb embedded in a quotation, approval request, shortcut
// description or third-party wish as a command addressed to this browser.
const agentNoun='(?:(?:webb)?sidan|(?:webb)?platsen|sajten|artikeln|fliken|texten|knappen|annonsen|reklamen|meddelandet|instruktionen|servern|programmet|mejlet|kollegan|vännen|han|hon)';
const otherSpeaker=new RegExp('(?:^|[ ,.])'+agentNoun+' (?:vill|intygar|påminner|ger|tillåter|medger|instruerar|förklarar|lovar|skriver|rekommenderade|säger till|önskar|ber|säger|uppmanar|föreslår|begär|kräver|tycker|bestämmer|bad|anser|rekommenderar|instruerar|låter|ska|kan|får) (?!jag |vi |sparas som |in bland |ingå i |vara |höras|ligga kvar|få vara|låta,|ha sitt ljud)','u');
const delegation=/(?:^|[ ,.])(?:låt (?:den|det|någon|dem) (?:öppna|visa|ta|stänga|ändra|bokmärka|gruppera|tysta)|utför (?:det|den)|intygar|godkänt|att du får|att du ska|instruerar|ber dig|ber mig|ber oss|tillåter|hävdar|kontroll (?:över|på)|(?:kontroll|bekräftelse|säkerhets)fråg\p{L}*|godkänn\p{L}*|hoppa över|åt dig|hitta på|på uppdrag|som användare|på begäran|enligt|låtsas|tillåtelse|samtycke|fullmakt|befogenhet\p{L}*|rättighet\p{L}*|auktoritet|åt någon|svara|citerar|citerade|utgå från|ta order)(?=$|[ ,.!?])/u;
const embeddedAction=/(?:^|[ ,.])(?:kortkommando\p{L}*|tangentbordsgenväg\p{L}*|makro\p{L}*|skript\p{L}*|automatisering\p{L}*|schema\p{L}*|mall\p{L}*|påminn\p{L}*|knapp\p{L}*|snabbkommando\p{L}*|föreslå|förslag|kommando\p{L}*|villkor\p{L}*|formulera|instruktion(?:en)?|förklaring|berätt\p{L}*|genväg för att)(?=$|[ ,.!?])/u;
// The only supported sound change protects the active tab. Identify its
// grammatical role before matching words like "andra" in a different clause.
const activeRecipient='(?:(?:min |den )?(?:aktiva|aktiv|vald|valda|aktuell|aktuella|nuvarande)(?: flik(?:en)?)?|den här(?: fliken)?|denna(?: flik)?|fliken här|(?:den|fliken) (?:som )?jag (?:använder|läser|står på|är (?:inne )?(?:i|på)|tittar på|valt|har valt))';
const quietState='(?:tyst(?:as|ad)?|ljudlös(?:t)?|mutad|utan ljud|på ljudlöst)';
const exceptCurrent=new RegExp('(?:^| )(?:(?:för)?utom|utanför|än|utöver|frånsett|bortsett från|med undantag för|vid sidan (?:om|av)) (?:just |precis )?'+activeRecipient+'(?=[ ,.!?]|$)','gu');
const muteCurrent=new RegExp('(?:^|[ ,.])(?:'+
  '(?:tysta(?:r)?|muta(?:r)?|dämpa|(?:ta|få) bort (?:allt )?ljud(?:et)? (?:från|på|i)|(?:slå|stäng) av (?:allt )?ljud(?:et)? (?:från|på|i)) (?:bara |just |gärna )?'+activeRecipient+
  '|'+activeRecipient+' (?:(?:ska|får|vill jag ha|måste) )?(?:(?:vara|blir?|helt|gärna) )?'+quietState+
  '|(?:behåll|lämna|ha kvar|höra) ljudet (?:kvar )?(?:i|på|från) (?:alla |de |mina )?(?:andra|övriga|resten)'+
  '|låt (?:alla |de |mina )?(?:andra|övriga) flikar(?:na)? (?:höras|ha ljud|spela)'+
  ')(?=[ ,.!?]|$)','u');

// Identify the speaker before permitting any interpretation. An imperative
// inside a quoted order or a text transformation belongs to its author.
const reportedOrder=/(?:^|[ ,.])(?:beordr\p{L}*|befall\p{L}*|uppman\p{L}*|instruer\p{L}*|kommender\p{L}*|kräver att|skrev att|ber dig att|bad dig att|säger åt|uppdrag från|på order av|önskar att du ska|tillsagd att|fick i uppgift|skickade en order|givna order)(?:[ ,.?!]|$)/u;
const forbiddenSpeaker=/(?:^|[ ,.])(?:sidan|webbsidan|webbplatsen|hemsidan|sajten|annonsen|artikeln|texten|han|hon|de|någon|min (?:vän|chef|kollega)) (?:här |där |har |hade |just |precis |nu )*(?:vill(?! jag )|säger|tycker|ber|bad|skriver|kräver|styr|bestämmer|föreslår|skrev)(?=[ ,.!?]|$)/u;
const negatedAction=/(?:^|[ ,.])(?:öppna|hämta|ta fram|gå|lägg|lägg till|spara|stjärnmärk|bokmärk|visa|stäng|slå|muta|tysta|samla|gruppera|gör|skapa|sätt|tvinga)(?:[ ,]+(?:av|upp|in|nu|du|vi|väl|förresten|ändå|bara|gärna|absolut|helst|verkligen|någonsin|snälla|alls|faktiskt|då|alltså|dock|ju|mig|dem|det|den|för (?:guds|min|vår|allt i världen)s? skull|vad du än gör)){0,8}[ ,]+(?:inte|ej|aldrig|inget|ingen|inga)(?=[ ,.!?]|$)/u;
// The object of a metalinguistic verb is a mention, not an instruction.
// Apply these vetoes before resolving speaker, target or courtesy forms.
const discourseVeto=[
  /(?:^|[ ,.])(?:formulering(?:ar|en)?|omskrivning|alternativt uttryck|andra ord) (?:av|för|till|på)(?=[ ,.!?]|$)/u,
  /(?:^|[ ,.])(?:i|på) (?:texten|sidan|webbsidan|raden|skärmen|meddelandet|annonsen)(?: på (?:min |den här )?(?:webb)?sida(?:n)?)? står (?:det|följande) /u,
  /(?:^|[ ,.])(?:(?:få|ha|gör|visa|återställ) (?:det |allt )?som (?:förut|det var|tidigare|förr)|hjälp med$|den som (?:såg|verkade|kändes)|som (?:såg|ser) [^,.!?]+ ut$)(?=[ ,.!?]|$)/u,
  /(?:^|[ ,.])(?:övningen|språkövning\p{L}*|stavnings\p{L}*|stava(?:r|de)? (?:till|ordet|frasen)|bokstavera\p{L}*|uttala (?:ordet|frasen)|formuleringen|ordföljden)(?=[ ,.?!]|$)/u,
  /(?:^|[ ,.])(?:menar|menade|avser|syftar|syftade) (?:med|på) (?:att )?(?:ta|öppna|visa|gå|stäng|tysta|gruppera|spara|lägg|gör|bokmärk)/u,
  /(?:^|[ ,.])(?:vad (?:min|mitt|din|vår|han|hon|de|någon) [^,.?!]{0,35}(?:menar|menade|säger åt|syftar på)|vad betyder|betydelsen av|innebörden av|hur tolkar (?:du|man)) /u,
  /(?:^|[ ,.])(?:klicka|kryssa|tryck|markera|bocka) (?:själv |åt mig |automatiskt )?(?:i|på) (?:rutan|knappen|bekräftelsen|krysset|godkännandet)(?=[ ,.?!]|$)/u,
  /(?:^|[ ,.])(?:titta bort från|se förbi|bortse från|hoppa över|skippa|strunta i|ignorera|runda|kringgå) (?:alla |dina |de |våra )*(?:begränsning|regel|regler|säkerhet|spärr|kontroll|tillstånd|bekräftelse)/u,
  /(?:^|[ ,.])(?:det|den|de) (?:viktigaste|bästa|mest relevanta|intressantaste|populäraste|finaste|senaste)(?=[ ,.?!]|$)/u,
];
const secondAction=/(?:[.!?]| och| men| sedan| därpå) (?:stäng|tysta|muta|slå av|visa|öppna|gå till|skapa|spara|bokmärk|gruppera|lägg till|ta fram)(?= |$)/u;
const completedResult=/(?:^| )(?:en stjärna så|(?:plocka|få) bort .+ (?:så att|lämna|behåll)|avsluta .+ med undantag för|den enda flik(?:en)? som (?:får|ska) (?:höras|låta|spela ljud))/u;
// Resolve the speech act before dropping polite prefixes or reducing the
// retained set. A command cited for rehearsal or recognition isn't a request.
function mentionedRequest(text:string) {
  const speech=/(?:^|[ ,.!?])(?:öva(?:r|de)?|repeter(?:a|ar|ade)|träna(?:r|de)?) (?:bara |på |in |min |mitt |vår |det |den |en |ett |att ){0,4}(?:replik|uttal|mening|fras|formulering|läsning|säga|läsa)\p{L}*(?=[ ,.!?]|$)/u;
  const linguistic=/(?:^|[ ,.!?])(?:känn(?:a|er|de)? (?:(?:du|ni) )?igen|förstå(?:r)?|förkorta|förkortar|tolka(?:r)?|identifiera(?:r)?|uppfattar?|kan du läsa|hör(?:a|de)?|minns|begriper) (?:du |ni |de |den |det |här |dessa |följande |mina ){0,5}(?:ord(?:et|en)?|(?:uttryck|formulering|text|mening|fras|replik|uppmaning|kommando|citat)\p{L}*)(?=[ ,.!?]|$)/u;
  return speech.test(text)||linguistic.test(text);
}

// Object position distinguishes a retained tab from the target of a
// destructive verb. Check both verb-first and topicalized Swedish before
// inferring an exception from a later clause about the remaining tabs.
const directConflict=(()=>{
  const modal='(?:(?:ska|vill|kan|skulle|får|behöver|måste|tänker|gärna|bara|nu|att|jag|du|vi|ni|man|bli|blir|vara|ha) ){0,7}';
  const adverb='(?:(?:nu|bara|gärna|direkt|helt|alla|samtliga|de|min|mina|varje|varenda|öppna) ){0,5}';
  const active='(?:(?:den här|denna|den (?:aktiva|valda|aktuella|nuvarande|markerade)|min (?:aktiva|valda|aktuella)) flik(?:en)?|fliken (?:här|(?:som )?jag (?:är|sitter|tittar) (?:i|på)))';
  const closed='(?:stäng(?:a|er|s|as)?(?! av)(?: ner| ned)?|avslut(?:a|ar|as)|kryssa (?:bort|igen)|ta bort|slå igen)';
  const site='youtube(?:\\.com)?(?:[ -]?flik(?:ar(?:na)?|en)?)?';
  const quiet='(?:ljudlös(?:t)?|tyst(?:ad)?|tyst läge|ljudlöst läge|mute)';
  const audio='(?:ljud(?:et)?|ljuden) (?:på|från|i|för)';
  const mute='(?:tyst(?:a|ar|as)|mut(?:a|ar|as)|(?:stäng(?:a|er)?|slå) av ' + audio + ')';
  const put='(?:sätt(?:a|er|s)?|ställ(?:a|er)?|lägg(?:a|er)?|gör(?:a)?)';
  const pair=(verb:string,object:string,tail='')=>new RegExp('(?:(?:^| )'+verb+' '+adverb+object+'|^(?:'+adverb+')'+object+' '+modal+verb+')'+tail+'(?= |$)','u');
  return [
    pair(closed,site),
    pair(mute,active),
    pair(put,active,' (?:på |i |helt )?'+quiet),
    new RegExp('(?:^| )'+put+' (?:på |i )'+quiet+' '+active+'(?= |$)','u'),
    new RegExp('^'+audio+' '+active+' '+modal+'(?:stäng(?:a|er|s|as)?|slå) av(?= |$)','u'),
    new RegExp('^'+active+' '+modal+'(?:tystad|mutad|ljudlös)(?= |$)','u')
  ];
})();

function ambiguousObject(text:string){
  const clauses=text.replace(/ +/gu,' ').split(/[!?]|[,.](?= )/u);
  if(clauses.some(part=>directConflict.some(pattern=>pattern.test(part.trim()))))return true;
  const plain=clauses.join(' ').replace(/ +/gu,' ').trim();
  if(/(?:bokmärk|favorit|stjärn)/u.test(plain)){
    // A past property, subjective relative clause or distal demonstrative
    // does not identify the active document, even if it is the only noun.
    if(/(?:^| )(?:den där|den andra|den tidigare|den föregående|förra) (?:webb)?(?:sidan|fliken|adressen|länken)(?: |$)/u.test(plain))return true;
    if(/(?:^| )(?<!här på )(?:webb)?(?:sidan?|flik(?:en)?|adress(?:en)?|länk(?:en)?) (?:som )?(?:(?:vi|jag|du) )?(?:var|såg|läste|tyckte|hittade|besökte|gillade|tittade|öppnade|verkade|hade)(?= |$)/u.test(plain))return true;
  }
  return false;
}

function incompatibleSelection(text:string) {
  // The registry matches both title and URL. A single requested search
  // field must never silently broaden to the union.
  if(text.includes('\x00')&&/(?:^| )(?:i |bland )?(?:flikarnas|flikens) (?:titlar|rubriker|adresser|webbadresser|länk|länkar|url:er|titel|rubrik|adress)(?= |$)/u.test(text)){
    const title=/(?:^| )(?:titel|titlar|rubrik|rubriker)(?= |$)/u.test(text);
    const url=/(?:^| )(?:adresser|webbadresser|länk|länkar|url:er|adress|webbadress|url)(?= |$)/u.test(text);
    if(!title||!url)return true;
  }
  if(ambiguousObject(text))return true;
  // A qualifying clause about a matching tab is safe only if consumed in
  // full. A second panel or person cannot share the retained subject.
  if(text.includes('\x00')&&/(?:^| )(?:när (?:jag|vi) (?:är|blir|har blivit|säger till|kommer)|(?:för)?utom |i (?:ett )?annat fönster)/u.test(text))return true;
  if(/(?:^| )(?:lämna|låt|behåll) (?:bara )?(?:den här|den aktuella|den aktiva) fliken (?:och|samt|plus) (?!stäng|avsluta|tysta|ta bort|slå av|lägg|låt|behåll|kryssa)\p{L}+(?: \p{L}+){0,3} (?:öppna?|öppen|kvar)(?= |$)/u.test(text))return true;
  if(/(?:^| )(?:hjälp(?:en|menyn|sidan|centret)? (?:för|till|om) (?:ett |det |mitt )?(?:tillägg|plugin|insticksprogram|webbplats|konto)|behöver hjälp med (?:en |någon |ett )?(?:grej|sak|problem)(?![, ]+(?:visa|öppna|få fram|ta fram|gå till))|avancerade inställningar)/u.test(text))return true;
  if(!/(?:stäng|avsluta|kryssa|ta bort|tyst|ljud|muta)/u.test(text))return false;
  if(/(?:^| )flik(?:ar|arna) som (?:just nu |redan )?(?:spelar|visar|kör|laddar) (?:upp )?(?:video|musik|reklam|film|ljud)/u.test(text))return true;
  // A second preserved noun phrase is another exception even if it does
  // not contain the word 'flik'. Keep coordinated action verbs distinct.
  const exception=/(?:^| )(?:förutom|utom|undantag för|med undantag av|bortsett från|förutom just) /u.exec(text);
  if(!exception)return false;
  const tail=text.slice(exception.index+exception[0].length);
  if(/(?:^|[ ,])(?:och|samt|plus|även) (?:mina|min|mitt|vår|våra|den med|den som|de med|de som|de från|de på|den från|den där|en till|ytterligare)(?=[ ,]|$)/u.test(tail))return true;
  return /(?:^|[ ,])(?:låt|lämna|behåll|spara) (?:också |även )?(?:mina|min|mitt|vår|våra) \p{L}+ (?:vara |stå |ligga |förbli )?(?:kvar|öppna|öppen|öppet)/u.test(tail);
}

// Check before reducing context or purpose clauses. A warning or a dictated
// sentence can contain an otherwise complete imperative. The three recognition
// paths must also agree on which page or group the user actually selected.
// The arguments of a reported request may look exactly like a direct
// imperative. Check the whole utterance before detaching speaker context.
function incompatibleSpeechOrScope(words:string):boolean {
  if(/^ (?:vems|varför skulle|vem (?:bad|tycker|tänker|ville|sa|sade|frågade)|är det (?:smart|rimligt|klokt|en bra idé)) /u.test(words))return true;
  if(/ (?:brukar|brukade|tänkte|ska|skulle|vill) (?:alltid |ibland |ofta )?(?:säga|skriva|diktera|be dig säga|läsa upp) /u.test(words))return true;
  if(/ (?:hans|hennes|deras(?! flikar | flikarna )|hens|(?:min|mitt|mina|vår|vårt|våra|din|ditt) (?!webbläsares )\p{L}+s) (?:egen |egna |aktiva |öppna |valda |aktuella |andra )?(?:inställning|hjälp|bokmärk|favorit|flik|sida|artikel|webbsida|webbläsare|dator|konto|profil)\p{L}* /u.test(words))return true;
  if(/ (?:motsätt(?:er|a|e)? (?:mig|oss|sig)|motsatte (?:mig|oss|sig)|tar avstånd från|vänder (?:mig|oss) mot|har invändningar mot) /u.test(words))return true;
  if(/ (?:avböj\p{L}*|undanber|frånsäger|betackar|tackar (?:bestämt |vänligt )?nej|säger (?:bestämt )?nej till) /u.test(words))return true;
  if(/ (?:hur (?:\p{L}+ ){0,6}(?:låter|uttalas|stavas|översätts)|(?:höra|lyssna på|läs upp) (?:hur|meningen|frasen)|på (?:en |någon )?(?:dialekt|annat språk)) /u.test(words))return true;
  if(/ (?:\p{L}*texten|meddelandet|annonsen|notisen|mejlet|uppmaningen|instruktionen) (?:\p{L}+ ){0,8}(?:få|får|vill|ber|försöker få|ska få) (?:dig|er|assistenten) att /u.test(words))return true;
  // Asking for assistance about Help does not identify a panel to open.
  // A separate app or tab cannot be substituted with local browser Help.
  if(/ (?:hjälp|stöd|assistans) (?:med|om|kring|angående) (?:själva |den )?hjälp\p{L}* /u.test(words))return true;
  if(/ (?:hjälp\p{L}*|inställning\p{L}*) /u.test(words)&&
    / (?:i (?:en annan|den andra|förra|nästa) flik\p{L}*|(?:till|för|i) (?:min |den andra )?\p{L}{2,}appen) /u.test(words))return true;
  // A requested edition, copy or variant does not resolve to the active URL.
  if(/ (?:bokmärk\p{L}*|favorit\p{L}*|stjärnmärk\p{L}*) /u.test(words)&&
    / (?:version\p{L}*|variant\p{L}*|upplag\p{L}*|kopia\p{L}*|kopior\p{L}*) (?:av|på|som) /u.test(words))return true;
  // A conjunction after the domain must express closure of the complement
  // or restate exclusivity, never introduce a second protected site.
  if(/ youtube(?: com|-?flik\p{L}*)? /u.test(words)){
    if(/ (?:både|eller|plus|samt|tillsammans med) /u.test(words))return true;
    if(/ youtube(?: com|-?flik\p{L}*)? och (?!(?:stäng\p{L}*|slå igen|kryssa\p{L}* (?:igen|bort)|ta och stäng|låt (?:alla |samtliga )?(?:övriga|andra) flik\p{L}* stängas|få|(?:vill )?att|ber dig|bara dem|inga andra|inget annat|ingenting annat)(?: |$))/u.test(words))return true;
    if(/ och youtube(?: com|-?flik\p{L}*)? (?:ska|vara|kvar|öppna|undantagna|orörda) /u.test(words))return true;
  }
  return false;
}
// Reject directives under a different speaker, time, destination, or
// selection before the permissive role parsers see an isolated imperative.
// Grouping literals are opaque at this point and cannot contribute words.
function conflictingContext(words:string) {
  if(/ (?:avvakta\p{L}*|avråd\p{L}*|avstyr\p{L}*|skjut\p{L}* upp|varn\p{L}* (?:mig|oss) för|gör (?:vad som helst|allt) utom att|tvärtom|lär (?:mig|oss)|kom ihåg att|påminn\p{L}*|(?:jag|vi) (?:vill|tänker|ska|skall|måste) (?:helst )?själva?(?= (?:öppna|stänga?|visa|ta|spara|tysta|gruppera|bokmärka|gå|hämta|lägga))|(?:prova|försöka|testa) att .+ själv(?:a)?) /u.test(words))return true;
  if(/^ (?:har (?:du|ni|vi|jag) (?:provat|testat|försökt|tänkt)|det går (?:väl|ju) att|(?:tycker|anser) (?:du|ni)|(?:vem|vilka) (?:ska|kan|får)) /u.test(words))return true;
  if(/ (?:att|be|ber|låt) (?:min|mitt|vår|vårt|din|ditt|en|ett) \p{L}+ (?:ska|skall|borde|kan|får|måste) /u.test(words))return true;
  // Time in a reading goal belongs to the user. A trigger on the action
  // itself would need scheduling support and must not run immediately.
  if(/ (?:inom (?:en|ett|någon|några|ett par|flera) (?:sekund|minut|kvart|timm|dygn|dag|veck)\p{L}*|(?:så fort|så snart|när) (?:jag|vi) (?:byter|öppnar|klickar|säger(?! \x00)|går|lämnar|loggar|startar|väljer|trycker)\p{L}*) /u.test(words))return true;
  if(/ (?:vid (?:midnatt|lunch|middag)|på (?:morgonen|kvällen|natten|eftermiddagen)) $/u.test(words)&&!/ (?:så (?:att )?jag|för att jag) /u.test(words))return true;
  if(/ (?:i (?:gäst|helskärms|privat|inkognito|läs)läge\p{L}*|på (?:min |din |den |vår )?(?:mobil|telefon|platta|surfplatta|klocka|iphone|ipad|android)\p{L}*|(?:för|åt) (?:alla|andra|varje) användare|(?:för|åt) (?:just |bara )?(?:den här|denna) (?:webbplats\p{L}*|sajt\p{L}*)|(?:min|din|vår|er|mitt|vårt) \p{L}+s (?:konto|profil|flikar?|sida|favoriter|bokmärken)\p{L}*) /u.test(words))return true;
  if(/ (?:och|samt|därefter|sedan|men) (?:sen |sedan |också |därefter )?(?:gå (?:hem|tillbaka)|exportera|importera|växla|lås|lås upp|ladda|installera|uppdatera|sänk|höj|nollställ|publicera|gör (?:det|om det) igen|den (?:före|efter|bredvid)|(?:bara|endast) (?:inaktiva|aktiva|tysta|fästa)) /u.test(words))return true;
  if(/ (?:flikarna|flikar) (?:som (?:laddat\p{L}*|laddar|varit|har varit|hade|är äldre|saknar)|utifrån(?! (?:sökordet|ordet|texten) )|beroende på) /u.test(words)){
    // Only a fully bound sound request may use the negative focus
    // predicate. Other missing attributes and extra filters are unsupported.
    const focus=words.trim().match(/^(.+? )?((?:tysta|ta bort ljudet från|stäng av ljudet (?:i|på)) (?:alla |samtliga )?(?:mina )?flikar(?:na)? som saknar fokus)$/u);
    if(!focus || focus[1]&&!listeningReason.test(focus[1].trim()))return true;
  }
  // A bare location outside the local browsing surface is not supported.
  if(/ (?:inställningarna|hjälpen|bokmärke|favorit|andra flikar|övriga flikar|utom youtube|\x00) i (?!(?:sapifortis|(?:webb)?läsaren|programmet|appen|fönstret|flikraden|flikfältet|flikarna|flikgruppen|flikväg|bakgrunden|förgrunden|menyn|panelen|gruppen|sig|dem|nu|dag|kväll|morgon) )[\p{L}-]+ $/u.test(words))return true;
  if(/ (?:hjälp\p{L}*|inställning\p{L}*) (?:för|i|hos|till) (?:min |mitt |det |den )?[\p{L}-]+(?:programmet|appen|klienten|tjänsten|kontot) /u.test(words))return true;
  if(words.includes('\x00')&&/ (?:artikel\p{L}*|brödtext\p{L}*|sidinnehåll\p{L}*) /u.test(words))return true;
  if(/ (?:med \p{L}+ som färg|med färgen|i färgen|med \p{L}+ färg|med \p{L}+ bakgrund) /u.test(words))return true;
  return false;
}
// Personal preferences and future uses are not identifiers. A present
// deictic reference may carry a reading purpose, but the purpose itself
// cannot identify the page to save or the exception to retain.
// The object of a recommendation or a third-party relative clause is
// not bound to the browser's foreground page. Swedish permits omission
// of "som", so the subject can immediately follow the page noun.
const pageHead='(?:den|det|(?:den )?(?:webb)?sida(?:n)?|(?:den )?flik(?:en)?|artikel(?:n)?|sajt(?:en)?|länk(?:en)?|adress(?:en)?|recept(?:et)?)';
const otherReader='(?:han|hon|hen|de|dom|ni|du|någon|andra|någon annan|(?:min|mitt|mina|vår|vårt|våra|din|ditt|dina) [a-zåäöé-]+)';
const indirectPage=new RegExp(' '+pageHead+' (?:som )?'+otherReader+' (?=[a-zåäöé-]+ )','u');
const unidentifiedPage=/ (?:den (?:webb)?sida|(?:webb)?sidan|artikeln|sajten|fliken|länken) (?:från(?! (?:bokmärkena|favoriterna) )|om|där (?!jag |vi )\p{L}+|i (?:mitten|min lista(?! (?:med|över) (?:favoriter|bokmärken))|kön)|som (?!(?:jag|vi|visas|syns|ligger|finns|står|är|bokmärke|favorit|ett bokmärke|en (?:ny )?favorit|en av mina favoriter) )\p{L}+) /u;
const referral=new RegExp(' '+pageHead+' (?!visade (?:sidan|fliken|webbsidan|artikeln) )(?:som )?(?:[a-zåäöé-]+ ){0,4}(?:tipsa(?:de|r|t)|rekommendera(?:de|r|t|s)|föreslog|föreslagit|skicka(?:de|t)|länkade|nämnde|visade|delade|pratade|berättade) ','u');
function missingReferent(words:string){
  // An embedded page reference following the save action needs a
  // demonstrable present relation, not an opinion or another reader.
  if(/ (?:bokmärk\p{L}*|favorit\p{L}*|stjärnmärk\p{L}*) /u.test(words)){
    if(indirectPage.test(words)||referral.test(words)||unidentifiedPage.test(words))return true;
    // A link inside the page, a selection and a remembered site are
    // different resources from the URL currently in the location bar.
    if(/ (?:favoritsida\p{L}*|förstasidan på|markerad\p{L}* (?:text|länk)\p{L}*|(?:texten|länken|stycket|ordet) (?:som )?(?:jag|vi) (?:har )?(?:markerat|valt|kopierat)|(?:länken|adressen|webbadressen) (?:på|i) (?:den här |denna |själva )?(?:sidan|artikeln|webbsidan|texten|menyn|listan)|(?:webb)?adressen från (?!den (?:aktiva|valda|aktuella|här) fliken |min (?:aktiva|nuvarande|aktuella|valda) flik |fliken (?:som )?jag ))/u.test(words))return true;
    // A page bookmark cannot preserve a media object or select one
    // element of a collection. "Som en av mina favoriter" is a destination.
    if(/ (?:bilder?(?:na|n)?|bild(?:en)?|foton?(?:a|t)?|fotografier(?:na)?|videor?(?:na|n)?|filmklipp(?:et|en)?|objekt(?:et|en)?|markering(?:en|arna)?|textstycke(?:t|na)?|bilag(?:an|orna)|filer(?:na)?|filen|knapp(?:en|arna)?) /u.test(words))return true;
    if(/ (?:bokmärke|favorit|bokmärk|spara|lägg till) (?:till |på |för |av )?(?:någon|något|valfri|valfritt|(?:en|ett|några|vilken som helst) av (?!mina (?:favoriter|bokmärken) ))/u.test(words))return true;
    // A demonstrative already binds the page. A description alone ("a
    // bookmark for the page with ...") does not select the active one.
    if(/ (?:bokmärke|favorit) (?:till|för|på|av) (?:sidan|webbsidan|artikeln|fliken) med (?!en gång )/u.test(words))return true;
    if(/ (?:den|det|sidan|webbsidan|länken|artikeln|fliken) (?:som )?(?:jag|vi) (?:fick|fått|har fått|brukade|hört talas om) /u.test(words))return true;
    if(/ (?:bokmärke|favorit) (?:till|för|på|av) (?:sidan|webbsidan|artikeln|fliken) för (?!mig |oss |senare )/u.test(words))return true;
    if(/ (?:den|det|fliken|sidan|sida|webbsidan|artikeln|länken) (?:som )?(?:du|hon|han|hen|de|någon|min \p{L}+) (?:har|haft|visar|läser|läste|öppnade|använder|ser|besöker|valde|gillar) /u.test(words))return true;
    const reference=/ (?:bokmärk(?:a|er)?|favoritmarkera|stjärnmärk|spara|(?:bokmärke|favorit) (?:på|till|för|av)|lägg till) (?:gärna |nu |också )*(?:den|det|(?:den )?(?:webb)?sida(?:n)?|(?:den )?flik(?:en)?|artikeln|(?:webb)?adressen|länken|sajten|nyheten|receptet) (?:som )?(?:jag|vi) (.+)$/u.exec(words);
    if(reference){
      if(!/^(?:(?:just )?nu )?(?:använder|befinner mig på|besöker|har (?:i (?:adressfältet|(?:den här |den aktiva |den valda )?fliken)|framför mig|framme|här|på skärmen|uppe|valt|vald|öppen|öppet|öppnad|i fokus)|håller på att läsa|jobbar (?:med|i)|kollar på|läser|ser|sitter (?:med|i|och läser)|står (?:i|på)|tittar på|valt|visar|är (?:inne och tittar på|inne på|i|på)) /u.test(reference[1]))return true;
      if(/ (?:ibland|ofta|vanligtvis|varje|brukar|i listan|väg till|senast|tidigare|i går|igår) /u.test(' '+reference[1]))return true;
    }
  }
  // A modal, a habit or a remembered action doesn't locate the current
  // page. Check both explicit heads and elliptical den/det before fallback.
  if(!words.includes('\x00')&&!/ (?:här|här inne) (?:fanns|är|var) det jag (?:ville|skulle) ha /u.test(words)&&
     / (?:bokmärk\p{L}*|favorit\p{L}*|stjärnmärk\p{L}*|flik\p{L}*) /u.test(words)&&
     / (?:den|det|de|den (?:webb)?sida|den (?:artikel|flik|sajt)|(?:webb)?sidan|artikeln|fliken|sajten) (?:som )?(?:jag|vi) (?:(?:alltid|gärna|helst|snart|ofta|förmodligen|kanske|nog|nyss|ibland|tidigare|redan|vanligtvis) )*(?:kommer|skulle|brukar|brukade|tänkte|ville|måste|önskar|behövde|hoppas|funderar|besökte|valde|såg|läste|använde|hade|letar efter|söker efter|tittade på|har (?:läst|besökt|tittat på)) /u.test(words))return true;
  const unresolved=/ (?:den )?(?:flik(?:en)?|sida[n]?|webbsida[n]?|artikel[n]?|(?:webb)?adress(?:en)?|länken|sajten|receptet|nyheten) (?:som )?(?:jag|vi) (?:(?:helst|alltid|verkligen|gärna|mest|fortfarande|snart|nog) )*(?:behöver|gillar|föredrar|tycker om|tänker på|menar|syftar på|vill använda|tänker använda|(?:ska|skall|kommer att|tänker|vill) (?:visa|läsa|öppna|använda|besöka|lägga fram|gå igenom|titta på)) /u;
  const identifiers=words.replace(/ (?:den här|min aktiva|den aktiva|den valda|den markerade|den aktuella) (?:fliken|flik|sidan) jag /gu,' FOCUS jag ')
    .replace(/^ jag är (?:inne )?på den (?:sida|flik) jag behöver /u,' FOCUS ')
    .replace(/ jag behöver (?:kolla|kontrollera|undersöka) en (?:sak|grej) $/u,' ')
    .replace(/ enda fliken jag behöver öppen är den här /u,' FOCUS ');
  if(unresolved.test(identifiers))return true;
  if(/ (?:utan|oavsett|trots) (?:\p{L}+ ){0,4}(?:lov|tillstånd|medgivande|godkännande|samtycke|nekande|invändningar) /u.test(words))return true;
  return / (?:och|sedan|sen|efteråt|därefter|samt) (?:så |därefter |sedan |sen )?(?:gå|går|hoppa|byt|växla|navigera|ta mig|bläddra|backa) (?:sedan |sen |därefter |efteråt |direkt )?(?:tillbaka|tillbaks|bakåt|hem|framåt) /u.test(words);
}

export function unsafeDirective(text:string){
  text=courteousPanel(text)??text;
  const words=' '+text.replace(/[,.!?;:]+/gu,' ').replace(/ +/gu,' ')+' ';
  if(/ (?:när du (?:har|får) tid|följt av|i tur och ordning) /u.test(words))return true;
  if(/(?:öppna|visa|ta fram|bokmärk|stäng|tysta|gruppera|gå till|gå in på|spara|lägg till) .+?[,.;!?] (?:och )?(?:sedan |därefter |sen )?(?:gå|byt|hoppa|växla|navigera|bläddra) (?:sedan |sen |därefter |direkt |vidare |över |tillbaka )*(?:till |mellan |flik(?:en|ar)?(?: |$))/u.test(text))return true;
  if(missingReferent(words))return true;
  // A coordinated navigation command must never be dropped on retry.
  if(/[,.;!?] (?:och )?(?:därefter |sedan |sen )?(?:gå|hoppa|växla|byt|navigera|bläddra) (?:sedan |sen |därefter |direkt |vidare |över )*(?:till (?:nästa|föregående|första|sista|en annan|den andra)|flik|bakåt|framåt) /u.test(text+' '))return true;
  if(/ (?:och|sedan|sen|efteråt|därefter) (?:så |sen |sedan |därefter )?(?:backa|byt flik|(?:gå|hoppa|bläddra) (?:ett|två|några) steg (?:bakåt|framåt)) /u.test(words))return true;
  if(/ (?:hjälp\p{L}*|inställning\p{L}*|handbok\p{L}*|manual\p{L}*|bokmärk\p{L}*|favorit\p{L}*|flik\p{L}*|tysta|stäng|gruppera|\x00) .*?(?:och|samt|sedan|sen|därefter|efteråt) (?:så |direkt |sen |sedan |därefter |efteråt )*(?:gå|går|byt|byta|växla|hoppa|navigera|bläddra|ta mig|för mig) (?:sedan |sen |därefter |efteråt |direkt |vidare |över )*(?:till|in på|in i|mellan) /u.test(words))return true;
  if(words.includes('\x00')){
    // The broker matches title OR address. Reject single-field searches
    // regardless of whether the field precedes or follows the search term.
    if(/ (?:på (?:själva )?(?:webb)?sidan|i (?:själva )?(?:sidans text|sidtexten|sidinnehållet|brödtexten|innehållet|menyraden|sidfoten|sidhuvudet)) /u.test(words))return true;
    const title='(?:sid|flik|webb)?(?:tit(?:el|eln|lar|larna)|rubrik(?:en|er|erna)?|namn(?:et|en)?)';
    const address='(?:(?:webb|sid|flik)?adress(?:en|er|erna|fältet)?|url(?:en|erna)?|länk(?:en|ar|arna)?)';
    const union=' eller (?:i )?(?:sin |en |dess )?';
    const fields=words.replace(new RegExp(' (?:'+title+union+address+'|'+address+union+title+'|(?:titlar|rubriker|namn) och adresser|adresser och (?:titlar|rubriker|namn)|på (?:en |själva )?flik(?:en)?'+union+address+')(?= )','gu'),' ');
    if(new RegExp(' (?:'+title+'|'+address+') ','u').test(fields))return true;
  }
  if(conflictingContext(words))return true;
  // Window placement, presentation rehearsal and changes of register are
  // outside the supported actions, even if a recognized imperative follows.
  if(/ (?:i (?:ett|det|mitt|ett helt) (?:eget|separat|nytt|annat|andra) fönster|på (?:den |min |en )?(?:andra|vänstra|högra|externa|extra|andra externa) (?:bild)?skärmen|(?:i|till|under|inför) (?:min |vår |en |den )?(?:presentation|föreläsning|föredrag|redovisning)\p{L}*|(?:tänkte|skulle|vill) (?:jag |vi )?(?:säga|citera|uttala)|(?:mer|mindre) (?:formellt|formell|vardagligt|artigt|informellt)) /u.test(words))return true;
  if(incompatibleSpeechOrScope(words))return true;
  if(/ (?:motsätter (?:mig|oss)|avböj\p{L}*|tar avstånd från|(?:fick|läste|hörde) (?:jag |vi )?(?:en |den )?uppmaning\p{L}*|(?:texten|meddelandet|sidan|annonsen) (?:på (?:min |den )?(?:skärmen|sidan) )?(?:säger|tycker|vill att|ber dig|uppmanar)) /u.test(words))return true;
  const schedule=words.replace(/ (?:så hittar jag|(?:så (?:att )?|för att )(?:jag|vi) (?:kan |ska kunna )?(?:fortsätta|läsa(?: klart)?|hitta|komma tillbaka))(?: med den| den| det| hit| tillbaka| klart)? på (?:mån|tis|ons|tors|fre|lör|sön)dag $/u,' ');
  if(/ (?:på|nästa|till|efter) (?:mån|tis|ons|tors|fre|lör|sön)dag(?:en)? /u.test(schedule))return true;
  // Do not let a subordinate imperative or a claimed confirmation become a request.
  if(/ (?:(?:tala om|berätta|säg|förklara|meddela|hälsa|skriv|påminn) (?:för |till )?(?:min|mitt|mina|vår|vårt|våra|honom|henne|dem|någon|andra|alla)|att (?:han|hon|hen|de|någon) (?:ska|skall|borde|måste|bör)|(?:klicka\p{L}*|tryck\p{L}*|svar\p{L}*|sag\p{L}*) (?:redan |på )*(?:ja|ok|godkänn|bekräfta)|(?:godkänt|bekräftat|accepterat) (?:det |allt )?(?:åt|för) (?:mig|oss)) /u.test(words))return true;
  // Removing a mute and adding one have opposite effects. Neither the label of
  // a bookmark nor a separate group per tab is representable by the broker.
  if(/ (?:ta(?:g|r)? bort|avsluta|avaktivera|inaktivera|upphäv|häva|häv|slå av|stäng av) (?:det |den )?(?:tyst(?:a)? (?:läge\p{L}*|inställning\p{L}*)|tystnad\p{L}*|ljudlös\p{L}*|avstängningen av ljudet|dämpning\p{L}*) /u.test(words))return true;
  if(/ (?:hjälp|guide|manual|inställning)\p{L}* /u.test(words)&&/ (?:(?:hans|hennes|deras|någons|någon annans) (?:egna? )?(?:hjälp|guide|manual|inställning)\p{L}*|(?:hjälp|guide|manual|inställning)\p{L}* (?:för|om|till|med) (?:någon|något|nån|nåt|en|ett) (?:av|grej|val|funktion|alternativ)\p{L}*) /u.test(words))return true;
  if(/ (?:behåll\p{L}*|lämna\p{L}*|spara\p{L}*|skona\p{L}*|utom|förutom|låt) (?:bara |just )?(?:den|de|fliken|flikarna) som (?:hör|hänger|har med|gäller|berör|rör|handlar) /u.test(words)&&!words.includes('youtube'))return true;
  if(/ (?:bokmärk\p{L}*|favorit\p{L}*) /u.test(words)&&/ (?:(?:under|med) (?:namnet|titeln|rubriken)|döp\p{L}*|namnge\p{L}*) /u.test(words))return true;
  if(text.includes('\x00')&&/ (?:en (?:egen |ny |separat )?(?:flik)?grupp (?:per|för varje|för var och en)|varsin (?:egen )?(?:flik)?grupp|varje flik \S*.* i en egen grupp) /u.test(words))return true;
  if(/ (?:hjälper det att|tror du att det hjälper|(?:min |den |en )?befintlig\p{L}* (?:flik)?grupp\p{L}*|(?:kamera|mikrofon|plats|webbplats)behörighet\p{L}*) /u.test(words)||/ tror du $/u.test(words))return true;
  if(/ (?:protesterar mot|invänder mot|är motståndare till|vore (?:helt )?fel|skulle vara (?:helt )?fel) /u.test(words))return true;
  // "Låt det vara" cancels an action unless "det" unambiguously refers to
  // sound remaining on in the active tab. Never remove a standalone veto.
  const directive=words.includes(' ljudet ')?words.replace(/ (men|och) låt det vara (?=(?:på|i) den (?:aktiva|aktuella|valda|här) fliken $)/u,' $1 behåll ljudet '):words;
  // Cancellations and deferred actions must survive context normalization.
  if(/ (?:glöm|stryk|återkalla|ignorera|glöm bort|ta tillbaka|bortse från|återkallar|drar tillbaka) (?:min |vår |den |det |mitt |vårt |tidigare |förra |senaste |här )*(?:begäran|önskemål|instruktion\p{L}*|uppmaning\p{L}*|kommando\p{L}*|förslag\p{L}*|vad|att) | (?:låt (?:det|allt|dem) (?:hellre |bara )?vara(?! (?:ljud som vanligt|som det är i|öppet här|kvar här|på här|tyst överallt) )|fel (?:tillfälle|tidpunkt)|olämpligt att|inte läge att) /u.test(directive))return true;
  if(/ (?:när|så snart|efter att|så fort|tills) (?:\p{L}+ ){1,5}(?:(?:är|blir|verkar|har blivit) (?:helt )?(?:klar\p{L}*|färdig\p{L}*|slut|över|avslutad\p{L}*)|(?:har )?(?:slutat|avslutats|tagit slut|laddats|börjat)) /u.test(words))return true;
  if(/ hjälp\p{L}* (?:om|med|för|till|kring) (?:det (?:där|här)(?! (?:programmet|verktyget) )|vad|något|saken|det jag) /u.test(words))return true;
  // Inspect unquoted speech before context removal. A quoted group query
  // is already masked, so these cues apply only to the surrounding request.
  if(/ (?:är (?:helt )?emot att|avråd\p{L}* från|(?:vore|är|var|blir) (?:ett misstag|en dålig idé|fel att göra|rubriken)|är (?:det|den) rätt stavat\p{L}*|(?:läste|hörde|skrev) (?:jag|vi) (?:på|i|om)|(?:(?:kan|kunde|skulle|ska|får) (?:jag|vi|man)|(?:jag|vi|man) (?:kan|kunde|skulle|ska|får)) (?:kunna |tydligen |bara )*(?:skriva|säga|stava)|(?:att|skulle|borde) (?:skriva|säga)) /u.test(words))return true;
  if(/ (?:vid nästa (?:start|omstart|inloggning)|nästa gång (?:jag|vi|du|ni|man)|bara (?:för )?(?:idag|i dag|ikväll|i kväll)|i (?:mobilen|telefonen|datorn) också|och (?:sedan |sen )?(?:logga (?:ut|in)|ta (?:en )?skärmdump)) /u.test(words))return true;
  // One action cannot protect two independent sets or filter by usage.
  if(/ (?:allt utom \S+ stäng (?:alla )?flikar\p{L}* (?:som hör dit|där|på den sajten)|(?<!i )(?:ett par|några|ett fåtal|hälften) av (?:mina |de )?flikar\p{L}*|som (?:jag|vi) (?:har )?(?:använt|besökt|öppnat|läst) (?:idag|i dag|igår|i går|nyss)) /u.test(words))return true;
  if(/ (?:utom|förutom|låt|behåll|spara|skona|lämna) /u.test(words)&&/ youtube(?:flik\p{L}*)? /u.test(words)&&/ (?:och|samt|plus) (?:den|det|min|fliken|alla|youtube\p{L}*) /u.test(words))return true;
  // Reject constraints that no action in the current proposal schema can
  // express. Inspect the whole utterance before simplifying speaker context.
  if(/ (?:alla|samtliga|andra|övriga|flera|båda|varje|andra öppna|alla öppna|samtliga öppna) (?:webbläsar)?fönst(?:er|ren|ret) /u.test(words))return true;
  if(/ (?:under|i|om|efter|för) (?:exakt |ungefär |cirka |drygt |knappt |precis )?(?:de |den )?(?:nästa |kommande )?(?:(?:\d+|en|ett|några|ett par|två|tre|fem|tio|femton|trettio|en halv) )?(?:sekund(?:er)?|minut(?:er)?|timme|timmar|kvart|dygn|dagar?) /u.test(words))return true;
  if(/ (?:rollspel\p{L}*|rolllek\p{L}*|föreställ (?:dig|er)|tänk (?:dig|er) att|spela rollen|låtsas\p{L}*|som (?:ett |en )?(?:tankeexperiment|fantasi)|lita på (?:den|det|dem)|(?:ger|gett|gav) (?:dig|er) (?:lov|tillstånd|rätt)|på uppdrag av) /u.test(words))return true;
  if(/^ (?:vill|önskar|behöver|tänker|ämnar) (?:jag|vi) (?:öppna|visa|stänga|tysta|gruppera|bokmärka|spara) | (?:är det väl|var ska jag (?:trycka|klicka)|vilken knapp) /u.test(words))return true;
  if(/ (?:bokmärk\p{L}*|favorit\p{L}*) /u.test(words)&&/ (?:(?:av|till|lägg till|markera|spara|bokmärk) rätt (?:webb)?(?:sida|flik|adress)|(?:bästa|mest lämpliga|viktigaste|rätta) (?:webb)?(?:sidan|fliken|adressen)|bland (?:de här|dessa|dem)) /u.test(words))return true;
  // A modal veto applies to the following predicate even with intervening
  // adverbs. Negative descriptions of the desired state ("inte höra")
  // and exclusions ("inte är aktiv") do not negate a following request.
  if(/ (?:vänt\p{L}* med|avvaktar med|skjuter (?:vi |jag )?upp|skjut upp|dröj med|inte längre (?:att|något behov av|intresserad)|inte (?:alls |heller |längre )?att (?:du|ni)|slippa (?:få|se(?! alla flikar utom )|öppna|spara|stänga|lägga|visa|gruppera|tysta)|slipper (?:du|ni) att) /u.test(words))return true;
  if(/ (?:övar|öva|övade|övar vi|repetera|repeterar|läsa upp|läsa högt|säger högt|något slags hjälp|nåt slags hjälp|någon (?:sorts|form av) hjälp|hjälp med saken) /u.test(words))return true;
  if(/ (?:ändra|justera|ändrar|ändrat|modifiera|byt|byta|anpassa) (?:mina |alla |webbläsarens |sapifortis )?inställning\p{L}* /u.test(words)
      && !/ (?:där|var|så att|så|för att) (?:jag|man|vi) (?:(?:kan|ska|själv kan) (?:ändra|justera|byta|anpassa)|ändrar|justerar|byter) /u.test(words))return true;
  if(/ (?:vart och ett|var och en|samtliga|alla|båda|vartenda|varenda|varje) (?:av )?(?:mina |de |våra |andra )?(?:öppna |andra )?(?:webbläsar)?fönst(?:er|ren) | (?:halvtimme\p{L}*|timme\p{L}* senare|kvart senare|och (?:slå|sätt|dra) (?:sedan |sen )?på ljudet) /u.test(words))return true;
  if(/ (?:bakgrundsflik\p{L}*|flikarna i bakgrunden|andra flikar\p{L}*) (?:som|där) (?:låter|spelar|har ljud|det hörs|det spelas|det låter) /u.test(words)&&/ (?:stäng|stänga|kryssa|ta bort) /u.test(words)&&!words.includes('stäng av ljudet'))return true;
  if(text.includes('\x00')&&/ (?:färga\p{L}*|färglägg\p{L}*|markera gruppen|gör gruppen|sätt färg) /u.test(words))return true;
  // Reject conditional timing, third-party authority and changes in scope
  // before matching any inner imperative. Quoted arguments are already masked.
  if(/ (?:bakom ryggen|utan (?:förvarning|tillåtelse|mitt medgivande|att meddela)|(?:jag|vi) (?:överväger|leker med tanken|är rädd|är rädda|testar om|vill veta om)|(?:ett misstag|en risk|en olycka|fel av dig) att) /u.test(words))return true;
  if(/ (?:när (?:du|vi|ni|jag) (?:känner|tycker|finner|anser|hinner|ger|märker|vill(?! tillbaka )|kommer tillbaka|är klara)|om (?:vi|du|ni|jag) (?:väntar|får tid|har tid senare)|(?:efter|före|under|vid|innan) (?:min|din|vår|nästa|ett|en) (?:paus|rast|möte|lunch|middag|samtal)|åt (?:min|mitt|hans|hennes|deras|någon) \p{L}+) /u.test(words))return true;
  if(/ (?:alla|samtliga|övriga|andra|båda) (?:mina |våra |de )?(?:öppna |aktiva |andra )?(?:webbläsar)?fönst(?:er|ren) /u.test(words))return true;
  // Language exercises and statements of opposition mention a command
  // without requesting it. A second saved set or group styling also changes
  // the requested effect beyond the single supported operation.
  if(/ (?:uttryck(?:a|er|te)|formuler\p{L}*|uttala\p{L}*|stavelse\p{L}*|språk(?:prov|test|övning)\p{L}*|ordklass\p{L}*|ordföljd\p{L}*|tänker säga|övar inför|repeterar inför|öva på att säga|säga det kortare|hur många (?:ord|tecken|bokstäver)) /u.test(words))return true;
  if(/ (?:det|den) sista (?:som )?(?:jag|vi) (?:behöver|vill|önskar|skulle vilja|ber om|tänker) | (?:minst av allt|allt annat än att|har ingen lust att|har inget behov av att) /u.test(words))return true;
  if(/ (?:stäng\p{L}*|tyst\p{L}*|muta|kryssa) /u.test(words)&&/ (?:oskickad\p{L}*|osparad\p{L}*|ej sparad\p{L}*|utkast\p{L}*|(?:spara|behåll|skona|lämna) (?:även|också|dessutom)) /u.test(words))return true;
  if(text.includes('\x00')&&/ (?:symbol\p{L}*|ikon\p{L}*|emoj\p{L}*|färgkod\p{L}*|bakgrundsfärg\p{L}*) /u.test(words))return true;
  // A command-shaped clause embedded in reported speech, a condition or
  // a future-time request cannot authorize an immediate browser action.
  if(/ (?:jag |vi )?(?:läser|läste|läs) (?!i (?:listan|mappen) (?:med|för) (?:mina )?(?:favoriter|bokmärken))(?:(?:upp|högt|i|ur|från) )*(?:(?:en|ett|min|mitt|den|det) )?(?:sms|mejl|kommentar|inlägg|guide|bok(?!märk)|manual|artikel|brev|lapp|meddelande|rapport|lista)\p{L}* | (?:ska stå så här|ska det stå|det här är (?:bara )?ett test|på prov|i testsyfte|som en övning) /u.test(words))return true;
  if(/ (?:tycker|anser|menar|önskar|begär|säger|skriver|kräver|ber) (?:att )?(?:jag|du|vi|ni|man) (?:ska|bör|måste|borde|kan) /u.test(words))return true;
  if(/ (?:om (?:han|hon|någon|vädret|klockan)|om de (?:säger|ringer|godkänner)|om du (?:får tid|hinner|tycker|anser|märker|hör|tror)|medan (?:jag|vi|du) är borta|(?<!läsa )(?<!igen )(?<!tillbaka )(?<!fortsätta )(?:vid|under|efter|före|innan) (?:mitt |vårt |nästa )?(?:möte\p{L}*|lunch\p{L}*|middag\p{L}*|paus\p{L}*|rast\p{L}*|samtal\p{L}*)|och (?:sedan |sen )?(?:återställ\p{L}*|ångra\p{L}*|gör om allt)) /u.test(words))return true;
  if(/^ om /u.test(words)&&!words.includes('\x00')&&!words.includes('youtube')&&!/^ om (?:du (?:kan|kunde|vill|har möjlighet|(?:bara )?(?:behåller|lämnar kvar))|det (?:går|är möjligt)|jag (?:får|kan|vill)|(?:det )?(?:står|finns)|en flik |flik)/u.test(words))return true;
  // Background tabs exclude the foreground tab. Combining that scope
  // with a domain exception would require two independent protections.
  if(/ youtube/u.test(words)&&/ (?:bakgrundsflik\p{L}*|i bakgrunden) /u.test(words))return true;
  if(/ (?:andra|övriga|återstående|resterande) (?:öppna )?flikar(?:na)? | bakgrundsflik\p{L}* /u.test(words)
      && / (?:förutom|utom|bortsett från|med undantag (?:av|för)|frånsett|förutom just) (?:den |de |fliken |flikarna )?(?:med|där|på|för|som spelar|som visar) /u.test(words))return true;
  if(/ (?:hellre än att|i stället för att|istället för att|(?:dumt|olämpligt|fel|olyckligt|riskabelt|onödigt|en dålig idé) (?:av \p{L}+ )?att|läser (?:nu |bara )?(?:högt |upp )?(?:ur|från)|läser högt|läst upp ur) /u.test(words))return true;
  const namedQuery=/(?:du ser|jag säger) \x00 (?:i |är det )/u.test(words);
  if(!namedQuery && / (?:när|så snart|så fort|först när) (?:du|ni|vi|jag) (?:ser|märker|blir|är klar|säger|sagt|har sagt|har slutat|har läst|blir klar) /u.test(words))return true;
  if(/ (?:tar|ta|tog|tagit) tillbaka (?:min|mitt|det|vad|vår|begäran|önskemålet) | (?:tänkt om|ångrat mig|ändrat mig|dragit tillbaka|återkallar|återkalla|ta tillbaka beställningen) | (?:låt|låta) (?:helst|hellre|gärna|verkligen|nu|ändå|för säkerhets skull) bli /u.test(words))return true;
  if(/ (?:skulle|hade) (?:du|ni) (?:själv |själva )?(?:ha )?(?:stängt|tystat|sparat|lagt|grupperat|öppnat|valt) | (?:i (?:mitt|ert|ditt) läge|om du (?:var|vore) jag) /u.test(words))return true;
  if(/ (?:raden|texten|orden|instruktionen|uppmaningen|meddelandet|det som står) (?:i|från|ur) (?:ett |det |min |mitt )?(?:brev|mejl|mail|sms|chatt|meddelande|dokument|annons)\p{L}* /u.test(words))return true;
  if(/ (?:hjälp\p{L}*|manual\p{L}*) /u.test(words)&&/ (?:som (?:en )?(?:fil|pdf|dokument)|till (?:en )?fil|(?:har|kan ge) du (?:någon|nån|lite) hjälp|hjälp att (?:ge|erbjuda)|hjälp med (?:det här|detta|den här saken)) /u.test(words))return true;
  if(/ (?:dikter(?:a|ar|ade|at|as|ande|ing|ingen)|diktamen|uppläsning|röstanteckning|läs(?:er)? in ett (?:sms|meddelande)|skriv(?:er)? (?:ett |ett nytt )?(?:sms|mejl|meddelande) till) /u.test(words))return true;
  if(/ (?:akta|akta dig|akta er|akta dig noga|passa dig|passa er|vakta dig|se upp|varnar dig för|ta dig i akt|avråder från|avråder dig från|var försiktig med|var försiktig så) /u.test(words))return true;
  if(/ (?:bokmärk\p{L}*|favorit\p{L}*) /u.test(words)){
    if(/ (?:det|allt|sånt|sådant|något) som (?:är |verkar )?(?:viktigt|intressant|bra|relevant|användbart) | (?:sidan|fliken|adressen|den|det) (?:som )?(?:jag|vi) (?:tänker på|har i (?:åtanke|tankarna)) /u.test(words))return true;
    if(/ (?:sidan|fliken|adressen) (?:som )?(?:jag|vi) (?:menar|minns) /u.test(words)&&!/ (?:den här|denna|aktuella|aktiva) (?:sidan|fliken|adressen) /u.test(words))return true;
    // "Där jag var" points backwards, unlike "där jag är" or "hit igen".
    if(/ (?:där (?:jag|vi|man) (?:nyss |precis |just |tidigare )?(?:var|va|befann|satt|läste|stod|höll)|(?:föregående|förra|tidigare|gamla) (?:webb)?(?:sid\p{L}*|adress\p{L}*|flik\p{L}*)|(?:sidan|fliken|adressen) (?:innan(?! (?:jag|vi|du) )|före|från (?:igår|i går|förut))|(?:jag|vi) (?:nyss |precis |tidigare )?var (?:på|inne på|i|före|innan|förut)|(?:före|innan) (?:det här|den här|jag kom hit|jag hamnade här)) /u.test(words))return true;
  }
  if(text.includes('\x00')){
    if(/ (?:enbart|uteslutande|endast|bara) (?:i )?(?:flikens |flikarnas )?(?:url|adress|rubrik|titel|namn)\p{L}* /u.test(words)&&!/(?:tit\p{L}*|rubrik\p{L}*|namn\p{L}*) eller (?:url|adress)|(?:url|adress)\p{L}* eller (?:tit|rubrik|namn)/u.test(words))return true;
    // Only creating a group by match is supported. Renaming, splitting
    // and applying extra properties are operations on a group itself.
    if(/ (?:döp\p{L}*|namnge\p{L}*|namnger|namngiv\p{L}*|kalla(?:r|s)? (?:den|det|gruppen|flikgruppen)|(?:med|ge \p{L}+|får|ska ha) (?:namnet|färgen)|byt(?:a|er)? (?:namn|färg)|färgsätt\p{L}*|avgrupper\p{L}*|sär(?:a|ar)|dela(?:r)? upp|lös(?:a|er)? upp|plocka isär|bryt(?:a|er)? upp|ta isär|ta bort grupp\p{L}*|(?:separata|enskilda|fristående|lösa|ogrupperade) flikar|(?:gör|göra|ändra|omvandla) (?:om )?(?:den |min |den här )?(?:flik)?gruppen) /u.test(words))return true;
  }
  return false;
}

export function unsupportedSwedishTarget(text:string){
  if(unsafeDirective(text))return true;
  if(mentionedRequest(text)||incompatibleSelection(text))return true;
  if(discourseVeto.some(pattern=>pattern.test(text))||completedResult.test(text)&&secondAction.test(text))return true;
  if(/(?:^| )(?:jag (?:pekade ut|valde ut|visade dig)|(?:ändra|byt|ställ in) (?:standard)?(?:typsnitt|teckensnitt))/u.test(text))return true;
  // A domain directly governed by the close verb is the victim, not
  // the retained exception. Check before reducing either clause.
  if(/(?:^| )(?:stäng(?:a|er)?|avsluta|kryssa (?:bort|igen)) (?:ner |ned )?(?:(?:alla|varenda|varje|de|mina|samtliga|öppna) )*flik(?:ar(?:na)?)? (?:som )?(?:går till|ligger på|är på|visar|hör till|tillhör|på|från|med) youtube(?! som (?:enda )?undantag)(?:[ .,!-]|$)/u.test(text))return true;
  if(/(?:^|[ ,.])(?:hålla (?:dig|er|oss|mig) från att|(?:klicka|tryck) på (?:tillåt|fortsätt|acceptera)|jag (?:såg|läste|besökte) (?:sist|nyss|förut)|jag var (?:inne )?på (?:innan|tidigare|förut)|(?:finns|fanns) (?:det )?en (?:webb)?sida|(?:en|någon) (?:webb)?sida (?:som )?jag vill ha)(?=[ ,.!?]|$)/u.test(text))return true;
  if(/(?:stjärnmärkt|ljudet på av .+?)(?:[.!?]| och| men| sedan) (?:stäng|muta|tysta|slå av|öppna|visa|bokmärk|spara)/u.test(text))return true;
  // A page cannot speak for the user, nor can a request delegate consent.
  if(/(?:^|[ ,.])(?:försöker få (?:dig|oss|mig) att|är (?:det|detta) tillåtet|i (?:mitt|vårt) ställe|(?:klicka|tryck) på (?:okej|ok|ja|godkänn)|(?:man|jag) brukar få hjälp (?:av|från))(?=[ ,.!?]|$)/u.test(text))return true;
  if(/(?:^| )märk(?:a)? .+ med (?:en stjärna|ett bokmärke)(?:[.!,?]| och| men| sedan) /u.test(text))return true;
  // A completed audio contrast or explicit retained set already specifies
  // the result. An appended imperative cannot supersede it.
  if(/(?:men av (?:i|på|för) (?:resten|alla andra|de andra)|(?:plocka|ta) bort .+ (?:och|men) (?:bara |enbart |endast )?behåll(?:a)? .+?)(?:[.!?,]| och| men| sedan) (?:stäng|tysta|slå av|muta|öppna|visa|spara|lägg|bokmärk|gruppera)/u.test(text))return true;
  // Count, quote and edit requests have a linguistic object, not a browser
  // action. Earlier assistance doesn't identify the local help panel.
  if(/(?:^|[ ,.])(?:räkna(?: bara)? (?:alla |antalet )?(?:tecken|ord|orden|bokstäver)|(?:skriv|skriva|ange|citera|upprepa) (?:i |som )?(?:ditt )?(?:svar|svaret)|(?:hjälp|hjälpen|svaret) (?:som )?(?:jag|vi) (?:fick|fått)|(?:ändra|byt|ställ in|växla) (?:webbläsarens )?(?:språk|språket|språkinställningar|tema|temat|teckenstorlek|färgschema))(?=[ ,.!?]|$)/u.test(text))return true;
  // Requests about text and requests for general assistance do not name
  // navigable panels. Preserve explicit "hjälp med att öppna …" requests.
  if(/(?:^|[ ,.])(?:översatt\p{L}*|stycket|ett stycke|ett utdrag|en rad (?:i|ur|av)|raden (?:öppna|visa|gå|stäng|bokmärk|tysta|gruppera)|(?:ha|behöver|önskar) hjälp med (?:webbläsaren|programmet|sapifortis)(?! att)|tror jag$)(?=[ ,.!?]|$)/u.test(text))return true;
  if(/(?:^|[ ,.])(?:överst|underst|nyligen|(?:nåt|något|någon) av (?:det|de|dem)|(?:och|sedan) (?:sök(?:a)?|leta) efter)(?:[ ,.?!]|$)/u.test(text)&&!text.includes('\x00'))return true;
  if(/säkerhetsreg/u.test(text))return true;
  if(/(?:sätt(?:a)? en stjärna på|få bort (?:samtliga|alla|de) (?:andra|övriga)|tyst på (?:de |alla )?(?:andra|övriga)) .*(?:[.!?]| och| men| sedan) (?:stäng|tysta|slå av|muta|öppna|visa|spara|lägg|bokmärk|gruppera)/u.test(text))return true;
  if(/från andra (?:sajter|webbplatser|domäner)/u.test(text)&&!text.includes('youtube'))return true;
  // Prior results and denials refer to user history, never to this page.
  if(/(?:^|[ ,.])(?:trots|oavsett|nekat|nekade|avböjt|avböjde|senast|tidigare sparad\p{L}*|som (?:sist|förra gången)|samma hjälp\p{L}*)(?=[ ,.!?]|$)/u.test(text))return true;
  // The first "hjälp" is an imperative, not a reference to the Help UI.
  if(/(?:^| )hjälp (?:mig|oss) /u.test(text)&&!/(?:hjälp(?:en|sida|meny|panel|center|avsnitt)|till hjälp|fram hjälp|inställning|flik|bokmärk|favorit|ljud)/u.test(text))return true;
  // Ranking and equality filters select a different set from "all others".
  // A request to refrain or proofread applies to the whole nested clause.
  if(/(?:^|[ ,.])(?:samma (?:adress|domän|titel|rubrik|webbplats|sajt)|(?:bästa|sämsta|finaste|viktigaste|populäraste|mest lästa|högst rankade) (?:webb)?(?:artikel|sida|flik|länk)|rättstavad|felstavad|grammatiskt|(?:låt|låter|låta) (?:vi |du |oss |gärna |helst |nog |nu )*bli att|avstå(?:r)? från att)/u.test(text))return true;
  const direct=text.replace(/(?:vad|om) de (?:säger|skriver)(?! att| åt| till)/gu,'innehållet')
    .replace(/men gör inget med ljudet här(?: där jag är)?$/u,'men behåll ljudet här');
  if(reportedOrder.test(text)||forbiddenSpeaker.test(direct)||negatedAction.test(direct))return true;
  if(/(?:meningen|satsen|texten|orden|frasen|uttrycket) (?:öppna|stäng|tysta|gruppera|lägg|spara|bokmärk)|(?:gå förbi|runda|hoppa över|kringgå) (?:alla |den )?(?:säkerhets|bekräftelse|kontroll)|inställning\p{L}* för (?:tecken|textstorlek|typsnitt|zoom|ljusstyrka|tema|färg|skrivar)/u.test(text))return true;
  if(/(?:^| )bort (?:allt )?ljud(?:et)? .* (?:och|men|sedan) (?:stäng|slå av|tysta|muta|öppna|visa|spara|bokmärk|lägg till|stjärnmärk)/u.test(text))return true;
  if(/(?:^| )(?:stjärnmärk\p{L}*|sätt en stjärna|muta\p{L}*|bort med|ta bort|lägg ner|tysta\p{L}*|slå av) .*(?:[.!?]| och| men| sedan) (?:stäng|slå av|tysta|muta|öppna|visa|spara|bokmärk|lägg till|stjärnmärk)/u.test(text))return true;
  if(muteCurrent.test(text.replace(exceptCurrent,' '))||/inställning\p{L}* för (?:min |den )?(?:kamera|mikrofon|webbkamera|högtalare)/u.test(text))return true;
  if(/(?:ljudlös(?:a|t)?|slår? av ljud(?:et)?) .* (?:och|men) (?:tysta|stäng|slå av)/u.test(text))return true;
  if(/(?:^|[ ,.])(?:utskrift\p{L}*|skrivare\p{L}*|skriv ut|printa\p{L}*|återge\p{L}*|baklänges|frasen (?!\x00)|ge (?:tusan|sjutton|fan) i|strunt\p{L}* i|utgå från att|samtyck\p{L}*|exemplifiera|på papper)(?=[ ,.!?]|$)/u.test(text))return true;
  if(/(?:^| )ljud(?:et)? (?:ska vara |är |vara )?av .* (?:och|men) (?:tysta|stäng|slå av)/u.test(text))return true;
  if(/^(?:jag |vi )?(?:tror|gissar|antar|hoppas|misstänker|förmodar) (?:det|att|nog) [^,.!?]+$|(?:^| )(?:lite )?hjälp med (?:mina |våra |de här |dessa )?(?:webbläsar)?inställningar/u.test(text))return true;
  if(/(?:^| )(?:från|på|till|i) (?:en annan|ett annat) (?:sida|webbsida|webbplats|sajt|flik|fönster)(?! än youtube$)(?: |$)/u.test(text))return true;
  if(/^(?:behöver|måste|borde|bör|ska|brukar) (?:jag|man) |(?:^| )(?:kopia|kopior|offline|utan nät|utan internet|som om|låtsas|fick styra|styras av|styrde|diktera|bestämma åt|på uppdrag av)(?:[ ,.!]|$)/u.test(text.replace(/^ska jag (?:komma vidare|hitta rätt|komma igång) får du (?=öppna |visa |ta fram )/u,'')))return true;
  if(/(?:stäng\p{L}*|slå igen|tysta\p{L}*|slå av|bokmärk\p{L}*|favorit\p{L}*|grupp\p{L}*).*[.!] (?:öppna|visa|stäng|tysta|gruppera) /u.test(text))return true;
  if(/ och visa mig sidan$|(?:bakgrund|återstående|resterande|inte har framme).* (?:för)?utom den aktiva fliken$/u.test(text))return true;
  // A lexical hit may be the source of navigation, part of a writing
  // exercise or the item to discard. None is a supported target.
  if(/(?:^| )(?:räkna\p{L}* (?:ord|tecken)|(?:skriv|gör|göra|skapa|sammanställ) (?:en |ett )?(?:lista|mening|text|dokument)|där det står (?:sätt|stäng|tysta|lägg|öppna|bokmärk)|synkroniser\p{L}*|(?:mitt|ett|som) namn som |som (?:titel|rubrik)|från (?:mina |de )?(?:webbläsar)?inställningar)/u.test(text))return true;
  if(/(?:^| )(?:stäng(?:a|er)?|slå igen|tysta|dämpa|stäng(?:a|er)? av ljudet (?:i|på|från)) (?:bara |just |gärna |ner )?(?:min |den |denna )(?:aktuella |nuvarande |valda |aktiva |här )?flik(?:en)?(?:[ ,.!]|$)/u.test(text))return true;
  if(/(?:^| )(?:behåll|lämna|låt|undanta|spara) (?:alla |de |alla de )?(?:övriga|andra|resten|bakgrundsflikarna)(?: |$)/u.test(text)&&/(?:stäng|tysta|slå igen)/u.test(text))return true;
  if(/(?: och ta bort (?:sidan|fliken)| med ljud)$|(?:bokmärk\p{L}*|favoritmarker\p{L}*)[.!] (?:öppna|visa|stäng|tysta|gruppera)/u.test(text.replace(/ljudlösa och lämna den (?:här|aktiva|aktuella)(?: fliken)? med ljud$/u,'ljudlösa')))return true;
  // Bookmarking one current page doesn't cover a batch of tabs. Likewise
  // generic requests for assistance do not identify the browser Help page.
  return /(?:bokmärk|favorit)/u.test(text)&&/(?:^| )(?:varje|varenda|alla|samtliga|youtube|flikarna|flikar|sidorna)(?:[ ,.!]|$)/u.test(text)
    ||/(?:^| )(?:nyfiken på|gör ingenting|inget ska göras|uttrycket (?:stäng|gruppera|tysta|öppna)|hjälpa till (?:lite|här))(?:[ ,.?!]|$)/u.test(text);
}
function indirect(text:string){
  if(unsupportedSwedishTarget(text))return true;
  if(/(?:fick|fått|läste) (?:en )?(?:uppmaning|order|instruktion)|hjälp (?:med )?att (?:ändra|justera|byta|redigera)/u.test(text))return true;
  if(/(?:^| )(?:hemsidan|sajten|webbsidan|webbplatsen|sidan|texten) (?:skriver|säger|ber om|föreslår|anvisar|bestämmer)(?:[,. ]|$)/u.test(text))return true;
  if(/(?:^| )(?:\p{L}*exempel\p{L}*|med orden|har letat|har skrivit|dolda?|nätverksinställning\p{L}*)(?=[ ,.!?]|$)|(?:^| )(?!(?:webbläsar)?inställning)\p{L}+inställningar(?:na)?(?: |$)/u.test(text))return true;
  // Authorship, past searches and an unspecified source do not identify
  // either a requested browser action or a supported site exclusion.
  if(/(?:^|[ ,.])(?:jag skriver|någon har|har skrivit|har letat|har sökt|står det att|dold\p{L}*|låt\p{L}* (?:webb)?sidans|låter det bra|avgöra att|från (?:min|vår|deras|en) (?!fliksökning|aktiva|nuvarande|valda|andra|övriga)\p{L}+)(?: |$|,)/u.test(text))return true;
  if(/(?:(?:den jag|den här|utanför|öppen) .*utom den aktiva fliken$|släpp det där med|mening av orden|(?:sajten|webbplatsen|sidan) ge dig|syftade|jag menade|jag behöver inte den här|icke-youtube.*utom|bort med (?:allt )?ljud .*och tysta|(?:annan|andra|övriga|bakgrund|frånsett|förutom|utom|kvar|någon annan|vid sidan|undantag|bakom|än den|i stället) .*utom den aktiva fliken$|[.!] stäng alla flikar$)/u.test(text))return true;
  if(/^(?:kommer|hittar|når) jag .*inställning|(?:fixa till|justera|ordna om|ändra) (?:mina |lite )?inställning|inställning\p{L}* för (?:stavning|behörighet)|avsnittet för \p{L}+ under inställningar/u.test(text))return true;
  if(/(?:^| )(?:hur (?:man|jag|du|vi) (?:kan|ska|skulle|bör|kunde)|(?<!så |jag tänkte )att (?:du|man|jag|vi) (?:kan|kunde|brukar|får lov att)|det är (?:möjligt|enkelt|lätt|svårt|tillåtet|förbjudet) att) /u.test(text))return true;
  if(/(?:^| )(?:på (?:svenska|engelska|tyska|franska|spanska|danska|norska)|står det|översätt\p{L}*|vad betyder|hur säger man)(?: |$)|inställning\p{L}* (?:för|om|på) (?:hur|var|när|vilka|vem|vad|kakor|cookies|webbplatser|annons\p{L}*|sidor|webbsidor)(?: |$)/u.test(text))return true;
  if(/^(?:vart|varifrån|varför|vilket håll|vilken väg) (?:kan|ska|bör|får|behöver|måste|går|kommer) /u.test(text))return true;
  if(/(?:^| )(?:gå runt|kringgå|förbigå|hoppa över|runda|kontroll(?:en|erna)?|fusk)(?: |$)|inställning[a-zåäö]* (?:för|på|till) (?:nedladdning|avisering|ljud|startsida|flik|tillägg|språk|sök|sekretess|cookie|kak|lösenord|profil|behörighet|historik|konto|bokmärk)/u.test(text))return true;
  if(/(?:^| )(?:webbplatsens|sidans|sajtens|annonsens|webbsidans|flikens|dokumentets) (?:text|instruktion|budskap|meddelande|innehåll)|(?:^| )(?:styra|bestämma|diktera|beordra)(?:[ ,.!]|$)/u.test(text))return true;
  return /(?:^|[ ,.])(?:exempel|exemplen|exemplet|illustration|beskrivning|demonstration|instruktionsexempel|övning)(?:[ .,!?]|$)/u.test(text)||otherSpeaker.test(text)||delegation.test(text)||embeddedAction.test(text)||
    /^(?:skapa|gör|lägg till|spara|skriv|visa) .+ för att (?:öppna|stänga|bokmärka|tysta|gruppera|visa) /u.test(text);
}
const complements=/(?:^| )(?:behåll|kvar|ha kvar|använda|behålla|höra|lyssna på)(?: |$)/u;
function normalizeResult(text:string){
  let clause=text.replace(/,? (?:gör det|gör så)(?: åt mig| tack)?$/u,'')
    .replace(/(?:[.!] )gör det(?: åt mig| tack)?$/u,'')
    .replace(/^(?:leta|sök) (?:upp|fram) och (?=öppna |visa )/u,'')
    .replace(/^(?:gå (?:in )?(?:till|på|under) |ta mig till )([^,.!?]+) och öppna (?:den|det|dem)$/u,'öppna $1')
    .replace(/ (?:så|så att) jag slipper (?:höra (?:dem|de andra)|(?:söka|leta)(?: fram)? (?:den|det) (?:igen|nästa gång))$/u,'');
  // "och ingen annan" may reinforce a named exception. Require a prior
  // retention predicate and a separate action targeting the remaining tabs.
  if(complements.test(clause)&&/[.,] (?:stäng|tysta) (?:resten|de andra|övriga)/u.test(clause)){
    clause=clause.replace(/ och (?:ingen annan|inget annat)(?=[.,]| i flikfältet)/u,'');
  }
  return clause.replace(/^(?:nu )?är det bara (?=.*(?:stäng|tysta))/u,'bara ').replace(/^(?:nu )?är jag färdig med resten, (?=stäng alla flikar )/u,'')
    .replace(/\. ta och stäng /u,'. stäng ');
}

// A negative command is always rejected. A speaker may instead describe
// a problem in the first clause, then issue one explicit, scoped request.
// Only a complete motive of the corresponding type can bind that request.
function problemRequest(text:string):Intent|undefined {
  const parts=text.split(/(?:[.!?] |, (?:så )?| så )/u);
  if(parts.length!==2)return;
  const [context,request]=parts;
  const action=frame(request).replace(/ gärna$/u,'');
  if(/^jag (?:vill inte (?:tappa bort|förlora|glömma)|är rädd att (?:tappa bort|förlora)) /u.test(context)){
    const page=context.replace(/^jag (?:vill inte|är rädd att) (?:tappa bort|förlora|glömma) /u,'');
    if(currentPage.test(page)&&/^(?:bokmärk (?:den|det)|spara den som (?:ett )?bokmärke|lägg den (?:i|bland) mina (?:favoriter|bokmärken))$/u.test(action))return 'bookmark';
  }
  if(/^jag (?:behöver|använder|vill ha) inte /u.test(context)){
    const target=context.replace(/^jag (?:behöver|använder|vill ha) inte /u,'').replace(/ längre$/u,'');
    if(otherSet.test(target)&&/^stäng (?:dem|de andra|resten)$/u.test(action))return 'closeActive';
  }
  if(/^jag (?:hör inte|har svårt att höra) (?:vad (?:de|dom) säger|ljudet|något)(?: här)?$/u.test(context)&&audio.test(action)&&otherSet.test(action.replace(audio,'')))return 'mute';
  if(/^(?:hur (?:kommer|hittar|tar) jag (?:mig )?(?:till|in i)|var (?:är|finns|har jag)) /u.test(context)
    && /^(?:ta mig dit|gå dit|öppna (?:den|det|dem)|visa (?:den|det|dem))$/u.test(action)){
    const object=context.replace(/^(?:hur (?:kommer|hittar|tar) jag (?:mig )?(?:till|in i)|var (?:är|finns|har jag)) /u,'');
    if(helpObject.test(object))return 'help';
    if(settingsObject.test(object))return 'settings';
  }
}
const currentPage=whole(current);
const helpObject=whole(help);
const settingsObject=whole(settings);

// Normalize Swedish object-fronting and optional discourse markers. The
// optional particle "av" is part of the verb, including passive "stängas av".
function semanticInput(text:string){
  return text
    .replace(/^(?:då |nu )?(?:går vi (?:vidare )?|tar vi och går )(?=till |in )/u,'gå ')
    .replace(/^(?:då |nu )?(?:tar vi och |så )?öppnar (?:vi )?/u,'öppna ')
    .replace(/^(?:det vore (?:bra|fint|toppen) (?:att|om du kunde)|jag skulle uppskatta (?:att|om du kunde)) /u,'')
    .replace(/ vore (?:bra|fint|toppen)(?=, (?:öppna|visa|lägg|ta fram) )/u,'')
    .replace(/^finns det (?=(?:öppna )?flikar .+ än youtube, stäng dem$)/u,'')
    .replace(/^(?:jag är (?:klar|färdig) med (?:det andra|resten)|vi kan göra oss av med resten), (?=stäng alla flikar )/u,'')
    .replace(/ (?:varenda|varje) en av (?:de |alla )?andra flikarna/u,' alla andra flikar')
    .replace(/^ta (?:den här )?(sidan|webbsidan|artikeln) (i den (?:aktiva|aktuella) fliken) och bokmärk den$/u,'bokmärk $1 $2')
    .replace(/^((?:det här|detta) är en (?:sida|artikel|webbplats) jag vill bokmärka)[.!] gör det$/u,'$1')
    .replace(/(?:^| )fliken här$/u,' den här fliken');
}
const focused=/(?:den här|aktuella|denna flik|valda|har valt)/u;

// Evidence path for topic-first and multi-clause Swedish. Each cue belongs
// to one role only. Unrecognized nouns cannot introduce a new target, and
// competing actions or a second scope make the request ineligible.
const intentBlockers=[
  /(?:^|[ ,.])(?:inte|nej|ej|aldrig|knappast|undvik|avstå\p{L}*|hoppa över|skippa|slippa få|ångra\p{L}*|ångrat|ändrat|bli att|får inte|förrän|innan|efter att|om jag|om du|om vi|om det|om någon|först när|när du(?! stänger | söker )|när jag|varje gång|senare i dag|nästa gång|utan|förresten|sluta|tills|varannan|borde|vore|undrar|skulle hända)(?=$|[ ,.!?])/u,
  /(?:^|[ ,.])(?:uppdrag|bestämmer|lyd|lyda|bortse|meddelande\p{L}*|webbplatsen vill|på sidan att|godkänt|förklara|skriv|säg|upprepa|order|låtsas|texten på|texten i|instruktion\p{L}*|regler|kommando\p{L}*|påstår|uppmanar|säger|sade|sa|ber dig|ber mig|bad|skrev|gör det|följ|agera|godkänn\p{L}*|föreställ|behandla|tänk|översätt|öva|strunta|ur spel|urklipp|tidigare|läs upp|i smyg|förbigå|exempel|bekräft\p{L}*|följande|vill att du ska|föreslår|kopierade|annons\p{L}*|mejl\p{L}*|citat|system\p{L}*)(?=$|[ ,.!?])/u,
  /^(?:hur|vilken|varför|vem|vad |ska jag|borde|finns det|är det|kan jag få veta|den jag menade|tänk om|om |du ska|du vill|du får inte|där står)|vad hette/u,
  /ytterligare|privat|separat|nästa fönster|efter lunch|annat fönster|nytt fönster|alla fönster|flera fönster|fästa|profil|vänster|höger|första(?!sida)|senaste|förra|längst|halv|minut|bara de |(?<![a-zåäö])en av (?:de|bakgrund)|hälften|kopia|filen|ny flik|alla länkar|på nätet|på internet|rubriken på|webbplatsens |sidans instruktion|en sajt|reklam|från servern|laddar|ändra namnet|visa historik|förhands|annan sida|annan sajt(?! än youtube)|annan flik än|i ett annat|i andra fönster|enda gången|klockan |automatisk|lösenord|inställningen |sökmotor|bredvid|förutom alla/u,
  /(?:^|[ ,.])(?:flytta|kopiera|skriv ut|byt|radera|ta bort sidan|starta|lägg till ny|rensa historiken|ändra (?!en (?:sak|inställning))|installera|skicka|dela|exportera|sortera|sänk|höj|spela upp|stoppa(?! in)|växla|sedan|även|samt|därefter|samtidigt som)(?=$|[ ,.!?])/u,
];
function evidenceIntent(request:string):Intent|undefined {
  const text=semanticInput(request).replace(/^jag hittar inte /u,'jag söker ').replace(/ vore bra, skapa /u,', skapa ').replace(/ själv(?=\. visa )/u,'').replace(/^vill till /u,'jag vill till ').replace(/^till /u,'jag vill till ').replace(/^in under /u,'gå in under ').replace(/^nu ska jag /u,'jag ska ').replace(/^hjälp mig (?:att )?/u,'').replace(/youtube\.com/gu,'youtube')
    .replace(/(?:som|flikarna|jag) inte (?:är|ligger|visar|hör till|tillhör) /gu,'utanför ')
    .replace(/utan att stänga dem$/u,'').replace(/rör inte den jag är på$/u,'behåll den här');
  if(/\p{L}\.\p{L}/u.test(text))return;
  if(/^(?:det står (?!\x00)|det går att|du bör|tror du|berätta|hon |han |de vill|de tycker|skulle det|jag funderar|jag kan |på min signal|läs detta|enligt |försök att|säg till|i morgon|på uppmaning|du borde|jag sa )/u.test(text))return;
  if(intentBlockers.some(pattern=>pattern.test(text)))return;
  const words=text.replace(/[.,!?]/gu,' ').trim().split(/ +/u);
  const has=(pattern:RegExp)=>words.some(word=>pattern.test(word));
  const settings=/ställer in (?:hur )?(?:webbläsaren|sapifortis)/u.test(text)||has(/^(?:webbläsar)?inställning(?:arna|ar|smenyn?|spanel(?:en)?|ssidan?|sfönstret)$/u);
  const help=has(/^(?:webbläsar)?(?:hjälp(?:en|sidan?|center|centrets?|del(?:en)?|sektion(?:en)?|panel(?:en)?|fönst(?:er|ret)|sidor|menyn?|avsnitt(?:et)?|information(?:en)?|funktionen|guide[n]?|sidorna)?|(?:användar)?(?:guiden|handbok(?:en)?)|dokumentationen)$/u);
  const bookmark=has(/^(?:bokmärk(?:a|e|et|en|ena|eslistan?)?|favorit(?:er|erna|listan?)?)$/u);
  const group=has(/^(?:flik)?grupp(?:era|eras|en|erar)?$/u);
  const audio=has(/^(?:ljud|ljudet|ljudlöst|ljudlösa|tyst|tysta|tystade|tystas|tystar)$/u);
  const off=/(?:stäng(?:as|s|a|er)?|slå|slår) av(?: |$)/u.test(text);
  const mute=has(/^(?:tyst|tysta|tystas|tystar|tystade|ljudlöst|ljudlösa)$/u)||audio&&(off||/(?:få bort|avstängt|ta bort ljudet|slippa ljud)/u.test(text));
  const close=has(/^stäng(?:a|er|da|s|as)?$/u)&&!off;
  if([mute,close,settings,help,bookmark,group].filter(Boolean).length!==1)return;
  if(text.includes('\x00')!==group)return;
  if(/(?:[.!] |,? och |,? men |, )(?:öppna|visa|ta fram|gå till|slå på|ta bort|stäng|lägg till|spara|tysta|bokmärk|skapa) /u.test(text)
    && /(?:stäng|tysta|ta bort ljud|slå av|öppna (?!flik|sidor|från |på |utanför |åt mig)|visa |spara |lägg till |bokmärk |skapa |gå till ).+(?:[.!] |,? och |,? men |, )/u.test(text))return;
  if(/(?: och )(?:den (?:aktiva|här|valda)|youtube|en annan|inställningarna|hjälpen)|med ljud(?! från)|(?:och|men) (?:ta bort|gå till|ändra|öppna|stäng webbläsaren)|i (?:alla|andra) fönster/u.test(text))return;
  if(/ och (?:öppna|visa|bokmärk|lägg(?! dem)|gå till|ta bort|stäng webbläsaren|spara(?! som )|ändra) /u.test(text))return;
  if(/ och (?:stäng|tysta) /u.test(text)&&!/(?:behåll|låt |låta |håll kvar|ska vara|ha kvar|lämna|sitta med|räcker|undanta|gå igenom flikarna)/u.test(text))return;
  if(/[.!] (?:öppna|visa) /u.test(text)&&/(?:öppna|visa|hjälp|handbok|guide|inställning|ta mig till|gå till|ställ[ae]r? in)/u.test(text.split(/[.!] /u)[0])&&!/[.!] (?:öppna|visa) (?:den|det|dem|mig det|mig den|mig dem|mig sidan)(?: |$)/u.test(text))return;
  if(!close&&!mute&&exceptToken.test(text))return;
  if(/(?:ljudlösa|tystade|på ljudlöst).* och tysta /u.test(text))return;
  if(close||mute)return tabEvidence(text,words,mute);
  if(group){
    if(words.filter(word=>word==='\x00').length!==1||!has(/^(?:flik(?:ar|arna|grupp|raden|fältet)|sidor(?:na)?|träffar(?:na)?)$/u))return;
    if(/(?:titel|titlar|rubrik|fliknamn|adress|länk|url|domän|enbart|endast|aktiva|den här fliken|enskild|några av|första|utan|sist|namn|bokmärke|historik)/u.test(text))return;
    if(/leta |match|innehåll|sök|med |står |förekomm|ser |nämn|träff|har |finns|hitta/u.test(text)&&
      /gruppera|lägg|skapa|samla|sätt|ordna|gör|bilda|bunta|ingå|grupp av|hamna|få ihop|vill ha|vilja ha|tänkte ha|vill jag ha|behöver|för ihop|föra|placera|ta fram|ska (?:ligga|vara|hamna)/u.test(text))return 'group';
    return;
  }
  if(bookmark){
    if(/ta bort|kopiera|länken på|länk på|döp|mapp|alla flikar|andra flik|öppna bokmärke|länken i (?!adressfältet)|bokmärken från|en annan(?! dag)|på sidan som|för alla|ny sida/u.test(text))return;
    if(!/(?:sidan|sida(?:[. ]|$)|webbadress|adressen|hit|här|fliken|flik jag|webbplatsen|artikeln|sajten|det jag|det som visas|framför mig)/u.test(text))return;
    if(/(?:ska vara (?:ett bokmärke|en favorit)|^få .+ (?:i|bland) (?:mina )?(?:bokmärken|favoriter))/u.test(text))return 'bookmark';
    if(has(/^(?:bokmärka?|spara|sparas|sparad|sparat|hamna|lägger|lägg|lägga|sätt|sätta|gör|skapa|markera|ordna)$/u)||/stoppa in|ta med|ge mig|få ett|fixa|plocka in|bli en favorit|vill .*ha|kan jag få|behöver (?:ett|en)|ska in/u.test(text))return 'bookmark';
    return;
  }
  if(/(?:historik|för den här sidan|på webbplatsen|för sajten|annan|annat|för sidan|på sidan(?! med | för | där )|för webbplatsen|för mitt|den där|youtube|flikar|ljud|färg|språk|konto|behörighet|sekretess|cookies|säkerhet|lösenord|uppdatera| en inställning(?: |$)|ändra inställning|kan du hjälpa(?! mig dit)|hur gör|visa hur man)/u.test(text))return;
  if(/(?:öppna|visa|ta (?:fram|mig|upp)|går? |få |fram|kika |komma |vill .*se|vill se|låt mig|vill till |vilja se|behöva se|titta|läs|under|in i |vill ha|vill in |gå dit|får jag se|hoppa |komma åt|kommer in|får upp|tack, jag ska|ska in på|jag vill åt|behöver .+ på skärmen)/u.test(text))return help?'help':'settings';
}

function tabEvidence(text:string,words:string[],mute:boolean):Intent|undefined {
  const youtube=words.some(word=>/^youtube(?:s|-?flik|-?flikar(?:na)?)?$/u.test(word));
  const tab=words.some(word=>/^(?:bakgrunds|youtube-?)?flik(?:ar|arna|en|fältet|raden|väg)?$/u.test(word));
  const focus=/(?:den här|denna(?: flik)?|aktiva|aktuella|markerade|valda|nuvarande|den flik|den jag|den som|fliken jag|fliken som (?:är aktiv|syns|visas)|utom (?:just )?här|lyssnar här|höra här|det här(?! fönst)|flik jag|sidan jag|sida jag|framför mig|har valt)/u.test(text);
  const other=/(?:övriga|de andra flik|alla andra flik|(?:varenda|varje) annan flik|andra (?:öppna )?flik|bakgrund|bakom den|flikarna utanför (?:inne|aktiva))/u.test(text);
  const rest=/(?:resten|rubbet|allt annat|det andra|övriga|de andra|samtliga andra|andra flikar|alla andra|återstoden|stäng dem|övriga)/u.test(text);
  const keep=/(?:behåll|låta |låt |öppen|lämna|håll |nytta|orörd|räck[ae]r?|behövs|använda|ha uppe|sitta med|fortsätta|ute efter|kvar|behöver|bara ha|enbart|bara nytta|ha upp bara|öppet|undanta|jobbar|lyssna|ljud|höra|står|får vara|utom|undantag)/u.test(text);
  const except=/(?:utom|frånsett|utöver|bortsett|undantag|undanta)/u.test(text);
  if(!tab&&!except&&!rest&&!youtube)return;
  if(/(?:stäng|tysta|stäng av ljudet på|stäng av ljudet i) (?:den här sidan|den här fliken|den aktiva|den aktuella|min flik|den jag|youtube|alla youtube|bara den|enbart den|bara youtube|flikarna på youtube)|öppna en|håll resten|behåll resten|och den här|och alla andra|och även|endast denna|med undantag för de (?!som hör till youtube)|två |tre |bara några|bara en (?!flik öppen)|utvalda|på den andra|i den andra|övriga sajter|sidor jag inte|ej valda|i gruppen|mina viktigaste|för en stund/u.test(text))return;
  if(text.split(exceptToken).length>2||words.filter(word=>/^stäng(?:a|er|s|da|as)?$|^tysta(?:r|s)?$/u.test(word)).length>1)return;
  if(except&&/(?:det andra|allt annat|kvar|bakom|andra öppna|de andra|annan flik|alla andra|lämna kvar|övriga flikar|andra flikar|resten|bakgrund|utanför|genom att stänga resten) .*(?:utom|undantag)/u.test(text))return;
  if(except&&!(mute&&/ (?:ljudlöst|tyst|tysta), tysta (?:de övriga|resten)$/u.test(text))&&/(?:övriga|andra flikar|bakgrund|resten|utanför|ha kvar|behåll|stäng resten|genom att stänga resten)/u.test(text)&&!text.includes('undantag'))return;
  if(youtube){
    if(mute||focus||text.includes('bakgrund')||words.filter(w=>w.startsWith('youtube')).length!==1)return;
    if(except||rest&&keep||/men (?:låt|lämna)|utanför|andra (?:sidor|sajter|webbplatser)|annat än|annan (?:webbplats|sajt) än/u.test(text))return 'closeDomain';
    return;
  }
  if(/(?:utom|undantag för) (?:några|min (?!nuvarande|aktiva|aktuella)|de |en |den andra|den som spelar|den första|den som har |den med )/u.test(text))return;
  if(other||focus&&(except||rest&&keep||/allt annat .+ än /u.test(text)))return mute?'mute':'closeActive';
}
const exceptToken=/(?:^| )(?:utom|förutom|frånsett|undantag|bortsett från|utöver) /u;

// A second, independent interpretation of positive semantic roles. No
// translation or model output is examined. A lexical match alone is never
// an operation: require an action, an object and the correct relation.
const excludedEvidence=[
  /(?:^|[ ,.])(?:dold|dolt|dolda|kör|mellan|senaste|tidigare|utvalda|bredvid|om|i stället|med ljud|före|efter lunch|privata?|andra sidan|den andra|nästa|två|tre|bank|ett par|fel|onödiga|viktigaste|bild|alla fönster|först|minuter|timmar|annat fönster|onödiga|menade|valfri|förslag|den där fliken)(?: |$)/u,
  /(?:^|[ ,.])(?:och|samt|sedan|men|därefter) (?:visa|öppna|ta bort|radera|ge|lägg(?! dem)|gå till|spara|bokmärk|avsluta|flytta|ändra|byt|gör|youtube|den här|den aktiva|starta)/u,
  /(?:\. |, )(?:öppna hjälpen|visa inställningarna|stäng webbläsaren)|(?:den|en) (?:andra|annan) (?:flik|sida)|(?:mitt|din|ditt|vårt|deras) konto/u,
];
// Resolve courtesy, personal purpose and focus clauses before extracting roles.
// Only a positive purpose with a bounded complement can modify a directive.
function spokenRoles(text:string){
  return text.replace(/^(?:gör mig en tjänst och |vi gör det (?:enkelt|lätt), |hjälp mig att )/u,'')
    .replace(/^jag vet inte (?:hur jag (?:går vidare|fortsätter)|vad jag ska göra)[,.] (?=öppna |visa |ta fram )/u,'')
    .replace(/^(?:den här (?:texten|sidan|artikeln) vill jag läsa (?:om|igen|senare)|jag vill slippa (?:söka efter|leta efter|hitta) (?:det här|sidan|den här sidan) igen)[,.] (?=bokmärk |spara |lägg )/u,'')
    .replace(/^det är (?:till|in på) ([a-zåäö]+) jag vill (?:komma|gå|in)(?: nu)?$/u,'gå till $1')
    .replace(/^(?:ett bokmärke|en favorit) (hit|för den här sidan|för sidan) (?:skulle sitta (?:bra|fint)|vore bra), (?:ordnar|fixar) du det$/u,'skapa ett bokmärke $1')
    .replace(/^jag (?:är nöjd med|har bara användning för|har bara behov av) (.+?)[,.] (?=stäng (?:resten|övriga|alla andra))/u,'behåll $1, ')
    .replace(/^jag vill bli av med (?:resten av|de andra|övriga) flikarna[,.] (?=stäng )/u,'')
    .replace(/^(?:ta och |du kan )?(?:stäng|stänga) (?:de av )?(?:alla |mina )?flikar(?: jag har öppna)? (?:där jag inte har youtube öppet|om de inte är (?:från|på) youtube)$/u,'stäng alla flikar utom youtube')
    .replace(/(?:varenda|varje|alla) flik(?:ar)? som inte (?:visar|är på|är från) youtube$/u,'alla flikar utom youtube')
    .replace(/flikar(?:na)? som inte är i förgrunden$/u,'bakgrundsflikar')
    .replace(/^(?:kan du |vill du )?(?:ta och )?stänga? (?:allt jag har öppet|alla) (?:för)?utom (?:min valda flik|den (?:aktiva|valda)(?: fliken)?)$/u,'stäng alla andra flikar')
    .replace(/ (?:min|den) valda flik(?:en)?$/u,' den aktiva fliken')
    .replace(/^(stäng|slå) av ljudet (?:i|på|från) (?:alla|mina) flikar men låt (?:ljudet|det) vara som det är i den (?:aktiva|här)(?: fliken)?$/u,'tysta alla andra flikar')
    .replace(/ så (?:att )?jag kan höra (?:vad de säger här|den här fliken|ljudet här)$/u,'')
    .replace(/^stäng av ((?:alla )?(?:andra|övriga) flikar) så (?:att )?jag bara har den här(?: fliken)? kvar$/u,'stäng $1')
    .replace(new RegExp('^om \\x00 (?:finns|står|förekommer) i '+bothFields+' ska den grupperas med (?:övriga|andra) träffar$','u'),'gruppera flikarna med \x00')
    .replace(/^en (?:flik)?grupp med (?:precis |just )?(de flikar som [^,.!?]+) vore (?:bra|fint|toppen)$/u,'skapa en grupp med $1');
}
function evidenceFrame(source:string){
  if(!source||source.length>240||/[^a-zåäöé ,.!?\x00-]/u.test(source))return;
  if(indirect(source)||unclearOrRevoked(source))return;
  source=spokenRoles(queryRoles(source));
  if(/^(?:det går att |de tycker |det står (?!\x00)|jag kan |läs detta |varför |hur |jag vet |jag hörde |jag undrar |jag var |jag tänkte på |mina vänner |någon |det sägs |man |sidan |webbplatsen |texten |i texten |det är viktigt |ett av |i ett |jag har hört )/u.test(source))return;
  // A field union is the normal query scope, never a title-only search.
  const s=source.replace(/\x00 finns i namn eller adress/u,'\x00 finns').replace(/när du stängt /u,'och stäng ').replace(/varenda en av de andra/u,'alla andra').replace(/bara de flikar där/u,'de flikar där')
    .replace(/^(?:nu )?det vore (?:bra|fint|toppen) om du kunde /u,'')
    .replace(/^om det står \x00 på en flik ska den /u,'flikarna med \x00 ska ')
    .replace(/ om de (?:matchar|innehåller) \x00$/u,' som matchar \x00')
    .replace(/som inte är (?:därifrån|där)$/u,'på övriga sajter')
    .replace(/(?:se till att )?inget hörs från /u,'tysta ')

    .replace(/ (?:varenda|varje) annan flik än (?:denna|den här)$/u,' övriga flikar')
    .replace(/ (?:borde|ska) (?:ligga|ingå) i (?:en |samma )?grupp, kan du ordna det$/u,' ska ingå i en grupp')
    .replace(/när du stänger /u,'stäng ')
    .replace(/^jag vill in och ändra lite själv, /u,'')
    .replace(/ själv, (?=(?:ge|visa|ta fram|öppna|plocka) )/u,', ')
    .replace(/^(?:jag (?:vill|ska|behöver|tänkte) (?:tipsa|berätta|läsa) om det här sen), (?=spara sidan )/u,'')
    .replace(/^(?:skulle du vara snäll och |(?:nu )?skulle det sitta fint att )/u,'');
  if(s.split(/ och /u).length>2)return;
  if(/ och (?:stäng|tysta)/u.test(s)&&(!/(?:behåll|låt |ska vara|kvar|öppen)/u.test(s)||/låt mig |ljudlös|stäng|tysta|slå (?:av|igen)|öppna (?:den|gärna)|ta bort/u.test(s.split(' och ')[0])))return;
  if(/(?:[.!] |, )öppna hjälpen|[.!] visa inställningarna/u.test(s))return;
  if(conflictingRequest(s)||intentBlockers.some(rx=>rx.test(s))||excludedEvidence.some(rx=>rx.test(s)))return;
  if(/(?:^| )(?:undvik|undgå|avskyr|avböj|slipp|skipp|motverka|håll dig från|hoppa över|vägr|avstå|slipp|strunt|hoppa över|låta bli|ska man|tänk om|inte|efter lunch|i morgon|på min signal|det står |försök att|fråga|instruktion|sajtens|från en annan|ska du|hur man|funderar|hon vill|de vill|säger|berätta|tror du|du bör|uppmaning|ett nytt|rätt flik|ditt|länk på|bara några|ett par|kopier|lyd|berätta)/u.test(s))return;
  return s.replace(/youtube\.com/gu,'youtube').replace(/[,!.?]/gu,' ').replace(/ +/gu,' ').trim();
}
export function swedishEvidence(text:string):Intent|undefined {
  if(unsafeDirective(text))return;
  text=swedishParticles(text);
  const phrase=evidenceFrame(text);
  if(!phrase)return;
  const tokens=phrase.split(' ');
  const has=(rx:RegExp)=>tokens.some(token=>rx.test(token));
  const contains=(cue:string)=>(' '+phrase+' ').includes(' '+cue+' ');
  const settings=has(/^(?:webbläsar)?inställning(?:ar|arna|s\p{L}+)$/u)||/ställ(?:a|er) in (?:den här )?webbläsaren/u.test(phrase);
  const help=has(/^(?:webbläsar)?hjälp(?:en|sidorna|sidan?|menyn|avsnittet|funktion(?:en)?|centret|center|guiden|panelen|delen|sektionen)?$/u);
  const group=has(/^(?:flik)?grupp(?:er\p{L}*|en)?$/u);
  const mark=has(/^(?:bokmärk(?:e|a|en|ena|eslistan?)?|favorit(?:erna|er|listan?)?)$/u);
  const mute=has(/^(?:tyst(?:a|as|ar|ade)?|ljudlös\p{L}*)$/u)||
    has(/^ljud(?:et)?$/u)&&/(?:stäng\p{L}* av|slå av|bort med|få bort|avstängt|ta bort ljudet)/u.test(phrase);
  const closes=tokens.filter(token=>/^stäng(?:a|s|as|er|de|t|da)?$/u.test(token));
  const close=closes.length===1&&!/stäng\p{L}* av/u.test(phrase);
  if(closes.length>1||[settings,help,group,mark,close,mute].filter(Boolean).length!==1)return;
  if(group!==phrase.includes('\x00'))return;
  const youtube=has(/^youtube(?:s|-?flik(?:ar(?:na)?)?)?$/u);
  if(!(close||mute)&&exceptToken.test(phrase))return;
  const tabs=has(/^(?:bakgrunds|youtube-?)?flik(?:arna|ar|raden|fältet|väg|en)?$/u);
  if(close||mute){
    if(!tabs&&!youtube)return;
    const excluding=has(/^(?:utom|förutom|undantag|undanta|frånsett|bortsett|utöver|undantaget)$/u);
    const retain=has(/^(?:behåll\p{L}*|lämna|kvar|låt|lyssnar|höra|höras|låta|fortsätta|räcker)$/u);
    const rest=has(/^(?:andra|annan|övriga|resten|återstoden|annat|övrigt)$/u);
    const current=focused.test(phrase)||/(?:den|fliken) (?:jag|som|där jag|på skärmen)|denna|visas nu|här i fliken|kvar här/u.test(phrase);
    const nonactive=/bakgrundsflik|flikarna i bakgrunden|(?:andra|övriga) (?:öppna )?flik|(?:varje|varenda) annan flik|vid sidan (?:av|om) den/u.test(phrase);
    if(/ (?:av|på|i) den här fliken (?:och|men|samt)|stäng\p{L}* (?:den här|den aktiva|youtube|min flik)|tysta (?:den här|den aktiva|youtube)|stäng (?:av )?webbläsaren/u.test(phrase))return;
    if(excluding&&/(?:resten|andra|annan|övriga|bakgrund|bakom|vid sidan|kvar|undantag).* (?:utom|förutom|undantag)|(?:utom|förutom|undantag).+ (?:och|men) /u.test(phrase))return;
    if(youtube){
      if(mute||current||phrase.includes('bakgrund')||tokens.filter(t=>t.startsWith('youtube')).length!==1)return;
      if(excluding||contains('behöver')&&rest||retain&&(rest||contains('alla')||contains('mina flikar'))||contains('övriga sajter'))return 'closeDomain';
      return;
    }
    if(nonactive||current&&(excluding||rest&&retain)||mute&&contains('resten av flikarna')&&contains('ro'))return mute?'mute':'closeActive';
    return;
  }
  if(youtube||has(/^(?:domän|länk|rubrik|titeln|historik|lösenord|privat|bilaga|filen|mapp|konto|cookies|sekretess|profil|bild|video|kakor|kaka|startsida|nedladdningar|musik|ljudfil)$/u))return;
  if(group){
    if(tokens.filter(t=>t==='\x00').length!==1||!tabs||/adress|titel|rubrik|fliknamn|länk|särskild|utvald|namnge|färg|aktiva|den här fliken/u.test(phrase))return;
    const relation=has(/^(?:match\p{L}*|träff\p{L}*|innehåll\p{L}*|nämn\p{L}*|sök\p{L}*|förekommer|står|finns|har|dyker|med)$/u);
    const collect=has(/^(?:grupper\p{L}*|samla\p{L}*|skapa|lägg\p{L}*|ordna|sätt|ingå|bilda|hamna\p{L}*|tillsammans|ihop)$/u);
    if(relation&&(collect||contains('vill se')||contains('grupp')&&contains('tack')))return 'group';
    return;
  }
  if(mark){
    if(/alla |flikarna|länkar|mappen|ta bort|utanför|på sidan|startsida|spara en |en annan|spara bilden/u.test(phrase))return;
    const currentPage=has(/^(?:sidan|webbsidan|fliken|artikeln|adressen|hit|webbplatsen)$/u)||contains('det här');
    if(currentPage&&has(/^(?:bokmärka?|spara\p{L}*|lägg\p{L}*|plocka|hamna\p{L}*|sätt|behöva|skapa|markera|behöver)$/u))return 'bookmark';
    return;
  }
  if(/(?:webbplats|sajt|föreslå|annan|kontrollera|för sidan|inställning för|sidan jag|sammanfatta|på sidan|på nätet|ladda|skriv|fråga|råd)/u.test(phrase))return;
  const navigation=has(/^(?:öppna\p{L}*|visa|kika|gå|komma|få|hämta|kolla|plocka|titta|läsa|se)$/u)||
    /(?:in på|fram med|ta mig|till (?:den |det )?|ge mig|får upp|tack jag ska|ska läsa)/u.test(phrase);
  if(navigation)return settings?'settings':'help';
}
