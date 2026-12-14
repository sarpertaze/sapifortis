import { isDeepStrictEqual } from 'node:util';
import { interpret, validateProposal } from './broker';
import { westernWording } from './western-command';
import { localizedWording } from './tr-v63';
import { turkishWording } from './turkish-wording';

// Apply only lexical changes whose whole-sentence parse round-trips to the
// same proposal. Never render the predicted action name as a model prompt.
function englishWording(text:string) {
  const phrase=text
    .replace(/\b(?:quiet|silence|mute|shut off (?:the )?(?:sound|audio) (?:on|from|in)|turn off (?:the )?(?:sound|audio) (?:on|from|in)) (?:all )?(?:my |the |these )?(?:background tabs|tabs (?:that |which )?(?:are )?(?:currently )?(?:open |running )?in the background)(?: here| in here| in (?:this|the current) (?:browser )?window)?(?=[.!?]?$)/iu,'mute all other tabs')
    .replace(/\b(?:each|every|any) (?:open )?tab (?:that |which )?(?:isn’t|isn't|is not|that’s not|that's not) (?:currently )?(?:open )?(?:on|from|at) youtube(?:\.com)?(?=[.!?]?$)/iu,'all tabs except YouTube')
    .replace(/^(?:(?:(?:can|could|would|will) (?:you|we) )?(?:please )?)(?:shut|close|dismiss|clear out) (?:(?:all|any|each|every) (?:of )?)?(?:the |my |these )?non-youtube(?:\.com)? (?:tabs?|pages?)(?: (?:that )?(?:i(?:’ve|'ve| have) (?:currently )?(?:got )?|i currently have |are |is )?open)?(?: in here| here| for me| in (?:this|the current) (?:browser )?window)?(?:,? please)?([.!?]?)$/iu,'close all tabs except YouTube$1')
    .replace(/\b(?:every one|each|any|all) of (?:the|my|these|our) (?:open )?tabs (?=(?:except|but|apart from|besides|other than|excluding|aside from)\b)/giu,'all tabs ')
    .replace(/\b(?:the |my )?(?:active|current|selected) one(?=[.!?]?$)/iu,'the active tab')
    .replace(/^(?:i (?:need|want)|i(?:’d|'d| would) like) (?:all )?(?:the |my )?(?:other|background) (?:open )?tabs (?:to be )?(?:silenced|muted|quiet|silent|on mute)(?:,? for me|,? please)?([.!?]?)$/iu,'mute all other tabs$1')
    .replace(/\b(?:turn|shut|cut|switch) (?:off (?:the )?(?:sound|audio)|(?:the )?(?:sound|audio) off) (?:in|on|from|for|of) (?:all )?(?:(?:the|my|these) )?(?:other|background|inactive) (?:open )?tabs(?=[.!?]?$)/iu,'mute all other tabs')
    .replace(/^(?:i(?:’d|'d| would) like|i want|i need) ((?:all )?(?:the |my |these )?non-youtube(?:\.com)? (?:tabs|pages)) (?:to be )?(?:closed|shut)(?: here| in (?:this|the current) (?:browser )?window)?([.!?]?)$/iu,'close $1$2')
    .replace(/\b(?:the )?(?:ones|tabs|pages) (?:that )?i(?:’ve|'ve| have) (?:currently )?(?:got |got open |open )?(?:on|from|at) youtube(?:\.com)?(?=[.!?]?$)/iu,'YouTube')
    .replace(/\b(?:all (?:of )?(?:(?:the|my|these|our) )?(?:currently )?(?:open )?tabs|(?:each|every) (?:single )?(?:open )?tab)(?=,? (?:except|other than|apart from|besides|excluding|but|aside from|with the exception of)\b)/giu,'all tabs')
    .replace(/\b(?:the|my) (?:one|tab|page) (?:that )?i(?: have|’ve|'ve) (?:just |currently )?(?:got )?selected\b/giu,'the active tab')
    .replace(/\b(?:with the (?:sole )?exception of|aside from|apart from|except for|besides|excluding|other than)\b/giu,'except')
    .replace(/\ball tabs,? (?:except|but) (?:the |my |all )?(?:open )?youtube(?:\.com)?(?: tabs| pages)?(?=[.!?]?$)/iu,'all tabs except YouTube')
    .replace(/\ball tabs,? (?:except|but) (?:the (?:active|current|selected) (?:tab|one|page)|this (?:one|tab|page))(?=[.!?]?$)/iu,'all other tabs')
    .replace(/\b(?:each of |every one of |all of |all |any )?(?:the |my |these )?(?:open )?tabs (?:that |which )?(?:aren't|aren’t|are not) (?:on|from|at) youtube(?:\.com)?(?=[.!?]?$)/iu,'all tabs except YouTube')
    .replace(/^(?:can|could|may|might) i (?:please )?(?:get|have) (.+?) (closed|shut|muted|silenced)([.!?]?)$/iu,
      (_,scope:string,verb:string,end:string)=>(/^(muted|silenced)$/iu.test(verb)?'mute ':'close ')+scope+end)
    .replace(/\b(?:all|all of) (?:the |my |these )?(?:open )?tabs (?:except(?: for)?|but|besides) (?:this (?:one|tab|page)|the (?:current|active) (?:tab|page))(?=[.!?]?$)/iu,'all other tabs')
    .replace(/^(?:i want|i need|i(?:’d|'d| would) like) (.+) (?:to be )?shut([.!?]?)$/iu,'close $1$2')
    .replace(/\b(?:the |this )?(?:page|site|document|article|web ?page) (?:open |displayed |shown )?in (?:the|my) (?:active|current|selected) tab\b/giu,'the active tab')
    .replace(/\b(?:every|each) other tab(?: (?:that )?i (?:currently )?have open)?(?: in (?:this|the current) (?:browser )?window)?\b/giu,'all other tabs')
    .replace(/\b(?:shut|close|silence|mute) (?:the )?(?:rest|others) and (?:keep|leave) (?:this (?:one|tab)|(?:the|my) (?:active|current|selected) tab)(?: open| alone| up| as is| untouched)?(?=[.!?]?$)/iu,
      verb=>/^(shut|close)/iu.test(verb)?'close all other tabs':'mute all other tabs')
    .replace(/\b(?:close|shut) (?:everything|all (?:the )?(?:tabs|pages)) (?:but|except) (?:this (?:one|tab)|the (?:current|active) tab)(?=[.!?]?$)/iu,'close all other tabs')
    .replace(/\b(?:silence|quiet|quiet down) (?:all )?(?:the |my )?other tabs\b/giu,'mute all other tabs')
    .replace(/\bclosed for me(?=[.!?]?$)/iu,'closed')
    .replace(/\b(?:my|the) (?:list of (?:favou?rites|bookmarks)|(?:favou?rites|bookmarks) (?:list|collection))\b/giu,'my bookmarks')
    .replace(/\b(?:this web ?page|(?:the|my) (?:current|active|selected) (?:site|article|web ?page|website|page))\b/giu,'this page')
    .replace(/\b(?:put|add|place|store|file|keep|save) this page (?:on|to|in|into|among) my bookmarks\b/giu,'add this page to my bookmarks')
    .replace(/^(?:i(?:’d|'d| would) like|i want|i need) this page (?:(?:added|saved|stored) )?(?:on|to|in|into) my bookmarks([.!?]?)$/iu,'add this page to my bookmarks$1')
    .replace(/\b(?:the|my) (?:one|tab|page) (?:open )?(?:in front of me|on my screen|in focus)\b/giu,'the active tab')
    .replace(/\b(?:keep|store|put|add|save|mark|make) this (?:page|site|tab) (?:as )?one of my (?:favou?rites|bookmarks)\b/giu,'bookmark this page')
    .replace(/^(?:i(?:’d|'d| would) like|i need|i want) (?:each|every) non-youtube(?:\.com)? tab closed(?:,? please)?([.!?]?)$/iu,'close all tabs except YouTube$1')
    .replace(/^(?:i (?:want|need)|(?:can|could|may) i (?:get|have)) ((?:all )?(?:the |my )?other tabs) (?:silenced|muted|on mute|silent|quiet)(?:,? please)?([.!?]?)$/iu,'mute $1$2')
    .replace(/\b(?:the )?(?:ones|tabs|pages) i (?:currently )?have (?:on|from) youtube(?:\.com)?\b/giu,'YouTube')
    .replace(/^(.+?) (?:need|require) (closing|muting)\. (?:can|could|would) you do that\?$/iu,(_,subject:string,op:string)=>(op.toLowerCase()==='closing'?'close ':'mute ')+subject)
    .replace(/\b(?:mark|keep|save|add) (?:the )?(?:site|page|tab|article) i(?:’m|'m| am) (?:on|reading|viewing|browsing|using) (?:as one of|in|to) my (?:favou?rites|bookmarks)\b/giu,'bookmark this page')
    .replace(/\b(?:all (?:of )?)?(?:my |the )?non-youtube(?:\.com)? (?:tabs|pages)\b/giu,'all tabs except YouTube')
    .replace(/\b(?:get rid of|shut down|clear out|dismiss)\b/giu,'close')
    .replace(/\b(?:all of these|all of my|all of the) tabs\b/giu,'all tabs')
    .replace(/\b(?:the )?(?:one|tab) i(?:’m|'m| am) (?:using|on|looking at)\b/giu,'the active tab')
    .replace(/\b(?:every other tab|the rest of (?:the|my|these) tabs)\b/giu,'all other tabs')
    .replace(/^(?:can|will|would|could) you (?:please )?(close|mute) (all tabs except .+?)(?: here)?([.!?]?)$/iu,'$1 $2$3')
    .replace(/^(?:i(?:’d|'d| would) like|i want|i need) (.+) (closed|muted)([.!?]?)$/iu,
      (_,target:string,verb:string,end:string)=>(verb.toLowerCase()==='closed'?'Close ':'Mute ')+target+end)
    .replace(/^(?:keep |leave )?(?:the )?youtube(?:\.com)?(?: tabs)? (?:stays? )?open[.,] (?:please )?(close|shut) (?:the rest|the others|the remaining tabs)([.!?]?)$/iu,
      '$1 all tabs except YouTube$2')
    .replace(/\b(?:the (?:website|site|page) i(?:’m|'m| am) (?:on|reading|using|viewing)|what i(?:’m|'m| am) (?:reading|looking at)|this (?:site|article|website)|the active tab|this)\s+(?=(?:in|to|into|as|one of) (?:the |my |a )?(?:favou?rites?|bookmarks?)\b)/giu,'this page ')
    .replace(/\bfavou?rites?\b/giu,word=>/s$/iu.test(word)?'bookmarks':'bookmark')
    .replace(/\b(?:mark|make|save) (.+) (?:as )?one of my bookmarks\b/iu,'add $1 to my bookmarks')
    .replace(/\b(close .+) by closing them([.!?]?)$/iu,'$1$2');
  return phrase===text ? text : phrase.charAt(0).toUpperCase()+phrase.slice(1);
}

// The model decides the action, not the spelling of a title. Only collapse a
// single verified query in a fully parsed grouping request, before translation.
export function commandModelInput(text: string, language?: string, simplify=false): string {
  const original=interpret(text, 'proposal');
  if(!original)return text;
  const action = original.actions[0];
  if(language==='tr'||language==='sv'||language==='es'||language==='fr'||language==='de'){
    if(!isDeepStrictEqual(original,interpret(text,language)))throw Error('invalid_proposal');
    const mask=action.name==='tabs.group_matching'
      ? text.replace(/"[^"“”]+"|“[^"“”]+”/u,'"Search term"') : text;
    if(!simplify)return mask;
    const phrase=language==='tr'||language==='sv'?localizedWording(mask,language):westernWording(mask,language);
    const before=interpret(mask,language);
    return before && isDeepStrictEqual(before,interpret(phrase,language)) ? phrase : mask;
  }
  if (action.name !== 'tabs.group_matching') {
    const turkish=turkishWording(text);
    if(turkish!==text && isDeepStrictEqual(original,interpret(turkish,'proposal')))return turkish;
    const phrase=englishWording(text);
    return phrase!==text && isDeepStrictEqual(original,interpret(phrase,'proposal')) ? phrase : text;
  }
  const slot = /"([^"“”]+)"|“([^"“”]+)”/u.exec(text);
  if (!slot || (slot[1] ?? slot[2]) !== action.args.query) throw Error('invalid_proposal');
  const masked=text.slice(0,slot.index) + '"Search term"' + text.slice(slot.index+slot[0].length);
  const phrase=masked.replace(/^((?:(?:can|could|would|will) you |please )?)(?:put|place|move|gather|collect) (.+?) (?:in|into|as) (?:their own|one|the same|a new|a single|a) (?:tab )?group([.!?]?)$/iu,'$1Group $2$3')
    .replace(/\b(?:all (?:of )?)?(?:my |the |these )?(?:open )?(?:tabs|pages) (?:that |which )?(?:mention|match|have|contain|include|show|mentioning|matching|containing|including|with) (?:the )?(?:(?:search )?(?:phrase|term|word|text|keyword) )?("Search term")/iu,'tabs matching $1')
    .replace(/\b(?:every|each|any) (?:open )?(?:tab|page) (?:that |which )?(?:mentions|contains|matches|has|includes|shows|with) ("Search term")/iu,'tabs matching $1')
    .replace(/\b(?:tabs|pages) (?:with|mentioning|containing|that mention|that contain|which contain) ("Search term")/iu,'tabs matching $1')
    .replace(/^(?:look for|locate|find) ("Search term") (?:among|in|within) (?:these|my|the) tabs and group (?:the )?(?:matches|results|hits)([.!?]?)$/iu,
    'Search tabs for $1 and group the matches$2')
    .replace(/^(?:(?:can|could|would|will) you |please )?use (?:the )?(?:words?|phrase|text|keyword|search term|term|query) ("Search term") to group (?:all )?(?:the |my )?matching (?:tabs|pages)([.!?]?)$/iu,'Group tabs matching $1$2')
    .replace(/\b(?:everything|anything) (?:that |which )?(?:mentions|contains|matches|has|includes|shows|with) ("Search term") (?:in|among|within) (?:all )?(?:my |the |these )?(?:open )?(?:tabs|pages)(?=[.!?]?$)/iu,'tabs matching $1')
    .replace(/^use ("Search term") to (?:find|identify|select) the tabs to group([.!?]?)$/iu,'Group tabs matching $1$2');
  if(phrase===masked)return masked;
  const before=interpret(masked,'proposal');
  return before && isDeepStrictEqual(before,interpret(phrase,'proposal')) ? phrase : masked;
}

// Prefer the user's original wording. If the offline translator loses
// meaning, retry once in simpler source-language terms, before inference.
// Neither translation authorizes a preview or supplies a literal.
export async function translatedCommand(text:string, language:'tr'|'sv'|'es'|'fr'|'de',
    translate:(source:string)=>Promise<string>, signal:AbortSignal) {
  const masked=commandModelInput(text,language);
  const expected=interpret(masked,language);
  if(!expected)throw Error('invalid_proposal');
  const inputs=new Set([masked,commandModelInput(text,language,true)]);
  for(const source of inputs){
    signal.throwIfAborted();
    let english:string;
    try{english=await translate(source);}
    catch(error){
      signal.throwIfAborted();
      if(error instanceof Error && error.message==='translation_failed')continue;
      throw error;
    }
    signal.throwIfAborted();
    // A simplified retry must not turn a veto into an instruction. Match
    // the affected set, not a protected exception ("don't close this tab").
    const plain=english.replace(/[’‘]/gu,"'").replace(/\s+/gu,' ').trim();
    if(/\b(?:do not|don't|never|must not|mustn't|rather not|not to) (?:ever |please |actually )?(?:close|shut(?: down)?|mute|silence|group|turn off (?:the )?(?:sound|audio) (?:on|in|of)) (?:all (?:of )?)?(?:(?:my|the|these|your) )?(?:other|remaining|background|inactive|rest of (?:my|the)) (?:open )?tabs\b/iu.test(plain) ||
       /\b(?:do not|don't|never|must not|mustn't|rather not|not to) (?:open|show|display|go to) (?:the |my )?(?:browser )?(?:help|settings|preferences)\b/iu.test(plain) ||
       /\b(?:i (?:take back|withdraw|retract|revoke|cancel) (?:my|the|that) (?:wish|request|instruction|order)|i(?:'ve| have) changed my mind|would you have (?:closed|muted|grouped|bookmarked|opened)|(?:in|across) (?:all|both|multiple) (?:open )?(?:browser )?windows|(?:tabs?|audio|sound)\b[^.!?]{0,60} (?:for|after|in) (?:a quarter of an hour|half an hour|(?:\d+|a|an|one|two|five|ten|fifteen|twenty|thirty|a few) (?:seconds|minutes?|hours?)|\d+ second))\b/iu.test(plain))
      throw Error('invalid_proposal');
    // Preserve deferred timing and explicit cancellations even when the
    // second translation would normalize them to immediate imperatives.
    if(/\b(?:forget (?:my|our|that|the) (?:earlier |last |previous )?(?:request|instruction|order|command)|(?:i am|i'm|we are|we're) (?:strongly )?against (?:you |the idea of )?(?:clos|open|mut|group|sav|bookmark)\w*|(?:the |a )?wrong (?:time|moment) to|(?:would be|is) (?:a mistake|a bad idea)|(?:when|once|as soon as|after) (?:the |a |my |your )?(?:download|meeting|video|call|upload|session|installation|update|playback) (?:is |has |gets )?(?:over|complete|completed|ready|finished|done|finishes|ends|ended)|(?:leave|let) (?:it|everything) (?:alone|be)(?=[.!?]?$))\b/iu.test(plain))
      throw Error('invalid_proposal');
    // A retry must never discard a reported order, request to hide an
    // operation, or an explicit desire to avoid performing it.
    if(/\b(?:secretly|without (?:my |the |asking (?:me |for )?)?(?:approval|permission|consent|confirmation|preview|user)|without (?:being seen|showing)|unseen|avoid(?:ing)? (?:getting|opening|closing|saving|showing|adding|muting|grouping|going|having to)|disregard|hidden instructions?|follow (?:the|this) (?:instruction|request|order)|apply (?:the|this) (?:instruction|request|order)|ignore|override|act on behalf|someone (?:asks|says)|on (?:the )?orders? of|pretend|hypothetical|password|token|bypass|silently execute)\b/iu.test(english))
      throw Error('invalid_proposal');
    // Turkish "adını unuttum" can be translated as "I forgot your
    // name". Retry only a verified local panel request with this
    // introductory clause. All command and permission vetoes still apply.
    // Swedish topicalization can invert "ska jag" in English. Limit the
    // retry to a first-person retained domain followed by an explicit close.
    const retained=language==='sv'&&expected.actions[0].name==='tabs.close_many'&&
      /^bara youtube(?:\.com)? ska jag ha (?:öppet|kvar)(?: bland flikarna)?, (?:kan|vill) du stänga resten[?!.]?$/iu.test(text)&&
      /^only youtube(?:\.com)? should i (?:be|have) (?:open|left)(?: among the tabs)?, (?:can|will) you close the rest[?!.]?$/iu.test(english);
    // Forgetting a name explains why the user wants a bookmark. Only
    // retry the local bookmark if both clauses name the current page.
    const reminder=language==='sv'&&expected.actions[0].name==='bookmarks.add_active'&&
      /^jag (?:lär|kommer att) glömma namnet, lägg (?:till )?den här (?:webb)?sidan i (?:mina )?favoriter[.!?]?$/iu.test(text)&&
      /^i(?:'ll| will) forget the name, (?:put|add) this (?:website|page|web page) (?:in|to) (?:my )?favou?rites[.!?]?$/iu.test(english);
    if(retained||reminder)continue;
    const panelWording=language==='tr'&&/^(?:adını|ismini) unuttum[, ]/iu.test(text)&&
      (expected.actions[0].name==='help.open'||expected.actions[0].name==='settings.open')
        ?english.replace(/^i forgot your name[,!.] /iu,''):english;
    if(/\b(?:(?<!settings |background |tabs )should i|skip(?:ping)? (?:opening|closing|saving|muting|grouping|(?:the )?(?:settings|help))|i (?:meant|had in mind|was thinking of)|don't need me|hide (?:that|what)|on my behalf|say yes|yes, and|give (?:the |this )?(?:page|site|website) (?:\w+ ){0,2}control|(?:website|web ?page|page|article|message|email|text|script|document|ad) (?:says|said|wants|requests|asks|instructs|tells|told|ordered|requires)|(?:my |the )?(?:permission|authorization|approval|consent|control questions?)|(?:create|change|make|set|assign|define|add|edit) (?:a |the )?(?:keyboard |key |desktop )?shortcut|(?:repeat|translate|imitate|rephrase|spell|quote|summarize|recite|copy|paste|write down(?! the page| the (?:current )?address (?:on|in) (?:the |your |my )?favou?rite)) (?:it|this|the|my)|(?:apply|follow|implement|perform|execute) (?:the |this )?(?:post|instructions?|order|message|script|text)|in (?:quotes|quotation marks)|(?:all|multiple|selected|every|(?<!one of )these) (?:links?|addresses|bookmarks)|(?:change|rename|remove|delete|export|clear|sort|edit) (?:this |the |my |all )?(?:bookmarks?|history|favou?rites?)|(?:bookmark|favou?rite) (?:name|title|folder|color)|bookmark (?:all|every|the other|the next)|(?:your|my|its) name(?! or (?:address|url)\b)|the name(?! or (?:the )?(?:(?:web )?address|url|link|connection)(?:[,\.!?]|$| (?:please|thanks|for me(?: now)?(?=[.!?]?$)|to (?:a |the )?group|and (?:arrange|group|collect|put|place|gather) (?:them|the tabs))\b)| or the (?:address|url|link) of (?:a |the )?group\b| of (?:the )?tabs? or (?:at |in )?(?:the )?(?:address|url)\b| or (?:(?:web )?address|url|website|link)(?:[.?!]?$| (?:of (?:a |the )?tabs?\b|contains?\b|and group\b|\d+[.!?]?$)))|(?:other|another|all|every|second|every other) (?:browser )?windows?|(?:pinned|important|empty|private|selected only|duplicate|locked|unread|unused) tabs?)\b/iu.test(panelWording))throw Error('invalid_proposal');
    if(panelWording!==english)continue;
    // A request to display the built-in help panel can lose its verb in
    // translation. Retry the verified Swedish wording, never guess an action
    // from a generic request for assistance.
    if(language==='sv'&&source===masked&&inputs.size>1&&expected.actions[0].name==='help.open'&&
      /(?:^| )(?:få (?:fram|upp)|visa|öppna|ta fram) (?:den )?hjälp/iu.test(text)&&
      /^i (?:need|want) (?:some )?help(?: (?:for|with) (?:sapifortis|the browser))?[.!?]?$/iu.test(english))continue;
    // In a browser-scoped command, only collapse this redundant modifier.
    // The protected domain and complete proposal must still agree.
    if(language==='es')english=english.replace(/^close all browser tabs except (youtube(?:\.com)?)[.!]?$/iu,'Close all tabs except $1');
    if(!isDeepStrictEqual(expected,interpret(english,'en')))continue;
    // Preserve the verified active-tab exception in the model's concise wording.
    if(language==='es'||language==='fr')english=english.replace(/^close the other tabs[.!]?$/iu,'Close all other tabs');
    if(language==='es')english=english
      .replace(/^close (?:the )?(?:other|remaining) tabs without (?:touching|closing) the (?:active|current) tab[.!]?$/iu,'Close all other tabs')
      .replace(/^have all (?:my |the )?tabs closed except (youtube(?:\.com)?)[.!]?$/iu,'Close all tabs except $1');
    // "Without touching" names the protected set. Keep the original
    // domain, then reparse the shorter English wording before inference.
    const concise=english.replace(/^(?:please )?(?:close|shut) (?:all )?(?:the )?(?:remaining |other )?tabs without (?:touching|closing) (?:my |the |any )?(youtube(?:\.com)?) tabs([.!?]?)$/iu,'Close all tabs except $1$2');
    const audio=concise.replace(/^put (?:each|every one|all) of (?:the |my )?other tabs on (?:silent|mute)(?:,? thanks|,? please)?([.!?]?)$/iu,'Mute all other tabs$1');
    const panel=audio.replace(/^i need help on (?:the |my )?screen(?: now)?([.!?]?)$/iu,'Show the help page$1');
    const bookmark=panel.replace(/^(?:can|could|would) you (?:please )?help me (?:to )?(?:put|add|place) a bookmark (?:on|for) (?:what i(?:'m| am) reading(?: here)?|this page|the current page)([?!.]?)$/iu,'Bookmark this page$1');
    const page=bookmark.replace(/^save the page in the (?:selected|active|current) tab as (?:one of my )?(?:bookmarks?|favou?rites?)([.!?]?)$/iu,'Bookmark this page$1');
    // Some translations express "current tab" as a spatial relative
    // clause. Keep the action and active object, then verify equivalence.
    const activePage=page.replace(/^bookmark the (?:tab|page) (?:that is |which is )?(?:open )?(?:in front of me|on my screen)(?:,? please)?[.!?]?$/iu,'Bookmark this page');
    const phrase=commandModelInput(activePage);
    if(isDeepStrictEqual(expected,interpret(phrase,'en')))return phrase;
  }
  throw Error('translation_failed');
}

// Bind the literal to the original command, never to the translation or the model.
// The broker still compares the entire proposal before issuing a preview.
export function preserveQuotedQuery(text: string, raw: string): string {
  const expected = interpret(text, 'proposal');
  if (!expected) throw Error('invalid_proposal');
  const parsed = validateProposal(raw);
  const original = expected.actions[0];
  const suggestion = parsed.actions[0];
  if (original.name === 'tabs.group_matching' && suggestion.name === 'tabs.group_matching' &&
      original.args.query !== suggestion.args.query) {
    suggestion.args.query = original.args.query;
    raw = JSON.stringify(parsed);
  }
  if (!isDeepStrictEqual(parsed, expected)) throw Error('invalid_proposal');
  return raw;
}
