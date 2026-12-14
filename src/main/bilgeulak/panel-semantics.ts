// English fallback after the ordinary command grammar. A reference such as
// "open it" is usable only after a single, unambiguous panel antecedent.
type Panel = 'settings' | 'help';
type Intent = Panel | 'bookmark';
function entire(...forms:string[]) {
  return new RegExp('^(?:'+forms.join('|')+')$','u');
}

const browser='(?:(?:this|the|my) )?(?:current )?(?:browser|sapifortis|app)';
const place='(?:place|screen|panel|pane|page|menu|window|area|section|view|dialog|interface|hub)';
const product='(?:browser|app|sapifortis)(?:’s)?';
const owner='(?:(?:the|my|our|its|that|this) )?(?:(?:available|main|current|built-in|in-app|in-browser|local|offline) )?(?:'+product+' )?(?:(?:own|built-in|main|current|integrated) )?';
const location='(?: (?:for me )?(?:here )?(?:in|for|of|on|inside) '+browser+'(?: i’m (?:in|using))?)?';
const objects:Record<Panel,string>={
  settings:owner+'(?:settings|preferences|options|configuration)(?: '+place+')?'+location,
  help:owner+'(?:(?:help|support)(?: (?:cent(?:er|re)|articles?|topics|index|library|guide|pages|'+place+'))?|(?:user|built-in|in-app|in-browser) (?:manual|guide)|documentation|(?:user )?(?:guide|manual|topics|articles|documentation) (?:under|in|inside) (?:the )?help(?: center| section)?)(?: (?:screen|page))?'+location,
};
const direction='(?:straight |directly |right |back |over )?(?:to|into|onto)';
const goTo='(?:(?:take|bring|get|direct|guide|lead|move) me|go|head|jump|navigate|switch(?: the view)?) '+direction;
const inspect='(?:take|have|get) a (?:quick |brief |closer )?look (?:at|inside|through)';
const show='(?:open(?: up)?|pop open|show(?: me)?|bring up|pull up|display|launch|load|get(?: me)?|give me a view of|start me at|put me on|(?:let me )?'+inspect+'|look at|'+goTo+'|get '+direction+')';
const onScreen='on (?:(?:my|this|the) )?(?:screen|display)';
const position='(?:open|opened|up|brought up|pulled up|displayed|into view|'+onScreen+'|in front of me)';
const localWindow='(?:this|the current|my current) (?:browser )?window';
const origin='from (?:here|'+localWindow+'|(?:this|the current) (?:screen|view))';
const currentSurface='(?:'+onScreen+'|on (?:this|my) (?:computer|device|pc)|in '+localWindow+'|'+origin+'|(?:on |in )?here)';
const frontedSurface=new RegExp('^(?:'+currentSurface+'|(?:in|inside|within) '+browser+'), (?:please )?','u');
const trailingSurface=new RegExp(' '+currentSurface+'$','u');
const locator='(?:in|on|under|inside|within|from|via|through) (?:the )?(?:'+product+' )?(?:built-in )?help(?: cent(?:er|re)| library| '+place+')?';
const manual=owner+'(?:user )?(?:guide|manual|documentation)(?: (?:that (?:comes|ships) with|for|of) '+browser+')?';
const manualInHelp=entire('(?:'+show+'|bring|put) '+manual+'(?: '+position+')? '+locator+'(?: '+currentSurface+')?');
const want='(?:i(?:’d| would) like|i want|i need|(?:could|can|may) i (?:have|get))';
const inspection='a (?:quick |brief |closer )?look (?:at|inside|through)';
const configure='(?:configure|customize|adjust|set up)';
const settingsPlace='(?:the )?(?:'+place+' )?where i (?:can )?'+configure+' '+browser;
// Keep purpose clauses tied to a panel. They describe the user's own next
// step; they never authorize a second operation or select a subsection.
const purposeLead=',? (?:so (?:that )?i can|for me to) ';
const glance='(?:(?:have|take) a (?:quick |brief )?look(?: around)?|look around|look things over)';
const viewPurpose='(?:look at|look over|look through|view|review|inspect|explore|browse|'+inspect+')(?: it| them| myself)?';
const helpMaterial='(?:instructions|steps|(?:user )?(?:guide|manual)|documentation|help topics|article|directions|tutorial)';
const reading='(?:read(?: through| over)?|browse(?: through)?|go through|look through|look over|review|consult)';
const readMaterial='(?:'+reading+'|check|follow|look up|find|locate|look for)';
const documentation=readMaterial+' (?:the |a |an |some )?(?:browser )?'+helpMaterial+'(?: for '+browser+')?';
const adjustPreferences='(?:configure|manage|edit|review|adjust|change|check|inspect|look over|customize) '+objects.settings;
const choice='(?:setting|preference|option)';
const options='(?:(?:a|an) '+choice+'|(?:some|a few|my|the) '+choice+'s)';
const inspectChoice='(?:check|inspect|review|find|look at|look over) '+options;
const seekAnswer='(?:find|look up|look for|locate) (?:an answer|something|a topic|a solution)';
const panelPurpose:Record<Panel,RegExp>={
  settings:entire(glance,viewPurpose,inspectChoice,'check (?:them|it)','make (?:a change|some changes|changes|adjustments)(?: myself)?',adjustPreferences+'(?: myself)?'),
  help:entire(glance,viewPurpose,'(?:follow|read) along',documentation+'(?: myself)?',reading+'(?: it| the material)?',
    seekAnswer),
};
// An infinitive with no subject can describe inspection only. Never trim
// an instruction to modify a setting or visit a different destination.
const inspectionGoal:Record<Panel,RegExp>={
  settings:new RegExp(' to (?:'+inspectChoice+'|'+glance+')$','u'),
  help:new RegExp(' to (?:'+documentation+'|'+seekAnswer+'|'+glance+')$','u'),
};
const purposeSplit=new RegExp(purposeLead,'u');
// "And" alone can introduce a second command. Require a first-person
// subject or reflexive and a complete, panel-specific reading goal.
const ownActivity:Record<Panel,RegExp>={
  help:entire(documentation,reading+' (?:it|the material)',glance),
  settings:entire('(?:inspect|review|check|look over) (?:them|it|'+objects.settings+')',glance),
};
function personalActivity(intent:Panel,clause:string){
  const subject=/^(?:i’ll|i will|i can|let me) /u;
  const reflexive=/ (?:myself|on my own)$/u;
  return (subject.test(clause)||reflexive.test(clause)) &&
    ownActivity[intent].test(clause.replace(subject,'').replace(reflexive,''));
}
const locatePanel='(?:show|tell) me where (?:to|i (?:can|could)) ';
const seekPanel:Record<Panel,string>={
  help:'(?:get|find|access|look for) (?:browser |built-in |in-app )?(?:help|support|documentation)',
  settings:'(?:find|access|manage|adjust|change) (?:my |the )?(?:browser )?(?:settings|preferences|options)',
};
// A relative clause can identify an existing panel. Only the person asking
// may be the subject of an adjustment; no option value or subpage is inferred.
const inProductHelp=readMaterial+' '+objects.help;
const description:Record<Panel,string>={settings:adjustPreferences,help:'(?:'+documentation+'|'+inProductHelp+')'};
// Without a named destination, require an actual navigation verb and a
// browser-specific object. "Where can I find instructions?" is a Help query.
const panelDestination='(?:(?:the|that) (?:main )?'+place+' )?where i (?:can|could) ';
const byFunction:Record<Panel,RegExp>={
  settings:entire(goTo+' '+panelDestination+adjustPreferences,show+' (?:the|that) '+place+' where i (?:can|could) '+adjustPreferences),
  help:entire(goTo+' '+panelDestination+inProductHelp,show+' (?:the|that) '+place+' where i (?:can|could) '+inProductHelp),
};
const consultation='(?:see|view|look at|go through|look through|look over|browse(?: through)?|consult|review|explore|access|visit|'+inspect+')';
const personalView='(?:i(?:’d| would) (?:like|love) to |i (?:want|need) to |let me )?'+consultation;
const panelRules=(intent:Panel)=>{
  const obj=objects[intent];
  const target='(?:(?:the )?(?:(?:starting|main|home) )?'+place+' (?:with|of|for) (?:adjusting )?)?'+obj;
  const qualifier=intent==='settings'?'(?: as they are| while i decide what to change| so i can (?:make (?:a change|changes)|adjust things)(?: myself)?)?':
    '(?: (?:that (?:comes|ships) with '+browser+'|while i work))?';
  const navigate='(?:(?:can|could|may) i (?:please )?(?:'+consultation+'|open|get to|go to)|let me (?:open|into)|help me (?:get|go) to)';
  const inspectPanel='(?:give me|'+want+') '+inspection+(intent==='help'?'|(?:let me )?read(?: through| over)?':'');
  return entire('(?:'+show+'|'+navigate+'|'+personalView+'|'+inspectPanel+') '+target+qualifier+'(?: for a (?:moment|minute|second|bit)| by opening (?:it|them)| '+currentSurface+')?',
    '(?:'+show+'|'+navigate+') '+target+' where i (?:can|could) '+description[intent],
    'show me where '+obj+' (?:is|are) by opening (?:the '+place+'|it|them)',
    locatePanel+seekPanel[intent]+' by (?:opening|displaying|showing|bringing up) '+target,
    '(?:can|may|could) i (?:get|have) '+target+' '+currentSurface,
    want+' '+target+' (?:to be )?(?:open|visible|displayed|shown|brought up|opened)(?: '+currentSurface+')?',
    '(?:put|bring|get) '+target+' (?:back )?(?:in view|into view|on screen)(?: '+origin+')?',
    '(?:get|put|bring|have|pull|pop|let me (?:get|have)|'+want+') '+target+' '+position+qualifier+'(?: '+currentSurface+'|'+location+')',
    target+', please',
    ...(intent==='settings'?[show+' '+settingsPlace+'(?: by opening '+obj+')?']:[]));
};
const panels={settings:panelRules('settings'),help:panelRules('help')};
function opens(intent:Panel,request:string){
  const clauses=request.replace(frontedSurface,'').split(/,? and /u);
  if(clauses.length>2 || (clauses.length===2 && !personalActivity(intent,clauses[1])))return false;
  const parts=clauses[0].split(purposeSplit);
  if(parts.length>1 && clauses.length>1)return false;
  if(parts.length>2 || (parts.length===2 && !panelPurpose[intent].test(parts[1])))return false;
  const panel=parts.length===1 && clauses.length===1?parts[0].replace(inspectionGoal[intent],''):parts[0];
  // A beneficiary can precede or follow the display location. Require a
  // full destination match even after removing this personal modifier.
  const destination=panel.replace(/,? for me(?= (?:here|in|on|inside|from|open|up|displayed|visible)\b|$)/u,'');
  return (intent==='help' && manualInHelp.test(destination)) ||
    panels[intent].test(destination) || byFunction[intent].test(destination);
}
const pronoun='(?:it|that|them|(?:the|that|this) '+place+')';
const reference=entire(show+' '+pronoun+'(?: to me)?',
  'open '+pronoun+' up','(?:pull|bring|put|get) '+pronoun+' '+position,
  '(?:(?:take|bring|get|guide|lead|direct) me|go|jump|navigate|switch) (?:straight |right |back )?there');
const read='(?:'+consultation+'|read(?: through| over)?|use|check|look in|find|locate|reach|get to|get into|go to|navigate to)';
const personal='(?:let me |i(?:’d| would) (?:like|prefer) to |i (?:want|need) to |i’m trying to |i (?:usually|often) |it’s time to )?';
const seeking='(?:i’m looking for|i am looking for|i’m after|i could use|i need|i want|i’d like|my next stop is|start with)';
const access='(?:can|could|may) i (?:get to|go to|open|see|access|find|reach)';
// The purpose may describe where to look, but cannot select a particular
// option or article. A second, explicit navigation predicate is required.
const reviewPurpose='(?:look (?:something|things) (?:over|up)|(?:review|check|find|read) something) (?:in|under|inside)';
function contextFor(obj:string){
  return entire('(?:'+personal+'|i’m ready to )(?:'+read+'|'+reviewPurpose+') (?:something (?:under|in) )?'+obj+'(?: myself| on my own| in the menu| '+currentSurface+')?',
    personal+'(?:get|have|bring|pull) '+obj+' '+position+'(?: '+currentSurface+')?',
    want+' '+inspection+' '+obj,
    personal+'(?:see|check|look at|explore) what(?:’s| is) (?:in|under|inside) '+obj,
    access+' '+obj+'(?: '+origin+'| in '+localWindow+')?',
    '(?:show|tell) me where '+obj+' (?:is|are)',
    '(?:where(?:’s|’re| is| are)|have you got|do you have|where can i (?:find|access)|how do i get to) '+obj,
    obj+', please',
    'i (?:can’t|cannot) (?:find|locate|spot) '+obj+'(?: in the menu)?',
    seeking+' '+obj+'(?: right now| '+currentSurface+')?',
    obj+' (?:is what i’m looking for|is my next stop|(?:is|are) what i (?:need|want))',
    'the '+place+' i want is the one for '+obj);
}
const settingsContext=contextFor(objects.settings);
const helpContext=contextFor('(?:'+objects.help+'|(?:the |a )?(?:built-in )?(?:browser )?(?:manual|guide)'+location+'|(?:(?:the |a |an )?'+helpMaterial+'|an answer|a topic|a solution) '+locator+')');
// Only statements of purpose or UI state, never an arbitrary first sentence.
const uiLost=entire('i (?:lost my way|got lost|am lost) in (?:the |these )?(?:menus|panels|options)',
  'i(?:’m| am) (?:a bit |a little )?(?:lost|confused|stuck)(?: here)?');
const effort='(?:need|want|intend|hope|plan)';
const intention='(?:i(?:’m| am) (?:looking|trying|planning|hoping)|i '+effort+'|i(?:’d| would) like) to ';
const settingsPurpose=entire(
  intention+'(?:change|adjust|review|check|find|edit|inspect|look at) '+options+'(?: myself| on my own)?',
  '(?:there’s|there is) (?:a|an) '+choice+' i '+effort+' to (?:find|check|review|inspect)',
  'i (?:can’t|cannot) (?:spot|find|locate) the (?:gear|settings) icon',
  'i’m (?:setting up|configuring|customizing) '+browser+'(?: for the first time)?',
  '(?:let me )?(?:have a look at|see|check) how '+browser+' is (?:configured|set up)',
  'i’d rather (?:pick|select|choose) (?:the|my) '+choice+'s (?:myself|on my own)');
const helpPurpose=entire(personal+read+' (?:the )?(?:instructions|guides?|articles?)(?: myself| that ship with '+browser+')?',
  '(?:i have|i’ve got|i have got) (?:a (?:quick |simple )?question|some questions|a few questions)(?: about '+browser+')?',
  intention+'(?:'+seekAnswer+'|'+documentation+')',
  '(?:'+seeking+'|i (?:need|want) to (?:find|get|read|consult)) (?:some |the |a |an )?(?:'+helpMaterial+'|guidance|tips|advice)',
  'i’m (?:new (?:here|to '+browser+')|stuck on (?:a|this) (?:feature|page|setting))',
  'i '+effort+' (?:a reference|guidance)(?: while i learn (?:the controls|the menus|the basics))?');
const afterPanel=entire('i’ll (?:(?:take|handle) it from (?:here|there)|(?:handle|find|review|check) the (?:changes|article|instructions|settings) myself)',
  'i know which (?:article|topic|'+choice+') i '+effort);

const page='(?:page|site|article|tab|address|url|document|website|web ?page)';
const focus='(?:active|current|selected|focused|foreground)';
const visible='(?:on (?:my |the )?screen|in front(?: of me)?|in focus|in view|open in front of me|showing up top)';
const viewing='i(?:’m| am) (?:currently )?(?:using|reading(?: through)?|viewing|on|looking at|browsing(?: through)?|visiting|reviewing)';
const displayed='(?:'+visible+'|up|displayed|visible|selected|open|(?:up|displayed|visible|open|showing) (?:'+onScreen+'|in front of me|here))';
const held='i(?: have|’ve|’ve got| have got) (?:currently )?'+displayed;
const relative='(?:(?:that’s |that is |which is )?(?:currently )?'+displayed+'|(?:(?:that|which) )?(?:'+held+'|'+viewing+'))(?: (?:right now|now|at the moment))?';
const activeTab='(?:this|(?:the|my) '+focus+') (?:browser )?tab';
const tabState='(?:open|loaded|shown|displayed|visible|showing)';
const inTab='(?:currently )?(?:'+tabState+' )?in '+activeTab;
// A page can belong to the active tab. A link within that page may have
// a different destination, so never accept it through the same relation.
const contentType='(?:page|site|article|document|website|web ?page)';
const activeContent='(?:(?:the|this) '+contentType+' (?:(?:(?:that’s|that is|which is) )?'+inTab+'|from '+activeTab+')|'+activeTab+'’s (?:current )?(?:'+contentType+'|url|address))';
const visibleContent='what(?:’s| is) (?:currently '+displayed+'|'+inTab+'|'+visible+'|(?:up|'+tabState+') (?:here|'+onScreen+')|(?:currently )?(?:showing|displayed|visible) on (?:this|the current) (?:web ?page|page))';
const directPage='(?:this (?:exact |very )?'+page+'|(?:the|my) '+focus+' '+page+'|(?:the|my) (?:currently )?open (?:'+contentType+'|tab))(?: (?:right )?here)?';
const current='(?:'+directPage+'|the current link|(?:the|this) (?:'+page+'|one) '+relative+'|the '+page+' (?:visible|showing|displayed) (?:here|right now)|what '+held+'|'+visibleContent+'|what '+viewing+'|'+activeContent+')';
const mark='(?:browser )?(?:bookmark|favou?rite)';
const savedItems='(?:browser(?:’s)? )?(?:bookmarks|favou?rites)';
const list='(?:(?:(?:my|our|the) )?'+savedItems+'(?: list| collection)?|(?:the |my |our )?(?:list|collection) of (?:my |our )?'+savedItems+')';
const resultState='(?:(?:saved|stored|marked) as a '+mark+'|(?:saved|stored|added|put) (?:in|into|to) '+list+'|bookmarked|starred|favou?rited)';
function bookmarkRules(subject:string){
  return entire('(?:bookmark|star|favou?rite) (?:just )?'+subject,
    '(?:add|put|pop|stick|store|place|keep|save|file|include) (?:the link to )?'+subject+' (?:in|to|into|among|on) '+list,
    '(?:save|remember|mark|keep|store|record|add) '+subject+' as a '+mark,
    '(?:get|have|'+want+') '+subject+' '+resultState,
    '(?:turn|make|convert) '+subject+' into a '+mark,
    'make '+subject+' (?:a '+mark+'|one of '+list+')',
    '(?:(?:add|make|create|keep|save)(?: me)?|have|give me|'+want+'(?: to have)?) a (?:new )?'+mark+' (?:here )?(?:for|to|of) '+subject,
    '(?:make|create|add|save) (?:an|a new) (?:entry|item) (?:for '+subject+' (?:in|to|into) '+list+'|(?:in|to|into) '+list+' for '+subject+')',
    '(?:one|a) '+mark+', please, for '+subject,
    'give '+subject+' a '+mark,subject+' (?:belongs in '+list+'|is the one to bookmark)');
}
const bookmark=bookmarkRules(current);
const confirmedSave=entire('(?:can|could|may) i (?:bookmark|star) '+current,
  '(?:can|could|may) i (?:save|mark|keep|store|add) '+current+' (?:as a '+mark+'|(?:in|to|into) '+list+')');
// Bare "this" is restricted to an explicit bookmark destination. A link
// on the page is not the page itself, so require an active-page complement.
const destinationRequest=entire(
  '(?:have|'+want+' to have) '+current+' (?:in|among) '+list,
  '(?:'+want+' (?:to have )?|have )'+current+' (?:bookmarked|starred|favou?rited)',
  '(?:mark|save|add|make) '+current+' (?:as )?one of '+list,
  'bookmark this(?: one)?(?: for me)?',
  '(?:add|put|save|store|keep) this one (?:in|to|into|among) '+list,
  '(?:put|store|save|add|place|keep) this (?:in|into|to|among) '+list,
  want+' (?:this(?: one)?|'+current+') (?:(?:saved|stored|added) )?(?:(?:in|into|to) '+list+'|as a '+mark+')',
  '(?:save|store|keep|add) this (?:link|address|url) as a '+mark+' for '+current);
// "For later" describes the reason for keeping the page. A bare time,
// recurrence or conditional clause would instead schedule an action.
const referent='(?:it|this (?:page|site|article|website|document))';
// "For next time" states a reason to keep this page. "Next time" alone
// would change when the operation runs, so the preposition is mandatory.
const returnVerb='(?:get back|come back|return)';
const reuse='(?:'+returnVerb+'(?: here)?|(?:need|use|read|visit|check|want to (?:read|visit|check|use)) '+referent+')';
const nextUse='(?:(?:the )?next time|(?:(?:the )?next time|when) i '+reuse+'(?: again| later| tomorrow)?)';
const futureUse='(?:later|'+nextUse+'|(?:my|our|the) next (?:visit|session|read)|future (?:use|reference|reading|visits)|(?:easy|quick|future) access|another time|(?:tomorrow|this) (?:morning|afternoon|evening)|tomorrow)';
const revisitPage='(?:'+returnVerb+' to|find|(?:finish|continue|resume) reading|read|revisit|look at|refer to|use|access) '+referent;
const revisitHere=returnVerb+' here';
// Without a destination, require an explicit time for the user's return.
const revisitLater=returnVerb+' (?:again|later|next time|tomorrow|another time)';
const revisitWhen='(?: again)?(?: later| next time| tomorrow| easily| more easily)?';
const readingPlan=new RegExp('(?:,|[.!]) i(?:’ll| will) (?:finish(?: reading)?|continue reading|resume reading|read|revisit|refer back to) '+referent+' (?:again|later|tomorrow|next time)$','u');
const purpose='(?:(?:easily |quickly )?(?:'+revisitPage+'|'+revisitHere+')'+revisitWhen+
  '|'+revisitLater+'|(?:pick up|continue|carry on|resume reading|finish reading) (?:later|next time))';
const bookmarkPurpose=new RegExp('(?:,? so (?:that )?i (?:can '+purpose+'|(?:don’t|do not) (?:lose|forget) '+referent+
  ')| before i (?:forget|lose track of|leave) '+referent+'| for '+futureUse+')$','u');
const bookmarkHere=entire('(?:add|put|create|make|save|'+want+') a '+mark+' here');
const bookmarkReference=bookmarkRules('(?:it|the page|the site|the tab|the article|the page that’s open)');
// A content label is not a bookmark target. It can occur only in a bounded
// statement about the page in view, never in the operation or destination.
const content='(?:page|site|article|website|search result|document|entry|listing|post|blog|one|version|manual|guide|tutorial|reference|report|recipe|diagram|chart|map|table|illustration|publication|paper|lesson)';
const destination='(?:the (?:right|correct|exact) '+content+'|the '+content+' i (?:wanted|needed|was looking for|was trying to find))';
const later='(?:again|later|tomorrow|next (?:week|month)|soon)';
const futureLink=entire('i (?:need|want) this link '+later);
const revisit='(?:revisit|return to|find|look up|search for|read|see)';
const pageContext=entire(
  '(?:i '+effort+'|i(?:’d| would) like) to (?:revisit|return to|get back to|come back to) '+current+'(?: '+later+')?',
  'i (?:need|want) this (?:address|page|site|article|document) '+later,
  '(?:i (?:want|need|intend|plan) to )?(?:return|come back|get back) to this(?: later| again)?',
  current+' is worth (?:saving|revisiting|remembering|keeping)',
  'i(?:’ll| will) (?:need|use|read|visit) '+current+' '+later,
  'before i (?:lose track of|leave|forget) this '+page);
const viewedContent=entire(
  'this '+content+' (?:looks|seems|is) (?:really |very |quite )?(?:good|useful|interesting|helpful|promising|important|worth keeping)',
  'this '+content+' is (?:open|loaded|visible) in the '+focus+' tab',
  'this is (?:where i '+effort+' to (?:come back to|return|be)|'+destination+')',
  'i’m (?:right where i '+effort+' to be|on '+destination+'(?: now)?)',
  '(?:i(?: finally)? found|i’ve (?:landed on|found|reached)) '+destination,
  'there’s (?:a|an) '+content+' on this page i’ll '+effort+' '+later,
  'i(?:’m going to|’ll) '+effort+' (?:another look at|to '+revisit+') this '+content,
  'i’d (?:like to|hate to have to) '+revisit+' this '+content+' '+later);
const selection=entire('(?:of|out of) all (?:my|these|the open) tabs');

export function panelIntent(frame:string):Intent|undefined {
  if(!frame || frame.length>240 || /[^a-z ,.!?’-]/u.test(frame))return;
  // A personal plan can follow one complete bookmark request. It cannot
  // supply a missing target or qualify an unrelated panel command.
  if(readingPlan.test(frame))return bookmark.test(frame.replace(readingPlan,''))?'bookmark':undefined;
  // A fronted location belongs only to the panel it introduces. Keep its
  // comma out of the context split and never discard it from a bookmark.
  const parts=frontedSurface.test(frame)?[frame]:frame.split(/[.!?] |,? so (?!(?:that )?i )|, (?=(?:(?:could|can|would) you |(?:please )?(?:bookmark|star|save|add|put|open|show|display|bring|pull|take|get) ))/u);
  if(parts.length>2 || parts.some(part=>!part))return;
  let [context,request]=parts;
  const postscript=!!request && afterPanel.test(request);
  if(!request || postscript){
    request=context;
    context='';
  }
  if(confirmedSave.test(context) && /^(?:please do|please do it|go ahead)$/u.test(request))return 'bookmark';
  if(/^(?:show|tell) me where (?:i can |to )(?:change|adjust|manage|edit) (?:(?:my|the) )?(?:(?:browser|sapifortis) )?(?:settings|preferences|options)$/u.test(context)&&reference.test(request))return 'settings';
  request=request.replace(/^(?:(?:can|could|would|will) you (?:please )?|please |could the browser )/u,'')
    .replace(/(?: (?:(?<!bookmark |open |back |return |on |in |from )here|on this (?:device|computer)|now))?(?:,? (?:for me|please|thanks))?$/u,'')
    .replace(/\b(?:the )?(?:user )?(?:guide|manual|documentation) for (?:the |my |this )?(?:browser|app|sapifortis) in help$/u,'the help guide')
    .replace(/,? for me (?=so (?:that )?i can )/u,' ')
    .replace(/\bhelp (?:that’s|that is|which is) (?:built into|included in|provided by) (?:this|the|my) (?:browser|app)$/u,'help center')
    .replace(/^(?:let’s see|see) /u,'show ')
    .replace(/, (?:would|could|can|will) you$/u,'').replace(/^mind bookmarking /u,'bookmark ');
  if(!context || uiLost.test(context)){
    request=request.replace(/ and i’ll take it from (?:here|there)$/u,'');
    if(opens('settings',request))return 'settings';
    if(opens('help',request))return 'help';
    if(postscript)return;
  }
  if(context){
    // "This link" cannot identify the active page without an explicit target.
    if(futureLink.test(context)&&bookmark.test(request))return 'bookmark';
    const refers=reference.test(request)||reference.test(request.replace(trailingSurface,''));
    if(settingsContext.test(context) && (refers||panels.settings.test(request)))return 'settings';
    if(helpContext.test(context) && (refers||panels.help.test(request)))return 'help';
    if(settingsPurpose.test(context) && panels.settings.test(request))return 'settings';
    if(helpPurpose.test(context) && panels.help.test(request))return 'help';
    if(selection.test(context) && bookmark.test(request))return 'bookmark';
    if(!pageContext.test(context) && !viewedContent.test(context))return;
    if(bookmarkReference.test(request.replace(bookmarkPurpose,'')))return 'bookmark';
  }
  const operation=request.replace(bookmarkPurpose,'')
    .replace(/, i (?:want|need|plan) to (?:come back to|return to|revisit|read) (?:it|this page)(?: later| again)?$/u,'');
  if(bookmark.test(operation)||bookmarkHere.test(operation)||destinationRequest.test(operation))return 'bookmark';
}
