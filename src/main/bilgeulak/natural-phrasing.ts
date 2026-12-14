// Compose common English request forms. This only rewrites complete,
// bounded phrases before the normal full-frame grammar and model agreement.
// A referenced panel or page must be explicit in the original request.
const panel='(?:(?:the|my|this|our) )?(?:(?:main|built-in|local|in-app) )?(?:(?:browser|sapifortis|app)(?:’s)? )?(?:settings|options|preferences|configuration|help|help cent(?:er|re)|user guide|documentation)(?: (?:area|screen|page|panel|menu|section|window|view|library|home))?';
const purpose='(?:i (?:really |just )?(?:want|need)|i(?:’d| would) (?:love|like)|i’m (?:looking for|after|trying to find|trying to get to|trying to open|trying to access)|let me|i can’t find|i cannot find|where (?:is|are)|where’s)';
const consult='(?:see|read|check|consult|find|view|visit|access|review|browse|open|use|get (?:to|into)|look (?:at|in|through|over)|(?:take|have) a (?:quick )?look at)';
const topic='(?:(?:a |the )?(?:guide|instructions|manual|topic|article|reference|documentation|steps|information) in |something (?:up )?(?:in|under) )?';
const refer='(?:(?:can|will|would|could) you )?(?:please )?(?:(?:take|bring|get|send|lead|direct) me there|(?:go|jump|switch) there|(?:open|show|display|bring up|pull up|launch) (?:it|that|them|(?:that|the) (?:page|panel|screen|menu|section))|(?:bring|pull|put|get) (?:it|that|them) (?:up|open|on screen))(?: here| now| for me)?(?:,? please)?';
const navigation=new RegExp('^'+purpose+' (?:(?:to )?'+consult+' )?'+topic+'('+panel+')[.?!,] '+refer+'$','u');
const explicitPanel=new RegExp('^(?:visit|access|view|open|show(?: me)?|display|take me to|bring up|pull up|go to|launch) ('+panel+')(?: (?:here|now|for me|right here|on screen|in this window))?$','u');
const page='(?:this (?:page|tab|article|site|website|address|url|webpage)|(?:the|my) (?:active|current|selected|foreground|focused) (?:page|site|tab|website|article|address|url)|the (?:page|tab|article|site|website) (?:that )?(?:i(?:’m| am) (?:on|reading|using|browsing|viewing|looking at)|i(?: have|’ve got) (?:selected|open|up|on screen)|that’s (?:open|up|on screen))(?: here| now)?|what(?:’s| is) (?:open |shown |displayed )?(?:here|in (?:the|my) (?:active|current|selected) tab|on (?:the|my) screen)|what i (?:have open|have up|am reading|am looking at))';
const mark='(?:bookmark|favou?rite)';
const folder='(?:(?:my|the) )?(?:(?:list|collection) of )?(?:browser )?'+mark+'s(?: list| collection)?';
const save=new RegExp('^(?:(?:bookmark|star|favou?rite) '+page+
  '|(?:add|make|create|set|save|put|place|keep|store) (?:me )?a (?:new )?'+mark+' (?:for|of|on|to|from) '+page+
  '|(?:(?:i (?:need|want)|i’d like) |(?:mark|save|put|keep|store|add|place|file|make|remember) )'+page+' (?:(?:saved|added|stored|kept) )?(?:(?:in|among|on|to|into|with) '+folder+'|as a '+mark+'|(?:as )?one of '+folder+'))$','u');
const returnLater=/(?:,? (?:for me to|so (?:that )?i can) (?:(?:get back|return|come back) here|(?:get back to|return to|come back to|revisit|find|open|read|look at|refer to|check|use|access|visit) (?:it|this page))(?: again)?(?: later| next time| tomorrow| more easily| easily)?| for (?:future reference|quick access|easy access|later use|later|tomorrow|next time))$/u;
// In a relative clause the object may be implicit if the purpose is complete.
const futureUse=/ for me to (?:(?:come back|get back|return|refer) to|(?:use|read|visit|check|access|revisit) (?:later|next time|tomorrow))$/u;
export function naturalPhrasing(frame:string) {
  if(frame.length>240 || /[^a-z ,.’!?-]/u.test(frame))return frame;
  const nav=navigation.exec(frame);
  if(nav)return 'open '+nav[1];
  const text=frame.replace(/^(?:could|would|can|will) you (?:please )?/u,'')
    .replace(/^(?:please |simply |just |go ahead and )/u,'')
    .replace(/^(?:(?:i’d|i would) like|i (?:need|want)) (?:you )?to /u,'')
    .replace(/,? (?:for me|please|thanks|thank you|right now)$/u,'');
  const target=explicitPanel.exec(text);
  if(target)return 'open '+target[1];
  if(save.test(text.replace(returnLater,''))||save.test(text.replace(futureUse,'')))return 'bookmark this page';
  return frame;
}
