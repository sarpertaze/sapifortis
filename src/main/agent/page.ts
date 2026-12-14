import type { WebContents } from 'electron';

// Only this fixed function runs in the isolated world. Page strings are never evaluated.
function inPage(action:string, args:Record<string,string|number>, binding:string) {
  const world=globalThis as typeof globalThis & {sapifortisNodes?:Map<string,{node:HTMLElement;label:string;until:number}>};
  const blocked=()=>({error:'protected_page'});
  const stale=()=>({error:'stale_element'});
  if (document.contentType!=='text/html' || document.querySelector(
    'input[type=password],input[type=file],input[autocomplete*="cc-"],[autocomplete="one-time-code"],[autocomplete*="password"],[contenteditable=true]') ||
    /(?:login|signin|sign-in|oauth|checkout|payment|account|password|authorize|token|wallet|banking|verify)/i.test(location.href)) return blocked();
  const label=(node:HTMLElement)=>(node.getAttribute('aria-label') || node.innerText || node.getAttribute('placeholder') || '').trim().slice(0,100);
  const eligible=(node:HTMLElement)=>node.isConnected && node.ownerDocument===document &&
    !node.closest('form,[inert],a,[hidden],[aria-hidden=true]') && !node.matches(':disabled,[form]') &&
    node.matches('button[type=button],input[type=search],select:not([multiple])');
  const text=()=>{
    const root=document.querySelector('article,main')??document.body;
    let result='';
    for (const node of root.querySelectorAll<HTMLElement>('h1,h2,h3,p,li,blockquote,figcaption')) {
      if (result.length>=6000) break;
      if (!node.closest('form,[hidden],[aria-hidden=true]') && !node.querySelector('input,textarea,select') && node.getClientRects().length)
        result+=node.innerText.trim().slice(0,800)+'\n';
    }
    return result.slice(0,6000).replace(/\b(?:[\w-]{24,}|\d{6,})\b/g,'[…]').replace(/https?:\/\/\S+/g,'[link]');
  };
  if (action==='page_wait') return {found:text().includes(String(args.text))};
  if (action==='page_snapshot') {
    const nodes=world.sapifortisNodes=new Map();
    const elements=[];
    for (const node of document.querySelectorAll<HTMLElement>('button,input[type=search],select')) {
      if (nodes.size>=24) break;
      if (!eligible(node) || !node.getClientRects().length) continue;
      const id=crypto.randomUUID();
      nodes.set(binding+id,{node,label:label(node),until:Date.now()+60000});
      elements.push({element:id,role:node.tagName.toLowerCase(),name:label(node)});
    }
    const links=[];
    for (const a of document.links) {
      if (links.length>=20) break;
      if (!(a instanceof HTMLAnchorElement) || !a.getClientRects().length) continue;
      const url=URL.parse(a.href);
      if (url?.protocol==='https:' && !url.username && !url.password && url.pathname.length<200 && !/[\w-]{24,}/.test(url.pathname))
        links.push({text:label(a),url:url.origin+url.pathname});
    }
    return {untrusted:true,title:document.title.slice(0,150),text:text(),links,elements};
  }
  if (action==='page_scroll') {
    const before=scrollY;
    window.scrollBy({top:Number(args.pixels),behavior:'instant'});
    return {before,after:scrollY,moved:before!==scrollY};
  }
  const entry=world.sapifortisNodes?.get(binding+args.element);
  if (!entry || Date.now()>entry.until || !eligible(entry.node) || label(entry.node)!==entry.label) return stale();
  const node=entry.node;
  if (action==='describe') return {label:entry.label,role:node.tagName};
  const r=node.getBoundingClientRect();
  const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
  if (!hit || !node.contains(hit) || !node.checkVisibility({opacityProperty:true,visibilityProperty:true})) return stale();
  world.sapifortisNodes?.delete(binding+args.element);
  if (action==='page_click' && node instanceof HTMLButtonElement) {
    let observed=false;
    node.addEventListener('click',()=>{observed=true;},{once:true});
    node.click();
    return {eventObserved:observed,replaced:!node.isConnected,changed:entry.label!==label(node),mayReplay:false};
  }
  if (action==='page_type' && node instanceof HTMLInputElement && !node.readOnly && node.type==='search' &&
      !/pass|token|secret|auth|code|card|pin|otp/i.test(node.name+node.id+node.autocomplete)) {
    node.value=String(args.text);
    node.dispatchEvent(new Event('input',{bubbles:true}));
    return {matched:node.value===args.text,mayReplay:false};
  }
  if (action==='page_select' && node instanceof HTMLSelectElement && node.options[Number(args.index)] &&
      !node.options[Number(args.index)].disabled) {
    node.selectedIndex=Number(args.index);
    node.dispatchEvent(new Event('change',{bubbles:true}));
    return {index:node.selectedIndex,mayReplay:false};
  }
  return stale();
}

export async function pageOperation(page:WebContents,action:string,args:Record<string,unknown>,binding:string) {
  const input={text:args.text,index:args.index,element:args.element,pixels:args.pixels};
  const code='('+inPage.toString()+')('+[action,input,binding].map(v=>JSON.stringify(v)).join(',')+')';
  const result=await page.executeJavaScriptInIsolatedWorld(1357,[{code}]);
  if (!result || result.error) throw Error(result?.error??'stale_target');
  return result;
}
