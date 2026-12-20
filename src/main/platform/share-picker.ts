import { type BrowserWindow, desktopCapturer, screen } from 'electron';
import type { BaseWindow, DesktopCapturerSource, WebContents, WebFrameMain } from 'electron';
import { mediaDialog, mediaStyle, escapeText as escape } from './media-dialog';

const copy = {
  en: ['Choose what to share', 'Sapifortis tab', 'Window', 'Entire screen', 'Share tab audio',
    'Share system audio (all apps)', 'Cancel', 'Share', 'Nothing to share here', 'Screen', 'Select a source to continue',
    'Other windows and notifications will also be visible.', 'Meet did not request audio.'],
  sv: ['Välj vad du vill dela', 'Sapifortis-flik', 'Fönster', 'Hela skärmen', 'Dela flikljud',
    'Dela systemljud (alla appar)', 'Avbryt', 'Dela', 'Inget att dela här', 'Skärm', 'Välj en källa för att fortsätta',
    'Även andra fönster och aviseringar syns.', 'Meet begärde inte ljud.'],
  tr: ['Ne paylaşmak istiyorsun?', 'Sapifortis sekmesi', 'Pencere', 'Tüm ekran', 'Sekme sesini paylaş',
    'Sistem sesini paylaş (tüm uygulamalar)', 'İptal', 'Paylaş', 'Paylaşılacak kaynak yok', 'Ekran', 'Devam etmek için bir kaynak seç',
    'Diğer pencereler ve bildirimler de görünecek.', 'Meet ses istemedi.'],
};
type AudioMode = 'none'|'tab'|'all';
type Item = { kind: number; title: string; image: string; host?:string; source: DesktopCapturerSource | WebFrameMain };
export type ShareSelection = { video: Item['source']; audio?: 'loopback' | WebFrameMain; surface: 'monitor'|'window'|'browser' };

function pickerPage(parent:BaseWindow, items:Item[], t:string[], audio:AudioMode) {
  const cards = items.map(({kind,title,image,host},i) =>
    '<button class="card" data-group="'+kind+'" data-index="'+i+'" aria-pressed="false" title="'+escape(title)+'">'+
    (image ? '<img alt="" src="'+escape(image)+'">' : '<i><svg viewBox="0 0 24 24" width="38" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 9h20M5 6.5h3"/></svg><span>'+escape(host||'')+'</span></i>')+
    '<span dir="auto">'+escape(title)+'</span></button>').join('');
  return `<!doctype html><meta charset="utf-8">${mediaStyle(parent)}<style>
    nav{display:flex;border-bottom:1px solid var(--line)}nav button{flex:1;background:transparent;border:0;border-radius:0;font-weight:600}
    [aria-selected=true]{color:var(--accent);box-shadow:inset 0 -3px var(--accent)}
    main{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(196px,100%),1fr));
      align-content:start;gap:10px;padding:4px}
    .card{padding:8px;min-width:0;border:2px solid transparent;max-width:420px;justify-self:center;width:100%}
    .card[aria-pressed=true]{border-color:var(--accent);background:var(--card)}
    img,i{width:100%;height:clamp(75px,21vh,150px);display:block;object-fit:contain;background:var(--bg);border-radius:4px}
    i{font-style:normal;display:grid;place-content:center;justify-items:center;color:var(--accent);padding:8px;grid-template-columns:100%}i span{max-width:100%;font-weight:600}span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-top:6px}
    footer{display:flex;align-items:center;gap:10px}label{flex:1;font-weight:500}input{vertical-align:middle;accent-color:var(--accent);width:18px;height:18px}
    </style><header><h1>${t[0]}</h1><small>meet.google.com</small></header>
    <nav role="tablist">${[0,1,2].map(k=>'<button role="tab" data-tab="'+k+'">'+t[k+1]+'</button>').join('')}</nav>
    <main>${cards}<p id="empty">${t[8]}</p></main>
    <small id="notice" role="status"></small>
    <footer><label><input type="checkbox" id="audio"><bdi></bdi></label>
    <button id="cancel">${t[6]}</button><button id="share" class="primary" disabled>${t[7]}</button></footer>
    <script>
    const t=${JSON.stringify(t)}, mode=${JSON.stringify(audio)}, cards=[...document.querySelectorAll('.card')], tabs=[...document.querySelectorAll('nav button')];
    const audio=document.querySelector('#audio'), share=document.querySelector('#share');
    let selected=-1;
    function group(k){
      selected=-1;share.disabled=true;audio.checked=false;
      for(const tab of tabs)tab.setAttribute('aria-selected',String(+tab.dataset.tab===k));
      for(const c of cards){c.hidden=+c.dataset.group!==k;c.setAttribute('aria-pressed','false')}
      document.querySelector('#empty').hidden=cards.some(c=>!c.hidden);
      document.querySelector('main').scrollTop=0;
      const allowed=mode==='all'||(mode==='tab'&&k===0);
      audio.disabled=!allowed;audio.hidden=!allowed;
      document.querySelector('bdi').textContent=allowed?t[k===0?4:5]:t[12];
      document.querySelector('#notice').textContent=t[k===2?11:10];
    }
    tabs.forEach((tab,i)=>tab.onclick=()=>group(i));
    for(const c of cards)c.onclick=()=>{
      if(c.hidden)return;
      selected=+c.dataset.index;
      for(const el of cards)el.setAttribute('aria-pressed',String(c===el));
      share.disabled=false;
    };
    group(2);
    window.choice=new Promise(resolve=>{
      share.onclick=()=>{if(selected>=0)resolve({index:selected,audio:!audio.disabled&&audio.checked})};
      document.querySelector('#cancel').onclick=()=>resolve(null);
      window.onkeydown=e=>{if(e.key==='Escape')resolve(null);
        if(tabs.includes(document.activeElement)&&['ArrowLeft','ArrowRight'].includes(e.key)){
          const i=(tabs.indexOf(document.activeElement)+(e.key==='ArrowRight'?1:2))%3;group(i);tabs[i].focus()
        }};
    });
    </script>`;
}

export async function pickShare(parent:BaseWindow, locale:string, audio:AudioMode, tabs:()=>WebContents[],
  valid:(child?:BrowserWindow)=>boolean, signal:AbortSignal):Promise<ShareSelection|undefined> {
  const t = locale==='sv'||locale==='tr'?copy[locale]:copy.en;
  const items: Item[] = [];
  const list = tabs();
  const [screens,windows] = await Promise.all((['screen','window'] as const).map(kind =>
    desktopCapturer.getSources({types:[kind],thumbnailSize:{width:360,height:202},fetchWindowIcons:false}).catch(()=>[])));
  if (!valid()) return;
  for (const [i,source] of screens.entries()) {
    const monitor = screen.getAllDisplays().find(d=>String(d.id)===source.display_id);
    const label = monitor ? monitor.label+' · '+monitor.size.width+'×'+monitor.size.height : source.name;
    items.push({kind:2,title:t[9]+' '+(i+1)+' — '+label,image:source.thumbnail?.toDataURL()||'',source});
  }
  for (const source of windows) {
    if (source.name) items.push({kind:1,title:source.name,image:source.thumbnail?.toDataURL()||'',source});
  }
  const eligible = new Set(tabs());
  for (const tab of list) {
    if (!tab.isDestroyed() && eligible.has(tab)) {
      const host = new URL(tab.getURL()).host;
      items.push({kind:0,title:tab.getTitle()||host,host,image:'',source:tab.mainFrame});
    }
  }
  if (!valid()) return;
  const choice=await mediaDialog<{index:number; audio:boolean}>(parent,t[0],pickerPage(parent,items,t,audio),790,615,valid,signal);
  if(!choice || !Number.isInteger(choice.index) || !valid()) return;
  const item=items[choice.index];
  if (!item) return;
  const sound=(audio==='all'||(audio==='tab'&&item.kind===0)) && choice.audio===true;
  if ('routingId' in item.source) {
    const frame=item.source;
    if(frame.isDestroyed()||frame.detached||!tabs().some(tab=>tab.mainFrame===frame)) return;
    return {video:frame,audio:sound?frame:undefined,surface:'browser'};
  }
  const original=item.source;
  const current=await desktopCapturer.getSources({types:[item.kind===2?'screen':'window'],thumbnailSize:{width:0,height:0}});
  const video=current.find(s=>s.id===original.id && s.display_id===original.display_id);
  if(!video || !valid()) return;
  return {video,audio:sound?'loopback':undefined,surface:item.kind===2?'monitor':'window'};
}
