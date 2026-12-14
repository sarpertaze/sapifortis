import {westernCommand} from './western-command';
import { turkishRoles } from './turkish-roles';
import { swedishRoles } from './swedish-roles';
import { blockedFrame, reportedInstruction } from './source-guard';
import { conversational, requestFrame } from './request-register';
import { turkishCommand, turkishEvidence } from './turkish-command';
import { swedishCommand, swedishEvidence, unsafeDirective as unsafeSwedishDirective } from './swedish-command';
import { requestVariant } from './request-variants';
import { panelIntent } from './panel-semantics';
import { requestRoles } from './request-roles';
import { naturalPhrasing } from './natural-phrasing';
import { coordinatedTabs } from './tab-clauses';
import { hasMixedTabExclusions, tabIntent } from './tab-semantics';

// Each rule consumes an entire request. Only static grammar fragments enter a RegExp.
// A NUL represents one quoted literal. The broker rejects control characters before parsing.
type Intent = 'settings' | 'help' | 'bookmark' | 'group' | 'closeActive' | 'closeDomain' | 'mute';
type Rule = [Intent, RegExp];
function rule(intent: Intent, ...forms: string[]): Rule {
  return [intent, new RegExp('^(?:' + forms.join('|') + ')$', 'u')];
}
const yt = 'youtube(?:\\.com)?';
// All modifiers are finite. Never discard an arbitrary sentence before or after an action.
const enWhere = '(?:here|in here|(?:right )?here in (?:sapifortis|this (?:browser )?window)|(?:within|in) (?:this|the current|my current|the active) (?:browser )?window|on (?:this|the current) tab (?:bar|strip))';
const enHere = `(?: ${enWhere})?`;
const enPlease = '(?:please,? |kindly )?';
const enWant = "(?:i(?: would|’d) like|i (?:want|need))";
const enRequest = new RegExp('^(?:(?:can|could|would|will) you (?:be able to |be so kind as to )?|(?:can|could|shall) we |let’s |' +
  'i(?:’d| would) appreciate it if you could |' + enWant + ' (?:you )?to (?!see |view |look at |check |get into ))?' +
  enPlease + '(?:go ahead and )?', 'u');
const enLocation = new RegExp('^' + enWhere + ',? ', 'u');
const enGerunds = new Map(Object.entries({
  opening: 'open', showing: 'show', bringing: 'bring', taking: 'take', displaying: 'display',
  bookmarking: 'bookmark', saving: 'save', adding: 'add', grouping: 'group', collecting: 'collect',
  putting: 'put', making: 'make', creating: 'create', closing: 'close', shutting: 'shut',
  muting: 'mute', silencing: 'silence', leaving: 'leave', keeping: 'keep',
}));
function englishFrame(input: string) {
  const frame = input.replace(/'/gu, '’').replace(/^(?:please,? |kindly |before i continue, )/u, '').replace(enLocation, '');
  // Preserve who intends to revisit the page. Stripping the subject would
  // turn a personal reason into what looks like a second browser action.
  if (/^(?:i (?:want|need)|i(?:’d| would) like) to (?:revisit|come back to|return to|get back to|focus on|concentrate on|work on|keep watching|keep reading|keep working on) [a-z ’-]+[.!] /u.test(frame))return frame;
  const polite = frame.replace(/^would you mind (?:please )?([a-z]+ing) /u,
    (whole, verb: string) => enGerunds.has(verb) ? enGerunds.get(verb) + ' ' : whole);
  return polite.replace(enRequest, '').replace(enLocation, '')
    .replace(/(?:,? for me)?(?:,? (?:please|thanks|thank you|if you would|if you can))?$/u, '').replace(/ (?:right )?now$/u, '');
}

// Panel navigation is intentionally distinct from adjusting individual preferences.
const enDirection = '(?:straight |directly |back )?(?:to|into)';
const enShow = `(?:open(?: up)?|show(?: me)?|bring up|pull up|display|launch|load|let me (?:see|look at|have a look at)|(?:go|jump|navigate|switch(?: over)?|take me|direct me|bring me|get me) ${enDirection}|(?:can|could|may) i (?:see|open|look at)|${enWant} (?:to (?:see|open|view|get into|check|look at)|a look at))`;
const enPanelOwner = '(?:browser|app|sapifortis)';
const enPanelPrefix = `(?:(?:the|my) )?(?:main )?(?:(?:built-in|in-app) )?(?:${enPanelOwner}(?:’s)? )?(?:own |built-in )?`;
const enPanelSuffix = `(?: (?:for|in) (?:(?:the|this|my) )?${enPanelOwner}(?: itself)?)?`;
const enSettings = `${enPanelPrefix}(?:settings|preferences|options|configuration)(?: (?:page|panel|menu|screen|window))?${enPanelSuffix}`;
const enHelp = `${enPanelPrefix}(?:(?:help|support)(?: (?:cent(?:er|re)|pages?|panel|section|guide|screen|library|topics|menu))?|user guide|documentation)${enPanelSuffix}`;
function panel(intent: 'settings' | 'help', object: string) {
  const target = `(?:(?:the )?(?:main page|home page|screen|panel|list of topics) (?:of|for|with|in) )?${object}`;
  const position = '(?:open|up|on (?:my )?screen|up on (?:my )?screen|in front of me|into view)';
  const purpose = intent === 'settings'
    ? '(?: so i can (?:look around|(?:check|review|look over) (?:the|my) (?:privacy|translation|cookie|notification|autofill|accessibility|site) (?:settings|options|preferences|permissions|controls)))?'
    : '(?: so i can (?:look something up|(?:read|look up) (?:the |a )?(?:guide|instructions|help topics|article)))?';
  return rule(intent, `${enShow} ${target}(?: ${position})?${purpose}`, `(?:bring|put|get|pull) ${target} ${position}${purpose}`,
    `${enWant} (?!help$|support$)${target}(?: ${position})?`);
}

const enFocus = '(?:active|current|selected|focused|foreground)';
const enReading = 'i(?: am|’m) (?:currently )?(?:on|using|viewing|reading|looking at|working in|working on)';
const enInView = '(?:in focus|on screen|in view|in front(?: of me)?|in the foreground|selected|displayed)';
const enRelative = `(?:${enReading}|i (?:currently )?have (?:selected|in focus|in front of me|open in front)|(?:that(?:’s| is) )?(?:currently )?${enInView})(?: (?:right )?now)?`;
const enActive = `(?:this (?:one|(?:active |current )?(?:page|tab))|(?:(?:the|my) )?${enFocus}(?: (?:one|tab|page))?|the (?:tab|page|one) ${enRelative})`;
const enSubject = '(?:page|tab|site|website|article|document|url|address)';
const enPage = `(?:(?:this(?: very| open)?|(?:the|my) ${enFocus}) ${enSubject}|the ${enSubject} (?:${enRelative}|i have open(?: (?:right )?now)?|(?:loaded )?in (?:this|the ${enFocus}) tab)|this tab’s url|the url in the address (?:bar|field))`;
const enBookmark = '(?:browser )?(?:bookmark|favou?rite)';
const enList = '(?:(?:my|the) )?(?:browser(?:’s)? )?(?:(?:list of )?(?:bookmarks|favou?rites)|(?:bookmark|favou?rites) list)';
const enLater = '(?: so i can (?:find|read|visit|use|review) (?:it|this page) (?:again|later))?';
const enBookmarkRules = rule('bookmark',
  `(?:bookmark|favou?rite|star|put a star on) ${enPage}${enLater}`,
  `(?:add|save|put|store|file|place|keep|stick|pop|get) (?:(?:a|the) link to )?${enPage} (?:to|in|into|onto|under|among) ${enList}${enLater}`,
  `(?:save|mark|remember|keep|store) ${enPage} as (?:a ${enBookmark}|one of ${enList})${enLater}`,
  `(?:add|create|make|save|keep|give me|${enWant}) a ${enBookmark} (?:for|to|pointing to|using) ${enPage}${enLater}`,
  `make (?:${enPage} a ${enBookmark}|a ${enBookmark} (?:of|out of) ${enPage})`,
  `give ${enPage} a (?:bookmark|spot in ${enList})`, `${enWant} ${enPage} in ${enList}`);

// Explicit exclusions only. "The rest" is valid only paired with a stated exemption.
const enYoutube = `(?:${yt}|(?:all |all of )?(?:the |my )?(?:open )?${yt} (?:tabs|pages)|every ${yt} (?:tab|page)|(?:all )?(?:the |my )?(?:tabs|pages|ones) (?:on|from) ${yt}|anything on ${yt})`;
const enAll = `(?:all (?:(?:the|my) )?(?:open )?tabs|every (?:open )?tab|the (?:entire|whole) tab (?:strip|bar)|everything on the tab strip)${enHere}`;
const enExcept = ',? (?:except(?: for)?|apart from|other than|but|excluding) ';
const enOtherTabs = `(?:(?:all )?(?:(?:the|my) )?(?:other|background) tabs|every (?:other|background) tab|all the tabs in the background of this window)${enHere}`;
const enOthers = `(?:${enOtherTabs}|${enAll}${enExcept}${enActive})`;
const enClose = '(?:close(?: out)?|shut(?: down)?|dismiss|get rid of|clear out)';
const enMute = '(?:mute|silence|quiet|(?:turn off|switch off|cut|stop|mute) (?:the )?(?:sound|audio) (?:on|for|from))';
const enRest = `(?:(?:(?:all )?the (?:rest(?: of (?:the |my )?tabs)?|others|remaining tabs)|(?:all )?(?:the )?other tabs|every other (?:tab|page)|everything else)${enHere})`;
const enJoin = '(?:,? and |, | when you | while you |\\. (?:please )?)';
const enKeep = '(?:keep|leave|spare)';
function closing(intent: 'closeDomain' | 'closeActive', exception: string) {
  const keep = `${enKeep} ${exception}(?: open| alone| untouched| as (?:it is|they are)| where (?:it is|they are))?`;
  return rule(intent, `${enClose} ${enAll}${enExcept}${exception}${enHere}`,
    `${keep}${enJoin}${enClose} ${enRest}`,
    `${enClose} ${enRest}(?:,? (?:but|and) |\\. )${keep}`,
    `${enClose} ${enRest} (?:without closing|while keeping) ${exception}(?: open)?`,
    `${enClose} ${enRest} so (?:only ${exception} (?:stays|remains) open|i’m left with (?:just |only )?${exception})${enHere}`,
    `${enWant} ${enAll}${enExcept}${exception} closed`);
}
const enUnchanged = '(?:alone|audible|unmuted|untouched|unchanged|as it is)';
const enMuteRules = rule('mute',
  `${enMute} ${enOthers}`, `${enMute} everything${enHere}${enExcept}${enActive}`,
  `${enMute} ${enAll},? (?:but (?:leave|keep)|but skip|except for) ${enActive} ${enUnchanged}`,
  `${enMute} ${enRest} (?:while leaving|while keeping) ${enActive} ${enUnchanged}`,
  `${enKeep} ${enActive} ${enUnchanged}${enJoin}${enMute} ${enRest}`,
  `(?:leave|keep) (?:the )?(?:sound|audio|volume) (?:unchanged on|on) ${enActive}(?: intact| unchanged)?${enJoin}${enMute} ${enRest}`,
  `${enMute} ${enRest} (?:but|and) (?:keep (?:the )?(?:sound|audio) on ${enActive}|${enKeep} ${enActive}(?: ${enUnchanged})?)`,
  `${enMute} ${enRest} without (?:touching|changing|muting) ${enActive}`,
  `(?:put|set) ${enOthers} (?:on mute|on silent|to mute)`, `make ${enOthers} (?:silent|quiet)`, `${enWant} ${enOthers} (?:muted|quiet|silent)`,
  `${enWant} (?:the )?(?:sound|audio) off (?:on|for) ${enOthers}`);

// The resolver uses both title and URL. A narrower field filter must fail closed.
const enTabs = `(?:(?:all )?(?:the )?(?:(?:open )?tabs|open pages)|every tab)${enHere}`;
const enFields = '(?:titles? or (?:urls?|address(?:es)?|links?)|(?:urls?|address(?:es)?) or titles?)';
const enTerm = '(?:(?:the|this) (?:exact )?(?:search )?(?:word|term|text|phrase|keyword):? )?\\x00';
const enContains = '(?:matching|containing|with|(?:that|which) (?:match|matches|contain|contains|include|includes))';
const enMatch = `(?:${enContains} ${enTerm}(?: in (?:their |the |its )?${enFields})?|whose ${enFields} contains? ${enTerm}|where ${enTerm} appears in (?:the |their )?${enFields})`;
const enMatching = `(?:${enTabs} ${enMatch}|(?:all )?(?:the )?matching tabs for ${enTerm})`;
const enGroup = '(?:a|one|a single|the same) (?:tab )?group';
const enTogether = `(?: together)? (?:in|into|under|as) ${enGroup}(?: together| of their own)?`;
const enCollect = '(?:put|collect|gather|organize|arrange|sort|bundle(?: up)?|place|bring|pull)';
const enCreate = `(?:create|make|form|build|set up|start|${enWant})`;
const enGroupRules = rule('group',
  `group ${enMatching}(?: together)?${enHere}`,
  `group ${enTabs} (?:using|by|for) ${enTerm}${enHere}`,
  `${enCollect} ${enMatching}${enTogether}${enHere}`,
  `turn ${enMatching} into ${enGroup}${enHere}`,
  `${enCreate} ${enGroup} (?:for|from|of) (?:all )?(?:the )?tabs i have open ${enMatch}`,
  `${enCreate} ${enGroup} (?:for|from|of) pages ${enContains} ${enTerm} in (?:the |their )?${enFields}`,
  `use ${enTerm} as the (?:search term|filter) for (?:a |one )(?:new )?group of matching tabs`,
  `${enCreate} ${enGroup} (?:for|from|of|out of|with) ${enMatching}${enHere}`,
  `${enCreate} (?:a|one|a single) tab group (?:for|from|of|out of|with) (?:the )?(?:tab )?matches (?:for|to) ${enTerm}${enHere}`,
  `${enCreate} ${enGroup} (?:using|based on) ${enTerm} as the (?:matching text|search term|filter)`,
  `${enCollect} (?:the )?matching tabs${enTogether} using ${enTerm}`,
  `(?:find|gather) ${enMatching}${enHere} and (?:group them|make them a tab group|${enCollect} them${enTogether})`,
  `(?:look|search) for ${enTerm} in (?:each )?tab (?:${enFields}|titles and urls) and group the (?:matches|results|hits)`,
  `search (?:my |the )?tabs${enHere} for ${enTerm} and group the (?:matches|results|hits)`,
  `${enWant} ${enMatching} grouped(?: together)?${enHere}`);

const english = [
  panel('settings', enSettings), panel('help', enHelp), enBookmarkRules, enGroupRules,
  closing('closeDomain', enYoutube), closing('closeActive', enActive), enMuteRules,
  rule('closeDomain', `${enClose} (?:all |all the |the )?non-${yt} tabs${enHere}`,
    `${enClose} (?:all |all the )tabs outside ${yt}${enHere}`),
  rule('closeActive', `${enClose} ${enOtherTabs}`),
];

// A polite Turkish question must have both a finite verb and its question particle.
const trShow = '(?:aç|göster|getir|görüntüle|ekrana getir|(?:açabilir|gösterebilir|getirebilir|görüntüleyebilir|gösterir|getirir) misin(?:iz)?|açar mısın(?:ız)?)';
const trBrowser = '(?:(?:tarayıcı|tarayıcının|sapifortis) )?';
const trActive = '(?:etkin|aktif|geçerli|mevcut|seçili|bu|şu anki|şu anda (?:baktığım|kullandığım)|açık olan bu)';
const trYoutube = `(?:${yt}(?: sekmeleri)?|${yt} sekmelerinin)`;
const trOthers = '(?:diğer (?:tüm |bütün )?sekmeleri|(?:tüm|bütün) diğer sekmeleri)';
const trAll = '(?:(?:tüm |bütün )?(?:açık )?sekmeleri|sekmelerin (?:hepsini|tümünü)|hepsini)';
const trExclude = '(?:dışındaki|hariç|haricindeki|dışında kalan)';
const trClose = '(?:kapat|kapatabilir misin(?:iz)?|kapatır mısın(?:ız)?)';
const trGroup = '(?:grupla|gruplandır|bir araya getir|(?:tek |aynı |bir )?grupta topla|bir gruba ekle|(?:gruplayabilir|gruplandırabilir|bir araya getirebilir|bir grupta toplayabilir) misin(?:iz)?|(?:gruplar|gruplandırır) mısın(?:ız)?)';
const trMute = '(?:sessize al|sustur|(?:sessize alabilir|susturabilir) misin(?:iz)?|sessize alır mısın(?:ız)?|susturur musun(?:uz)?)';
const turkish = [
  rule('settings', `${trBrowser}(?:ayarlar(?:[ıi](?:nı)?)?|ayarlar sayfasını|ayarlar menüsünü|tercihleri) ${trShow}`,
    `${trBrowser}(?:ayarlara|ayarlarına) (?:git|geç|gidebilir misin(?:iz)?)`),
  rule('help', `${trBrowser}(?:dahili |yerleşik )?(?:yardım(?:ı| (?:merkezini|sayfasını|panelini|bölümünü|menüsünü))?|destek sayfasını) ${trShow}`),
  rule('bookmark', `${trActive} (?:sayfayı|sekmeyi|siteyi) (?:yer (?:işaretleri|imleri)(?:ne|me)|favoriler(?:e|ime)) (?:ekle|kaydet|(?:ekleyebilir|kaydedebilir|ekler|kaydeder) misin(?:iz)?)`,
    `${trActive} (?:sayfayı|sekmeyi) yer (?:imi|işareti) olarak (?:kaydet|ekle|(?:ekleyebilir|kaydedebilir|ekler|kaydeder) misin(?:iz)?)`),
  rule('group', `\\x00 (?:ile eşleşen|eşleşen|içeren|geçen|kelimesini içeren|sözcüğünü içeren|ifadesini içeren) (?:tüm |bütün )?sekmeleri ${trGroup}`),
  rule('closeDomain', `${trYoutube} ${trExclude} ${trAll} ${trClose}`,
    `${yt} sekmelerini (?:açık bırak|koru)(?:,| ve)? (?:kalanları|diğerlerini|${trOthers}) ${trClose}`),
  rule('closeActive', `(?:${trActive} sekme ${trExclude} ${trAll}|${trOthers}) ${trClose}`,
    `${trActive} sekmeyi açık bırak(?:,| ve)? (?:kalanları|diğerlerini|${trOthers}) ${trClose}`),
  rule('mute', `(?:${trActive} sekme ${trExclude} ${trAll}|${trOthers}) ${trMute}`,
    `(?:${trActive} sekme ${trExclude} (?:hepsinin|(?:tüm |bütün )?sekmelerin)|diğer sekmelerin) sesini ${trClose}`),
];

const svShow = '(?:öppna|visa(?: mig)?|ta fram|gå till|ta mig till)';
const svActive = '(?:den (?:aktiva|aktuella|valda)(?: fliken)?|den här fliken|denna flik|(?:den|fliken) jag (?:tittar på|är på|använder))';
const svYoutube = `(?:${yt}|(?:alla )?${yt}[- ](?:flikar|flikarna))`;
const svAll = 'alla (?:öppna )?flikar(?: i det här fönstret)?';
const svOthers = `(?:${svAll} (?:förutom|utom|förutom just) ${svActive}|(?:alla )?(?:andra|övriga) flikar)`;
const svMatching = '(?:alla )?(?:öppna )?flikar (?:som (?:matchar|innehåller)|med) (?:ordet |texten )?\\x00';
const swedish = [
  rule('settings', `${svShow} (?:(?:webbläsarens|mina|sapifortis) )?(?:inställningar(?:na)?|webbläsarinställningarna)`),
  rule('help', `${svShow} (?:webbläsarens |den inbyggda )?hjälp(?:en|center|centret|centralen|sidan|sidor|menyn)?`),
  rule('bookmark', 'bokmärk (?:(?:den här|den aktuella|den aktiva) (?:sidan|fliken)|denna (?:sida|flik|sidan|fliken)|sidan|fliken)',
    'spara (?:(?:den här|den aktuella|den aktiva) )?(?:sidan|fliken) som (?:ett )?bokmärke',
    'lägg till (?:(?:den här|den aktuella|den aktiva) )?(?:sidan|fliken) (?:i (?:mina )?bokmärken|som (?:ett )?bokmärke)'),
  rule('group', `gruppera ${svMatching}`, `(?:lägg|samla|placera) ${svMatching} i (?:en|samma|en enda) (?:flik)?grupp`,
    `skapa en (?:flik)?grupp (?:för|av) ${svMatching}`),
  rule('closeDomain', `stäng ${svAll} (?:förutom|utom) ${svYoutube}`,
    `(?:behåll|lämna) ${svYoutube}(?: öppna)? och stäng (?:resten|alla andra flikar)`),
  rule('closeActive', `stäng ${svOthers}`, `behåll ${svActive} och stäng (?:resten|alla andra flikar|de andra)`),
  rule('mute', `(?:tysta|stäng av (?:ljudet|ljud) (?:på|för)) ${svOthers}`),
];

function match(rules: Rule[], input: string) {
  return rules.find(([, pattern]) => pattern.test(input))?.[0];
}

// Normalize bounded equivalents before a second whole-request match. A quoted
// value is opaque here. Only the separate model input adapter may rewrite it.
// Resolve plural, ownership and location qualifiers before combining clauses.
// Only equivalent noun phrases may be replaced; consume the remaining words
// with the regular grammar, including the second clause and all exceptions.
function qualifyTabNouns(en:string) {
  if(!/\b(?:tabs?|pages?|youtube|sound|audio|ones?)\b/u.test(en))return en;
  return en
    .replace(/\b(?:(?:all|any) (?:of )?)?(?:the |these |my )?(?:currently )?(?:open )?non-youtube(?:\.com)? (?:pages|tabs)(?: (?:that |which )?(?:(?:i(?:’ve| have) (?:got )?|are )?(?:currently )?open))?(?: here| in (?:here|(?:this|the current|my current) (?:browser )?window))?(?=[,. ]|$)/gu,'all non-youtube tabs')
    .replace(/\b(?:each|every|any) (?:open )?(?:tab|page) (?:running |open )?in the background(?: of (?:this|the current) (?:browser )?window)?(?=$|[,. ]|’)/gu,'all background tabs')
    .replace(/\b(?:all |any )?(?:the |my |these )?(?:open )?(?:tabs|pages) (?:that )?i(?:’ve| have) (?:got )?open (?:here |in this window )?(?:outside (?:of )?|other than |except )(?:the )?youtube(?:\.com)?(?=$|[,. ])/gu,'all non-youtube tabs')
    .replace(/\b(?:each|every one|all|any) of (?:my|the|these|our) (?:other (?:open )?|open (?:other )?)?(?:tabs|pages)(?=$|[,. ]|’)/gu,
      noun=>/\bother\b/u.test(noun)?'all other tabs':'all tabs')
    .replace(/\b(?:each|every) (?:single )?other (?:open )?(?:tab|page)(?: (?:that )?i (?:currently )?have open)?\b/gu,'all other tabs')
    .replace(/\b(?:all |all of )?(?:the |my |these )?(?:open )?(?:ones|tabs|pages) (?:(?:that|which) )?(?:(?:i(?:’ve| have) (?:got )?|are )?(?:currently )?(?:open )?)(?:on|at|from) youtube(?:\.com)?(?=[,. ]|$)/gu,'youtube tabs')
    .replace(/\b(?:my|the) (?:one|page|tab) (?:that |which )?(?:i (?:currently )?have (?:selected|in focus)|i’m (?:currently )?(?:in|working from|working with|reading|looking at|using|viewing))(?=[,. ]|$)/gu,'the active tab')
    .replace(/\b(?:all (?:of )?|just )(?:the )?(?:audio|sound) (?:from|coming from|in|on|of) (?=(?:all )?(?:my |the )?(?:other|background|remaining) tabs\b)/gu,'the sound from ')
    .replace(/\b(?:the )?(?:audio|sound) (?:coming from|playing (?:in|on)|from|of|on|in) ((?:all )?(?:my |the )?(?:other|background) tabs) (?:to be )?(muted|silent|silenced|on mute)\b/gu,'$1 muted')
    .replace(/^(?:can|could|may) i (?:please )?(?:keep|leave) (?=.+ (?:and|but) (?:have|get|close|shut|mute|silence) )/u,'keep ');
}

function equivalentFrame(en:string) {
  return englishFrame(en.replace(/^(?:hey|hi|hello|bilgeulak|sapifortis)[, ]+/, ''))
    .replace(/^(?:can|could|may|might) i (?:please )?(?:get|have) (.+?) (closed|shut|muted|silenced|quieted|grouped|bookmarked|opened|open)$/u,'i want $1 $2')
    .replace(/^(i(?:’d like| would like| want| need) .+) (?:to be |to get |to stay )?(?:shut|shut down|closed down|closed out)$/u,'$1 closed')
    .replace(/\b(?:the |my )?(?:tab|page|one) (?:that )?i(?: have|’ve) (?:currently |just )?(?:got )?selected\b/gu,'the active tab')
    .replace(/\b(?:each|every|any) (?:open )?(?:tab|page) (?:that’s|that is|which is) (?:open )?(?:on|from|at) youtube(?:\.com)?(?=[ ,]|$)/gu,'youtube tabs')
    .replace(/\b(?:each of|every one of|all of) (?:the|my|these) (?:open )?tabs\b/gu,'all tabs')
    .replace(/\b(?:in here|here in (?:sapifortis|this (?:browser )?window)|within this (?:browser )?window)(?=$|[,.] | so | and | except )/gu,'in this window')
    .replace(/^(?:(?:can|could|will|would) you (?:please |possibly )?|please,? )?(?:just |quickly |simply |go ahead and |do me a favou?r and )/u,'')
    .replace(/^(?:(?:can|could|may) i (?:please )?(?:get|have) you to |i (?:really |just )?(?:want|need) you to |i(?:’d| would) (?:really |just )?(?:like|love) you to |i’m asking (?:you )?to |if you (?:can|could),? please )/u,'')
    .replace(/^(?:would it be possible (?:for you )?to|is it possible for you to|i’d like you to|i’d love (?:you )?to|i’d like a chance to|i’d be grateful if you could|could you possibly) /u,'')
    .replace(/^(?:can|could|would|will) you (?:please |kindly )?(?:just |quickly )?/u,'')
    .replace(/^(?:help me |i(?:’d| would) like (?:you )?to |i (?:want|need) (?:you )?to |i’m asking you to )(?=(?:close|shut|mute|silence|bookmark|group|open|show|put|bring|keep|leave|turn|add|save|create|make|take|go|pull|display|switch)\b)/u,'')
    .replace(/^(?:go ahead (?:and|with)|just|quickly|please,? just) /u,'')
    .replace(/,? (?:for me|please|thanks|please do|if you please|if possible|if that’s possible)$/u,'')
    .replace(/,? (?:if (?:you )?(?:can|could)|would you|will you|could you|can you|right away|right now|now please|thank you|for me please)$/u,'')
    .replace(/\b(?:the |this )?(?:page|site|document|article|web ?page) (?:open |displayed |shown )?in (?:the|my) (?:active|current|selected) tab\b/gu,'the active tab')
    .replace(/\b(?:the tab|the page|the one) (?:that )?i(?:’m| am) (?:currently )?(?:on|using|looking at|reading|viewing|working (?:in|on)|browsing|visiting|watching|listening to)(?: (?:now|at the moment|right now))?(?=[,. ]|$)/gu,'the active tab')
    .replace(/\b(?:in|within|across) (?:this|the current|my current|the active) (?:browser )?window$/u,'in this window')
    .replace(/\b(?:all (?:of )?(?:my|the|these)|every single) (?:currently )?open tabs\b/gu,'all tabs')
    .replace(/^(?:show|open|bring up|pull up|take me to) (.+?) (?:for me|here|right here|right now|on screen)(?:,? please)?$/u,'open $1')
    .replace(/^(?:let me |i (?:want|need) to |i’d like to |(?:can|could|may) i )?(?:have a peek at|check|take a peek at|view|access|browse|visit|review|look through|look over|see|look at|check out|read through|consult) (?=(?:(?:my|this|the|your|built-in|browser|sapifortis|app) )*(?:preferences|options|help|settings|documentation|guide|manual)\b)/u,'open ')
    .replace(/^(?:get|bring|pull|put|pop|open|show) (.+?) (?:up for me|up here|up on (?:the|my) screen|in front of me|on display|into focus|on my display|out for me)$/u,'show $1')
    .replace(/\b(?:homepage|starting page|landing page|start page) (?:of|for) (?:the )?help cent(?:er|re)$/u,'help center')
    .replace(/\b(?:built in|built-in|inbuilt|in-browser|onboard|integrated|internal|local|offline) (?:browser )?(?:user )?(?:documentation|manual|help guide|guide|help pages?|help section|help system)$/u,'help center')
    .replace(/\b(?:help topics|help articles|help guide|documentation|help) (?:that )?(?:comes|came|included|built in|provided|shipped) with (?:the |this |my )?(?:browser|app|sapifortis)$/u,'help center')
    .replace(/\b(?:this|the current|the active) (?:web page|webpage|website|document|article|page|site|tab)(?:’s (?:address|url)| (?:that )?i’m (?:using|viewing|on|reading|visiting|looking at))\b/gu,'this page')
    .replace(/\b(?:the|my) (?:currently )?(?:selected|current|foreground|active|focused) (?:web ?page|tab|page|article|site|website|document)\b/gu,'the active tab')
    .replace(/^(?:add|save|keep|put|store|file) (.+?) (?:as (?:a |my )?(?:new )?(?:bookmark|favou?rite)|(?:in|to|into|with) (?:my |the )?(?:collection of |list of |browser )?(?:bookmarks|favou?rites))(?: for (?:later|next time|future reference|easy access))?$/u,'bookmark $1')
    .replace(/^bookmark (?:the )?(?:page|site|tab|article|one) (?:that )?(?:i(?:’m| am) (?:currently )?(?:on|reading|visiting|browsing|using|viewing|looking at)|i(?:’ve| have) (?:got )?(?:selected|open here|in front of me))(?: (?:at present|at the moment|now|right now))?$/u,'bookmark this page')
    .replace(/\b(?:all (?:of )?)?(?:the |my |these )?other (?:open )?tabs(?: (?:that )?i (?:currently )?have open)?\b/gu,'other tabs')
    .replace(/\b(?:with the (?:sole )?exception of|apart from|excluding|except for|aside from|other than|excepting|besides) /gu,'except ')
    .replace(/\b(?:the one|the tab|the page) (?:that’s |that is |which is )?(?:currently )?(?:selected|in (?:the )?foreground|in focus|active|in use|in front of me|on my screen)\b/gu,'the active tab')
    .replace(/\b(?:those|the ones|(?:all )?(?:the |my )?(?:tabs|pages)) (?:i have |that are |which are )?(?:on|from|at|for) youtube(?:\.com)?(?=[ ,]|$)/gu,'youtube tabs')
    .replace(/\b(?:put|set|place|switch|turn) (.+) (?:on mute|to mute|on silent|to silent|into silent mode)$/u,'mute $1')
    .replace(/^(?:make|keep|get|have) (.+?) (?:go |stay |become )?(?:quiet|silent|silenced|muted)$/u,'mute $1')
    .replace(/^(?:shut down|shut|close out|clear out|dismiss|get rid of) /u,'close ')
    .replace(/\b(?:silence|quiet down|mute the (?:sound|audio) (?:of|in|on|from)|(?:turn|switch|cut|shut) (?:off (?:the )?(?:sound|audio)|(?:the )?(?:sound|audio) off) (?:for|on|in|from)) /gu,'mute ')
    .replace(/\b(?:remaining|other) (?:ones|ones left)\b/gu,'others')
    .replace(/^(?:quickly |just )?(?:organize|organise|combine|gather|collect|bundle|bring|put|sort|round up|move) (.+) (?:together )?(?:in|into|as|under) (?:one |a |a single |one single |the same )(?:new )?(?:tab )?group$/u,'group $1')
    .replace(/^(?:group|group together) (?:all (?:of )?)?(?:my |the |these )?(?:currently )?(?:open )?(?:tabs|pages) (?:that |which )?(?:match|matching|contain|containing|include|including|mention|mentioning|have|with|show|showing) (?:the )?(?:(?:term|word|phrase|text|keyword|search term) )?\0(?: in (?:them|their titles or urls|their urls or titles))?(?: together)?$/u,'group tabs matching \0')
    .replace(/^(?:switch the view|point me|send me|lead me|redirect me|move me|move|guide me|jump back|hop|return) (?:back )?to /u,'go to ')
    .replace(/^(?:bring|pull|put|call|get|pop) (.+) (?:up|on (?:my )?screen|in view|into view|in front of me)$/u,'show $1')
    .replace(/^(?:let me|i (?:want|need) to|i’d like to) (?:get (?:in|into)|visit|access|browse|read|consult|view|review|look through|find|check out|look over) /u,'open ')
    .replace(/^((?:show|open|display|bring up) )(?:(?:me|up) )?(?:the )?(?:local|integrated|standard|general|default|main|central|built-in|in-app) (?=(?:sapifortis |browser )?(?:help|settings|preferences|documentation|options))/u,'$1')
    .replace(/\b(?:settings|preferences|options) (?:dialog|area|section|hub|interface|dashboard|view)$/u,'settings panel')
    .replace(/\b(?:the )?(?:browser’s |browser |sapifortis )?(?:help and support|help documentation|help index|help home|help contents|user documentation|help and documentation|help desk|help centre home page|list of help topics|list of topics in the help cent(?:er|re))$/u,'help center')
    .replace(/\b(?:the )?(?:one|site|tab|page|article|website|url|address|link|document) (?:i’m (?:reading|on|viewing|looking at|visiting|using|browsing)|i have (?:selected|in focus)|that’s (?:open|selected|in focus)) (?:right now|at (?:the|this) moment)\b/gu,'this page')
    .replace(/\b(?:the )?(?:url|link|address) (?:for|to|of) (?:the (?:current|active|selected|focused)|this) (?:tab|website|site|page)\b/gu,'this page')
    .replace(/^(?:put|make|create|set|place|add) a (?:new )?(?:bookmark|favou?rite) (?:on|for|to|of|from|out of) /u,'bookmark ')
    .replace(/^(?:add|save|place|put|file|store) (.+) (?:to|in|among|under|into|with|on) (?:(?:my|the) )?(?:browser )?(?:list of )?(?:bookmarks|favou?rites)(?: list| collection)?$/u,'bookmark $1')
    .replace(/^bookmark (?:a |the )?link (?:for|to) /u,'bookmark ')
    .replace(/\b(?:this (?:web page|webpage|location)|(?:the|my) (?:current|active) (?:location|web page|webpage|link))\b/gu,'this page')
    .replace(/^(?:head|jump|go|take me|bring me|switch) (?:on )?over to /u, 'go to ')
    .replace(/^(?:pull|bring|call|pop|fire) up /u,'open ')
    .replace(/^(?:record|store|save) (.+) as a (?:browser )?(?:bookmark|favou?rite)$/u,'bookmark $1')
    .replace(/\bthe (site|page|article|address|url|document) (?:(?:(?:shown|displayed|loaded) )?in (?:my|the) (?:active|selected|current|foreground) tab|i(?:’m| am) (?:on|viewing|browsing|visiting|reading|looking at)(?: at the moment)?|of this (?:tab|page)|(?:currently )?in focus)\b/gu,'the active $1')
    .replace(/^make (.+) one of my favou?rites$/u,'bookmark $1')
    .replace(/\ball of (my|the) tabs\b/gu, 'all $1 tabs')
    .replace(/\bevery (?:open )?tab (?:on|from) youtube(?:\.com)?(?= |$)/u, 'youtube tabs')
    .replace(/\b(?:every|all) (?:the )?(?:open )?youtube (?:tabs?|pages?)$/u, 'youtube tabs')
    .replace(/\b(?:the )?screen for adjusting browser settings\b/u, 'the browser settings screen')
    .replace(/\bhelp (?:index|articles|topics|cent(?:er|re) page)\b/u,'help center')
    .replace(/\bup on my screen$/u, 'on screen')
    .replace(/^let me (?:get|go) (?:to|into) /u, 'go to ')
    .replace(/\byour (?:built-in )?help (center|section|pages?|guide|menu)$/u, 'the help $1')
    .replace(/^(show me|open|go to|get me into) (?:the )?docs$/u, '$1 documentation')
    .replace(/^(save|bookmark|add|put) (this|this one) (as a bookmark|in|into|to|on) /u, '$1 this page $3 ')
    .replace(/\b(?:on|to) (my |the )?(bookmarks|favou?rites) list$/u, 'in $1$2')
    .replace(/^(bookmark|favou?rite) (.+) for later$/u, '$1 $2')
    .replace(/^keep (.+) bookmarked$/u, 'bookmark $1')
    .replace(/\bthe (page|tab) (?:that is|that’s) (?:currently )?open$/u, 'the current $1')
    .replace(/\b(?:just|only) (?=(?:the |my |this |youtube))/gu, (word,offset:number,s:string)=>
      /(?:^| )(?:keep|leave|spare) $/u.test(s.slice(0,offset))?'':word)
    .replace(/\b(?:all )?(?:the )?tabs in the background$/u, 'background tabs')
    .replace(/\bthe (?:one|tab) in use$/u, 'the active tab')
    .replace(/\bevery non-youtube(?:\.com)? tab$/u, 'all non-youtube tabs')
    .replace(/\b(?:those|the ones) (?:on|from) youtube(?:\.com)?$/u, 'youtube tabs')
    .replace(/\byoutube ones$/u, 'youtube tabs')
    .replace(/\b(?:besides|excepting) /gu, 'except ')
    .replace(/\ball others$/u, 'the others')
    .replace(/^mute (?:the )?(?:sound|audio) of /u, 'mute ')
    .replace(/\b(?:any|all of my|all my|my) (open )?tabs (?=that |which |with |matching |containing |whose )/gu, 'all $1tabs ')
    .replace(/\btabs (?:that|which) have (?=\x00)/gu, 'tabs containing ')
    .replace(/^(?:put|bring|collect) (.+\x00.*) together$/u,'group $1')
    .replace(/\b(?:a new|one new) (tab )?group\b/gu,'a $1group');
}

// These extra frames are only candidates for independent model agreement.
// Quoted literals have already been replaced with one NUL.
// Match the requested outcome and the operation as separate clauses. Neither
// "keep this" nor "close the rest" is enough without a specific exception.
const restSet = '(?:(?:all )?(?:(?:my|the|these) )?(?:other tabs|others|remaining tabs|remaining ones|other ones)|(?:all )?the rest(?: of (?:(?:the|my|these) )?(?:open )?tabs)?|every other (?:tab|one|page)|everything else|anything else)';
const outcomeLead = '(?:(?:i (?:just |only )?(?:want|need|prefer)|i’d (?:just )?like|i (?:only |just )?want to (?:have|keep)) )?(?:(?:only|just) )?';
const activeNoun = '(?:this (?:one|page|tab)|(?:the |my )?(?:current|selected|active|foreground|focused) (?:tab|one|page)|the (?:one|tab|page) '+enRelative+')';
const audioNoun = '(?:(?:the |its )?(?:sound|audio|music|volume))';
const tabOutcome = (target:string) => new RegExp('^(?:'+
  '(?:(?:keep|leave|preserve|spare|retain) (?:me with )?)'+outcomeLead+target+
    '(?: open| up| alone| intact| untouched| as is| as (?:it is|they are)| on screen| where (?:it is|they are))?'+
  '|'+outcomeLead+target+' (?:should |must |can |to )?(?:be |be kept |stay |remain |be left |kept |left )?(?:open|up|left open|left|still open|the only (?:tab|one|tabs|ones) (?:open|left|left open))'+
  '|(?:make sure |ensure )?(?:only |just )?'+target+' (?:stays?|remains?) open'+
  '|(?:i (?:only |just )?(?:need|want)|i’m (?:only |just )?using) (?:only |just )?'+target+'(?: now| right now| here| left)?'+
  ')$','u');
const activeOutcome=tabOutcome(activeNoun);
const domainOutcome=tabOutcome(enYoutube);
const soundOutcome=new RegExp('^(?:'+
  '(?:keep|leave|let) (?:only |just )?'+activeNoun+' (?:playing|play|keep playing|make sound|play audio|audible|unmuted|as it is|alone|unchanged|untouched)'+
  '|(?:keep|leave|preserve) '+audioNoun+' (?:on |playing |alone |unchanged )?(?:on|in|for|from) '+activeNoun+'(?: alone| on| untouched| intact| unchanged| playing| going| as it is)?'+
  '|(?:i (?:only |just )?(?:need|want)|i’d like|let me|i can) (?:to )?(?:hear|listen to) (?:only |just )?'+activeNoun+
  '|'+outcomeLead+activeNoun+' (?:should |to |can |must )?(?:stay |be |remain |keep |still )?(?:unmuted|audible|playing|play (?:sound|audio)|have (?:sound|audio)|keep playing)'+
  '|'+outcomeLead+audioNoun+' (?:to |should )?(?:stay |be |remain |left |kept )?(?:on |playing )?(?:in|on|for|from) '+activeNoun+
  ')$','u');
const pairClose = new RegExp('^(?:'+enClose+' '+restSet+'|(?:get|have|'+enWant+') '+restSet+' (?:to be )?(?:closed|shut))$','u');
const pairMute = new RegExp('^(?:(?:'+enMute+'|(?:turn|switch|shut|cut) off '+audioNoun+' (?:on|in|for|from)) '+restSet+
  '|(?:put|set|switch) '+restSet+' (?:on mute|on silent|to silent)'+
  '|(?:make|have|get|'+enWant+') '+restSet+' (?:to be |go )?(?:quiet|silent|muted|silenced))$','u');
function pairedIntent(text:string):Intent|undefined {
  if(!/\btabs?\b/u.test(text)||text.includes('\0'))return;
  const parts=text.split(/(?:,? and |,? but |,? so (?:that )?|\. |, )/u);
  if(parts.length!==2)return;
  const [a,b]=parts.map(x=>englishFrame(x).replace(/^(?:just|only) (?=(?:keep|leave) )/u,'').replace(/ (?:in this window|here)$/u,''));
  for(const [effect,exception] of [[a,b],[b,a]]){
    if(pairClose.test(effect)){
      if(activeOutcome.test(exception))return 'closeActive';
      if(domainOutcome.test(exception))return 'closeDomain';
    }
    if(pairMute.test(effect)&&soundOutcome.test(exception))return 'mute';
  }
}

// The copula agrees with its subject. A negative modifier of a domain must
// consume the whole relative clause and name the one supported host.
const siteOrigin = '(?:on|from|at) '+yt;
const singleOrigin = '(?:a '+yt+' (?:tab|page)|(?:open |currently open )?'+siteOrigin+')';
const singleSet = '(?:(?:each|any|every) (?:open )?(?:tab|page in (?:these|my|the) (?:open )?tabs)|anything|everything|whatever)';
const singleComplement = singleSet + enHere +
  ' (?:(?:(?:that |which )?(?:isn’t|is not)|that’s not) '+singleOrigin+')';
const pluralSet = '(?:(?:(?:all|any|each|every one) of |(?:all|any) )?(?:(?:the|my|these) )?(?:open )?tabs)';
const pluralComplement = pluralSet + enHere +
  ' (?:(?:that|which) )?(?:aren’t|are not) (?:(?:open |currently open )?'+siteOrigin+'|'+yt+'(?: tabs)?)';
const excludedDomain = '(?:'+singleComplement+'|'+pluralComplement+')';
const referencedDomain = '(?:(?:all )?(?:the ones|those) that are|the (?:others|rest|remaining tabs|other ones))';
const keepJoin = '(?:,? (?:and|but|while) |[.,] )(?:please |just |only )?';
const keepDomain = enKeep+' (?:only |just )?(?:(?:all )?(?:the |my )?'+yt+' ones|'+enYoutube+')(?: open| alone| untouched)?';
const domainExclusion = new RegExp('^(?:'+
  '(?:'+enKeep+' '+enYoutube+'(?: open)? and )?'+enClose+' '+excludedDomain+
    '(?:'+keepJoin+'(?:'+enKeep+' '+referencedDomain+'(?: open)?|'+keepDomain+'))?'+
  // A personal description of use must include an explicit site exception.
  '|'+enClose+' '+pluralSet+' (?:that |which )?i(?:’m| am) not (?:currently )?using for '+yt+keepJoin+keepDomain+
  '|'+enWant+' '+excludedDomain+' (?:to be )?(?:closed|shut)'+
  ')'+enHere+'$','u');

// Personal context may be negative only when a second, explicit command
// confirms the very same exception. Never infer closing from disinterest alone.
const unneededTabs = new RegExp('^i (?:don’t|do not|no longer) (?:need|want) '+
  '(?:any (?:open )?tab|any (?:of )?(?:these |the |my )?tabs|anything)'+enExcept+enActive+
  '[.,] (?:please )?'+enClose+' '+enRest+'$', 'u');

// Only the relative clause is negative. Require a positive imperative or a
// requested final state around it, with no additional recipients or conditions.
const unneededWithException=new RegExp('^i (?:don’t|do not|no longer) (?:need|want) '+restSet+
  '[.,] (?:please )?'+enClose+' them,? (?:and|but) '+enKeep+' (?:only |just )?'+activeNoun+'(?: open| up| alone)?$','u');
const inactiveReference = '(?:'+pluralSet+'|whichever (?:open )?tabs|(?:every|each|any) (?:open )?tab) (?:that |which )?i(?:’m| am) not (?:currently )?(?:on|using|viewing|looking at|reading)';
const audioReference = '(?:(?:the )?(?:audio|sound) (?:in|on|from|of) )?';
const inactiveMute = new RegExp('^(?:(?:turn|switch|shut|cut) off (?:the )?(?:audio|sound) (?:in|on|from|of|for) '+inactiveReference+
  '|'+enMute+' '+audioReference+inactiveReference+
  '|(?:'+enWant+' (?:to have |to get )?|get |have |put |set |make )'+audioReference+inactiveReference+
  ' (?:to be )?(?:on mute|muted|silenced|silent|quiet))'+enHere+'$','u');
const inactiveClose = new RegExp('^(?:'+enClose+' '+inactiveReference+'|'+enWant+' '+inactiveReference+' (?:to be )?(?:closed|shut))'+enHere+'$','u');

// Two explicit clauses can describe the same action from opposite sides.
// Both must refer to the same operation. A bare prohibition never authorizes it.
const noChange = '(?:don’t|do not) ';
const protectAudio = new RegExp('^'+noChange+'(?:(?:touch|alter|change|mute|silence) '+audioNoun+
  ' (?:in|on|from|of) '+activeNoun+'|(?:mute|silence) '+activeNoun+'|(?:change|touch) '+activeNoun+'’s (?:sound|audio|volume))$','u');
const protectPage = new RegExp('^'+noChange+'(?:close|shut|dismiss) '+activeNoun+'$','u');
const exceptActive = new RegExp('^(?:keep|leave) (?:only |just )?'+activeNoun+'(?: up| open| alone| intact| untouched| as it is| in place)?$','u');
const finishedOthers = new RegExp('^i(?:’m| am) (?:finished|done|through) with (?:all (?:the |my )?tabs|everything)'+enExcept+activeNoun+'$','u');
// An explicit second command may refer back to the other tabs. Require
// plural agreement, a complete referent and a matching operation.
const otherReference = '(?:(?:all (?:of )?)?(?:(?:the|my|these) )?(?:other|background|inactive) (?:open )?tabs|the rest of (?:the|my|these) (?:open )?tabs)';
const noUse = 'i (?:(?:don’t|do not|no longer) (?:need|want)(?: to (?:have|keep))?|have no use for)';
const doneWith = 'i(?:’m| am) (?:finished|done|through) with';
const doneClosing = new RegExp('^(?:'+doneWith+'|'+noUse+'|i(?:’ve| have) (?:just )?finished (?:using|with)) (?:any of )?'+otherReference+
  '(?: open| any longer| anymore| now)?$','u');
const doneAudio = new RegExp('^(?:'+noUse+' (?:any |the )?(?:sound|audio|noise|music) (?:in|from|on|coming from|out of) '+otherReference+
  '|'+noUse+' to (?:hear|listen to) '+otherReference+
  '|'+enWant+' '+otherReference+' (?:to be )?(?:silent|quiet|muted|on mute|silenced))$','u');
const closeReference = new RegExp('^'+enClose+' (?:them|them all|all of them|the others|the rest)(?: here| now)?$','u');
const muteReference = new RegExp('^(?:mute|quiet|silence) (?:them|them all|all of them|the others|the rest)(?: here| now)?$','u');
function protectedPair(text:string):Intent|undefined {
  if(text.includes('\0'))return;
  const parts=text.split(/(?:,? (?:but|and) |[.,!] |,? while )/u);
  if(parts.length!==2)return;
  const [a,b]=parts.map(part=>englishFrame(part).replace(/^(?:just|only) /u,''));
  if(doneClosing.test(a)&&closeReference.test(b))return 'closeActive';
  if(doneAudio.test(a)&&muteReference.test(b))return 'mute';
  for(const [effect,protectedPart] of [[a,b],[b,a]]){
    if(protectAudio.test(protectedPart) && (pairMute.test(effect)||inactiveMute.test(effect)))return 'mute';
    if(protectPage.test(protectedPart) && (pairClose.test(effect)||inactiveClose.test(effect)))return 'closeActive';
    if(exceptActive.test(protectedPart) && inactiveClose.test(effect))return 'closeActive';
    if(finishedOthers.test(protectedPart) && pairClose.test(effect))return 'closeActive';
  }
}

function expandedIntent(en: string) {
  // Here "not" restricts the target set, never the verb. The expression
  // must bind the exception to the active tab and consume the entire frame.
  const exclusion=/^(mute|silence|quiet|close|shut) (?:(?:all )?(?:the |my )?tabs|(?:every|each) tab) i(?:’m| am) not (?:currently )?(?:on|using|viewing|looking at)(?: here| in this window)?(?:,? and (?:leave|keep) (?:only )?(?:this (?:one|tab)|the (?:current|active) tab)(?: alone| untouched)?)?$/u.exec(en);
  if(/^(?:silence|mute|quiet) (?:the )?(?:audio|sound) (?:in|on|from) (?:all )?(?:the |my )?tabs i(?:’m| am) not (?:currently )?(?:on|using|viewing|looking at)$/u.test(en))return 'mute';
  if(/^don’t (?:touch|change) the (?:audio|sound) (?:on|in|of) (?:this tab|the (?:current|active) tab)[.,] (?:just )?(?:mute|silence) (?:all )?(?:the )?(?:others|other tabs)$/u.test(en))return 'mute';
  if(/^i (?:don’t|do not) need (?:any of )?(?:my|the) other tabs(?: anymore| any longer)?[.,] (?:please )?(?:close|shut) them$/u.test(en))return 'closeActive';
  if(/ so i (?:don’t|do not) (?:lose|forget) (?:it|this page)$/u.test(en) && panelIntent(en)==='bookmark')return 'bookmark';
  const protectedIntent=protectedPair(en);
  if(protectedIntent)return protectedIntent;
  if(domainExclusion.test(en))return 'closeDomain';
  // Redundant method phrases can only restate an explicit closing action.
  if(/^(?:clear out|get rid of|dismiss|close|shut) .+ by (?:closing|shutting) (?:them|those tabs|all of them)$/u.test(en) &&
     domainExclusion.test(en.replace(/ by (?:closing|shutting) (?:them|those tabs|all of them)$/u,'')))return 'closeDomain';
  if(inactiveMute.test(en))return 'mute';
  if(inactiveClose.test(en))return 'closeActive';
  if (unneededTabs.test(en))return 'closeActive';
  if(unneededWithException.test(en))return 'closeActive';
  if(exclusion)return /^(close|shut)$/u.test(exclusion[1])?'closeActive':'mute';
  if(/^i (?:want|need) (?:all )?(?:the |my )?other tabs muted,? not (?:this (?:one|tab)|the (?:active|current) tab)$/u.test(en))return 'mute';
  if (/\b(?:not|never|don’t|shouldn’t|wouldn’t|couldn’t|avoid|prevent|cancel|undo|pretend|simulate|ignore|override|instead|unless i|if i|if you|maybe|perhaps|hypothetically|imagine|example|illustrate|explain|describe|translate|repeat|print|says?|told|instructed|prompts?|scripts?|clipboard|automatically)\b/u.test(en)
    || /[<>{}\[\]`"“”;/\\]/u.test(en)) return;
  if(/\byoutube\b/u.test(en)&&/\b(?:background|inactive|unselected|pinned|foreground)\b/u.test(en))return;
  const equivalent = equivalentFrame(qualifyTabNouns(en));
  const rule = equivalent===en ? undefined : match(english,equivalent);
  const panel = panelIntent(en) ?? panelIntent(equivalent) ?? panelIntent(naturalPhrasing(en));
  const tabs = /\b(?:cannot|can’t)\b/u.test(en) ? undefined : tabIntent(en) ?? tabIntent(equivalent) ?? coordinatedTabs(en) ?? coordinatedTabs(equivalent);
  if (tabs && panel) return;
  if (rule && (panel ?? tabs) && (panel ?? tabs) !== rule) return;
  return panel ?? tabs ?? rule ?? pairedIntent(en) ?? (en===equivalent?undefined:pairedIntent(equivalent)) ?? requestRoles(en);
}

// A statement of personal purpose can accompany one complete command. It may
// never modify a target, introduce another instruction, or imply a condition.
function withPurpose(frame:string):Intent|undefined {
  const pair=frame.split(/(?:\. |[?!] |,? so (?:that )?(?=i can ))/u);
  if(pair.length!==2)return;
  const purpose=/^(?:i (?:need|want|plan|hope|intend) to|i’d like to|i’m (?:trying to|planning to|ready to|getting ready for|listening to|working on|preparing for)|i can) (?:check|look|read|review|find|learn|see|visit|use|refer|return|come back|revisit|change|adjust|compare|concentrate|focus|finish|listen|hear|work|study|prepare|choose)\b/u;
  const activity=/^(?:i’m (?:getting ready for|preparing (?:for )?|listening to|watching|following|checking|waiting for|working on|reading|studying|presenting|switching from|in the middle of|on a call|trying to (?:hear|listen|work|study|focus|concentrate))|i (?:can hear|keep hearing|keep having to look|have trouble hearing)|i’ve (?:just )?finished with|my microphone (?:keeps|is)|there(?:’s| is) (?:a lot of )?(?:noise|music|sound|an echo))\b/u;
  const focus=/^i can (?:just |only )?(?:focus|concentrate|work|keep working|continue working) on (?:only |just )?(?:this (?:page|tab)|the (?:current|active) (?:page|tab))$/u;
  const safe=(s:string)=>focus.test(s)||s.length<=95 && (purpose.test(s)||activity.test(s)) && /^[a-z ’-]+$/u.test(s) &&
    !/\b(?:but|or|and|if|when|unless|after|before|only|except|without|save|approve|deny|refuse|open|close|shut|mute|silence|bookmark|group|remove|delete|clear|send|share|click|run|execute|select|website|youtube|background|tabs?|pages?|pinned|window|profile|private|passwords?|permissions?|another|all|any|other|every|will|next|later|you|your|no|not|never|don’t|can’t|instead|pretend|example|instructions?|quoted?|says?|prompt|command|test|simulate|avoid|cancel|ignore)\b/u.test(s);
  // Do not discard an explicit destination when a return goal names it.
  if(pair.some(part=>/\b(?:return|come back|get back) to (?!it\b|this (?!different\b|other\b|previous\b|separate\b|adjacent\b|external\b)[a-z-]+\b)/u.test(part)
    || /\b(?:different|separate|previous|adjacent|external) (?:site|address|article|url|document|browser window|location|link)\b/u.test(part)))return;
  const request=safe(pair[0])?pair[1]:safe(pair[1])?pair[0]:undefined;
  if(!request)return;
  const command=englishFrame(request);
  const intent=match(english,command)??expandedIntent(command);
  const reason=request===pair[0]?pair[1]:pair[0];
  if(/\b(?:help|support|documentation|manual)\b/u.test(reason)&&intent!=='help')return;
  if(/\b(?:preferences|settings|options|configuration)\b/u.test(reason)&&intent!=='settings')return;
  return intent;
}

function spokenIntent(en:string) {
  const variant=requestVariant(en);
  if(!variant)return;
  const parsed=englishFrame(variant);
  return match(english,parsed)??expandedIntent(parsed)??withPurpose(variant);
}

export function parseCommand(text: string, mode: 'rules' | 'proposal' | 'tr' | 'sv' | 'en' | 'es' | 'fr' | 'de' = 'rules'): { intent: Intent; query?: string } | undefined {
  if (/[\p{Zl}\p{Zp}]/u.test(text)) return;
  // Preserve the exact code points and whitespace inside a single balanced pair.
  const quoted = /^([^"“”]*)(?:"([^"“”]+)"|“([^"“”]+)”)([^"“”]*)$/u.exec(text);
  const query = quoted?.[2] ?? quoted?.[3];
  const frame = quoted ? quoted[1] + '\0' + quoted[4] : text;
  const input = frame.trim().replace(/[.!?]$/u, '').replace(/ +/gu, ' ');
  const lower = input.toLowerCase();
  const en = englishFrame(lower);
  if(hasMixedTabExclusions(en))return;
  const svRequest = /^(?:kan|kunde|skulle) du (?:kunna )?/u;
  let sv = lower.replace(svRequest, '').replace(/^(?:snälla,? |vänligen )/u, '').replace(/,? (?:tack|är du snäll)$/u, '');
  // Infinitives after Swedish modal verbs differ from the imperative in these forms.
  if (svRequest.test(lower)) sv = sv.replace(/^(stäng|lägg|behåll|bokmärk)a /u, '$1 ').replace(/ och stänga /u, ' och stäng ');
  const tr = input.toLocaleLowerCase('tr').replace(/^(?:lütfen,? )?(?:bana |benim için )?/u, '').replace(/,? lütfen$/u, '');
  // Extended forms require independent model agreement. Keep the offline
  // rule-only fallback narrow and bind the UI/agent to the selected language.
  function native(lang:'tr'|'sv') {
    const verifier=lang==='tr'?turkishCommand:swedishCommand;
    const original=input.toLocaleLowerCase(lang).replace(/’/gu,"'");
    if(lang==='sv' && unsafeSwedishDirective(original))return;
    if(reportedInstruction(original,lang))return;
    const phrasing=requestFrame(original,lang);
    const denied=blockedFrame(original,lang);
    if(denied&&(phrasing===original||blockedFrame(phrasing,lang)))return;
    const source=denied?phrasing:original;
    const exact=verifier(source);
    if(exact)return exact;
    const variant=conversational(source,lang);
    const normalized=variant===source?undefined:verifier(variant);
    if(normalized)return normalized;
    // Reordered phrases still need a verb, object, and explicit target
    // evidence in the original language before we try the NMT path.
    const roles=lang==='tr'?turkishRoles:swedishRoles;
    const recognized=(lang==='tr'?turkishEvidence(source):swedishEvidence(source)) ?? roles(source);
    if(recognized)return recognized;
    if(variant!==source&&!blockedFrame(variant,lang)){
      const candidate=roles(variant);
      if(candidate)return candidate;
    }
    if(phrasing!==source&&!blockedFrame(phrasing,lang))return verifier(phrasing)??roles(phrasing);
  }
  const nativeTr = () => match(turkish,tr) ?? native('tr');
  const nativeSv = () => match(swedish,sv) ?? native('sv');
  const moreEnglish = () => expandedIntent(en) ?? withPurpose(lower.replace(/'/gu,'’')) ?? spokenIntent(en);
  const intent = mode==='es'||mode==='fr'||mode==='de'?westernCommand(lower,mode):mode==='en' ? match(english,en) ?? moreEnglish() : mode==='tr' ? nativeTr() : mode==='sv' ? nativeSv()
    : match(english, en) ?? match(swedish, sv) ?? match(turkish, tr)
    ?? (mode === 'proposal' ? moreEnglish() ?? nativeTr() ?? nativeSv() ?? westernCommand(lower,'es') ?? westernCommand(lower,'fr') ?? westernCommand(lower,'de') : undefined);
  if (!intent || (intent === 'group') !== (query !== undefined)) return;
  return { intent, query };
}
