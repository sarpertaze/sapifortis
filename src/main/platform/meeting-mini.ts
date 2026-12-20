import { BrowserWindow, screen, session, type BaseWindow, type WebContentsView } from 'electron';
import { mediaStyle, escapeText } from './media-dialog';
import { httpUrl } from './policy';
import { speakerController } from './meeting-speaker';

const minimum = { width:160, height:116 };
const narrow = 340, short = 210;
const compactHeader = 26, fullHeader = 38;
const sizes = new WeakMap<BaseWindow, {width:number; height:number}>();

export function meetingSite(raw: string) {
  const url = httpUrl(raw);
  if (!url || url.protocol !== 'https:' || url.port || url.pathname === '/') return;
  const host = url.hostname;
  if (host === 'meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(url.pathname)) return 'Google Meet';
  if (['teams.microsoft.com','teams.live.com','teams.cloud.microsoft'].includes(host)) return 'Teams';
  if (/^(?:[a-z0-9-]+\.)*(?:zoom\.us|zoom\.com)$/.test(host) && /^\/(?:wc|j|w)\//.test(url.pathname)) return 'Zoom';
  if (/^(?:[a-z0-9-]+\.)*webex\.com$/.test(host)) return 'Webex';
  if (host === 'meet.jit.si') return 'Jitsi Meet';
  if (host === 'whereby.com') return 'Whereby';
}

// The meeting stays in its original renderer and session. Only its native view
// changes parents. Compact mode mirrors a video track inside that same page.
export function meetingMini(parent:BaseWindow, view:WebContentsView, site:string, locale:Promise<string>,
  hidden:boolean, onAction:(restore:boolean)=>void) {
  const page=view.webContents;
  const area=screen.getDisplayMatching(parent.getBounds()).workArea;
  const preferred=sizes.get(parent) ?? {width:496,height:342};
  const width=Math.min(preferred.width, area.width-24),height=Math.min(preferred.height, area.height-24);
  const ses=session.fromPartition('meeting-mini',{cache:false});
  ses.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.setDisplayMediaRequestHandler((_request,reply)=>reply(null));
  const win=new BrowserWindow({
    title:'Sapifortis · '+site, show:false, frame:false, resizable:true, alwaysOnTop:true,
    skipTaskbar:true, minimizable:false, maximizable:false, fullscreenable:false,
    backgroundColor:'#19142f', minWidth:minimum.width, minHeight:minimum.height, width,height,
    x:area.x+area.width-width-18,y:area.y+area.height-height-18,
    webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false},
  });
  const chrome=win.webContents;
  win.setMenu(null);
  win.setContentProtection(true);
  chrome.setWindowOpenHandler(()=>({action:'deny'}));
  chrome.on('will-navigate',event=>event.preventDefault());
  let finished=false;
  let showingSpeaker=false,hover=false,ready=false;
  let pointerTimer:ReturnType<typeof setInterval>|undefined;
  let states:{mic:'on'|'off'|null;camera:'on'|'off'|null}={mic:null,camera:null};
  const initialZoom=page.getZoomFactor();
  const layout=()=>{
    const [w,h]=win.getContentSize();
    const top=showingSpeaker&&!hover?1:w<narrow||h<short?compactHeader:fullHeader;
    view.setBounds({x:1,y:top,width:Math.max(1,w-2),height:Math.max(1,h-top-1)});
  };
  const pointer=()=>{
    const {x,y,width,height}=win.getContentBounds();
    const p=screen.getCursorScreenPoint();
    const inside=p.x>=x&&p.x<x+width&&p.y>=y&&p.y<y+height;
    if(inside!==hover){hover=inside;layout()}
  };
  const speaker=meetingSite(page.getURL())?speakerController(page,status=>{
    if(finished||win.isDestroyed()||page.isDestroyed())return;
    if(showingSpeaker===status.speaker&&status.mic===states.mic&&status.camera===states.camera)return;
    states=status;
    if(showingSpeaker!==status.speaker){
      showingSpeaker=status.speaker;
      clearInterval(pointerTimer);
      if(showingSpeaker){pointer();pointerTimer=setInterval(pointer,80)}
      layout();
    }
    void chrome.executeJavaScript('window.devices('+JSON.stringify(status)+')').catch(()=>{});
  }):undefined;
  const resize=()=>{
    if(finished || win.isDestroyed() || page.isDestroyed()) return;
    const [w,h]=win.getContentSize();
    const compact=w<narrow || h<short;
    const top=compact ? compactHeader : fullHeader;
    const width=Math.max(1,w-2),height=Math.max(1,h-top-1);
    speaker?.enable(ready&&compact);
    layout();
    page.setZoomFactor(Math.max(.25,Math.min(1,width/800,height/440)));
  };
  const dispose=()=>{
    if (finished) return;
    finished=true;
    clearInterval(pointerTimer);
    speaker?.enable(false);
    if (!win.isDestroyed()) win.contentView.removeChildView(view);
    if (!page.isDestroyed()) {
      page.setZoomFactor(initialZoom);
      if (!parent.isDestroyed()) parent.contentView.addChildView(view);
    }
    if (!win.isDestroyed()) win.destroy();
  };
  const action=(back:boolean)=>{if(!finished)onAction(back)};
  win.on('resize',resize);
  // Remember user resizing for this browser window only. Initial DPI rounding
  // must not enlarge the meeting each time focus switches between applications.
  win.on('resized',()=>{
    if (finished || win.isDestroyed()) return;
    const {width,height}=win.getBounds();
    sizes.set(parent,{width,height});
  });
  win.on('close',event=>{if(!finished){event.preventDefault();action(false)}});
  win.once('closed',()=>action(false));
  chrome.once('render-process-gone',()=>action(false));
  try {
    parent.contentView.removeChildView(view);
    win.contentView.addChildView(view);
    resize();
    view.setVisible(true);
    if (page.isOffscreen() && !page.isPainting()) page.startPainting();
  } catch(error) {dispose();throw error}
  void (async()=>{
    const lang=(await locale.catch(()=>'en')).split('-')[0];
    if (finished) return;
    const [back,close]=lang==='tr'?['Sekmeye dön','Küçük pencereyi kapat']:
      lang==='sv'?['Tillbaka till fliken','Stäng minifönstret']:['Back to tab','Close mini window'];
    const labels=lang==='tr'?['Mikrofonu kapat','Mikrofonu aç','Kamerayı kapat','Kamerayı aç','Kullanılamıyor']:
      lang==='sv'?['Stäng av mikrofonen','Slå på mikrofonen','Stäng av kameran','Slå på kameran','Inte tillgänglig']:
      ['Mute microphone','Unmute microphone','Turn off camera','Turn on camera','Unavailable'];
    const html=`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
      ${mediaStyle(parent)}<style>
      body:before{display:none}body{overflow:hidden;padding:0;gap:0;background:var(--line)}
      header{height:${fullHeader}px;background:var(--bg);padding:4px 6px 4px 13px;display:flex;align-items:center;gap:8px;-webkit-app-region:drag}
      strong{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
      svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
      header>svg{color:var(--accent)}button{-webkit-app-region:no-drag;display:flex;align-items:center;gap:6px;font-size:12px;
        font-weight:600;color:var(--accent);padding:5px 8px;border-radius:7px}button:last-child{color:inherit;background:transparent;border-color:transparent}
      button:last-child:hover{background:#ae2738;color:white}
      button[aria-pressed=false]{background:#a62438;border-color:#da4c5e;color:white}
      button:not([aria-pressed=false]) .slash{display:none}
      button[aria-pressed]:hover{filter:brightness(1.25)}
      @media (width < 230px){header:has(#mic:not([hidden])) strong{color:transparent}}
      @media (width < ${narrow}px), (height < ${short}px){
        header{height:${compactHeader}px;padding:1px 3px 1px 7px;gap:4px}
        header>svg,#back span{display:none}
        strong{min-width:0;font-size:11px}
        button{width:29px;height:24px;padding:0;justify-content:center;border-radius:5px}
        button:focus-visible{outline-offset:-2px}
        button svg{width:15px;height:15px}
      }</style>
      <header><svg viewBox="0 0 24 24"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="M16 10l6-4v12l-6-4z"/></svg>
      <strong>${escapeText(site)}</strong>
      <button id="mic" hidden disabled><svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6"/><path class="slash" d="M2 2l20 20"/></svg></button>
      <button id="camera" hidden disabled><svg viewBox="0 0 24 24"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="M16 10l6-4v12l-6-4z"/><path class="slash" d="M2 2l20 20"/></svg></button>
      <button id="back" title="${back}" aria-label="${back}"><svg viewBox="0 0 24 24"><path d="M4 14V4h10M4 4l11 11M20 10v10H10"/></svg><span>${back}</span></button>
      <button id="dismiss" title="${close}" aria-label="${close}"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button></header>
      <script>
      const labels=${JSON.stringify(labels)};
      window.devices=status=>{
        for(const id of ['mic','camera']){
          const b=document.getElementById(id),state=status[id];
          b.hidden=!status.speaker;
          b.disabled=!state;
          b.title=b.ariaLabel=state?labels[(id==='mic'?0:2)+(state==='off'?1:0)]:labels[4];
          if(state)b.setAttribute('aria-pressed',String(state==='on'));
          else b.removeAttribute('aria-pressed');
        }
      };
      window.nextAction=()=>new Promise(resolve=>{
        for(const b of document.querySelectorAll('button'))b.onclick=()=>{
          if(b.id==='mic'||b.id==='camera')b.disabled=true;
          resolve(b.id);
        };
      });</script>`;
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
    if (finished) return;
    ready=true;
    resize();
    if (!hidden) win.showInactive();
    while(!finished){
      const id:unknown=await chrome.executeJavaScript('window.nextAction()');
      if(finished)return;
      if(id==='mic'||id==='camera'){
        if(showingSpeaker){
          const expected=states[id];
          states={...states,[id]:null};
          speaker?.toggle(id,expected);
        }
      }else{action(id==='back');return}
    }
  })().catch(()=>action(false));
  return {win,dispose};
}
