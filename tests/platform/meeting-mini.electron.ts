import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { app, BaseWindow, BrowserWindow, protocol, screen, session, webContents } from 'electron';
import { createPlatform } from '../../src/main/platform';
import { meetingSite } from '../../src/main/platform/meeting-mini';
import type { BrowserState } from '../../src/renderer/api';

async function run(){
  app.setPath('userData',__dirname);
  app.setPath('sessionData',join(__dirname,'Chromium'));
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([{scheme:'mini-fixture',privileges:{standard:true,secure:true}}]);
  await app.whenReady();
  const html=()=>new Response('<!doctype html><title>Fixture</title><body>Offline call</body>',{headers:{'Content-Type':'text/html'}});
  session.defaultSession.protocol.handle('mini-fixture',html);
  const platform=createPlatform({
    dataRoot:__dirname,hiddenTestWindow:true,preloadPath:join(__dirname,'preload.cjs'),
    credentialPreloadPath:join(__dirname,'meeting.cjs'),extensionPreloadPath:resolve('src/preload/extension-context-menu.cjs'),
    shellUrl:'mini-fixture://app/index.html',locale:async()=> 'sv',notify:()=>{},configureSession:ses=>ses.protocol.handle('https',html)
  });
  const room='https://meet.google.com/abc-defg-hij';
  assert.equal(meetingSite(room),'Google Meet');
  assert.equal(meetingSite('https://teams.microsoft.com/v2/'),'Teams');
  assert.equal(meetingSite('https://us02web.zoom.us/wc/123/join'),'Zoom');
  for(const blocked of ['https://meet.google.com/','https://meet.google.com.invalid/abc-defg-hij','http://meet.google.com/abc-defg-hij','https://notzoom.us/wc/123'])assert.equal(meetingSite(blocked),undefined);
  try {
    const parent=await platform.openWindow();
    const shell=webContents.getAllWebContents().find(platform.owns)!;
    const call=(op:string,args?:unknown)=>platform.handle(shell,'browser.'+op,args);
    const state=()=>call('state') as Promise<BrowserState>;
    await call('viewport',{x:0,y:80,width:900,height:520});
    await call('navigate',{url:room});
    const page=platform.context(shell).activeContents!;
    if (page.isLoadingMainFrame())await once(page,'did-finish-load');
    const id=(await state()).activeId;
    assert.equal((await state()).tabs[0].miniAvailable,true);
    const zoom=page.getZoomFactor();
    await page.executeJavaScript('window.sessionMarker=42');
    const mini=()=>BrowserWindow.getAllWindows().find(w=>w!==parent);
    await call('open',{});
    assert.equal(mini(),undefined,'No auto popup on an idle meeting page');
    const other=(await state()).activeId;
    await call('select',{id});
    await call('tabAction',{id,action:'meeting-mini'});
    const preview=mini()!;
    assert.ok(preview && preview.isAlwaysOnTop() && preview.isResizable() && !preview.isVisible());
    assert.ok(preview.contentView.children.some(v=>'webContents' in v && v.webContents===page));
    assert.notEqual((await state()).activeId,id);
    assert.equal((await state()).tabs[0].miniOpen,true);
    assert.ok(page.getZoomFactor()<zoom);
    if (preview.webContents.isLoadingMainFrame())await once(preview.webContents,'did-finish-load');
    assert.equal(await preview.webContents.executeJavaScript('document.getElementById("back").textContent'),'Tillbaka till fliken');
    const meetingView=preview.contentView.children.find(v=>'webContents' in v && v.webContents===page)!;
    const [minW,minH]=preview.getMinimumSize();
    assert.ok(minW<=164 && minH<=120);
    for (const [w,h,top] of [[160,116,26],[190,315,26],[480,150,26],[310,230,26],[496,342,38],[160,116,26]]) {
      preview.setSize(w,h);
      for (let i=0;i<50;i++){
        if (meetingView.getBounds().y===top && await preview.webContents.executeJavaScript('document.querySelector("header").offsetHeight')===top) break;
        await wait(20);
      }
      const [cw,ch]=preview.getContentSize();
      const bounds=meetingView.getBounds();
      assert.equal(bounds.y,top);
      assert.ok(Math.abs(bounds.width-(cw-2))<=2 && Math.abs(bounds.height-(ch-top-1))<=2);
      assert.ok(Math.abs(page.getZoomFactor()-Math.max(.25,Math.min(1,(cw-2)/800,(ch-top-1)/440)))<.01);
      assert.deepEqual(await preview.webContents.executeJavaScript(`(()=>{
        const buttons=[...document.querySelectorAll('button:not([hidden])')];
        return [document.querySelector('header').offsetHeight,buttons.length,buttons.every(b=>{
          const r=b.getBoundingClientRect();
          return !!b.ariaLabel && r.width>=24 && r.height>=22 && r.left>0 && r.right<=innerWidth && r.bottom<=document.querySelector('header').offsetHeight;
        }),document.body.scrollWidth<=innerWidth];
      })()`),[top,2,true,true]);
    }
    preview.emit('resized');
    const preferred=preview.getSize();
    assert.ok(preferred[0]<170 && preferred[1]<126);
    console.log('Compact meeting window',preferred,'zoom',page.getZoomFactor());
    // No real devices or pointer input. One of the three synthetic tiles
    // arrives via a real WebRTC receiver, with no external ICE servers.
    const cursor=screen.getCursorScreenPoint;
    screen.getCursorScreenPoint=()=>({x:-100000,y:-100000});
    const read=(code:string)=>page.executeJavaScriptInIsolatedWorld(1641,[{code}]);
    const header=(code:string)=>preview.webContents.executeJavaScript(code);
    const until=async(check:()=>Promise<boolean>,what:string)=>{
      for(let n=0;n<80;n++){if(await check())return;await wait(50)}
      assert.fail(what);
    };
    await page.executeJavaScript(`(async()=>{
      document.body.innerHTML='<button data-is-muted="false" aria-label="Stäng av mikrofonen (Ctrl + d)">Mic</button><button data-is-muted="true" aria-label="Slå på kameran (Ctrl + e)">Camera</button>';
      window.calls=[0,0];
      document.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{
        calls[i]++;
        b.dataset.isMuted=String(b.dataset.isMuted!=='true');
      });
      for(const [i,color] of ['red','blue','green'].entries()){
        const tile=document.createElement('div');
        tile.dataset.participantId=String(i);
        if(i===2)tile.dataset.isSelf='true';
        tile.dataset.isSpeaking=String(i>0);
        const v=document.createElement('video'),c=document.createElement('canvas');
        v.width=i===1?80:180;
        tile.append(v);
        document.body.append(tile);
        const ctx=c.getContext('2d');
        v.muted=true;v.srcObject=c.captureStream(10);
        const draw=()=>{ctx.fillStyle=color;ctx.fillRect(0,0,300,150)};
        draw();setInterval(draw,100);
        if(i===1){
          const tx=new RTCPeerConnection({iceServers:[]}),rx=new RTCPeerConnection({iceServers:[]});
          window.peers=[tx,rx];
          const stream=v.srcObject;
          tx.addTrack(stream.getVideoTracks()[0],stream);
          const exchange=async(from,to,description)=>{
            await from.setLocalDescription(description);
            if(from.iceGatheringState!=='complete')await new Promise(resolve=>{
              from.onicegatheringstatechange=()=>{if(from.iceGatheringState==='complete')resolve()};
            });
            await to.setRemoteDescription(from.localDescription);
          };
          await exchange(tx,rx,await tx.createOffer());
          await exchange(rx,tx,await rx.createAnswer());
          v.srcObject=new MediaStream([rx.getReceivers()[0].track]);
        }
        await v.play();
      }
    })()`);
    const picked=(i:number)=>read(`!!window.meetingMirror && meetingMirror.video.readyState>=2 &&
      meetingMirror.video.muted && meetingMirror.video.srcObject.getTracks().length===1 &&
      meetingMirror.video.srcObject.getTracks()[0]===document.querySelectorAll('video')[${i}].srcObject.getTracks()[0]`);
    await until(async()=>meetingView.getBounds().y<=2&&await picked(1),'speaker should fill mini');
    assert.equal(await read(`(()=>{
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      ctx.drawImage(meetingMirror.video,0,0);
      const [r,g,b]=ctx.getImageData(10,10,1,1).data;
      return b>170&&r<70&&g<70;
    })()`),true,'blue remote frame reached mini');
    assert.equal(await page.executeJavaScript('window.meetingMirror'),undefined);
    screen.getCursorScreenPoint=()=>{const {x,y}=preview.getContentBounds();return {x:x+10,y:y+42}};
    await until(async()=>meetingView.getBounds().y===26&&await header('!mic.hidden&&!camera.hidden&&!mic.disabled&&!camera.disabled'),'hover toolbar');
    assert.deepEqual(await header(`[mic.title,camera.title,[...document.querySelectorAll('button')].every(b=>{
      const r=b.getBoundingClientRect();return r.width>=24&&r.left>=0&&r.right<=innerWidth&&r.height>=22
    })]`),['Stäng av mikrofonen','Slå på kameran',true]);
    await header('mic.click()');
    await until(()=>header("mic.title==='Slå på mikrofonen'&&!mic.disabled"),'mic status');
    await header('camera.click()');
    await until(()=>header("camera.title==='Stäng av kameran'&&!camera.disabled"),'camera status');
    assert.deepEqual(await page.executeJavaScript('calls'),[1,1]);
    await page.executeJavaScript(`document.querySelectorAll('[data-participant-id]').forEach((el,i)=>el.dataset.isSpeaking=String(i===0))`);
    await until(()=>picked(0),'second speaker');
    await page.executeJavaScript(`document.querySelectorAll('[data-participant-id]').forEach((el,i)=>{
      el.dataset.isSpeaking='false';
      el.style.outline=i===1?'3px solid rgb(138,180,248)':'none';
    })`);
    await until(()=>picked(1),'visual speaker ring');
    await page.executeJavaScript(`document.querySelector('[data-participant-id]').dataset.isSpeaking='true'`);
    await until(()=>picked(0),'explicit speech takes priority');
    await page.executeJavaScript(`document.body.append(document.querySelector('button').cloneNode(true))`);
    await until(()=>header('mic.disabled&&!camera.disabled'),'ambiguous mic disabled');
    await page.executeJavaScript('document.body.lastElementChild.remove()');
    await until(()=>header('!mic.disabled'),'mic available again');
    screen.getCursorScreenPoint=()=>({x:-100000,y:-100000});
    await until(async()=>meetingView.getBounds().y<=2,'toolbar hides on leave');
    preview.setSize(496,342);
    await until(()=>read('!window.meetingMirror'),'remove on expand');
    assert.equal(await page.executeJavaScript("[...document.querySelectorAll('video')].every(v=>v.srcObject.getTracks()[0].readyState==='live')"),true);
    preview.setSize(160,116);
    await until(()=>picked(0),'shrink back');
    screen.getCursorScreenPoint=cursor;
    console.log('Speaker follow, self exclusion, hover, Swedish mic/camera, resize and stream continuity passed.');
    await preview.webContents.executeJavaScript('document.getElementById("back").click()').catch(()=>{});
    for(let n=0;n<40&&mini();n++)await wait(30);
    assert.equal((await state()).activeId,id);
    assert.equal(platform.context(shell).activeContents,page);
    assert.equal(await page.executeJavaScript('sessionMarker'),42);
    assert.equal(await read('!window.meetingMirror'),true);
    await page.executeJavaScript('peers.forEach(p=>p.close())');
    assert.equal(page.getZoomFactor(),zoom);
    assert.equal(mini(),undefined);
    // Simulate a live, audible call and another application taking focus.
    page.isCurrentlyAudible=()=>true;
    parent.isFocused=()=>false;
    parent.emit('blur');
    await wait(550);
    assert.ok(mini());
    assert.ok(mini()!.getSize().every((size,i)=>Math.abs(size-preferred[i])<=6));
    parent.isFocused=()=>true;
    parent.emit('focus');
    assert.equal(mini(),undefined);
    await call('select',{id:other});
    assert.ok(mini());
    mini()!.close();
    await wait(100);
    assert.equal(mini(),undefined);
    assert.equal((await state()).activeId,other);
    await call('select',{id});
    await call('select',{id:other});
    assert.equal(mini(),undefined,'Dismissal must stick for this page');
    await call('select',{id});
    await call('tabAction',{id,action:'meeting-mini'});
    assert.ok(mini());
    await page.loadURL('https://outside.invalid/');
    assert.equal(mini(),undefined);
    assert.equal((await state()).tabs[0].miniAvailable,false);
    await call('select',{id});
    await page.loadURL(room);
    await call('tabAction',{id,action:'meeting-mini'});
    assert.ok(mini());
    await call('close',{id});
    assert.equal(mini(),undefined);
    assert.equal(BaseWindow.getAllWindows().length,1);
    console.log('Mini window passed: origin checks, inactive page, manual, blur, focus, tab, restore, dismiss, navigation, close, zoom and original document.');
  } finally {platform.dispose()}
}
void run().then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});
