import { BrowserWindow, session, type BaseWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { mediaStyle } from './media-dialog';
import { setWindowCaptionTheme, windowCaptionOptions, windowTheme } from './window-caption';

const target = 'https://devices.sapifortis.invalid/';
export const devicePage = `<!doctype html><meta charset="utf-8"><title>Sapifortis · Device test</title>
<style>
:root{color-scheme:light dark;font:15px system-ui}body{margin:24px}
select,button{padding:9px;border:1px solid GrayText;border-radius:8px;font:inherit}
select{width:100%;margin:6px 0 10px}button{cursor:pointer}video{width:100%;height:190px;background:#10111c;border-radius:10px}
meter{display:block;width:100%;height:22px}p{font-size:14px}h2{margin:0}
</style>
<p id="note"></p>
<label><span id="mic"></span><select id="audioinput"></select></label>
<label><span id="cam"></span><select id="videoinput"></select></label>
<label id="speaker"><span id="out"></span><select id="audiooutput"></select></label>
<video muted playsinline autoplay></video><meter min="0" max="128" value="0"></meter>
<p><button id="audio"></button> <button id="video"></button> <button id="tone"></button> <button id="stop"></button></p>
<p role="status"></p>
<script>
const el=id=>document.getElementById(id);
const lang=location.hash.slice(1);
const labels=lang==='tr'?['Mikrofon','Kamera','Ses çıkışı','Sesi dene','Durdur','Sistem varsayılanı','Yalnızca yerel test. Siteler kendi cihazlarını seçebilir.','Aygıt kullanılamıyor. Windows izinlerini kontrol edin.']:
lang==='sv'?['Mikrofon','Kamera','Ljudutgång','Testa ljud','Stoppa','Systemstandard','Endast lokalt test. Webbplatser kan välja egna enheter.','Enheten är inte tillgänglig. Kontrollera behörigheter i Windows.']:
['Microphone','Camera','Output','Test sound','Stop','System default','Local test only. Websites may choose their own devices.','Device unavailable. Check Windows permissions.'];
for(const [id,index] of Object.entries({mic:0,cam:1,out:2,audio:0,video:1,tone:3,stop:4,note:6})) el(id).textContent=labels[index];
const statusLine=document.querySelector('[role=status]'), video=document.querySelector('video'), meter=document.querySelector('meter');
el('speaker').hidden=!AudioContext.prototype.setSinkId;
let stream, ctx, frame, generation=0;
function stop(){
 generation++; cancelAnimationFrame(frame); meter.value=0;
 if(stream) stream.getTracks().forEach(t=>t.stop());
 video.srcObject=null; stream=null;
 if(ctx) ctx.close().catch(()=>{}); ctx=null; statusLine.textContent='';
}
async function refresh(){
 const devices=await navigator.mediaDevices.enumerateDevices();
 for(const kind of ['audioinput','videoinput','audiooutput']){
  const box=el(kind), prior=box.value;
  box.replaceChildren(new Option(labels[5],''));
  devices.filter(d=>d.kind===kind && d.deviceId && d.deviceId!=='default').forEach((d,i)=>box.add(new Option(d.label||String(i+1),d.deviceId)));
  box.value=prior; if(box.selectedIndex<0)box.selectedIndex=0;
  box.onchange=stop;
 }
}
async function test(kind){
 stop(); const id=generation;
 try{
  if(kind==='tone'){
   const audio=ctx=new AudioContext();
   if(el('audiooutput').value) await audio.setSinkId(el('audiooutput').value);
   if(id!==generation)return;
   const osc=audio.createOscillator(), gain=audio.createGain();
   gain.gain.value=.045; osc.connect(gain).connect(audio.destination); osc.start(); osc.stop(audio.currentTime+.55);
   osc.onended=()=>{if(generation===id)stop()}; return;
  }
  const device=el(kind+'input').value;
  const result=await navigator.mediaDevices.getUserMedia({[kind]:device?{deviceId:{exact:device}}:true});
  if(id!==generation){result.getTracks().forEach(t=>t.stop());return}
  stream=result; result.getTracks()[0].onended=()=>{if(id===generation)stop()};
  if(kind==='video') video.srcObject=result;
  else {
   const audio=ctx=new AudioContext(), analyser=audio.createAnalyser();
   audio.createMediaStreamSource(result).connect(analyser);
   const buffer=new Uint8Array(256);
   function draw(){analyser.getByteTimeDomainData(buffer);meter.value=Math.max(...buffer)-128;frame=requestAnimationFrame(draw)}
   draw();
  }
  await refresh();
 }catch(e){if(id===generation){stop();statusLine.textContent=labels[7]+' ('+e.name+')'}}
}
for(const id of ['audio','video','tone'])el(id).onclick=()=>test(id);
el('stop').onclick=stop; window.onpagehide=stop;
navigator.mediaDevices.ondevicechange=()=>refresh().catch(()=>{});
refresh().catch(()=>{statusLine.textContent=labels[7]});
</script>`;

export function deviceTest(parent: BaseWindow, locale: string) {
  const ses = session.fromPartition('devices-' + randomUUID(), { cache: false });
  const win = new BrowserWindow({
    parent,
    modal: true,
    width: 560,
    height: 715,
    ...windowCaptionOptions(),
    autoHideMenuBar: true,
    webPreferences: { session: ses, sandbox: true, nodeIntegration: false, contextIsolation: true, devTools: false },
  });
  const wc = win.webContents;
  const url = target + '#' + (locale === 'tr' || locale === 'sv' ? locale : 'en');
  win.setMenu(null);
  setWindowCaptionTheme(win,windowTheme(parent));
  const themed = devicePage.replace('</style>', '</style>'+mediaStyle(parent)+`<style>
    body{overflow:auto;gap:9px}body:before{z-index:1}p{margin:0;color:var(--muted)}
    select{padding:8px;margin:4px 0 0;color:var(--text);background:var(--card);border:1px solid var(--line)}
    video{flex-shrink:0}#stop{color:var(--accent)}[role=status]{color:var(--text)}
    </style>`);
  ses.protocol.handle('https', (req) =>
    req.url.split('#')[0] === target
      ? new Response(themed, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy':
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src blob:; base-uri 'none'; form-action 'none'",
          },
        })
      : new Response(null, { status: 403 }),
  );
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  ses.setPermissionCheckHandler(() => false);
  ses.setPermissionRequestHandler((source, permission, answer, details) =>
    answer(
      source === wc &&
        !wc.isDestroyed() &&
        wc.getURL() === url &&
        details.isMainFrame &&
        win.isFocused() &&
        (permission === 'media' || permission === 'speaker-selection'),
    ),
  );
  win.once('closed', () => {
    ses.protocol.unhandle('https');
    ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  });
  void win.loadURL(url).catch(() => {
    if (!win.isDestroyed()) win.destroy();
  });
}
