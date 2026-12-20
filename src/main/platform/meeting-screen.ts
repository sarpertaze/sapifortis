import { appDialogs } from './app-dialog';
import { BrowserWindow, screen, session } from 'electron';
import { pickShare, type ShareSelection } from './share-picker';
import { mediaStyle } from './media-dialog';
import type { BaseWindow, WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import type { Access } from './media-access';

type Target = { parent: BaseWindow; access: Access; locale(): Promise<string>; valid(child?:BrowserWindow): boolean;
  update(): void; mediaPaused: boolean };
const channel = 'sapifortis:meeting-screen';
const origin = 'https://meet.google.com';
const controller = 'https://share.invalid/';
const labels = {
  tr: ['Paylaşımı durdur','Sistem sesi','Sekme sesi','Paylaşım başlatılamadı. Kaynağın açık olduğundan emin olup tekrar dene.','Gizle','Genişlet'],
  sv: ['Sluta dela','Systemljud','Flikljud','Det gick inte att starta delningen. Kontrollera att källan är öppen och försök igen.','Dölj','Expandera'],
  en: ['Stop sharing','System audio','Tab audio','Sharing could not start. Check that the source is still open and try again.','Hide','Expand'],
};

// Runs only in the isolated, local controller. The peer has no STUN or TURN servers.
async function transmit(offer: string, audio: boolean) {
  const stream = await navigator.mediaDevices.getDisplayMedia({video:true, audio});
  if (stream.getAudioTracks().length !== Number(audio)) throw Error('Audio selection unavailable');
  const track = stream.getVideoTracks()[0];
  track.contentHint = 'detail';
  track.onended = () => window.close();
  const peer = new RTCPeerConnection({iceServers:[]});
  (window as Window & { senderPeer?: RTCPeerConnection }).senderPeer = peer;
  peer.onconnectionstatechange = () => {
    if (['failed','disconnected','closed'].includes(peer.connectionState)) window.close();
  };
  await peer.setRemoteDescription({type:'offer',sdp:offer});
  for (const item of stream.getTracks()) peer.addTrack(item,stream);
  await peer.setLocalDescription(await peer.createAnswer());
  if (peer.iceGatheringState !== 'complete') await new Promise<void>(resolve => {
    peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve(); };
  });
  return peer.localDescription?.sdp;
}

const fullBar = {width:480,height:58};
const miniBar = {width:148,height:42};

function controlWindow(parent: BaseWindow, selected: ShareSelection, text: string[], audioLabel: string) {
  const ses = session.fromPartition('meeting-screen-' + randomUUID(), {cache:false});
  const area=screen.getDisplayMatching(parent.getBounds()).workArea;
  const anchor={x:area.x+Math.round((area.width-fullBar.width)/2),y:area.y+12};
  const win = new BrowserWindow({show:false, ...anchor, ...fullBar, resizable:false,
    frame:false,skipTaskbar:true,minimizable:false,fullscreenable:false,
    title:'Sapifortis · Google Meet', alwaysOnTop:true, autoHideMenuBar:true, maximizable:false,
    webPreferences:{session:ses, sandbox:true, contextIsolation:true, nodeIntegration:false, devTools:false,
      backgroundThrottling:false}});
  win.setMenu(null);
  win.setContentProtection(true);
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({action:'deny'}));
  wc.on('will-navigate', event => event.preventDefault());
  // Resize the same capture controller. Keep it on the display the user
  // dragged it to and clamp the expanded bar to that display's work area.
  win.setBounds({...anchor,...fullBar});
  let last=win.getBounds();
  wc.on('content-bounds-updated',(event,requested)=>{
    event.preventDefault();
    if (win.isDestroyed() || wc.getURL()!==controller) return;
    const prev=win.getBounds();
    const work=screen.getDisplayMatching(prev).workArea;
    const size=requested.width<300?miniBar:fullBar;
    // Preserve user moves without accumulating Windows DPI rounding each time.
    anchor.x+=prev.x-last.x;
    anchor.y+=prev.y-last.y;
    const x=anchor.x+(fullBar.width-size.width)/2;
    win.setBounds({...size,
      x:Math.max(work.x,Math.min(x,work.x+work.width-size.width)),
      y:Math.max(work.y,Math.min(anchor.y,work.y+work.height-size.height))});
    last=win.getBounds();
  });
  wc.on('render-process-gone', () => { if (!win.isDestroyed()) win.destroy(); });
  ses.protocol.handle('https', req => req.url === controller ? new Response(
    `<!doctype html><meta charset="utf-8">${mediaStyle(parent)}
    <style>
      body:before,.expand{display:none}
      body{padding:8px 12px;flex-direction:row;align-items:center;gap:9px;overflow:hidden;
        border:1px solid var(--line);-webkit-app-region:drag}
      b{flex:1}svg{color:var(--accent);width:23px;flex:none}
      button{-webkit-app-region:no-drag;font-weight:600;white-space:nowrap;padding:8px 12px}
      #stop{background:#b62435;color:white;border-color:transparent}
      #stop:hover{background:#9e1b2b}
      #toggle{display:flex;align-items:center;gap:5px}
      #toggle svg{width:15px}
      @media(max-width:299px){
        body{padding:4px 6px;gap:6px}
        b,#stop,.hide{display:none}
        .expand{display:inline}
        #toggle{padding:5px 6px;flex:1;justify-content:center;font-size:13px}
        #toggle svg{transform:rotate(180deg)}
      }
    </style>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
      <rect x="2" y="3" width="20" height="15" rx="3"/><path d="M7 22h10M12 18v4M12 14V7m-4 4 4-4 4 4"/>
    </svg>
    <b>meet.google.com${audioLabel ? '<br><small>'+audioLabel+'</small>' : ''}</b>
    <button id="stop">${text[0]}</button>
    <button id="toggle" aria-expanded="true">
      <span class="hide">${text[4]}</span><span class="expand">${text[5]}</span>
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10l5-5 5 5"/></svg>
    </button>
    <script>
      const toggle=document.querySelector('#toggle');
      document.querySelector('#stop').onclick=()=>window.close();
      toggle.onclick=()=>{
        if(innerWidth<300) window.resizeTo(${fullBar.width},${fullBar.height});
        else window.resizeTo(${miniBar.width},${miniBar.height});
      };
      window.onresize=()=>toggle.setAttribute('aria-expanded',String(innerWidth>=300));
    </script>`,
    {headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"}})
    : new Response(null,{status:403}));
  let requested = false, issued = false;
  ses.setPermissionCheckHandler(() => false);
  ses.setPermissionRequestHandler((source, permission, reply, details) => {
    if (requested || permission !== 'display-capture' || source !== wc || !details.isMainFrame ||
        wc.getURL() !== controller || !('mediaTypes' in details) ||
        !details.mediaTypes?.includes('video') || details.mediaTypes.includes('audio') !== !!audioLabel)
      return reply(false);
    requested = true;
    reply(true);
  });
  ses.setDisplayMediaRequestHandler((request, reply) => {
    if (!requested || issued || wc.isDestroyed() || request.frame !== wc.mainFrame ||
        wc.getURL() !== controller || !request.videoRequested || request.audioRequested !== !!audioLabel) return reply(null);
    issued = true;
    if ('routingId' in selected.video && (selected.video.isDestroyed() || selected.video.detached)) return reply(null);
    reply({video:selected.video, ...(selected.audio ? {audio:selected.audio} : {})});
  });
  win.once('closed', () => {
    ses.setPermissionRequestHandler((_wc,_key,reply)=>reply(false));
    ses.setDisplayMediaRequestHandler((_req,reply)=>reply(null));
    ses.protocol.unhandle('https');
  });
  return win;
}

export function bindMeetingScreen(page: WebContents, getTarget: () => Target | undefined, tabs: () => WebContents[]) {
  let end: (()=>void) | undefined;
  page.ipc.on(channel, event => { if (event.senderFrame === page.mainFrame) end?.(); });
  page.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) end?.(); });
  page.on('render-process-gone', () => end?.());
  page.once('destroyed', () => end?.());
  page.ipc.handle(channel, async (event, offer: unknown, audioRequested: unknown) => {
    if (end || event.senderFrame !== page.mainFrame || typeof offer !== 'string' || offer.length > 65536 ||
        new URL(page.getURL()).origin !== origin) return;
    const target = getTarget();
    if (!target || target.access.origin !== origin || target.mediaPaused || !target.valid() || target.access.pending) return;
    const {access,parent} = target;
    const frame = page.mainFrame;
    let win: BrowserWindow | undefined;
    const abort = new AbortController();
    const finish = () => {
      if (end !== finish) return;
      end = undefined;
      abort.abort();
      if (win && !win.isDestroyed()) win.destroy();
      if (!page.isDestroyed() && frame === page.mainFrame) page.send(channel);
      access.granted.delete('systemAudio');
      access.granted.delete('tabAudio');
      if (access.granted.delete('screen') && !page.isDestroyed()) target.update();
    };
    end = finish;
    const valid = (child?:BrowserWindow) => end === finish && target.valid(child) && frame === page.mainFrame;
    let text = labels.en;
    let stage = 'picker';
    try {
      const lang = (await target.locale()).split('-')[0];
      text = lang === 'tr' || lang === 'sv' ? labels[lang] : labels.en;
      if (!valid() || access.pending) return;
      access.pending = true;
      let selected: ShareSelection | undefined;
      try {
        selected = await pickShare(parent,lang,audioRequested === 'all' || audioRequested === 'tab' ? audioRequested : 'none',tabs,valid,abort.signal);
      } finally { access.pending = false; }
      if (!selected || !valid()) return;
      const audio = !!selected.audio;
      stage = 'source';
      win = controlWindow(parent,selected,text,audio ? text[selected.surface==='browser'?2:1] : '');
      win.once('closed',finish);
      await win.loadURL(controller);
      if (!valid()) return;
      stage = 'capture';
      const answer = await win.webContents.executeJavaScript('('+transmit.toString()+')('+JSON.stringify(offer)+','+audio+')',true);
      if (!answer || !valid()) return;
      win.showInactive();
      access.granted.add('screen');
      if (audio) access.granted.add(selected.surface==='browser'?'tabAudio':'systemAudio');
      target.update();
      return { answer, surface:selected.surface };
    } catch {
      if (valid()) void appDialogs.showMessageBox(parent,{type:'error',title:'Sapifortis · Meet',message:text[3],detail:'Meet / '+stage});
      return;
    }
    finally { if (!access.granted.has('screen')) finish(); }
  });
}
