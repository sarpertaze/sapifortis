import { hasMixedTabExclusions } from './tab-semantics';

// Alternative syntax for coordinated tab requests. Reduce explicit noun
// phrases first. A complement such as "the rest" is usable only with an
// antecedent. Never infer the exception from the model's output.
type Intent = 'closeActive' | 'closeDomain' | 'mute';
const lexical: [RegExp,string][] = [
  [/(?:in|on|within|across|from|of) (?:(?:this|the current|my current|the active|the|my) )?(?:browser )?(?:window|tab bar|tab strip|tab list)(?: i(?:’m| am) (?:using|in|looking at))?|in (?:here|my tabs|these tabs)|(?:right )?here/,'L'],
  [/(?:i (?:just |only )?(?:want|need)|i(?:’d| would) (?:just )?(?:like|love)|(?:can|could|may) i (?:please )?(?:get|have))/,'W'],
  // Preserve the preference noun before "all" is folded into the tab set.
  [/(?:all|everything|the only (?:one|ones|tabs?|pages?)) (?:that )?W(?: (?:left |kept )?open| to (?:keep|leave)(?: open)?| to stay open)?/,'N'],
  [/(?:please|kindly|just|now|for me|for us|right now|if you can|could you|can you|would you|will you|let’s)/,'P'],
  [/(?:the|my|this) (?:(?:currently )?(?:active|selected|current|focused|foreground|frontmost|visible) )?(?:tab|one|page|site) (?:that |which )?(?:i(?:’m| am) (?:using|in|on|reading|viewing|looking at|working (?:on|in)|listening to|watching)|i(?:’ve| have) (?:got )?(?:selected|(?:open )?in front of me|in focus)|(?:that’s |that is )?(?:in front(?: of me)?|in focus|on (?:my |the )?screen|selected|active|in the foreground))|(?:this|(?:(?:the|my|this) )?(?:currently )?(?:active|current|selected|foreground|focused|visible|frontmost)) (?:page|tab|one|site)/,'A'],
  [/(?:all (?:of )?)?(?:(?:my|the|these) )?(?:non-youtube(?:\.com)? (?:tabs|ones|pages)|(?:open )?tabs (?:outside (?:of )?|not (?:on|from) )youtube(?:\.com)?)|every non-youtube(?:\.com)? tab/,'X'],
  [/(?:(?:all|any) (?:of )?)?(?:those|(?:the |my )?(?:tabs|pages|ones)) (?:(?:that|which) are )?(?:currently )?open (?:on|from|at) youtube(?:\.com)?/,'Y'],
  [/(?:(?:all|any|each|every) (?:of )?)?(?:(?:my|the|those) )?(?:(?:open )?(?:tabs?|pages?|ones?) )?(?:(?:(?:i have|that’s|(?:that|which) (?:is|are|comes?)) )?(?:on|from|at|for) )?youtube(?:\.com)?(?: (?:tabs|pages|ones))?/,'Y'],
  [/(?:(?:all|any) (?:of )?)?(?:(?:my|these|the) )?(?:other(?: background)?|background|non-active|inactive|unselected) (?:open )?(?:tabs|pages)(?: i (?:currently )?have open)?|(?:every|each) (?:single )?(?:other(?: background)?|background) (?:tab|page)(?: i have open)?|(?:all )?the rest of (?:(?:the|my|these|our) )?(?:open )?(?:tabs|pages)|(?:all )?(?:the )?tabs (?:in the background|behind A)/,'O'],
  [/(?:any|all)(?: of the)? (?:others|other ones|remaining (?:tabs|pages|ones))|(?:all )?(?:(?:my|the) )?(?:rest|others|other ones|remaining (?:tabs|ones))|(?:every|each) other one|(?:everything|anything|everywhere) else/,'R'],
  [/(?:(?:all|any) (?:of )?)?(?:(?:the|my|these|our) )?(?:currently )?(?:open )?(?:tabs|pages)(?: i (?:currently )?have open)?|(?:every|each) (?:single )?(?:open )?(?:tab|page)|all|everything|everywhere/,'T'],
  [/(?:except(?: for|ing)?|apart from|aside from|other than|besides|excluding|but|save for|with the exception of|without (?:closing|muting|touching|affecting))/,'E'],
  [/(?:keep|leave|preserve|spare|retain|skip|let)/,'K'],
  // Separate predicates from verbs before reducing "mute", "quiet" or
  // "shut". Action words in other positions must never imply a state.
  [/(?:on mute|on silent|(?<=[OTRX] )quiet)/,'U'],
  [/(?<=[OTRX] )shut/,'closed'],
  [/(?:close(?: down| out)?|shut(?: down)?|dismiss|get rid of|clear out)/,'C'],
  [/(?:turn|shut|cut|switch) off (?:the )?(?:sound|audio)|(?:turn|shut|switch|take) (?:the )?(?:sound|audio) off|cut (?:the )?(?:sound|audio)|mute|(?<!go )(?<!be )quiet(?: down)?|silence/,'M'],
  [/(?:the )?(?:sound|audio|volume|noise|music)/,'S'],
  [/(?:muted|silenced|quieted|silent|quiet|soundless)/,'U'],
];
const tokens=lexical.map(([pattern,tag])=>[new RegExp('(?<!\\S)(?:'+pattern.source+')(?=$|[ ,]|\\. |’s )','gu'),tag] as const);

// Normalize audio settings only within a mute operation. Source prepositions,
// possessives and result states are equivalent here, never for closing tabs.
function muteRoles(s:string, hasAudioSource:boolean) {
  if(s.includes('S') && !hasAudioSource)return s;
  const request=s
    // Particle position varies in "turn off the sound in X" versus
    // "turn the sound in X off". A passive outcome needs a request verb.
    .replace(/^(?:W|have|get) S (?:to be )?(?:turned|switched|shut|cut) off (?=(?:for|in|from|on|of) )/u,'M ')
    .replace(/^(?:W|have|get) S (?:from|of|in|on|for) ([ORT])(?: L)? (?:to be )?(?:turned|switched|shut|cut) off$/u,'M $1')
    .replace(/^(?:turn|switch|cut|shut) S (?:from|of|in|on|for) ([ORT])(?: L)? off$/u,'M $1')
    .replace(/^M T (?:open )?behind A$/u,'M O')
    .replace(/^(?:put|set|place|switch|turn|W) S (?:to be )?(?:U|off) (?:for|on|in|from) ([ORT])(?= E |$)/u,'M $1')
    .replace(/^(?:put|set|place|switch|turn|W) S (?:for|on|in|from) ([ORT]) (?:to be )?(?:U|off)$/u,'M $1')
    .replace(/^M (?:S )?(?:from|of|in|on|for) /u,'M ')
    .replace(/^M ([OR]) V$/u,'M $1');
  return request.replace(/^M ([TO]) E (?:S (?:on|in|from|of|for) A|A’s S)$/u,'M $1 E A');
}

function standardize(s:string, hasAudioSource:boolean) {
  const clause=s.replace(/^(?:stay|K me) L$/u,'stay on A')
    .replace(/^(?:P,? |L,? )+|(?:,? [PL])+$/gu,'')
    .replace(/^(?:(?:W |i only (?:want|need) )?to )?(?:hear|listen to) (?:only |P )?A(?: alone| only| on its own| by itself)?$/u,'W S from A')
    .replace(/^(?:turn|cut|switch|shut) ([OR]) V off$/u,'M $1')
    .replace(/^K ([AY]) L (?=alone|unchanged|untouched|playing|audible|open|up|intact|alive)/u,'K $1 ')
    .replace(/^K A K playing$/u,'K A playing')
    .replace(/^(?:W |get |have )?(O|T|R) (closed|U),? E ([YA])$/u,'$2 $1 E $3')
    .replace(/ E L (?:in |on )?A$/u,' E A')
    .replace(/ L(?= (?:E|U|closed|(?:should|must|need|can|to|left|are|is) ))/gu,'')
    .replace(/ E L (?=[AY]$)/u,' E ')
    .replace(/^(?:(?:W to |let’s |i can )?(?:get|go|cut|trim|narrow|bring|pare) (?:T )?down to|(?:W to |i can )?(?:end up|finish up) with) (?:only )?([AY])(?: left| open| left open)?$/u,'W only $1')
    .replace(/^(?:have|get|W to have|W to get) /u,'W ')
    .replace(/^(?:W to |W you to |go ahead and )(?=[CMK] )/u,'')
    .replace(/^M S (?=[OTR] )/u,'M ')
    .replace(/^M (T|O) E (?:on|in|for) A$/u,'M $1 E A')
    .replace(/^([CM]) (?:L |P )/u,'$1 ')
    .replace(/^(W [ORT](?: E A)?|[ORT] (?:should|must|needs? to)) (?:to be |be )?(?:put|set|placed|switched) U$/u,'$1 U')
    .replace(/^(?:make|put|set|W) (.+?) (?:to be |go |to go |to stay |completely )?(U|closed)$/u,'$2 $1')
    .replace(/^(.+) (?:should|must|can|needs? to) (?:stay |be |go |remain )?(U|closed)$/u,'$2 $1')
    .replace(/^closed /u,'C ').replace(/^U /u,'M ')
    .replace(/^(?:W )?M from O$/u,'M O');
  return muteRoles(clause,hasAudioSource);
}

// Preserve a named audio source and its current state. Only this noun phrase
// can license an "it" reference in a following sound-off instruction.
function retainedAudio(s:string) {
  // Normalize an audio state placed before the source as well as after it.
  s=s.replace(/^(W|K) S (as it is|as is|unchanged|untouched|alone|playing|audible|going|on) (on|in|from|for|of) A$/u,'$1 S $3 A $2');
  return /^(?:W|K) (?:S (?:only |on )?(?:on|in|from|for|of) A|A’s S)(?: (?:to be |to stay |left |kept )?(?:on|only|playing|going|audible|unchanged|alone|untouched|as it is|as is))?$/u.test(s);
}

// An explicit exception can be restated as a result. Match the pronoun's
// number and the requested operation instead of assuming a new exception.
function describesSurvivor(s:string,domain:boolean) {
  // In "it's only this tab", "it" introduces the outcome and does not
  // refer back to a tab. Prefer the explicit target over a pronoun.
  const result=s.includes(domain?'Y':'A') ? s.replace(domain?'Y':'A','Z') :
    s.replace(domain?/\b(?:those ones|those|them)\b/u:/\bit\b(?!’s| is| will be)/u,'Z');
  if(/^(?:(?:it’s|it is|it will be|there’s|there is) only Z|i (?:can |will )?(?:end up|finish up) with (?:only )?Z)(?: left| open| remaining| left open)?$/u.test(result))return true;
  return /^(?:i(?:’m| am| will be|’ll be) left with (?:only )?Z(?: open| up)?|i (?:will )?(?:only )?have (?:only )?Z(?: left| left open| remaining| open| still open)?|(?:only )?Z (?:is|are|will be) (?:left|left open|open|still open)|(?:only )?Z (?:stay|stays|remain|remains) open)$/u.test(result);
}

function preserve(s:string,domain:boolean,sound:boolean) {
  if(sound && retainedAudio(s))return true;
  // Only the explicitly preserved object can be the exception. A sole
  // preference never creates an action without an independently parsed verb.
  const preserved=s.replace(domain?/\bY\b/gu:/\bA\b/gu,'Z')
    .replace(/^((?:K (?:me with )?|W )?)Z only(?= |$)/u,'$1only Z')
    .replace(/^((?:K (?:me with )?|W )?)Z (open|up|left|left open|remaining) only$/u,'$1only Z $2')
    .replace(/^only Z’s (left|open|left open|still open)$/u,'only Z is $1');
  if(/^(?:W )?Z (?:to be )?(?:left |kept )?(?:alone|untouched|unchanged|as (?:it is|they are))$/u.test(preserved))return true;
  if(!sound && /^(?:Z (?:is|are) N|N (?:is|are) Z|Z’s N)$/u.test(preserved))return true;
  if(!sound && /^(?:W )?Z (?:to be )?(?:kept|retained|spared|left open|kept open|kept up|kept intact)$/u.test(preserved))return true;
  if(!sound && /^(?:(?:W |K (?:me with )?)only Z(?: left| open| left open| up| remaining)?|only Z (?:is|are|will be) (?:left|left open|still open|open|remaining))$/u.test(preserved))return true;
  if(!sound && /^(?:i(?:’m| am) (?:done|finished|through) with T E Z|Z (?:is|are) (?:the )?only (?:one|ones|T) (?:that )?W(?: open| left| left open| to stay open)?|(?:K|W) Z (?:open|up) (?:on (?:its|their) own|by (?:itself|themselves)|alone))$/u.test(preserved))return true;
  if(!domain && /^(?:W to |i (?:can |will |want to |need to ))(?:focus on|concentrate on|read|work on|watch) A(?: alone| only| on its own)?$/u.test(s))return true;
  if(sound && /^(?:W A to be|A (?:should|must) be|K A as) the only (?:one|tab|page) (?:with S|playing S|making S|that (?:plays|has|makes) S|left audible|unmuted)$/u.test(s))return true;
  if(sound && /^(?:K (?:A’s S|S (?:on|in|from) A|A) (?:play(?:ing)?(?: S)?|alone|audible|on|untouched|unchanged|going|as it is)|(?:K|W) S (?:only |alone |on |left on |kept on |to stay on |to keep playing )?(?:from|in|on|for) A(?: only| alone| on its own| by itself)?|W (?:only )?A’s S|(?:only )?A (?:can|should) (?:play|make) S)$/u.test(s))return true;
  if(sound && /^(?:W (?:only )?A (?:to K (?:its )?S|(?:making|playing|producing|to make|to play|to have|to retain|to continue playing|to continue having) S|audible|unmuted|playing)|K me (?:hear|listen to) (?:only )?A)$/u.test(s))return true;
  if(sound)return /^(?:K A (?:alone|untouched|as it is)|A (?:should )?(?:stay|remain) (?:audible|unmuted))$/u.test(s);
  if(!domain && /^(?:W (?:only )?A|(?:K|W) A (?:by itself|on its own|alone|as the only (?:tab|one) left)(?: open)?|(?:stay|remain) (?:L|on A)|K me (?:stay |remain )?(?:in|on) A|(?:W )?(?:to )?start fresh with only A|i (?:only )?have (?:only )?A(?: left(?: open)?| open| up)?|i(?:’m| am) (?:only )?(?:using|reading|viewing|working in) A|only A (?:is |will be )?(?:left(?: open)?|open|up))$/u.test(s))return true;
  if(domain && /^W (?:only )?Y(?: open| left open| kept open)?$/u.test(s))return true;
  return /^(?:(?:only )?K (?:me with )?(?:only )?Z(?: open| alive| up| alone| in place| where (?:it is|they are)| as (?:it is|they are)| untouched| intact)?|(?:W )?(?:only )?Z (?:should |can |must |needs? to |to )?(?:stay|remain|be left|left)(?: open| up)?|the only T to K(?: open)? (?:is|are) Z|Z (?:is|are) (?:the )?only (?:one|ones) (?:W )?to K)$/u.test(preserved);
}

export function coordinatedTabs(frame:string):Intent|undefined {
  if(frame.length>240||/[^a-z ,.’-]/u.test(frame)||!/\b(?:tabs?|pages?|window)\b/u.test(frame))return;
  if(/\b(?:any|a|one) tab (?:except|apart from|but|excluding|other than)\b/u.test(frame))return;
  let s=frame
    .replace(/^for (?:me|us), /u,'')
    .replace(/\bshut off(?=$| (?:in|on|for|from|here)\b)/gu,'turned off')
    .replace(/\bshut (?=(?:the )?(?:sound|audio) (?:from|on|in|for) )/gu,'turn ')
    .replace(/\bthis (?:one|single) (page|tab)\b/gu,'this $1')
    .replace(/\b(?:keep|continue|carry on) (?:hearing|listening to) (?=(?:only |just )?(?:this |the |my ))/gu,'hear ')
    .replace(/\b(?:keep|leave|preserve|retain) (?:the )?(?:sound|audio) (?:on|playing|going|alone|unchanged|untouched) (?:right )?here\b/gu,'keep the sound on this tab')
    .replace(/\b(down to|end up with|finish up with|it’s|it is|it will be|there’s|there is|is|will be|comes|coming|hear) just /gu,'$1 only ')
    // Here denotes the current page only in a personal sound preference.
    .replace(/^(i (?:(?:only|just) )?(?:need|want)|i’d like) (?:the )?(sound|audio) (?:only )?(?:right )?here(?=[.,] | and )/u,'$1 $2 on this tab')
    .replace(/\b(?:let|keep|leave) (?:the )?(?:sound|audio) (?:play|continue playing|keep playing|stay on|remain on|carry on playing) (on|in|from|for) /gu,'keep sound playing $1 ')
    .replace(/\bleft with just /gu,'left with only ')
    .replace(/^(?:can|could|may) i (?:please )?(?=(?:keep|leave|retain|stay on|remain on) )/u,'')
    .replace(/\b(keep|leave|retain|want|need|like|leave me with) just /gu,'$1 only ')
    .replace(/\b(?:keep|leave|preserve|retain) (?:the )?(?:sound|audio) (?:right )?here (on|playing|going|unchanged|untouched|alone)\b/gu,'keep the sound on this tab $1')
    .replace(/\bi (?:just have|have just) /gu,'i have only ')
    // V attaches the sound to its owner, so dropping the possessive cannot
    // turn an unrecognized audio operation into a close or scope exception.
    .replace(/\b(tabs|pages)’ (?:sound|audio|volume)\b/gu,'$1 V')
    .replace(/\b((?:every|each) (?:other|background) (?:tab|page))’s (?:sound|audio|volume)\b/gu,'$1 V')
    .replace(/\bkeep (reading|watching|working on) (?=this |the |my )/gu,(_,activity:string)=>activity==='reading'?'read ':activity==='watching'?'watch ':'work on ')
    .replace(/\b(sound|audio) just (?=from |in |on |for )/gu,'$1 only ')
    // Possession must modify a concrete set of tabs, never "everything I have".
    .replace(/\b(tabs|pages) (?:that )?i(?: have|’ve got)(?: (?:currently )?open)?(?=$|[,.] | (?:except|but|apart from|other than|excluding|in (?:here|this window|the current window)|here)\b)/gu,'$1')
    .replace(/,? so (?:that )?i (?:can |will )?(?:only |just )?(?:hear|listen to) (?:only |just )?(this (?:tab|one|page)|the (?:active|current|selected) tab)$/u,' and keep $1 playing')
    .replace(/\b(?:shut|cut|switch|turn) off (?:all )?(?:the )?(?:audio|sound|noise|volume) (?:on|in|of|for|from) /gu,'mute ')
    .replace(/^(mute|silence) (?:everything|all (?:the )?(?:audio|sound)) (?:in|on|from) /u,'$1 ')
    .replace(/^(?:i (?:just |only )?(?:want|need)|i’d like) (?:just|only) (?:this (?:tab|page|one)|the (?:active|current) tab) (?:to |should )?(?:have (?:sound|audio)|play (?:sound|audio)|stay audible|keep playing|make noise)[.,] /u,'keep this tab playing and ')
    .replace(/\b(?:the |my )?(?:ones|pages|tabs) (?:(?:that )?i(?:’ve got| have)(?: (?:currently )?open)?|that are) (?:from|on|at) youtube(?:\.com)?(?=[,. ]|$)/gu,'youtube tabs')
    .replace(/,? but (?=(?:mute|silence|quiet|close|shut|dismiss|(?:switch|turn|cut) it off) )/u,' and ')
    .replace(/,? (?:but|and) (?:please )?(?:make sure |ensure )(?:that )?(.+?) (?:stays?|remains?) (?:open|up)$/u,' and keep $1 open')
    .replace(/,? so (?:that )?(?:this|this tab|this one|this page|the current tab) (?:is|will be) the only (?:one|tab|page) (?:left|left open|still open|open)$/u,' and keep this tab open')
    .replace(/^(?:clear out|close|shut) (?:the |my )?other tabs by (?:closing|shutting) /u,'close ')
    .replace(/^i (?:just |only )?(?:want|need) (.+?) (?:to stay |left |kept )?open[.,] (?:please )?(?:close|shut) /u,'keep $1 open and close ')
    .replace(/\b(?:the |my )?(?:other|remaining) (?:open )?tabs (?:that |which )?are (?:currently )?open\b/gu,'other tabs')
    .replace(/\b(?:every|each) other tab (?:that’s|which is|that is) (?:currently )?open\b/gu,'every other tab')
    .replace(/\b(?:keep|leave|preserve|retain) (?:the )?(?:sound|audio) (?:right )?here\b/gu,'keep the sound on this tab')
    .replace(/,? (?:while|as) i (?:listen to|watch|use|work on|read|focus on) (?:this (?:tab|one|page)|the (?:current|active) tab)$/u,'')
    .replace(/\b(?:let me |i (?:only )?(?:need|want) to |i (?:can|will) )?(?:hear|listen to) (?:only |just )?(?:this (?:tab|one|page)|the (?:active|current) tab)$/u,'keep this tab playing')
    .replace(/^(?:i (?:want|need)|i’d like) (?:the )?(?:sound|audio) (?:to be )?(?:turned |switched |shut )?off (?:in|on|for|from) /u,'mute ')
    .replace(/,? so (?:that )?(?:this|this tab|the current tab) (?:is|will be) the only (?:tab|one) i (?:can |will )?(?:hear|listen to)$/u,' and keep this tab playing')
    .replace(/,? so (?:that )?(?:this one|this tab|the current tab)(?:’s| is| will be) (?:left )?(?:on its own|by itself|alone)$/u,' and keep this tab open')
    .replace(/\b(?:put|set|place) (.+) (?:on mute|on silent|to silent)$/u,'mute $1');
  for(const [pattern,tag] of tokens)s=s.replace(pattern,tag);
  // Bind "outside" to a literal domain and a complete universal tab set.
  // Never infer this exclusion from a site name alone or a partial location.
  s=s.replace(/\bT(?: L)? (?:(?:that|which) (?:are|is) )?outside (?:of )?Y(?=$|[.,] | (?:L|and|closed|to be closed|should be closed)\b)/gu,'X');
  // A background state can identify all non-active tabs. A filter on
  // the media playing there cannot, so require the complete predicate.
  if(/\b(?:tabs?|pages?) (?:that |which |currently |running |open )/u.test(frame))s=s.replace(/^(M |W |put |set |make )?T (?:(?:that|which) are )?(?:currently )?(?:running|open) in the background(?=$| (?:L|U|should be U|must be U)$)/u,'$1O');
  // Bind "it" to the preceding sound noun, never to a tab, video or device.
  const soundOff=/^(.+?)(?:,? and |\. )(?:P )?(?:turn|switch|cut|shut) it off (?:in|on|for|from) ([OR])(?: L)?(?:,? P)?$/u.exec(s);
  if(soundOff && /\b(?:audio|sound|volume)\b/u.test(frame) && retainedAudio(soundOff[1]))s=soundOff[1]+' and M '+soundOff[2];
  // Resolve "them" only when a single explicit set precedes the action.
  s=s.replace(/^(?:W ([OX]) (?:gone|closed|shut)|i(?:’m| am) (?:done|finished) with ([OX]))[.,] (?:P )?C them(?= |$)/u,'C $1$2');
  // A location cannot introduce a new exception, window or sub-selection.
  if(s.includes('Y')&&s.includes('A')||s.includes('X')&&s.includes('A'))return;
  if(hasMixedTabExclusions(frame))return;
  const domain=/[YX]/u.test(s);
  const closing:Intent=domain?'closeDomain':'closeActive';
  s=s.replace(/^(?:get|move|clear) (O|X) out of (?:the|my) way by (?:closing|shutting|dismissing) them$/u,'C $1');
  if(!/[CMUV]|closed|closing|\boff\b/u.test(s))return;
  s=s.replace(/,? (?:by|while|when) (closing|muting|silencing) /u,(_,verb:string)=>verb==='closing'?' and C ':' and M ')
    .replace(/^(X|O) needs? (closing|muting)\. (?:P )?do (?:it|that)$/u,(_,set:string,verb:string)=>(verb==='closing'?'C ':'M ')+set)
    .replace(/^(.+?) (U|closed)\. (?:P )?do (?:that|it)$/u,'$1 $2')
    .replace(/^(.+) closed\. (?:P )?C them$/u,'$1 closed')
    .replace(/^(.+) U[.,] (?:P )?M them$/u,'$1 U')
    .replace(/,? (?:and |E )?(?:leaving|keeping) /u,' and K ')
    .replace(/,? E K /u,' and K ')
    .replace(/^(M O) so i can (?:hear|listen to) A(?: (?:properly|clearly|better))?$/u,'$1')
    .replace(/^(W S (?:to stay on|kept on|left on|on) (?:in|on|for) A) and (?:be )?U (?:(?:in|on|for) )?([RO])(?: L)?$/u,'$1 and M $2')
    .replace(/^(W S (?:on|from|in|for) A) and ([OR]) (?:to be )?U$/u,'$1 and M $2')
    .replace(/^(W (?:only )?[AY] [^,.]+?) and ([OR]) (?:to be )?(U|closed)$/u,'$1 and W $2 $3');
  const hasAudioSource=/\b(?:audio|sound|volume)\b/u.test(frame);
  const clauses=s.split(/(?:,? and |,? so (?:that )?|\. |, (?=[KMC]))/u).map(part=>standardize(part,hasAudioSource));
  if(clauses.length===1){
    const v=clauses[0];
    if(/^(?:C X|C (?:T|O|R) E Y)$/u.test(v))return 'closeDomain';
    if(/^(?:C O|C (?:T|O|R) E A)$/u.test(v))return 'closeActive';
    if(/^(?:M O|M (?:T|O) E A|W S off (?:in|on|for|from) (?:O|T E A))$/u.test(v))return 'mute';
    return;
  }
  if(clauses.length!==2)return;
  if(/,? so /u.test(s) && /^(?:C T E [AY]|C O|C X)$/u.test(clauses[0]) &&
     describesSurvivor(clauses[1].replace(/^A’s (?=left|open|still open)/u,'A is '),domain))return closing;
  // The result clause confirms the sound source, it cannot choose a new
  // destination or turn a narrower media selection into a tab-wide mute.
  if(hasAudioSource && !domain && /,? so /u.test(s) && /^(?:M O|M T E A)$/u.test(clauses[0]) &&
    /^(?:S (?:is |will be )?(?:only )?(?:coming|comes|plays|playing|can be heard) (?:only )?(?:from|on|in) A|i (?:can |will )?(?:only )?(?:hear|listen to) (?:only )?S (?:from|in|on) A)(?: only| alone)?$/u.test(clauses[1]))return 'mute';
  // "The page I have open" by itself could be any page. Only resolve it
  // when the actual close target is already the explicit other-tabs set.
  if(clauses.includes('C O') && clauses.some(v=>/^K the (?:page|tab) (?:that )?i(?: have|’ve got) (?:currently )?open(?: open| up| alone| untouched)?$/u.test(v)))return 'closeActive';
  // The desired count alone cannot identify a survivor. Require the explicit
  // other-tabs target before a one-tab result can qualify a close command.
  if(clauses[0]==='C O' && /,? so /u.test(s) && /^(?:that )?(?:i (?:will )?(?:only )?have|there (?:is|will be)) (?:only )?one(?: tab| page)?(?: left)?(?: open)?$/u.test(clauses[1]))return 'closeActive';
  // An otherwise universal target requires an explicit instruction to spare
  // a tab, not just a statement of preference that conflicts with the action.
  if(/^K /u.test(clauses[1])){
    if(clauses[0]==='C T'&&preserve(clauses[1],domain,false))return closing;
    if(!domain&&clauses[0]==='M T'&&preserve(clauses[1],false,true))return 'mute';
  }
  for(const [op,rest] of [clauses,[clauses[1],clauses[0]]]){
    if(!domain && /^M (?:O|R|T E A)$/u.test(op)&&preserve(rest,false,true))return 'mute';
    if(/^(?:C (?:R|O)|C X)$/u.test(op)&&preserve(rest,domain,false))return closing;
  }
}
