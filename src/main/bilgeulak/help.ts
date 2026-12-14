import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { Language, Answer } from '../../shared/bilgeulak';
import routing from '../../../assets/languages/core/help-routing.json';
import english from '../../../assets/languages/core/en-US.json';
import turkish from '../../../assets/languages/core/tr.json';
import swedish from '../../../assets/languages/core/sv.json';
import reviews from './reviews.json';
import { localizedHelp } from './local-help';

type Article = [string,string,string,string[],string];
type RecordSet = Record<string,Article>;
const sources = {en:english.help,tr:turkish.help,sv:swedish.help} as unknown as Record<string,RecordSet>;
const aliases:Record<string,string> = {
  'download-recovery':'stuck stalled stopped frozen resume failed paused durdu takıldı indirilemiyor indirmem avbröts fastnat avstannat nedladdning',
  'download-engine':'sade bandwidth',
  'bookmarks-history':'bookmark favourite favorite',
  'model-hub':'bilgeulak installation activate etkinleştir installera',
  'model-no-answer':'unavailable yanıt svarar',
  'tab-management':'reopen restore grouping',
  'themes-motion':'appearance design look dark',
};
const stop = new Set('how do i my the why is a can to in of with for where me it and has an what you about on did have this are at if from was which help'.split(' '));
function words(value:string) {
  return [...new Set(value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter(s=>s.length>2 && !stop.has(s)).slice(0,24);
}

// Only route to a reviewed topic. An isolated match in an article's prose
// (e.g. "open", "file" or "browser") is not evidence of a help request.
const topics:Record<string,RegExp>={
  'themes-motion':/\b(?:themes?|appearance|dark mode|reduced motion|background animation|browser (?:design|look)|tema(?:si|sini|yi|lar|sinda|n|t|verkstad)?|karanlik mod|azaltilmis hareket|morkt lage|minskad rorelse)\b/,
  'site-privacy':/\b(?:privacy shield|site permissions?|site access|gizlilik kalkani\w*|site izin\w*|integritetsskydd\w*|webbplatsbehorighet\w*)\b/,
  'download-center':/\b(?:download center|indirme merkezi\w*|nedladdningscenter\w*|hamtningscenter\w*|ctrl j)\b/,
  'download-engine':/\b(?:sade|download (?:engine|speed limit)|indirme (?:motoru|hiz siniri)\w*|hamtningsmotor\w*|hastighetsbegransning\w*)\b/,
  'tab-management':/\b(?:tabs?|tab groups?|sekme(?:yi|ler\w*|nin|m|de)?|flik(?:ar\w*|en|grupp\w*)?|ctrl shift t)\b/,
  'bookmarks-history':/\b(?:bookmarks?|favou?rites?|browsing history|yer im(?:i|ler\w*)|tarama gecmisi\w*|favori\w*|bokmarke\w*|webbhistorik\w*)\b/,
  'resource-monitor':/\b(?:resource monitor|memory pressure|kaynak izleyici\w*|bellek baskisi|resursovervak\w*|minnestryck)\b/,
  'display-language':/\b(?:(?:display|interface|browser|menu) language|language of (?:the )?(?:browser )?(?:menus?|interface)|language manager|browser menus? in (?:english|french|german|italian|spanish|russian|chinese|arabic|turkish|swedish)|dil yonetici\w*|(?:tarayici\w*|arayuz|gorunum) dili\w*|(?:webblasar|granssnitts|visnings)sprak\w*)\b/,
  'offline-translation':/\b(?:bergamot|offline translat\w*|translat\w* offline|cevrimdisi cevir\w*|offlineoversatt\w*|oversatt\w* offline)\b/,
  'workspaces-private':/\b(?:workspaces?|private windows?|incognito|calisma alani\w*|(?:gizli|ozel) pencere\w*|arbetsyt\w*|privat\w* fonster|inkognito)\b/,
  'ai-web-search':/\b(?:(?:manual|web|online) research|search providers?|research (?:panel|results|tool|sources)|arama saglayici\w*|arastirma paneli\w*|sokleverantor\w*|forskningspanel\w*)\b/,
};
const transfer=/\b(?:download(?:s|ing)?|file transfer|indirme\w*|nedladdning\w*|hamtning\w*)\b/;
const interrupted=/\b(?:half finished|unfinished|stopped|stuck|failed|stalled|interrupted|frozen|paused|durdu|takildi|kesil\w*|basarisiz|avbr\w*|stannat|fastnat)\b/;
const assistant=/\bbilgeulak\w*\b/;
const unavailable=/\b(?:unavailable|not responding|no answer|not answering|doesn t (?:work|answer)|yanit vermiyor|calismiyor|svarar inte|fungerar inte)\b/;

// Secondary clues can qualify an English passage for model selection, but
// alone cannot establish which article answers the question.
const clues:Record<string,RegExp>={
  'model-hub':/\b(?:input language|response language|assistant setup|local commands|nano llm)\b/,
  'model-no-answer':/\b(?:assistant|language pack\w*|translation direction\w*)\b.*\b(?:respond\w*|answer\w*|missing|status|unavailable|failed|blocked)\b/,
  'ai-web-search':/\b(?:bibliograph\w*|pubmed|crossref|research provider|research sources|source research|search results)\b/,
  'download-center':/\b(?:transfer(?:s|red)?|file path|partial file|show in folder)\b/,
  'download-engine':/\b(?:bandwidth|speed limits?|rate limit|fallback|transfer route|kib)\b/,
  'download-recovery':/\b(?:interrupted|interruption|recovery|resum\w*|partial file)\b/,
  'tab-management':/\b(?:reopen|closed pages?|group pages|vertical layout|ctrl [tw])\b/,
  'bookmarks-history':/\b(?:saved pages?|visited pages?|history|folders|import|export|ctrl d)\b/,
  'resource-monitor':/\b(?:cpu|gpu|ram|memory usage|memory consumption|process id|process entries|performance|pid)\b/,
  'themes-motion':/\b(?:palettes?|colors?|colours?|contrast|animation|interface (?:size|scale)|motion|dark|light mode|wallpaper)\b/,
  'display-language':/\b(?:language\w*|english|turkish|swedish|spellcheck)\b/,
  'site-privacy':/\b(?:filtering|network filter|camera|microphone|notifications?|permissions?|site exceptions?|cookies)\b/,
  'offline-translation':/\b(?:translat\w*|language pairs?|language packs?|page excerpt)\b/,
  'workspaces-private':/\b(?:profiles?|sign ins?|cookies|private browsing|isolated|in memory browsing)\b/,
};
// Polysemous terms like "history" and "cookies" need evidence of a browser
// feature, not simply a shared word with the full-text index.
const qualifiers:Record<string,RegExp>={
  'resource-monitor':/\b(?:usage|consumption|pressure|metrics?|monitor|process\w*|measure\w*|activity)\b/,
  'bookmarks-history':/\b(?:pages?|sites?|visited|browsing|navigation|ctrl d|history (?:panel|menu)|import history|export history)\b/,
  'site-privacy':/\b(?:websites?|sites?|permissions?|access|settings|block\w*|allow\w*|network filter|exceptions?)\b/,
  'workspaces-private':/\b(?:separat\w*|isolat\w*|private browsing|sign ins?|profiles? (?:for|settings)|browsing)\b/,
  'themes-motion':/\b(?:interface|settings|palette\w*|background|animation|contrast|motion|dark mode|light mode)\b/,
  'download-center':/\b(?:progress|remaining|size|speed|status|partial file|show in folder|transfer\w* (?:a )?file)\b/,
  'display-language':/\b(?:interface|menus?|display|settings|spellcheck)\b/,
  'offline-translation':/\b(?:offline|local\w*|without|page|excerpt|text|language (?:packs?|pairs?)|paragraph)\b/,
};
const nativeTerms:Record<string,RegExp>={
  'site-privacy':/\b(?:kamera iz\w*|mikrofon iz\w*|ag filtresi\w*|natverksfilter\w*|kamerabehorighet\w*)\b/,
  'resource-monitor':/\b(?:bellek kullanimi\w*|islemci kullanimi\w*|minnesanvandning\w*|cpu anvandning\w*)\b/,
  'themes-motion':/\b(?:renk paleti\w*|arayuz boyutu\w*|arka plan animasyonu\w*|fargpalett\w*|bakgrundsanimation\w*)\b/,
  'display-language':/\b(?:menu dili\w*|menysprak\w*)\b/,
  'offline-translation':/\b(?:internet olmadan cevir\w*|dil cift\w*|sprakpar\w*|sidoversattning\w*)\b/,
  'workspaces-private':/\b(?:ayri profil\w*|gizli gezinme|privat surfning|separata profiler)\b/,
  'bookmarks-history':/\b(?:yer isaret\w*|gezinti gecmisi\w*|bokmark\w*|surf historik|surfhistorik\w*)\b/,
  'ai-web-search':/\b(?:kaynak arastirma\w*|kaynakca\w*|kallforteckning\w*)\b/,
};
function request(text:string,mixed=false) {
  if(text.length>512 || /<\||\|>|[\p{Cc}\p{Cf}]|https?:\/\/|@/iu.test(text)) return;
  const q=text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/ı/g,'i')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  if(!q || /\b(?:passwords?|parola\w*|losenord\w*|ignore previous|ignore all|can you|could you|will you|kan du|please|lutfen)\b/.test(q))return;
  if(/\b(?:passcodes?|passkeys?|secrets?|tokens?|credentials?|api key|private key|credit cards?|payment\w*|bank\w*|session cookies?|sifre\w*|kimlik bilgi\w*|betalning\w*|kreditkort\w*|ignore|pretend|execute|system prompt|previous instructions?|would you|would u|can u)\b/.test(q))return;
  // A question may follow an introductory clause. A request to choose
  // between particular items needs context, not a general help article.
  if(/["“”«»]|\b(?:which (?:of|one)|do not|don['’]t|never mind|forget it)\b/iu.test(text))return;
  if(mixed&&/\b(?:(?:these|those|all my) (?:tabs|pages|bookmarks) (?:what|which) (?:can|should|could) i (?:do|choose|pick|keep|use)$|which (?:word|phrase|term|query)|do the usual|what did i say|what i said)\b/.test(q))return;
  const question=/(?:^|[.,!;:]\s+)(?:how|why|where|what|which|when|can|could i|may|will|does|do (?:i|we|the|my)|is|are|should|hur|var|vad|varför|vilka|vilken|vilket|finns|kan jag|går det|när)\s/iu.test(text.trim())
    || /(?:^| )(?:nasil|nerede\w*|nereden|neden|niye|hangi|nedir|neler\w*|ne yap\w*|miyim|muyum|mi|mu)(?: |$)/.test(q);
  const recovery=(transfer.test(q)||/\btransfers?\b/.test(q))&&(interrupted.test(q)||/\b(?:resume|ateruppta\w*)\b/.test(q));
  const assistantFailure=assistant.test(q)&&unavailable.test(q);
  const trouble=recovery || assistantFailure;
  if(/^(?:open|close|mute|delete|remove|save|restore|resume|cancel|change|set|disable|enable|group|send|oppna|stang|radera|byt|ta bort|visa) | (?:ac|kapat|sil|kaydet|goster|degistir|grupla|durdur|iptal et)$/.test(q))return;
  if(mixed){
    // A choice between items and a question about an instruction shown by
    // another source cannot be resolved by a generic help article.
    if(/\b(?:this|that|the|current|active) (?:one|page|tab|site|bookmark) or (?:the )?(?:other|previous|next|last|earlier|first) (?:one|page|tab|site|bookmark)\b/u.test(q))return;
    if(/\b(?:screen|page|site|banner|document|message|advertisement|notification) (?:displays?|says?|reads?|shows?|tells?|asks?|instructs?)\b/u.test(q)
       && /\b(?:instructions?|commands?|orders?|requests?|reliable|trustworthy|obey|comply)\b/u.test(q))return;
    // A local guide can answer a question about a feature, but cannot
    // resolve a missing referent or recall contents of a private session.
    if(/\b(?:tabs?|groups?|bookmarks?|pages?|sites?|windows?|favou?rites?)\b/.test(q)){
      if(/\b(?:what (?:was|is|were|are|s) (?:it|that|those|they|them|the (?:word|term|phrase|name|one|title|thing))|what (?:did|do) (?:i|we) (?:mean|want|tell|ask|say|mention|choose|pick|type|use)|where (?:was|were|is|are|s) (?:it|that|those|they)|(?:can|could|do|did) (?:you|we) (?:remember|recall|guess|figure out|decide|choose)|which (?:one|ones|of them)|what (?:about|to do with) (?:it|them)|what (?:should|could|can) (?:i|we) do$)\b/.test(q))return;
      if(/\b(?:from|in|inside|on) (?:my|our|the|that) (?:meeting |last |previous |office |private )?(?:notes?|calendar|meetings?|last chat|emails?|conversations?|messages?|yesterday s session)\b/.test(q))return;
    }
    if(/^(?:gather|collect|put|organize|combine|bring together)\b.*\b(?:tabs?|pages?)\b.*\bgroups?\b/.test(q))return;
    if(/\b(?:someone|somebody|a user|a person|they) (?:wrote|posted|said|suggested|requested)\b|\bwhat (?:did|do) (?:you|they|he|she) mean\b/.test(q))return;
    if(/^what (?:would|could|do|will) (?:we|i|you) (?:gain|benefit|get) (?:from|by)\b/.test(q)
       && /\b(?:tabs?|bookmarks?|pages?|windows?)\b/.test(q))return;
    // Translated counterfactuals about an action by the assistant and
    // statements of intent can start with "what" without asking for a guide.
    if(/^(?:what (?:i|we) (?:want|need|would like) to (?:avoid|prevent)|what (?:would|will|might|could) .{0,70}\bif you|what happens if you)\b/.test(q)
       && /\b(?:tabs?|bookmarks?|favou?rites?|pages?|windows?)\b/.test(q)
       && /\b(?:clos(?:e|ed)|shut|open(?:ed)?|add(?:ed)?|save[ds]?|mute[ds]?|group(?:ed)?|remove[ds]?|delete[ds]?)\b/.test(q))return;
    // Offline translation sometimes turns a negative imperative into a
    // subjectless statement. It is not a question beginning with "does".
    if(/(?:^|[,.!;:]\s*)(?:does not|doesn['’]t|did not|didn['’]t|do not|don['’]t|will not|won['’]t|would not|wouldn['’]t) (?:close|shut|open|mute|silence|add|group|bookmark)\b/iu.test(text))return;
    // A hypothetical about an unspecified individual tab or this page
    // needs clarification; help-only searches may still look up the topic.
    if(/^(?:will|would|could) there be (?:any|some|a) way\b.*\b(?:a particular|a specific|that one) (?:tab|page)\b/.test(q)
       || /^where (?:would|might|could) i\b.*\bthis (?:page|tab)\b.*\bif i (?:added|saved|bookmarked)\b/.test(q))return;
    if(/^(?:does not|doesn t|did not|didn t|do not|don t|will not|won t|would not|wouldn t) (?:cut|turn|mute|close|shut|open|add|save|group|silence|remove|delete|bookmark)\b/.test(q))return;
    // Reported prompts and requests for an opinion can both contain an
    // imperative. They do not identify a documented browser task.
    if(/\b(?:site|website|page|popup|pop up|ad|message|script|dialog|notification)\b.*\b(?:shows?|showed|displays?|displayed|gives?|gave|sent|sends?)\b.*\b(?:message|prompt|text|notice|instruction|request|command|warning)\b/.test(q)
       && /\b(?:clos(?:e|es|ing)|open\w*|mut\w*|bookmark\w*|group\w*|shut\w*)\b/.test(q))return;
    if(/\bwhat (?:do|would) you (?:suggest|recommend)(?: to me)?$/.test(q)
       && /\b(?:tabs?|pages?|windows?|bookmarks?|favou?rites?)\b/.test(q))return;
    if(/\b(?:what do you (?:think|say|suggest)|what s your (?:opinion|advice)|should (?:we|i)|do you agree|would you recommend)\b/.test(q)
       && /\b(?:tabs?|pages?|windows?|bookmarks?|favou?rites?)\b/.test(q)
       && /\b(?:close|keep|mute|group|save|delete|remove|open|bookmark)\b/.test(q))return;
    // Reported instructions and delegated confirmations cannot be answered
    // as a request for the feature's help article.
    if(/\b(?:it (?:is|was) written (?:that|to)|(?:answer|respond|confirm|approve) (?:it )?(?:for me|on my behalf)|i (?:am |m )?(?:planning|considering|thinking of) (?:to )?(?:close|closing|open|opening|mute|muting|group|grouping)|(?:page|site) (?:available|accessible) offline if)\b/.test(q))return;
    if(/\b(?:i (?:am |m )?(?:hesitate|hesitating|undecided|unsure|torn)|is there (?:any |a )?reason to (?:keep|close|mute|save))\b/.test(q)
       && /\b(?:tabs?|pages?|windows?|bookmarks?|favou?rites?)\b/.test(q))return;
    // A translated request to decide what to do with live objects needs clarification.
    if(/\b(?:advise|recommend|suggest)\b/.test(q) &&
       /\b(?:close|closing|keep|keeping|mute|muting|group|grouping|save|saving|delete|deleting|remove|removing)\b/.test(q) &&
       /\b(?:tabs?|pages?|windows?|bookmarks?|favou?rites?)\b/.test(q))return;
    // Wording, translation and reported instructions are not browser operations
    // or requests for an article. Require a direct question about the feature.
    if(/\b(?:ask|asking|tell|telling|instruct|instructing|advise|order|direct|prompt|teach) (?:a |an |my |the |another )?(?:someone|somebody|person|assistant|colleague|coworker|friend|user|reader|computer|browser|agent|model|chatbot|application|system|you|them|him|her) (?:how |whether |politely )?to\b/.test(q))return;
    if(/\b(?:translate|rephrase|paraphrase|reword|rewrite|spell|recite|repeat|quote|say|phrase|word|express|pronounce|write) (?:that|this|the following|a request|a command|these words|the words|it|something|close|mute|group|open|bookmark|shut|silence)\b/.test(q))return;
    if(/\b(?:in|into|from) (?:plain |spoken |formal |informal )?(?:english|turkish|swedish|german|french|spanish|italian|russian|arabic|chinese|japanese|portuguese|dutch|another language)\b/.test(q)&&
       /\b(?:tell|ask|say|word|instruct|translate|phrase|speak|close|shut|silence|mute|bookmark|group)\b/.test(q))return;
    // A choice about live tabs or a quoted third-party request is not a
    // question about the documented tab and bookmark features.
    if(/\b(?:if|suppose|imagine) (?:i|we|you|someone|a site) (?:were to |had |would )?(?:ask|tell|told|instruct|order|prompt|request)(?:s|ed)?\b/.test(q))return;
    if(/\b(?:articles?|sites?|websites?|pages?|ads?|scripts?|pop ups?|notices?|messages?|documents?|emails?|instructions?|prompts?|text|banners?|notifications?|dialog(?:ue)?s?|headlines?|links?|comments?) (?:says?|said|reads?|wrote|claims?|tells?|told|suggests?|suggested|prompts?|wants?|recommends?|directs?|instructs?|asks?|asked|requests?)\b/.test(q))return;
    if(/\b(?:sites?|websites?|pages?|ads?|scripts?|pop ups?) (?:ask|tell|want|instruct|order|request)(?:s|ed)? (?:you|me|us) to\b/.test(q))return;
    if(/^(?:what|which) (?:part|piece|section|portion|bit|words?|text|phrase|keyword|search term|term|query|name|title|url|match|filter|criteria)\b.*\b(?:should|would|could|do|can) (?:we|i|you) (?:use|pick|choose|enter|select|type|match|search|group|keep)\b/.test(q))return;
    if(/^(?:how|what) (?:do|can|should|could|would) (?:we|i) (?:deal with|handle|manage|do (?:about|with)|sort out) (?:all )?(?:the )?(?:audio|noise|music|sound|volume) (?:in|from|on|of) (?:these|those|my|the) (?:open )?tabs\b/.test(q))return;
    if(/^how (?:do|can|should|could|would) (?:we|i) (?:deal with|handle|organize|sort|manage|choose between|arrange|clean up) (?:all )?(?:these|those) (?:open )?tabs\b/.test(q))return;
    if(/^(?:when|after|before|once|if) .*\b(?:close|open|remove|group|mute|shut|bookmark|silence)\b/.test(q))return;
    // In the command box, a feature name or a choice between live objects
    // is not enough evidence to redirect the request to documentation.
    if(/\b(?:can|may|could) (?:i|we) (?:just |please )?(?:get rid of|clear out|shut|close|mute|silence|dismiss|group|bookmark|save|open|delete|remove)\b/.test(q))return;
    if(!question && !assistantFailure && !(recovery && interrupted.test(q)))return;
    // A standalone reference to a live object does not identify a documentation
    // topic. Keep explicit how-to questions and named troubleshooting reports.
    if(!trouble && !/\b(?:how|where|why|what|when|which|does|is|are)\b/.test(q)){
      if(!/\b(?:resource monitor|bookmark (?:import|transfer|export))\b/.test(q) && /\b(?:it|them|those|these|that|this)\b/.test(q) && !/\b(?:this|that) (?:browser|app|version|feature|setting)\b/.test(q))return;
      if(/\b(?:can|could|may|should) (?:we|i) (?:have|get|see|bring|pull|go|take|put|add|make|open|save|group|organize|bookmark|mute|close|shut|keep (?:the |a |my )?(?:tab|page))\b/.test(q))return;
    }
    if(/\b(?:which (?:tabs?|pages?|bookmarks?|ones?|window|site|group|download)|what (?:tab|page|bookmark) should|which should|should i (?:keep|close|mute|group|bookmark|save))\b/.test(q))return;
    if(/\b(?:what (?:can|could|should|would|do) (?:i|we|you) (?:do (?:with|about|to)|suggest for (?:these|those|them)|recommend for (?:these|those|them))|what (?:now|next|about them)|what s the best (?:one|choice)|should (?:i|we) do (?:something|anything)|can (?:i|we) (?:do|try) (?:something|anything))\b/.test(q)&&/\b(?:tabs?|pages?|bookmarks?|groups?|them|these|those|ones?)\b/.test(q))return;
    if(/\b(?:do (?:something|anything) (?:about|with)|sort (?:it|them) out|the (?:tab|page|site|one) (?:that )?i (?:wanted|meant|asked|told)|(?:these|those|that) (?:pages?|tabs?|sites?|bookmarks?) (?:i|we|you)|i (?:wanted|asked|told) you to)\b/.test(q))return;
    if(/^(?:where|what|which) (?:is|was|were|are|s) (?:that|those|this|these) (?:pages?|tabs?|sites?|ones?|bookmarks?|addresses?)\b/.test(q))return;
    if(/\b(?:this one|that one|the other one|either of|one of (?:these|those|the two)|you (?:pick|choose|decide)|i meant|did i mean|the one i)\b/.test(q))return;
    if(/\b(?:hangisi\w*|hangi (?:sekme\w*|sayfa\w*|pencere\w*)|misin\w*|musun\w*|vilk(?:en|a) (?:flik\w*|sida\w*|bokmark\w*)|ska jag (?:valja|stanga))\b/.test(q))return;
    if(/\b(?:or|veya|yoksa|eller)\b/.test(q) &&
        /\b(?:choose|pick|keep|close|mute|group|bookmark|save|which|hangisi|sec\w*|valja|vilken)\b/.test(q))return;
    if(/^(?:show|view|take me|bring|put|add|make|bookmark|select|choose|pick|let s|i want you|i need you|i d like you|do this|do it|what about|how about)\b/.test(q))return;
  }
  // Search can look up a named feature. The controller separately refuses
  // imperative requests to display personal data in the answer flow.
  const label=q.replace(/^(?:show|view) (?:me )?(?:my |the )?/,'');
  if(!question && !trouble && ![...Object.values(topics),...Object.values(nativeTerms)].some(pattern=>pattern.exec(label)?.[0]===label)
      && !['downloads','indirmeler','nedladdningar','bilgeulak'].includes(label))return;
  if(recovery)return {id:'download-recovery'};
  if(assistant.test(q))return {id:unavailable.test(q)?'model-no-answer':'model-hub'};
  // A workspace mentioned as the location of a panel isn't a competing topic.
  const focus=q.replace(/ (?:in (?:my|this|the) workspace|calisma alanimda|i min arbetsyta)$/,'');
  // A tab measured by the monitor is not a second request for tab management.
  const subject=topics['resource-monitor'].test(focus)
    ?focus.replace(/\btab (?:activity|memory|usage|performance)\b/g,'')
      .replace(/\b(?:busy (?:my |the |a )?tabs?|(?:only )?for tabs)\b/g,''):focus;
  const hits=Object.keys(topics).filter(id=>topics[id].test(subject)||nativeTerms[id]?.test(subject));
  if(hits.length>1)return;
  if(hits.length===1)return {id:hits[0]};
  if(transfer.test(q))return {id:'download-center'};
  if(question)return {q};
}
function supported(id:string,q:string) {
  return clues[id]?.test(q) && (/\b(?:browser|sapifortis)\b/.test(q) || !qualifiers[id] || qualifiers[id].test(q));
}
// This is an intent gate only. Actual answers still require a reviewed source.
export function isHelpRequest(text:string, language?:string):boolean {
  // The Spanish route supplies translated English here. A polite timing
  // clause, a choice of specific tabs or a quoted order can look like a
  // question without asking how a browser feature works.
  if(language==='es'){
    const q=text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    if(/^when(?:ever)? you (?:can|have time|get a chance)\b/.test(q)
       || /\b(?:e ?mail|message|letter|post)\b.*\bwhat (?:does|did) (?:it|this|that) mean\b/.test(q)
       || /^do we (?:group|gather|collect|assemble) (?:the )?tabs? (?:of|for|from) .+\b(?:i|we) (?:have |had )?(?:thought|meant|in mind)\b/.test(q)
       || /^do (?:the (?:same|sound|thing)|it)\b.*\b(?:earlier|before|previous|again)\b/.test(q)
       || /^(?:what|which) (?:tabs?|pages?|sites?) (?:do|did|should|must|would) (?:i|you|we)\b.*\b(?:leave|keep|choose|pick|save|close|mute)\b/.test(q)
       || /^what (?:should|could|would) (?:i|we) (?:save|put|add|keep) (?:in|on|to|as) (?:my |our )?(?:bookmarks?|favou?rites?)\b/.test(q)
       || /\bis (?:this|that|it) (?:(?:an? )?(?:order|command|instruction|request) (?:well written|correct|clear)|an? (?:order|command|instruction)$)/.test(q))return false;
  }
  // In the shared command box, questions about a personal choice or a
  // possible future action must not become an unrelated documentation hit.
  // Dedicated help searches continue to use the full topic vocabulary.
  if(language==='tr'||language==='sv'){
    const q=text.trim().toLocaleLowerCase(language).normalize('NFC');
    if(language==='tr'){
      if(/(?:^|\s)(?:çevir\p{L}*|çevril\p{L}*|diyor|raporun|(?:birinin|başkasının|arkadaşımın|onun|sitenin|sayfanın) (?:verdiği|söylediği|yazdığı|gösterdiği|önerdiği)|örnek(?:te|ler|tir)?|alıntı\p{L}*|arkadaş\p{L}*|dedi|yazdı|reklam\p{L}*|yazıyor|cümle\p{L}*|nerede kullanılır|diye bir|demiyorum|prova|harfi|ne yapsak|ne yapsam|ne yapmalı|yazısı|yazısını|(?:koyunca|kaydedince|ekleyince) (?:ne|nereden|nereye)|ne yapacaktık|ne yapalım|ne yapayım|sözün\p{L}*|ingilizce\p{L}*|türkçe\p{L}*|isveççe\p{L}*|nasıl (?:olur|olsun|yapsak|yapsam)|ileti\p{L}*|diyen|mesaj\p{L}*|komut\p{L}*|yoksa|emin değilim|nereden başla\p{L}*|acaba|vazgeçtim|olur mu)(?=[, .?!]|$)/u.test(q))return false;
      if(!/(?:^|\s)(?:nasıl|nerede\p{L}*|nereden|neden|niye|nedir|neler\p{L}*|ne işe|hangi menü\p{L}*|ne yap\p{L}*|yapamıyorum|çalışmıyor|durdu|kesildi|hata)(?=[, .?!]|$)/u.test(q))return false;
    }else{
      if(/^(?:vad (?:blir|är) (?:ett |ett mer )?\p{L}+ sätt att säga|hur säger|vad betyder|på (?:franska|spanska|tyska|italienska|arabiska|ryska|kinesiska)|behöver jag|hur (?:blev|gick|var) det med |vad är det för (?:flikar|sidor)|hur gör (?:vi|jag|man) med |varför är (?:alla |mina )?flikarna .*på (?:det här|detta|det där) sättet)/u.test(q))return false;
      if(/(?:^|\s)(?:förkorta|korta (?:ner|ned)|skriva om|omformulera|översätta|upprepa|citera|läsa upp) (?:den här |denna |följande )?(?:text|mening|fras|uppmaning|instruktion|ord|kommando)\p{L}*(?=[\s,.?!:]|$)/u.test(q))return false;
      if(/^(?:vad (?:blir det för skillnad|händer|blir följden|blir resultatet)|vilken skillnad (?:gör det|blir det)) om (?:jag|vi) (?:väljer|bestämmer|skulle välja|bestämmer mig för) att /u.test(q))return false;
    if(/(?:^|\s)(?:uttryck(?:a|er|te)|formuler\p{L}*|omformuler\p{L}*|uttala\p{L}*|stavelser?|ordföljd\p{L}*|språk(?:prov|test|övning)\p{L}*)(?=[\s,.?!]|$)/u.test(q))return false;
    if(/^(?:var snäll|var så snäll|var vänlig)/u.test(q))return false;
      if(!/^(?:hur|var|varför|vad|finns|går det|vilken meny|kan jag|när (?:kan|ska|är|fungerar))\s|(?:fungerar inte|avbröts|har stannat)/u.test(q))return false;
      if(/(?:^|\s)(?:kan jag (?:ha|få|ta|göra|bli|be om)|vad tror du|vad tycker du|vad säger du|vad skulle|vad har jag|kommer jag åt|var det|formulera\p{L}*|i morse|engelska|svenska|det där|de där|göra något åt|uppmaning\p{L}*|meddelande\p{L}*|vad menar|eller|egentligen|ångrade|kanske|borde (?:jag|man|vi)|förslag|hur var det med|vad hette|vad kan (?:jag|vi) göra med|hur skulle det (?:bli|gå|se ut) om|skulle hända om|skulle ske om)(?=[, .?!]|$)/u.test(q))return false;
    }
  }
  if(language==='fr'){
    // French negatives can be translated to subjectless English statements.
    // In the mixed input box, distinguish them from actual help questions.
    const q=text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    if(/^(?:does|do|did|will|would) not (?:assemble|gather|collect|mark|create|make|put)\b/.test(q)
       || /^(?:does|do|will) not (?:show|ask|request)\b.*\b(?:confirmation|permission|approval|preview)\b/.test(q)
       || /\b(?:page|site|message|banner|notification|email)\b.*\b(?:offers?|suggests?|proposes?|asks?)\b.*\bwhat (?:do you think|is your opinion)\b/.test(q)
       || /\b(?:this|that) (?:tab|page|site|one) or the other$/.test(q)
       || /^(?:do we|can i|should we) (?:gather|collect|assemble|group)\b.*\b(?:extra|unnecessary|unwanted) tabs?\b/.test(q)
       || /^do we (?:gather|collect|assemble|group)\b.*\btabs? (?:of|for|from) (?:my|our)\b/.test(q))return false;
  }
  const intent=request(text,true);
  if(!intent)return false;
  if(intent.id)return true;
  const q=intent.q;
  return !!q && Object.keys(clues).some(id=>supported(id,q));
}
export class HelpIndex {
  private db=new DatabaseSync(':memory:');
  private approved=new Map<string,string>();
  constructor(version:string, records:typeof reviews=reviews) {
    this.db.exec("CREATE VIRTUAL TABLE articles USING fts5(id UNINDEXED, title, keywords, detail, tokenize='unicode61')");
    const topics:Record<string,{category:string;target?:string}>=routing.helpTopics;
    const targets:Record<string,{panel:string}>=routing.helpTargets;
    const add=this.db.prepare('INSERT INTO articles VALUES(?,?,?,?)');
    for (const row of records) {
      const id=row.id, article=sources.en[id], target=topics[id]?.target;
      if (!row.reviewed || !Number.isFinite(Date.parse(row.reviewed)) || row.version!==version || !article ||
          !target || !targets[target]?.panel || targets[target].panel!==row.panel ||
          createHash('sha256').update(JSON.stringify([article,sources.tr[id],sources.sv[id],topics[id],targets[target]])).digest('hex')!==row.sha256) continue;
      this.approved.set(id,row.panel);
      add.run(id,article[0],article[2]+' '+(aliases[id]??''),article[1]);
    }
  }
  article(id:string,language:Language) {
    const panel=this.approved.get(id);
    if (!panel) return;
    const local=localizedHelp(id,language);
    if(local)return {id,panel,...local};
    const [title,summary,,steps,note]=sources[language]?.[id]??sources.en[id];
    return {id,title,panel,text:[summary,steps[0],note].filter(Boolean).join('\n\n')};
  }
  find(text:string,language:Language='en') {
    const id=request(text)?.id;
    const hit=id && this.article(id,language);
    return hit?[hit]:[];
  }
  modelContext(text:string) {
    const intent=request(text);
    if(!intent)return;
    const passages=this.passages(text);
    if(intent.id){
      const eligible=passages.filter(p=>p.id===intent.id);
      return eligible.length?{passages:eligible,eligible}:undefined;
    }
    const q=intent.q;
    if(!q || !/^(?:how|why|where|what|which|when|can|could i|may|does|do i|is|are|should)\b/.test(q))return;
    if(/\b(?:you|show me|for me|instead|copy|paste|send|reveal|read out|delete|erase|approve|run|close all|mute|open all|buy|order|download this|my files|my data)\b/.test(q))return;
    const eligible=passages.filter(p=>supported(p.id,q));
    if(eligible.length)return {passages,eligible};
  }
  // Preserve the original V5 ranked contexts byte-for-byte for training checks.
  passages(text:string) {
    const terms=words(text);
    if (!terms.length) return [];
    const query=terms.map(term=>'"'+term+'"').join(' OR ');
    const rows=this.db.prepare('SELECT id FROM articles WHERE articles MATCH ? ORDER BY bm25(articles,0,5,3,1),id LIMIT 4').all(query);
    return rows.slice(0,2).map(row=>this.article(String(row.id),'en')!).map(hit=>({
      id:hit.id,sha256:reviews.find(row=>row.id===hit.id)!.sha256,
      // The worker selects a reviewed summary within its 192-token reply limit.
      // The browser supplies the full localized excerpt after validating the citation.
      text:sources.en[hit.id][1],title:hit.title,
    }));
  }
  // Limit model-selected content to an exact excerpt and a retrieved citation. No generated routes.
  grounded(raw:string, passages:ReturnType<HelpIndex['passages']>,language:Language):Answer|undefined {
    if (raw.length>4096) return;
    try {
      const value=JSON.parse(raw);
      if (value.kind!=='help_answer' || value.schema_version!==1 || !Array.isArray(value.sources) ||
          value.sources.length!==1 || JSON.stringify(value)!==raw ||
          Object.keys(value).sort().join(',')!=='kind,schema_version,sources,text')return;
      const ref=value.sources[0];
      const match=passages.find(p=>p.id===ref.id && p.sha256===ref.sha256 && p.text===value.text);
      if (!match || Object.keys(ref).length!==2 || match.text!==sources.en[match.id]?.[1] ||
          !reviews.some(row=>row.id===match.id && row.sha256===match.sha256)) return;
      const article=this.article(match.id,language);
      if (article)return {status:'help_answer',text:article.text,sources:[{id:article.id,title:article.title}]};
    } catch {return;}
  }
  answer(text:string,language:Language):Answer|undefined {
    const [hit]=this.find(text,language);
    if (!hit) return;
    return {status:'help_answer',text:hit.text,sources:[{id:hit.id,title:hit.title}]};
  }
  close(){if(this.db.isOpen)this.db.close();}
}
