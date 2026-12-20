import type { WebContents } from 'electron';

type Device='mic'|'camera';
type Toggle='on'|'off'|null;
type Snapshot={speaker:boolean;mic:Toggle;camera:Toggle};

// This function runs in a dedicated isolated world. Only button states and
// the presence of video leave the meeting, never media or participant data.
function speakerView(url:string, command:'poll'|'clear'|Device, expected?:Toggle):Snapshot {
  type Mirror={host:HTMLElement;video:HTMLVideoElement;last?:MediaStreamTrack;until:number};
  const world=window as Window & {meetingMirror?:Mirror};
  let mirror=world.meetingMirror;
  const empty:Snapshot={speaker:false,mic:null,camera:null};
  function clear(){
    if(mirror){
      mirror.video.srcObject=null;
      mirror.host.remove();
      delete world.meetingMirror;
    }
    return empty;
  }
  if(command==='clear'||location.href!==url||!document.body||
    document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]'))return clear();
  const visible=(el:HTMLElement)=>el.checkVisibility({visibilityProperty:true,opacityProperty:true})&&el.offsetWidth>0&&el.offsetHeight>0;
  const speaking='[data-is-speaking="true"],[data-speaking="true"],[data-active-speaker="true"],[data-is-active-speaker="true"],.active-speaker,.is-speaking';
  // Meet may highlight the speaker without exposing a speaking label.
  // Only consider blue outlines that surround a whole participant tile.
  const highlighted=(tile:HTMLElement)=>{
    if(location.hostname!=='meet.google.com'||!tile.matches('[data-participant-id],[data-requested-participant-id]'))return false;
    const blue=(color:string)=>{
      const rgb=/rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
      return !!rgb&&+rgb[3]>180&&+rgb[3]>+rgb[1]+38&&+rgb[3]>+rgb[2]+18;
    };
    return [tile,...tile.children].some(el=>{
      if(!(el instanceof HTMLElement)||el.offsetWidth<tile.offsetWidth*.9||el.offsetHeight<tile.offsetHeight*.9)return false;
      const s=getComputedStyle(el);
      return (parseFloat(s.outlineWidth)>=2&&blue(s.outlineColor))||
        (parseFloat(s.borderTopWidth)>=2&&blue(s.borderTopColor))||blue(s.boxShadow);
    });
  };
  const now=performance.now();
  let best:MediaStreamTrack|undefined,score=-1,active=false;
  for(const video of document.querySelectorAll('video')){
    if(!(video.srcObject instanceof MediaStream)||video.paused||video.readyState<2||!visible(video))continue;
    const track=video.srcObject.getVideoTracks()[0];
    if(!track||!track.enabled||track.muted||track.readyState!=='live')continue;
    const settings=track.getSettings();
    if(settings.displaySurface||settings.groupId||settings.facingMode)continue;
    const tile=video.closest<HTMLElement>('[data-participant-id],[data-requested-participant-id],[data-user-id],[data-participant],.video-tile,.participant-item')??video.parentElement!;
    if(video.closest('[data-is-self="true"],[data-self="true"],[data-is-presentation="true"],[data-screen-share="true"],[data-is-screen-share="true"]')||
      /(?:^|[\s(])(you|du|siz|your presentation|din presentation|sunumunuz)\)?$/i.test(tile.ariaLabel??'')||
      /^(screen|window|monitor):/i.test(track.label))continue;
    const marked=!!video.closest(speaking)||tile.matches(speaking)||
      [...tile.querySelectorAll<HTMLElement>(speaking+', [aria-label]')].some(el=>visible(el)&&
        (el.matches(speaking)||/(?:^|[\s,:])(?:speaking|talar|pratar|konuşuyor)$/i.test(el.ariaLabel??'')));
    const label=tile.ariaLabel??'';
    const explicit=marked||/(?:^|[\s,:])(?:speaking|talar|pratar|konuşuyor)$/i.test(label);
    const talking=explicit||highlighted(tile);
    const held=mirror?.last===track&&now<mirror.until;
    const area=video.offsetWidth*video.offsetHeight;
    const rank=(explicit?4:talking?3:held?2:1)+area/(area+100000);
    if(rank>score){best=track;score=rank;active=talking}
  }
  if(!best)return clear();
  if(!mirror){
    const host=document.createElement('div');
    host.style.cssText='all:initial!important;display:block!important;position:fixed!important;inset:0!important;z-index:2147483647!important;overflow:hidden!important;background:#090911!important';
    const video=document.createElement('video');
    video.muted=true;
    video.playsInline=true;
    video.autoplay=true;
    video.disablePictureInPicture=true;
    video.style.cssText='display:block;width:100%;height:100%;object-fit:cover;pointer-events:none';
    host.attachShadow({mode:'closed'}).append(video);
    mirror=world.meetingMirror={host,video,until:0};
  }
  if(!mirror.host.isConnected)document.documentElement.append(mirror.host);
  if(active){mirror.last=best;mirror.until=now+1500}
  const output=mirror.video;
  if(!(output.srcObject instanceof MediaStream)||output.srcObject.getVideoTracks()[0]!==best){
    // Reuse just the existing video track. Never stop the call's track.
    output.srcObject=new MediaStream([best]);
    void output.play().catch(()=>{if(output.paused)clear()});
  }
  const result:Snapshot={speaker:true,mic:null,camera:null};
  const controls=new Map<Device,HTMLElement>();
  for(const button of document.querySelectorAll<HTMLElement>('button,[role="button"],[data-is-muted]')){
    if(button.matches(':disabled,[aria-disabled="true"],[aria-haspopup]:not([aria-haspopup="false"])')||
      button.closest('[data-participant-id],[role="menu"],[inert]'))continue;
    const title=[button.ariaLabel,button.dataset.tooltip,button.title,button.getAttribute('aria-keyshortcuts')].filter(Boolean).join(' ').toLowerCase();
    if(!title||!visible(button))continue;
    const shortcut=location.hostname==='meet.google.com'&&title.match(/(?:ctrl|control)\s*\+\s*([de])\b/);
    const mic=shortcut?shortcut[1]==='d':/^(?:(?:un)?mute(?: my)?(?: microphone)?\b|(?:turn (?:on|off)|enable|disable) (?:your )?microphone|(?:slå på|stäng av) mikrofon|mikrofonu (?:aç|kapat))/.test(title);
    const cam=shortcut?shortcut[1]==='e':/^(?:(?:turn (?:on|off)|enable|disable) (?:your )?camera|(?:start|stop) (?:my )?video|(?:slå på|stäng av) kameran|kamerayı (?:aç|kapat))/.test(title);
    if((!mic&&!cam)||/settings|options|inställningar|ayarlar|mute (?:all|participant|everyone)/.test(title))continue;
    const device=mic?'mic':'camera';
    const muted=button.dataset.isMuted;
    const off=muted==='true'||(muted!=='false'&&/^(?:unmute|turn on|enable|start|slå på)| aç/.test(title));
    const on=muted==='false'||/^(?:mute|turn off|disable|stop|stäng av)| kapat/.test(title);
    if(!off&&!on)continue;
    // Ambiguous controls must never trigger a different participant's action.
    result[device]=controls.has(device)?null:off?'off':'on';
    controls.set(device,button);
  }
  if((command==='mic'||command==='camera')&&expected&&result[command]===expected){
    controls.get(command)?.click();
    result[command]=null;
  }
  return result;
}

const worldId=1641;
export function speakerController(page:WebContents,update:(status:Snapshot)=>void){
  const url=page.getURL();
  const script='('+speakerView.toString()+')';
  let timer:ReturnType<typeof setTimeout>|undefined;
  let generation=0,enabled=false;
  const run=(action:'poll'|'clear'|Device,expected?:Toggle)=>page.executeJavaScriptInIsolatedWorld(worldId,[
    {code:script+'('+JSON.stringify(url)+','+JSON.stringify(action)+','+JSON.stringify(expected??null)+')'}
  ]) as Promise<Snapshot>;
  const refresh=async(action:'poll'|Device,expected?:Toggle)=>{
    if(!enabled||page.isDestroyed())return;
    const token=++generation;
    clearTimeout(timer);
    const status=await run(action,expected).catch(()=>({speaker:false,mic:null,camera:null}));
    if(generation!==token)return;
    update(status);
    timer=setTimeout(()=>void refresh('poll'),action==='poll'?300:80);
  };
  return {
    toggle(device:Device,state:Toggle){if(state)void refresh(device,state)},
    enable(value:boolean){
      if(enabled===value)return;
      enabled=value;
      if(enabled){void refresh('poll');return}
      ++generation;
      clearTimeout(timer);
      if(!page.isDestroyed())void run('clear').catch(()=>{});
      update({speaker:false,mic:null,camera:null});
    }
  };
}
