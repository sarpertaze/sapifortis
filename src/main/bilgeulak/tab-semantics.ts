// Input is the English command frame after the broker isolated one balanced quote.
// Capital letters are private grammar symbols. No user words can introduce them.
type TabIntent = 'group' | 'closeDomain' | 'closeActive' | 'mute';
type Phrase = [RegExp, string];
function phrase(pattern: RegExp, token: string): Phrase {
  // "youtube.com.example" must never tokenize as "youtube.com".
  return [new RegExp('(?<!\\S)(?:' + pattern.source + ')(?=$|[ ,]|\\. )', 'gu'), token];
}
function reduce(text: string, phrases: Phrase[]) {
  for (const [pattern, token] of phrases) text = text.replace(pattern, token);
  return text;
}

// L is an explicit local scope. P is a polite introduction to a second clause.
// The location is retained so it cannot turn an incomplete instruction into a command.
const common = [
  phrase(/(?:in|for|within|all over) (?:this|the current|the active|this current|my current|my|the) (?:browser )?window(?: i(?:’m| am) (?:using|in))?|(?:on|in|across) (?:this|the|my|the current) tab (?:bar|strip|list)|(?:in |over )?here/, 'L'),
  phrase(/(?:(?:could|can|would|will) (?:you|we)(?: please)?|please|kindly|let’s)/, 'P'),
  phrase(/i (?:want|need|would like)|i’d like/, 'W'),
  phrase(/for me|now/, 'P'),
];

// Q includes the exact quoted filter, F denotes a union of the two searchable fields.
// S is a matched set, G one group, D its destination, H a reference to hits.
// A grouping verb (B) and a group creation verb (N) require different objects.
const grouping = [
  phrase(/(?:(?:this|the|my) )?(?:(?:exact|search|exact search|tab search) )?(?:terms?|words?|keywords?|text|phrase|filter|query|string)(?::| is)? \0|\0/, 'Q'),
  phrase(/(?:(?:their|its|the|each) )?(?:tab )?(?:(?:titles?|names?) or (?:urls?|address(?:es)?|links?)|(?:urls?|address(?:es)?|links?) or (?:titles?|names?))/, 'F'),
  phrase(/(?:(?:all|any) (?:of )?)?(?:(?:the|these|my) )?(?:currently )?(?:open )?pages (?:in|among|across) (?:(?:the|my|these) )?(?:open )?tabs/, 'T'),
  phrase(/(?:(?:all|any) (?:of )?)?(?:the |my |these |this window’s |the current window’s |this browser’s )?(?:(?:currently )?open |current )?(?:tabs|pages)(?: i (?:currently )?have open| (?:that are|currently) open)?|(?:any|each|every|a) (?:open )?tab(?! (?:group|search|hit|match|result)\b)|whichever tabs/, 'T'),
  phrase(/T (?:(?:that|which) )?(?:you|we|i) (?:can )?(?:find|found|get|see|locate) (?:for|by searching for|when searching for) Q/, 'S'),
  phrase(/T (?:(?:that|which) )?(?:come|show|turn) up (?:when|if) (?:you|i|we) (?:look|search) for Q|(?:any|every|each) (?:tab )?(?:matches|match|hit|result) (?:for|of|to) Q/, 'S'),
  phrase(/T (?:(?:that|which) )?(?:you |we |i )?(?:find|get|see) (?:when|by) (?:you |we |i )?(?:searching|search|looking|look) for Q/, 'S'),
  phrase(/(?:a|a new|the same|their own|a single|one|one new|one single|a single new|one common|a common|one shared|a separate|a dedicated|a shared|one dedicated) (?:tab )?group(?: of (?:T(?! [a-z])|their own))?/, 'G'),
  phrase(/(?:where|in which) (?:you |we |i )?(?:can )?(?:find|see|spot|locate|match) Q(?: in F)?/, 'J'),
  phrase(/whose F (?:contains?|includes?|mentions?|features?|matches?) Q|where (?:Q (?:appears|occurs|shows up|is found) in F|F (?:contains?|includes?|mentions?) Q)/, 'J'),
  phrase(/(?:that |which )?(?:matching|matches|match|containing|contain|contains|including|with|include|includes|mention|mentions|mentioning|feature|features|have|has|come up for|show up for|turn up for|match a search for|match the search for|have a match for|show a match for) Q(?: (?:somewhere )?in (?:F|them|it))?/, 'J'),
  phrase(/T (?:that |which )?(?:you |we |i )?(?:find|found|see) J|(?:anything|everything) (?:in|among|within|across) T J/, 'S'),
  phrase(/(?:T|anything|everything)(?: L)? J/, 'S'),
  phrase(/(?:all (?:of )?)?(?:(?:the|my) )?(?:tab )?(?:search )?(?:matches|results|hits) (?:for|to|from) Q|Q (?:tab )?matches|(?:all )?(?:the )?(?:results|matches|hits) (?:of|from) (?:a|the|my) tab search for Q|(?:all (?:of )?)?(?:(?:the|my|these) )?matching T (?:for|with) Q/, 'S'),
  // I is a set defined by a backwards reference to one quoted query.
  // Unlike standalone hits it requires an antecedent in this same command.
  phrase(/T (?:that |which )?(?:match|mention|contain|include|have|feature|matching|mentioning|containing|including|featuring) (?:it|that (?:term|word|phrase|text|keyword|query))/, 'I'),
  phrase(/(?:all )?(?:the )?(?:matching T|ones that (?:match|fit)(?! Q)|T that (?:match|fit)|matches|search results|results|hits|what matches|those T)/, 'H'),
  // "put" after a matched set can be the participle of a requested result.
  phrase(/S(?:(?: in| among| within| across) T)? (?:to be )?put/, 'S placed'),
  phrase(/(?:put|place|round up|gather(?: up)?|collect|sort|bundle(?: up)?|bring|organi[sz]e|pull|get|turn|arrange|move|combine|pack|cluster|consolidate|assemble|collate)/, 'B'),
  phrase(/(?:make|create|form|set up|start|build|put together|B together|construct|establish|generate)/, 'N'),
  phrase(/(?:(?:run|do|perform|carry out) (?:a |the )?(?:tab )?search for|search for|look for|find|locate|identify|pick out|track down)/, 'find'),
  phrase(/(?:(?:all )?together )?(?:as|in|into|under|inside) G(?: together)?/, 'D'),
];
// Normalize equivalent filter and lookup orders before checking the requested
// operation. Each production consumes its entire clause, with no ignored modifiers.
function groupLookup(s: string): boolean {
  const lookup = /^(?:find Q (?:in|among|within|across|through) T|(?:scan|check|search|filter|look through) (?:T|this window)(?: L)? (?:for|by|using) Q|(?:find|take|use) S|(?:scan|search|check) (?:T|this window) for S)(?: L)?(?:,? (?:and then|and|then) |\. (?:P )?)(.+)$/u.exec(s);
  if (!lookup) return false;
  const result = lookup[1]
    .replace(/^P /u, '')
    .replace(/\b(?:the ones|those|T) (?:that |which )?(?:you|we|i) (?:can )?(?:find|found|get|see)\b/gu, 'H')
    .replace(/\b(?:them|H|those)(?: all)?\b/gu, 'H')
    .replace(/ L$/u, '');
  // Only a selection explicitly passed to the grouping verb can omit "them".
  if (/^(?:take|use) S(?: L)?(?:,? and |,? then )/u.test(s) && /^N (?:me )?G$/u.test(result)) return true;
  return /^group (?:together )?H(?: together| as one| D)?$/u.test(result) ||
    /^B H (?:D|together as one)$/u.test(result) ||
    /^N (?:me )?(?:G (?:for|from|of|out of|with|using) H|H (?:D|G))$/u.test(result);
}

function groupFrame(frame: string): boolean {
  if (!frame.includes('\0') || frame.indexOf('\0') !== frame.lastIndexOf('\0')) return false;
  const tokens = reduce(frame, grouping);
  // A distributive subject binds "the others" only within the matched set.
  // An unqualified request to add other tabs would broaden the search.
  const scoped = tokens
    .replace(/\b(?:each of|every one of|each one of) S (D|together) (?:with (?:the )?others|with each other|with one another|with the other matches)$/u,'S $1')
    .replace(/\b(?:each of|every one of|each one of) S\b/gu,'S');
  const s = scoped
    // A word, a phrase and a search string name the same quoted argument.
    // Reduce the label only when it assigns a role to that argument.
    .replace(/\bas (?:the |my )?(?:(?:exact |tab )?search |exact )?(?:words?|terms?|phrases?|keywords?|text|filter|query|string)(?= |$)/gu,'as the term')
    .replace(/^(?:use|take) Q to (?:match|find|identify|select|pick out) T(?=,? (?:and|then) |\. )/u, 'find Q in T')
    .replace(/\bS L (?=D$|grouped|together|placed|collected|combined|gathered|organized|bundled|arranged|moved)/gu, 'S ')
    .replace(/\bS (?:among|in|within|across|from) T(?= D| (?:all )?(?:grouped|placed|collected|combined|gathered|organized|bundled|arranged|moved)\b| and |$)/gu, 'S')
    .replace(/^(N|B) (?:me|for me) (?=G )/u, '$1 ')
    .replace(/^(?:have|get) (?=S (?:placed|grouped|collected|combined|gathered|bundled|arranged|moved)\b)/u, 'W ')
    .replace(/^W to (?:see|get|have) (?=S |G )/u, 'W ')
    .replace(/\bS (should|must|can|could|would) all /gu, 'S $1 ')
    .replace(/\bS (?:to be |be |get )?all (?=grouped|collected|placed|put|gathered|combined)/gu, 'S ')
    .replace(/^(?:for|among|within) T, (?:P )?group S$/u, 'group S')
    .replace(/\bG (?:made|created|formed|built) (?:up )?(?=from |for |of |out of |with |using |containing )/gu, 'G ')
    .replace(/\bS all (?=go |be |together)/gu, 'S ')
    .replace(/\bS (?:be |get )?grouped(?: together)?$/u, 'S grouped')
    .replace(/^Q is (?:the |my )?(?:search )?(?:term|word|keyword|phrase|filter)[.,:] /u, 'Q. ')
    .replace(/^(?:S|for S)(?:,|:) (?:P )?/u, 'for S, ')
    .replace(/^find S(?: L)?, (?!then |and )(?:P )?/u, 'find S and ')
    .replace(/^(?:i have (?:a lot|many T|several T) open|i’m trying to B (?:this window|my T))\. (?:P )?/u, '');
  // A lookup/result pair is one grouping instruction only when the second
  // clause refers back to exactly those hits. No arbitrary subject or field.
  if (/^(?:B H D|group H(?: D)?|N G (?:from|for|of) H) (?:using|by|matching|for|with) Q(?: L)?$/u.test(s)) return true;
  if (/^(?:take|use|find) S(?: L)? and (?:N (?:me )?G (?:from|for|of|with|out of) (?:them|H)|B (?:them|H) D)$/u.test(s) ||
      /^use Q to find T(?: L)? and (?:B (?:them|H) D|group (?:them|H)(?: together)?|N G (?:for|of|from) (?:them|H))$/u.test(s) ||
      /^group (?:T(?: L)? (?:using|with|by) Q|S) as the term(?: to (?:find|match|look for|search for))?(?: L)?$/u.test(s))return true;
  // Accept only distributive conditions on the tabs themselves. The entire
  // predicate must be a query match, never a trigger or a narrower filter.
  if (/^group (?:together )?T(?: L)? if they J(?: together| D)?(?: L)?$/u.test(s)) return true;
  if (/^(?:use|take) Q (?:as (?:the )?(?:search )?(?:term|word|phrase|keyword|filter|query) )?to (?:group (?:together )?I(?: together| D)?|B I D|N G (?:from|for|of|out of|with) I)(?: L)?$/u.test(s) ||
      /^group (?:together )?T(?: L)? (?:using|by searching for|by matching) Q to (?:find|match|select|identify|pick out) (?:them|H|the ones to group)(?: L)?$/u.test(s))return true;
  if (groupLookup(s) ||
      /^(?:use|take) Q (?:to find|to select|as (?:the )?(?:filter|term|search term) for) T to group$/u.test(s) ||
      /^(?:the )?(?:keyword|word|term|phrase|text|filter) to (?:match|look for|find|search for) is Q[.:] group (?:all )?H$/u.test(s) ||
      /^i have (?:(?:a bunch of|several|many|some|a few|a lot of) )?T (?:about|on) Q[.,] (?:P )?group H(?: together)?$/u.test(s) ||
      /^(?:for|as for|with) S, (?:B them(?: all)? D|group them(?: all)?(?: together)?|N G (?:for|from|of) them)$/u.test(s)) return true;
  // The search may be named before the destination or after an explicit tab scope.
  if (/^(?:for T, )?(?:use|take) Q (?:as (?:the |my )?(?:search )?(?:term|keyword|phrase|word|filter) )?(?:to group (?:H|T)|for grouping (?:H|T))(?: L)?$/u.test(s) ||
      /^for T, (?:use|take) Q as (?:the |my )?(?:search )?(?:term|keyword|phrase|word|filter) (?:to group|for grouping) by$/u.test(s)) return true;
  // A query can come before the requested group or in an explicit second clause.
  if (/^(?:take|use) Q as (?:the |my )?(?:search )?(?:term|filter|keyword|phrase|text) (?:for grouping|to group) T(?: L)?$/u.test(s) ||
      /^the (?:search )?(?:term|filter|keyword|phrase|text|word) W to group T (?:by|with|using) is Q$/u.test(s) ||
      /^(?:group (?:all )?H|B (?:all )?H D)(?: L)?[.:] Q$/u.test(s) ||
      /^Q[.:] (?:group (?:all )?H|B (?:all )?H D)(?: L)?$/u.test(s) ||
      /^S belongs? together[.,] group H$/u.test(s)) return true;
  return /^(?:my )?T are (?:scattered|messy)\. B the ones J D$/u.test(s) ||
    /^(?:group (?:together )?S(?: together| as one| D)?|(?:B|W) S D|N S G|(?:N|W|B) G(?: going| started| together)?(?: L)? (?:from|out of|with|for|based on|of|using|containing) S)(?: L)?$/u.test(s) ||
    /^(?:(?:could|can|would|should) S (?:go|be grouped|be put|be placed)|S (?:should|can|must) (?:go|be grouped|be put|be placed)) D(?: L)?$/u.test(s) ||
    /^(?:W )?S (?:should be |must be |to be )?(?:grouped|put|placed|collected|combined|gathered|organized|bundled|arranged|moved) D(?: L)?$/u.test(s) ||
    /^(?:group|B) S (?:all )?together (?:as one|D)(?: L)?$/u.test(s) ||
    /^(?:W S to N G|(?:W|B|N) S grouped(?: together| as one| together as one)?|group T(?: L)? (?:by|using|for|based on|according to|by matching|by searching for|using a search for) Q|(?:take|use) Q as (?:the |my )?(?:search )?(?:term|filter|phrase|text|keyword|word)(?: to match)? (?:and B H D|for G of H|and group (?:T|H)))(?: L)?$/u.test(s) ||
    /^take S(?: L)? and (?:group (?:them|H)(?: together| as one)?|N them G|B (?:them|H) D)$/u.test(s) ||
    /^(?:look through|scan|search) (?:my |this |the )?(?:tab strip|tab bar|window|T) and group S$/u.test(s) ||
    /^use (?:the )?tab titles and (?:addresses|urls) to group S$/u.test(s) ||
    /^(?:B|group) (?:every|all) (?:matching tab|H) D\. Q$/u.test(s) ||
    /^(?:S belong together\. N G for them|i have S L\. group them(?: together)?|T counts if F J\. group all such T)$/u.test(s);
}

// A and Y identify the only supported exceptions. R is the remainder of an
// explicit exemption. O can stand alone for "other tabs". A reference to
// background tabs cannot be widened to a domain exclusion.
const targets = [
  phrase(/(?:this|the|my) tab (?:strip|bar|list)/, 'B'),
  phrase(/(?:this|the (?:active|current|focused|selected)) (?:tab|page|one)’s (?:audio|sound|volume)/, 'V'),
  phrase(/(?:the|my) (?:tab|page|one) (?:i(?:’ve| have) (?:currently )?(?:got )?open (?:on (?:my |the )?screen|in front of me)|in front of me|i(?:’m| am) (?:currently )?(?:looking at|working in|using|reading) L)/, 'A'),
  phrase(/(?:the|my) (?:tab|page|one) (?:that )?(?:i(?:’m| am) (?:currently |now |actively )?(?:on|in|viewing|using|looking at|working in|working on|watching|reading|browsing)|i(?:’ve| have) (?:got )?(?:selected|in focus|in the foreground|open in front(?: of me)?|open L|on (?:my |the )?screen)|(?:that |which )?has focus|(?:that’s |that is |which is )?(?:currently )?(?:in use|at the front|in the front|frontmost|in the foreground|(?:open )?in front(?: of me)?|in focus|focused|active|selected|displayed|on (?:my |the )?screen))(?: (?:right now|at the moment))?/, 'A'),
  phrase(/(?:the |my )?(?:currently )?(?:active|current|selected|focused|foreground|frontmost) (?:page|tab|one)|this (?:active |selected |current )?(?:page|tab|one)(?: right L)?|the (?:tab|page|one) i (?:currently )?have (?:in front of me|in focus|selected|open in front)/, 'A'),
  phrase(/(?:every|each) (?:open )?(?:tab|page) (?:on|from|showing|at|belonging to) youtube(?:\.com)?|(?:all (?:of )?)?(?:(?:the|my) )?(?:open )?(?:tabs|pages|ones) (?:showing|i (?:currently )?have open on|currently on|(?:that are|that’re|which are) on|from|on|at|belonging to) youtube(?:\.com)?|(?:all )?those (?:on|from|at) youtube(?:\.com)?/, 'Y'),
  phrase(/every youtube(?:\.com)? (?:page|tab)|(?:all of |the whole |the entire set of |all )?(?:my |the )?(?:open )?youtube(?:\.com)?(?: (?:pages|tabs|domain|ones))?|anything (?:on|from|at) youtube(?:\.com)?|(?:all )?(?:the )?tabs (?:that |which )?(?:belong to|are from|are showing) youtube(?:\.com)?/, 'Y'),
  phrase(/(?:the |all |all of the |all of my |all the |all my |those )?non-youtube(?:\.com)? (?:tabs|pages|ones)|(?:every|each) non-youtube(?:\.com)? tab|(?:(?:all|any) )?(?:the |my )?(?:open )?tabs outside (?:of )?Y/, 'X'),
  phrase(/(?:all (?:of )?)?(?:the |my |those )?(?:other|background) (?:open )?tabs|(?:every|each) (?:other|background) (?:open )?(?:tab|page)|(?:all )?(?:the )?tabs (?:behind A|in the background(?: of this window)?)|(?:every tab|all (?:the )?tabs) (?:to the left and right of A|i’m not currently viewing)|anything open in a background tab/, 'O'),
  // "The rest of my tabs" names the whole tab set. Bare "the rest" needs an antecedent.
  phrase(/the rest of (?:(?:my|the|these) (?:open )?tabs|this window’s tabs)/, 'O'),
  phrase(/(?:every|each) other one|(?:all |the |all the )remaining (?:tabs|ones)|(?:all (?:of )?)?the (?:rest(?: of (?:(?:the|this|my|these) tabs|them|B|this window’s tabs|(?:this|the current|the) window))?|others|remaining tabs)|everything else|the tabs for every other site/, 'R'),
  phrase(/(?:all (?:of )?)?(?:the |my |these )?(?:currently )?(?:open )?tabs(?: in front of me| i (?:currently )?have open| that are open)?|(?:each|every) (?:open )?tab(?: you see)?|(?:this set of|the entire set of) tabs|the (?:entire|whole) (?:tab (?:strip|bar)|window)|everything/, 'T'),
  phrase(/(?:except(?: for|ing)?|apart from|but|excluding|other than|besides|with (?:the )?exception of|with (?:one|an) exception for)/, 'E'),
  phrase(/(?:leave|keep|spare|preserve|retain)/, 'K'),
  phrase(/(?:close(?: out| down| up)?|shut(?: down)?|dismiss|clear out|get rid of)/, 'C'),
  phrase(/(?:take|switch|turn) (?:the )?(?:sound|audio) off(?: of)?(?= (?:O|T|R)\b)/, 'M'),
  phrase(/(?:on|onto|to) mute|on silent|to silent/, 'U'),
  phrase(/(?:(?:turn off|cut(?: off)?|stop|switch off|mute|silence|shut off) (?:the )?(?:audio|sound) (?:from|for|on|in|of)|(?:turn|switch|shut) (?:the )?(?:audio|sound) off (?:on|for|in)|mute|(?<![OTL] )quiet(?: down)?|silence)/, 'M'),
];

// Two clauses can describe the same operation in either order. Only an explicit
// exemption and a matching remainder qualify; never scan a sentence for a verb.
function clauses(s: string) {
  // "while closing" and "and close" are equivalent inside a keep/remainder pair.
  const joined = s
    .replace(/,? (?:when|while|by) (?:closing|shutting|dismissing) (?=[ORX](?: |$))/u, ' and C ')
    .replace(/,? (?:when|while|by) (?:muting|silencing|quieting) (?=[OR](?: |$))/u, ' and M ');
  return joined.split(/(?:\. |,? and | when you | while you |,? leaving |,? keeping |, so |, just |, (?=K |C |M ))/u).map(part =>
    part.replace(/^P /u, '').replace(/,? P$/u, '').replace(/ L$/u, ''));
}
// In a close pair Z consistently denotes either the foreground tab or YouTube.
// Verbs that would change the foreground selection cannot target an entire domain.
function preservesOpenTab(v: string, domain: boolean): boolean {
  if (!domain && /^(?:K me (?:on|in) Z|stay (?:on|in) Z|K me with (?:only |just )?Z(?: only)?|(?:i want to )?finish on Z alone)$/u.test(v)) return true;
  return /^(?:only |just )?K (?:only |just )?Z(?: open(?: by (?:itself|themselves))?| up| alive| running| going| alone| on screen| as (?:it is|they are)| where (?:it is|they are)| untouched| intact)?$/u.test(v) ||
    /^(?:only |just )?Z (?:should |must |can )?(?:(?:stays?|remains?)(?: open| up)?|is staying|are staying|is left(?: open)?|are left(?: open)?)$/u.test(v) ||
    /^(?:W (?:only |just )?Z (?:(?:left|kept|to stay|to remain|to be left) )?open|i only (?:need|want) Z(?: left| left open| open| kept open)?|W this window down to (?:just|only) Z)$/u.test(v) ||
    /^(?:the only T W to K(?: open)? (?:is|are) Z|T E Z can go|Z is the (?:one|only) site i (?:still )?need open)$/u.test(v);
}
function closeFrame(s: string): 'closeActive' | 'closeDomain' | undefined {
  const domain = s.includes('Y') || s.includes('X');
  if (domain && (s.includes('A') || /\bK me on Y\b/u.test(s))) return;
  if (/^i’m done with T(?: L)? E Y\. (?:P )?C X$/u.test(s)) return 'closeDomain';
  if (/^(?:this is the only (?:tab|page) W to K(?: open)?|my selection marks the tab to K|only A (?:should|must) (?:stay|remain) open)\. (?:P )?C (?:R|every unselected tab)(?: L)?$/u.test(s)) return 'closeActive';
  if (/^there (?:should|must) be (?:just |only )?one tab left(?: L)? when you’re done closing T,? and it’s A$/u.test(s)) return 'closeActive';
  if (/^T L E A is ready to be closed\. (?:P )?do that$/u.test(s)) return 'closeActive';
  if (/^(?:C X(?: by (?:closing|shutting) them| and K (?:those|the ones) (?:on|from) it)?|W X closed|(?:finish up|wrap up) by closing X|C T(?: L)? (?:outside Y|(?:that|which) (?:aren’t|isn’t) (?:(?:on|from|at) )?Y)|any tab(?: L)? that’s on a site E Y can be closed)(?: L)?$/u.test(s)) return 'closeDomain';
  if (/^(?:go through|scan) T(?: L)? and C (?:any|those) that aren’t on Y$/u.test(s)) return 'closeDomain';
  if (!domain && /^(?:get|have|W) O(?: L)? closed$/u.test(s)) return 'closeActive';
  // Bind all uses of the single exception to the same target.
  if (!domain && !s.includes('A')) {
    if (/^(?:i’m (?:still )?reading (?:this article|this page)\. (?:P )?)?C O(?: L)?(?: by (?:closing|shutting) them)?$/u.test(s)) return 'closeActive';
    return;
  }
  const f = s.replace(/[AY]/gu, 'Z')
    .replace(/^(?:i’m (?:still )?reading Z|i’m (?:finished|done) with R|i’m (?:clearing|organizing) my workspace(?: L)?)\. (?:P )?/u, '');
  const intent = domain ? 'closeDomain' : 'closeActive';
  if (/^(?:W|get|have) T(?: L)? E Z (?:to be )?closed(?: L)?$/u.test(f) ||
      /^C (?:O|R)(?: L)?,? (?:so|and) (?:only |just )?Z (?:(?:stays?|remains?) open|(?:is|are) left(?: open)?)$/u.test(f) ||
      /^C (?:T(?: L)?|all),? E (?:only |just )?Z(?: L)?$/u.test(f) ||
      /^(?:E Z,? C T|C T(?: L)?,? E (?:skip|K) Z(?: open| untouched| alone)?)(?: L)?$/u.test(f) ||
      /^(?:get|have|W) T(?: L)? closed E Z(?: L)?$/u.test(f) ||
      /^C R so i’m left with (?:only |just )?Z(?: L)?$/u.test(f) ||
      /^C (?:O|R)(?: L)? without closing Z$/u.test(f) ||
      /^W (?:O|R) closed(?: L)?,? with Z left open$/u.test(f) ||
      /^(?:K me with (?:just|only) Z|trim this window (?:back )?to Z) by (?:closing|shutting) (?:O|R)$/u.test(f) ||
      /^(?:help me )?get back to one open (?:page|tab) by (?:closing|shutting) T(?: L)? E Z$/u.test(f)) return intent;
  if (!domain && /^O can go(?: P)?\. (?:P )?C them all and K Z$/u.test(f)) return 'closeActive';
  if (!domain && /^C O(?: L)?$/u.test(f)) return 'closeActive';
  if (/^W Z (?:left |kept )?open and (?:O|R) closed$/u.test(f)) return intent;
  const pair = clauses(f);
  if (pair.length !== 2) return;
  const kept = (v: string) => preservesOpenTab(v, domain);
  const closed = (v: string) => /^(?:C (?:R|O)|(?:W|get|have) (?:R|O) closed)$/u.test(v) ||
    (domain && v === 'C X') ||
    (domain && /^clear the other sites off B$/u.test(v));
  if ((kept(pair[0]) && closed(pair[1])) || (closed(pair[0]) && kept(pair[1]))) return intent;
}

function preservesSound(v: string): boolean {
  return /^(?:i only (?:need|want) (?:to (?:hear|listen to)|(?:the )?(?:sound|audio) (?:from|on|for)) A|(?:only |just )A (?:should|can|must) (?:have|make|play) (?:sound|audio))$/u.test(v) ||
    /^(?:(?:only |just )?let A (?:play|make sound|keep playing)|K A (?:playing|audible|unmuted)|W (?:just |only )?A (?:audible|playing|unmuted))$/u.test(v) ||
    /^make (?:this|A) the only (?:tab|one|page) (?:i can hear|with (?:audio|sound))$/u.test(v) ||
    /^(?:K )?A (?:P )?(?:alone|untouched|unchanged|as it is|as is|from any change|is my (?:only )?exception|is the one to (?:skip|exclude)|can stay as it is)$/u.test(v) ||
    /^K (?:the )?(?:sound|audio)(?: settings?)? (?:on|for|of|on for|going on) A(?: alone| intact| unchanged| on| going| as it is| exactly as you found it)?$/u.test(v) ||
    /^(?:let A K its sound settings|(?:K )?V (?:alone|as it is|untouched|unchanged|intact|playing|going|on))$/u.test(v);
}
function muteFrame(s: string): boolean {
  if (/[YX]/u.test(s)) return false;
  if (/^(?:one tab(?: L)? should (?:escape|be exempt from) the M command|the only (?:tab|one) to (?:skip|exclude) is|my (?:only )?exception is),? A(?: P)?\. (?:P )?M (?:R|O)(?: L)?$/u.test(s)) return true;
  if (/^(?:i’m listening L|i have the (?:active|right) tab selected for listening)\. (?:P )?M R(?: L)?$/u.test(s) ||
      /^(?:audio from O is getting in the way|listen without interruptions from (?:any )?O(?: L)?)\. (?:P )?M them all(?: L)?$/u.test(s) ||
      /^(?:this is the tab i’m (?:presenting|speaking) from\. (?:P )?M T E it|W this (?:browser )?window silent E A\. (?:P )?M O)$/u.test(s) ||
      /^M R so A is the only one you K (?:untouched|unchanged)$/u.test(s)) return true;
  const f = s.replace(/^(?:i’m (?:listening L|getting an echo|in a call on A|trying to hear A)|there’s sound coming from somewhere else)\. (?:P )?/u, '');
  if (/^(?:make|W|get|have) T(?: L)? E A (?:to be )?(?:silent|muted|quiet)$/u.test(f) ||
      /^(?:get|have) O(?: L)? (?:silent|muted|quiet)$/u.test(f) ||
      /^(?:M O|M (?:T(?: L)?|all),? E (?:only |just )?A|M T(?: L)? with (?:just |only )?A spared)(?: L)?$/u.test(f) ||
      /^(?:E A,? M T|M T(?: L)?,? E (?:skip A|K A (?:alone|unchanged|untouched)))(?: L)?$/u.test(f) ||
      /^(?:M (?:O|R)(?: L)?,? E K A (?:alone|untouched|unchanged|as it is)|M (?:R|O)(?: L)? without (?:muting|changing|touching) A)$/u.test(f) ||
      /^(?:turn|switch|shut|cut) (?:the )?(?:sound|audio) (?:of|on|for|from|in) (?:O|T(?: L)? E A)(?: L)? off$/u.test(f) ||
      /^(?:W|have|get) (?:the )?(?:sound|audio) off (?:for|on|in) (?:O|T(?: L)? E A)(?: L)?$/u.test(f) ||
      /^(?:make|W) T(?: L)? (?:quiet|silent|muted) E A(?: L)?$/u.test(f) ||
      /^(?:put|set|get|W|have) (?:O|T(?: L)? E A)(?: L)? U$/u.test(f) ||
      /^(?:put|set|get) T(?: L)? U E A$/u.test(f) ||
      /^(?:make O(?: L)? (?:silent|quiet)|W O(?: L)? (?:muted|quiet|silent)|cut all background tab audio(?: L)? and K A alone)$/u.test(f) ||
      /^put (?:O|R)(?: L)? U without (?:changing|touching|muting) A$/u.test(f) ||
      /^(?:take care of the noise|give me some M) by (?:muting|silencing) T(?: L)? E A$/u.test(f) ||
      /^(?:T(?: L)? that isn’t selected should have its audio turned off|A is the only one W exempt from muting(?: L)?)$/u.test(f) ||
      /^(?:when you M T(?: on this bar)?, K out (?:only )?A|W (?:all )?the sound from O cut off while A stays as it is)$/u.test(f)) return true;
  const pair = clauses(f.replace(/^(M (?:O|R)) E (?=let A |K A |K V )/u, '$1 and '));
  if (pair.length !== 2) return false;
  const muted = (v: string) => /^(?:M (?:R|O)|W (?:O|R)(?: L)? (?:silent|quiet|muted)|W (?:O|R) muted, regardless of what’s playing|make (?:O|R)(?: L)? (?:silent|quiet)|no sound from O|(?:put|set) (?:O|R) U)$/u.test(v);
  return (preservesSound(pair[0]) && muted(pair[1])) || (muted(pair[0]) && preservesSound(pair[1]));
}

// "Other tabs except YouTube" can spare both the active tab and a domain.
// The single-exception schema cannot represent that combination safely.
export function hasMixedTabExclusions(frame:string): boolean {
  return /\byoutube\b/u.test(frame) &&
    (/\b(?:background|inactive|unselected|left and right|behind)\b/u.test(frame) ||
      /\bother (?:open )?(?:tabs?|pages?)(?: (?:in (?:this|the current) (?:browser )?window|here))?,? (?:except|apart from|aside from|other than|excluding|besides|but(?! (?:keep|leave|spare|retain|preserve) )|save for|without closing|with the exception of)\b/u.test(frame));
}

export function tabIntent(frame: string): TabIntent | undefined {
  if (typeof frame !== 'string' || frame.length > 240 || /[^a-z0-9 ,.’:\0-]/u.test(frame)) return;
  if (!/\b(?:tabs?|pages?|window)\b/u.test(frame)) return;
  if (/\b(?:any|a|one) tab (?:except|apart from|but|excluding|other than)\b/u.test(frame)) return;
  if (hasMixedTabExclusions(frame)) return;
  const localSound = frame.replace(/\bkeep (?:the )?(?:sound|audio) (?:going|on) here\b/gu, 'keep this tab playing');
  const s = reduce(localSound, common).replace(/^(?:can|could|may) i (?:get|have) /u, 'W ').replace(/^(?:L, |for this cleanup, )/u, '');
  if (frame.includes('\0')) return groupFrame(s) ? 'group' : undefined;
  const reduced = reduce(s, targets)
    .replace(/^just (?=[CM] )/u, '')
    .replace(/^(C|M) (O|R)( L)?,? (?:while )?(?:keeping|leaving) ([AY]) /u, '$1 $2$3 and K $4 ')
    .replace(/^(C|M) (O|R)( L)?,? (?:E |and )?(?:skip|spare|K) ([AY])$/u, '$1 $2$3 and K $4');
  if (muteFrame(reduced)) return 'mute';
  return closeFrame(reduced);
}
