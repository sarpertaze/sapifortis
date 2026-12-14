// Only the caller can supply the NUL marker for a single quoted search term.
// Panel and bookmark syntax is handled by panelIntent, never by counting
// vocabulary matches. A destination must describe one group of the matches.
const term='(?:the )?(?:(?:search )?(?:phrase|word|words|text|term|keyword) )?\\x00';
const tabs='(?:(?:all )?(?:the |my |these )?(?:open )?(?:tabs|pages)|(?:any|every|each) (?:open )?(?:tab|page))';
const here='(?: here| in (?:this|the current) window)?';
const fields='(?: in (?:(?:the|its|their) )?(?:tab )?(?:title or (?:url|address)|(?:url|address) or title))?';
const predicate='(?:matching|containing|including|mentioning|with|(?:that|which) (?:match(?:es)?|contain(?:s)?|include(?:s)?|mention(?:s)?|have|has))';
const objects='(?:'+tabs+here+' '+predicate+' '+term+fields+'|(?:all )?(?:the )?(?:matches|results|hits) for '+term+' (?:in|among) '+tabs+')';
const collection='(?:(?:a|one|a single|one new|a new|their own) (?:tab )?group|the same (?:tab )?group(?: as the other matches)?)';
const destination='(?:together )?(?:in|into|as) '+collection+'(?: together)?';
const desire='(?:get|have|i’d like|i (?:want|need))';
const forms=[
  'group '+objects+'(?: together)?',
  'group '+tabs+here+' (?:using|by) '+term+' to (?:match|identify|select) (?:them|the tabs)',
  '(?:put|bring|collect|gather|combine|organize|arrange|place|move|bundle|get) '+objects+' '+destination,
  desire+' '+objects+' (?:grouped(?: together)?|(?:put |placed |collected |grouped )?'+destination+')',
  '(?:make|create|form|build|set up|give me|'+desire+') (?:a|one|a single|a new) (?:tab )?group (?:for|from|of|with) '+objects,
];
const group=new RegExp('^(?:'+forms.join('|')+')'+here+'$','u');

export function requestRoles(frame:string):'group'|undefined {
  if(!frame.includes('\0') || frame.length>210)return;
  if(group.test(frame))return 'group';
}
