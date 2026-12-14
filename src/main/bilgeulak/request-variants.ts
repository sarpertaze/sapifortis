// Compose ordinary spoken English variants before retrying the full grammar.
// No edit can delete a condition, a quantity, a negation or a second action.
// A single quoted title is opaque and the model must still agree on scope.
export function requestVariant(frame:string):string|undefined {
  if(frame.length>240||/[^a-z \0,.’?!-]/u.test(frame)||
    /\b(?:avoid|without|unless|if|after|before|later today|instead|ignore|imagine|pretend|cancel|maybe|perhaps|not|never|don’t|isn’t|aren’t|can’t|won’t|wouldn’t|shouldn’t|another|different|elsewhere|pinned|private|incognito|profiles?|selected tabs|some tabs)\b/u.test(frame))return;
  let words=frame
    .replace(/^(?:could|can|would|will) (?:you|we) (?:please |possibly |kindly |just )?/u,'')
    .replace(/^(?:i (?:really |just )?(?:need|want)|i(?:’d| would) (?:really |just )?(?:like|love)) (?:for )?you to /u,'')
    .replace(/^(?:let’s|please|kindly|just|go ahead and|i’d like to go ahead and) /u,'')
    .replace(/,? (?:please|for me|for us|thanks|thank you|if possible)$/u,'')
    .replace(/\b(?:right here in (?:the |my |this )?browser|in (?:my current|the current|this) (?:browser )?window|in here|here in sapifortis)(?=$|, |\. | and | but )/gu,'here')
    .replace(/\b(?:at present|currently|right now) (?=(?:active|open|selected|displayed|visible|shown)\b)/gu,'')
    .replace(/\b(?:the |my )?(?:browser|sapifortis|app)(?:’s|’)? (?=(?:built-in |main |local )?(?:settings|preferences|options|help|user guide|documentation|bookmarks|favou?rites)\b)/gu,'the ')
    .replace(/\b(?:selected|focused|foreground|current) (?=tab\b)/gu,'active ')
    .replace(/\b(?:the|my) (?:tab|one) (?:that |which )?(?:i(?:’m| am) (?:currently )?(?:on|working (?:in|on)|viewing|reading|looking at|using)|i(?:’ve| have) (?:got )?selected)(?=$|[,. ]|’)/gu,'the active tab')
    .replace(/\b(?:this|the active) (?:tab|page|one)(?:’s| is) (?=(?:left|kept|the only|still|open))/gu,'this tab is ')
    .replace(/\b(?:all|each|every one|any) of (?:the|my|these) (?:currently )?(?:open )?(other |background )?tabs\b/gu,'all $1tabs')
    .replace(/\b(?:(?:the|my|these) )?(?:other open|open other|other background|inactive|unselected|non-active) tabs\b/gu,'other tabs')
    .replace(/\b(?:all )?(?:my |the )?(?:tabs|pages) (?:(?:that |which )?are )?(?:sitting |running |open )?in the background(?: of this window)?\b/gu,'background tabs')
    .replace(/\b(?:the|my|these) (?:other|remaining) (?:tab pages|open pages|pages)\b/gu,'the other tabs')
    .replace(/\b(?:with the (?:one |sole )?exception of|with only the exception of|leaving out|excepting|aside from|besides|apart from|except for) (?=(?:the |my |this |youtube|those |all youtube))/gu,'except ')
    .replace(/\b(?:every|each|any) (?:open )?non-youtube(?:\.com)? (?:tab|page)(?: (?:that )?i(?:’ve| have) (?:got )?(?:currently )?open)?(?= here$|$|[,. ])/gu,'all non-youtube tabs')
    .replace(/\b(?:those|the ones|the tabs|the pages) (?:that |which )?(?:are )?(?:currently )?open (?:on|from|at) youtube(?:\.com)?(?=$|[,. ])/gu,'youtube tabs')
    .replace(/\b(?:all |any )?(?:the |my |these )?(?:open )?(?:tabs|pages) (?:from|on|at|for) (?:(?:any|each|every) (?:site|website|domain)|(?:any |all )?(?:sites|websites|domains)) (?:other than|except|besides|apart from) youtube(?:\.com)?(?=[,. ]|$)/gu,'all tabs except youtube')
    .replace(/\b(?:all |any )?(?:the |my |these )?(?:open )?(?:tabs|pages) (?:on|from|at) (?:non-youtube|non-youtube\.com) (?:sites|domains|websites)\b/gu,'all non-youtube tabs')
    .replace(/\b(?:every|each|any) (?:single )?(?:open )?tab (?:from|on|at) (?:any |all )?(?:sites|websites|domains) (?:other than|except|besides) youtube(?:\.com)?(?=[,. ]|$)/gu,'all tabs except youtube')
    .replace(/\b(?:all )?(?:the |my )?(?:open )?(?:tabs|pages|ones) (?:that |which )?(?:(?:i have|i’ve got|are) )?(?:open )?(?:at|on|from) youtube(?:\.com)?(?=$|[,. ])/gu,'youtube tabs')
    .replace(/\b(?:the |my )?youtube(?:\.com)? (?:ones|pages)(?=$|[,. ])/gu,'youtube tabs')
    .replace(/\b(?:here|in (?:this|the current) (?:browser )?window) (?=(?:open|alone|untouched|unchanged|audible|unmuted|as is|left open)(?:,? (?:and|but) |$))/gu,'')
    .replace(/\b(?:this|the active) (?:page|tab|one) (?:as the only one|by itself|on its own|and no others)$/u,'only this tab')
    .replace(/\b(?:put|switch|set|turn) (?:the )?(?:sound|audio) (?:on|for|from|of|in) (.+?) (?:to mute|on mute|off|to silent)$/u,'mute $1')
    .replace(/\b(?:put |placed |set |switched )?(?:on mute|on silent|to silent|to mute|silenced|made silent|made quiet)(?=$| and | but |, )/gu,'muted')
    .replace(/\b(?:to be |to get |be )?(?:closed out|shut down|shut)(?= here$|$|,? and |,? but )/gu,'closed')
    .replace(/\b(?:that |which )?(?:mention|match|contain|include|show|have|mentioning|containing|including|showing|with) (?:the )?(?:(?:search )?(?:term|word|words|phrase|keyword|text|query) )?(?=\0)/gu,'matching ')
    .replace(/\b(?:that |which )?(?:mentions|matches|contains|includes|shows|has) (?:the )?(?:(?:search )?(?:term|word|words|phrase|keyword|text|query) )?(?=\0)/gu,'matching ');
  if(!/\b(?:tabs|mute|other|except|close|shut|group)\b/u.test(words)){
    words=words
      .replace(/^(?:put|send|bring|direct|lead|take|move|get|guide|point) me (?:directly |straight |right )?(?:to|into|over to|onto|back to) /u,'open ')
      .replace(/^(?:let me|can i|could i|i(?:’d| would) like to|i (?:want|need) to) (?:view|browse|review|read through|look through|go through|check out|look over|take a look at|have a look at|get (?:to|into)) /u,'open ')
      .replace(/\b(?:options|preferences|settings|configuration) (?:section|window|dialog|screen|menu|page|pane|area|panel|interface|view)\b/gu,'settings')
      .replace(/\b(?:help|documentation) (?:section|window|screen|page|pane|area|panel|library|center|centre|guide|manual)\b/gu,'help')
      .replace(/\b(?:the |my )?(?:current |active )?(?:web ?page|site|article|page|website|document) (?:currently )?(?:open |displayed |shown |loaded )?in (?:this|the active) tab\b/gu,'this page')
      .replace(/\b(?:favou?rites|bookmarks) (?:list|collection)\b/gu,'bookmarks')
      .replace(/\b(?:marked|saved|stored|recorded|kept) as (?:a )?(?:bookmark|favou?rite)$/u,'bookmarked');
  }
  if(words!==frame)return words;
}
