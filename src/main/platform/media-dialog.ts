import { BrowserWindow, nativeTheme, screen, session, type BaseWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { setWindowCaptionTheme, windowCaptionOptions, windowTheme } from './window-caption';

export const escapeText = (s: string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

export function mediaStyle(parent: BaseWindow) {
  const theme = windowTheme(parent);
  const light = theme === 'nordic' || (theme === 'adaptive' && !nativeTheme.shouldUseDarkColors);
  const [bg,panel,card,accent,text,muted,line] = light
    ? ['#f1f4f8','#fbfcff','#e9eff7','#425c92','#202c45','#526178','#a9b7cb']
    : theme === 'matrix' ? ['#080f0b','#0c1d13','#173322','#39ff88','#d5f5de','#a0c9ad','#2a4835']
    : theme === 'silicon' ? ['#08090a','#101113','#222326','#b0bbc9','#f2f4f8','#b7bac1','#393c44']
    : ['#19142f','#211b3c','#30254f','#9dd6f9','#e8e5fa','#b9b2cf','#483d62'];
  return `<style>
    :root{color-scheme:${light?'light':'dark'};--bg:${bg};--panel:${panel};--card:${card};--accent:${accent};--text:${text};--muted:${muted};--line:${line}}
    *{box-sizing:border-box}body{margin:0;color:var(--text);background:var(--panel);font:14px "Segoe UI Variable","Segoe UI",sans-serif;
      height:100vh;display:flex;flex-direction:column;gap:12px;padding:48px 24px 20px;user-select:none}
    body:before{content:"SAPIFORTIS";letter-spacing:2.5px;font-size:11px;font-weight:650;color:var(--accent);
      -webkit-app-region:drag;position:fixed;inset:0 0 auto;height:36px;padding-left:20px;line-height:36px;background:var(--bg)}
    h1{font-size:21px;font-weight:600;margin:0 0 4px}small{color:var(--muted);font-size:13px;overflow-wrap:anywhere}
    button{border:1px solid var(--line);background:var(--card);color:inherit;border-radius:8px;font:inherit;padding:8px 16px;cursor:pointer}
    button:hover:not(:disabled){border-color:var(--accent)}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    button.primary{background:var(--accent);color:var(--bg);font-weight:650}button:disabled{opacity:.45;cursor:default}
    input{width:18px;height:18px;vertical-align:middle;accent-color:var(--accent);margin:0 8px 0 0}
    footer{display:flex;align-items:center;gap:10px;margin-top:auto;justify-content:flex-end;flex-wrap:wrap}
    [hidden]{display:none!important}
  </style>`;
}

export async function mediaDialog<T>(parent:BaseWindow, title:string, html:string, width:number, height:number,
  valid:(child?:BrowserWindow)=>boolean, signal?:AbortSignal):Promise<T|undefined> {
  if (signal?.aborted || !valid()) return;
  const url='https://picker.invalid/';
  const ses=session.fromPartition('media-dialog-'+randomUUID(),{cache:false});
  ses.setPermissionCheckHandler(()=>false);
  ses.setPermissionRequestHandler((_wc,_p,answer)=>answer(false));
  ses.setDisplayMediaRequestHandler((_req,answer)=>answer(null));
  ses.protocol.handle('https',req=>req.url===url?new Response(html,{headers:{
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  }}):new Response(null,{status:403}));
  const area=screen.getDisplayMatching(parent.getBounds()).workArea;
  const win=new BrowserWindow({parent,modal:true,show:false,title:'Sapifortis · '+title,width:Math.min(width,area.width),
    height:Math.min(height,area.height),minWidth:440,minHeight:330,autoHideMenuBar:true,minimizable:false,
    ...windowCaptionOptions(),webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false}});
  win.setMenu(null);
  setWindowCaptionTheme(win,windowTheme(parent));
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>e.preventDefault());
  const destroy=()=>{if(!win.isDestroyed())win.destroy()};
  signal?.addEventListener('abort',destroy,{once:true});
  try {
    await win.loadURL(url);
    if (!valid()) return;
    const closed=new Promise<null>(resolve=>win.once('closed',()=>resolve(null)));
    const decision=wc.executeJavaScript('window.choice');
    win.show();
    const choice=await Promise.race([closed,decision]);
    if (choice == null || win.isDestroyed() || !valid(win)) return;
    return choice as T;
  } finally {
    signal?.removeEventListener('abort',destroy);
    destroy();
    ses.protocol.unhandle('https');
    // Native modal dismissal can restore focus a few ticks after 'closed'.
    for(let n=0;n<15 && !parent.isDestroyed() && !parent.isFocused();n++) await new Promise(r=>setTimeout(r,20));
  }
}
