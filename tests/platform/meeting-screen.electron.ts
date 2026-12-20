import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { appDialogs } from '../../src/main/platform/app-dialog';
import { app, BrowserWindow, desktopCapturer, protocol, session, webContents } from 'electron';
import { createPlatform } from '../../src/main/platform';
import type { BrowserState } from '../../src/renderer/api';

async function run() {
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname,'Chromium'));
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([{scheme:'screen-fixture',privileges:{standard:true,secure:true}}]);
  await app.whenReady();
  const html = () => new Response('<!doctype html><title>Local meeting</title><body></body>',{headers:{'Content-Type':'text/html'}});
  session.defaultSession.protocol.handle('screen-fixture',html);
  let locale='sv';
  const platform = createPlatform({
    locale:async()=>locale,
    dataRoot: __dirname, hiddenTestWindow:true, preloadPath:join(__dirname,'preload.cjs'),
    credentialPreloadPath:join(__dirname,'meeting.cjs'),
    extensionPreloadPath:resolve('src/preload/extension-context-menu.cjs'),shellUrl:'screen-fixture://app/index.html',
    notify:()=>{},configureSession:partition=>partition.protocol.handle('https',html),
  });
  try {
    const parent = await platform.openWindow();
    parent.isVisible = parent.isFocused = () => true;
    const shell=webContents.getAllWebContents().find(platform.owns)!;
    const call = (name:string,args?:unknown) => platform.handle(shell,'browser.'+name,args);
    const state = () => call('state') as Promise<BrowserState>;
    await call('viewport',{x:0,y:90,width:960,height:520});
    await call('navigate',{url:'https://meet.google.com/abc-defg-hij'});
    const page=platform.context(shell).activeContents!;
    if (page.isLoadingMainFrame()) await once(page,'did-finish-load');
    // Only offer synthetic IDs. The native capture callback can receive only
    // the local test page, never a screen or another application's window.
    desktopCapturer.getSources = async opts => ['A','B'].map(name =>
      ({id:opts.types[0]+'-'+name,display_id:'fixture-'+name,name} as Electron.DesktopCapturerSource));
    let picker = 0, choice = 0, withAudio = false, loopback = false, group=2, modal=false;
    parent.isFocused=()=>!modal;
    appDialogs.showMessageBox=async (_win,opts?:Electron.MessageBoxOptions)=>{
      console.error(opts?.detail);
      return {response:0,checkboxChecked:false};
    };
    let source: BrowserWindow | undefined;
    let selected = '';
    app.on('session-created',ses=>{
      const register = ses.setDisplayMediaRequestHandler.bind(ses);
      ses.setDisplayMediaRequestHandler = handler => register(handler && ((request,reply) =>
        handler(request,streams=>{
          if (!streams?.video) return reply(null);
          if (!('id' in streams.video)) {
            assert.equal(streams.video.url,'https://tab.invalid/');
            assert.equal(streams.audio,streams.video);
            selected='tab';
            return reply(streams);
          }
          selected = streams.video.id;
          loopback=streams.audio==='loopback';
          reply(loopback ? {video:page.mainFrame,audio:page.mainFrame} : {video:page.mainFrame});
        })));
    });
    app.on('browser-window-created',(_event,win)=>{
      if (win.isModal()) {
        win.show=()=>{
          assert.equal(win.webContents.getURL(),'https://picker.invalid/');
          modal=true;
          win.isFocused=()=>true;
          win.once('closed',()=>{modal=false});
          picker++;
          void win.webContents.executeJavaScript(`(()=>{
            const tabs=document.querySelectorAll('[role=tab]');
            if(tabs.length!==3 || !document.querySelector('#share').disabled) throw Error('Initial picker state');
            tabs[${group}].click();
            const items=document.querySelectorAll('.card:not([hidden])');
            if (!${choice}) return document.querySelector('#cancel').click();
            if (${withAudio}) document.querySelector('#audio').click();
            items[${choice}-1].click();
            document.querySelector('#share').click();
          })()`);
        };
        return;
      }
      if (win.getTitle()!=='Sapifortis · Google Meet' || win.isResizable()) return;
      source=win;
      win.showInactive = () => {};
      // Mix a test tone into the local fixture only, without speaker output.
      if (withAudio) {
        const execute = win.webContents.executeJavaScript.bind(win.webContents);
        win.webContents.executeJavaScript = async (code,gesture) => {
          if (!code.includes('getDisplayMedia')) return execute(code,gesture);
          await execute(`const capture = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
            navigator.mediaDevices.getDisplayMedia=async options=>{
              const s=await capture(options);
              if (!s.getAudioTracks().length) throw Error('No test audio track');
              const ctx=window.testCtx=new AudioContext(), out=ctx.createMediaStreamDestination();
              const tone=ctx.createOscillator();tone.frequency.value=440;tone.connect(out);tone.start();
              await ctx.resume();
              return new MediaStream([...s.getVideoTracks(),...out.stream.getAudioTracks()]);
            };void 0`,true);
          return execute(code,gesture);
        };
      }
    });
    await page.executeJavaScript('document.body.style.background="#00f040";void 0');
    assert.equal(await page.executeJavaScript("navigator.mediaDevices.getDisplayMedia().catch(e=>e.name)"),'InvalidStateError');
    assert.equal(picker,0);
    // Present a copy to a second endpoint, as a conferencing app does.
    // An ontrack event or local preview alone cannot establish delivery.
    const present = () => page.executeJavaScript(`(async()=>{
      const sender = new RTCPeerConnection({iceServers:[]}), receiver = new RTCPeerConnection({iceServers:[]});
      const stream = window.presenting.clone();
      const copy = stream.getVideoTracks()[0];
      const audio = stream.getAudioTracks()[0];
      const output = new MediaStream();
      const player = document.createElement('video');
      player.muted=true;
      const exchange=async (from,to,description)=>{
        await from.setLocalDescription(description);
        if(from.iceGatheringState!=='complete')await new Promise(resolve=>{
          from.onicegatheringstatechange=()=>{if(from.iceGatheringState==='complete')resolve()}
        });
        await to.setRemoteDescription(from.localDescription);
      };
      let ctx;
      try{
        await copy.applyConstraints({width:{ideal:1280},height:{ideal:720},frameRate:{max:15}});
        receiver.ontrack=e=>output.addTrack(e.track);
        const videoSender=sender.addTransceiver('video',{direction:'sendonly',streams:[stream]}).sender;
        await videoSender.replaceTrack(copy);
        if(audio)sender.addTrack(audio,stream);
        await exchange(sender,receiver,await sender.createOffer());
        await exchange(receiver,sender,await receiver.createAnswer());
        player.srcObject=output;
        await player.play();
        const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
        g.drawImage(player,0,0);
        const pixel=g.getImageData(100,100,1,1).data;
        let signal=false;
        if(audio){
          ctx=new AudioContext();
          await ctx.resume();
          const meter=ctx.createAnalyser();
          ctx.createMediaStreamSource(output).connect(meter);
          const samples=new Float32Array(meter.fftSize);
          for(let n=0;n<40&&!signal;n++){
            meter.getFloatTimeDomainData(samples);
            signal=samples.some(x=>Math.abs(x)>.01);
            if(!signal)await new Promise(r=>setTimeout(r,50));
          }
        }
        return [player.videoWidth>0 && pixel[1]>160 && pixel[0]<70,signal];
      } finally {
        if(ctx)await ctx.close();
        sender.close();receiver.close();player.srcObject=null;
        stream.getTracks().forEach(t=>t.stop());
      }
    })()`,true);
    const share = () => page.executeJavaScript(`MediaDevices.prototype.getDisplayMedia.call(navigator.mediaDevices,{video:true,audio:true})
      .then(async s=>{window.track=s.getVideoTracks()[0];window.sound=s.getAudioTracks()[0];window.ended=false;track.onended=()=>window.ended=true;
        window.first=track.getSettings();window.presenting=s;
        const copy=track.clone();window.copySettings=copy.getSettings();
        try {
          await copy.applyConstraints({width:{ideal:1280},frameRate:{max:15}});
          await track.applyConstraints({width:{ideal:1280},frameRate:{max:30}});
        } catch(e){throw Error(e.name+' '+e.message+' '+e.constraint)} finally {copy.stop()}
        const v=document.createElement('video');v.muted=true;v.srcObject=s;v.style.width='1px';document.body.appendChild(v);await v.play();
        const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
        ctx.drawImage(v,0,0);const pixel=ctx.getImageData(100,100,1,1).data;
        v.remove();return [track.readyState,s.getAudioTracks().length,v.videoWidth>0,pixel[1]>160 && pixel[0]<70]},
        e=>e.name)`,true);
    assert.equal(await share(),'NotAllowedError');
    assert.equal(picker,1);
    assert.equal(source,undefined);
    choice=2;
    const result = await share();
    assert.equal(await page.executeJavaScript("first.width>0 && first.height>0 && copySettings.width===first.width && copySettings.displaySurface==='monitor'"),true);
    assert.equal(selected,'screen-B');
    assert.equal(await page.executeJavaScript("track.getSettings().displaySurface"),'monitor');
    assert.equal(loopback,false);
    assert.deepEqual(result,['live',0,true,true]);
    assert.ok((await state()).tabs[0].access?.includes('screen'));
    assert.equal(picker,2);
    assert.deepEqual(await present(),[true,false]);
    const control = source as unknown as BrowserWindow;
    const toggleBar=async (bar:BrowserWindow,compact:boolean,label:string)=>{
      const wc=bar.webContents;
      await wc.executeJavaScript("document.querySelector('#toggle').click()");
      for(let n=0;n<60;n++){
        if(await wc.executeJavaScript("document.querySelector('#toggle').getAttribute('aria-expanded')")==String(!compact))break;
        await new Promise(r=>setTimeout(r,25));
      }
      assert.equal(bar.getBounds().width<300,compact);
      assert.deepEqual(await wc.executeJavaScript(`[
        document.querySelector('#toggle').innerText.trim(),
        document.querySelector('#stop').getBoundingClientRect().width>0,
        document.body.scrollWidth<=innerWidth && document.body.scrollHeight<=innerHeight
      ]`),[label,!compact,true]);
      assert.equal(await page.executeJavaScript("window.track.readyState"),'live');
      assert.ok((await state()).tabs[0].access?.includes('screen'));
    };
    assert.equal(await control.webContents.executeJavaScript("document.querySelector('#stop').innerText"),'Sluta dela');
    const bounds=control.getBounds();
    for(let n=0;n<3;n++){
      await toggleBar(control,true,'Expandera');
      await toggleBar(control,false,'Dölj');
      assert.deepEqual(control.getBounds(),bounds);
    }
    const callId=(await state()).activeId;
    const beforeMiniZoom=page.getZoomFactor();
    await call('open',{});
    assert.ok((await state()).tabs.find(t=>t.id===callId)?.miniOpen);
    const floating=BrowserWindow.getAllWindows().find(w=>w.contentView.children.some(v=>'webContents' in v && v.webContents===page))!;
    floating.setSize(160,116);
    for(let i=0;i<50 && page.getZoomFactor()>.26;i++)await new Promise(r=>setTimeout(r,20));
    assert.ok(page.getZoomFactor()<=.26);
    assert.equal(await page.executeJavaScript('window.track.readyState'),'live');
    await call('select',{id:callId});
    assert.equal(page.getZoomFactor(),beforeMiniZoom);
    assert.equal((await state()).tabs.find(t=>t.id===callId)?.miniOpen,false);
    assert.equal(await page.executeJavaScript('window.track.readyState'),'live');
    await control.webContents.executeJavaScript('document.querySelector("#stop").click()').catch(()=>{});
    for(let i=0;i<40 && !(await page.executeJavaScript('window.ended'));i++) await new Promise(r=>setTimeout(r,50));
    assert.ok(control.isDestroyed());
    assert.equal(await page.executeJavaScript('window.ended && track.readyState'),'ended');
    assert.deepEqual((await state()).tabs[0].access,[]);
    locale='tr';
    withAudio=true;
    assert.deepEqual(await share(),['live',1,true,true]);
    assert.equal(loopback,true);
    assert.equal(await page.executeJavaScript('sound.readyState'),'live');
    assert.equal(await page.executeJavaScript(`(async()=>{
      const ctx=new AudioContext(), meter=ctx.createAnalyser();
      await ctx.resume();
      const source=ctx.createMediaStreamSource(new MediaStream([sound]));
      source.connect(meter);
      const data=new Float32Array(meter.fftSize);
      try {
        for(let i=0;i<40;i++){
          meter.getFloatTimeDomainData(data);
          if(data.some(x=>Math.abs(x)>0.01))return true;
          await new Promise(r=>setTimeout(r,50));
        }
        return false;
      } finally {await ctx.close()}
    })()`,true),true);
    assert.ok((await state()).tabs[0].access?.includes('systemAudio'));
    assert.equal(picker,3);
    const second = source as unknown as BrowserWindow;
    await toggleBar(second,true,'Genişlet');
    await toggleBar(second,false,'Gizle');
    await toggleBar(second,true,'Genişlet');
    assert.deepEqual(await present(),[true,true]);
    locale='en-US';
    await page.executeJavaScript('window.track.stop()');
    for(let i=0;i<40 && !second.isDestroyed();i++) await new Promise(r=>setTimeout(r,50));
    assert.ok(second.isDestroyed());
    assert.equal(await page.executeJavaScript('sound.readyState'),'ended');
    assert.deepEqual((await state()).tabs[0].access,[]);
    assert.equal(await page.executeJavaScript(`navigator.mediaDevices.getUserMedia({
      video:{mandatory:{chromeMediaSource:'desktop',chromeMediaSourceId:'invalid-fixture'}}
    }).then(s=>{s.getTracks().forEach(t=>t.stop());return 'live'},e=>e.name)`,true),'NotAllowedError');
    assert.equal(picker,3);
    const meetingId=(await state()).activeId;
    await call('open',{url:'https://tab.invalid/'});
    const other=platform.context(shell).activeContents!;
    if (other.isLoadingMainFrame()) await once(other,'did-finish-load');
    await other.executeJavaScript('document.body.style.background="#00f040";void 0');
    await call('select',{id:meetingId});
    choice=1;
    for (group of [1,0]) {
      assert.deepEqual(await share(),['live',1,true,true]);
      assert.equal(selected,group?'window-A':'tab');
      assert.equal(await page.executeJavaScript("track.getSettings().displaySurface"),group?'window':'browser');
      assert.ok((await state()).tabs[0].access?.includes(group?'systemAudio':'tabAudio'));
      const current = source as unknown as BrowserWindow;
      await toggleBar(current,true,'Expand');
      await toggleBar(current,false,'Hide');
      await page.executeJavaScript('window.track.stop()');
      for(let i=0;i<40 && !current.isDestroyed();i++) await new Promise(r=>setTimeout(r,50));
      assert.ok(current.isDestroyed());
    }
    // A cancelled receiver must not leave the source or stop window running.
    group=2;
    withAudio=false;
    await page.executeJavaScript(`window.originalListener=window.addEventListener;
      window.addEventListener=function(type,...args){
        if(!type.endsWith('-ready'))return originalListener.call(this,type,...args);
      };void 0`);
    assert.equal(await share(),'NotAllowedError');
    await page.executeJavaScript('window.addEventListener=window.originalListener;void 0');
    const orphan=source as unknown as BrowserWindow;
    for(let i=0;i<40 && !orphan.isDestroyed();i++) await new Promise(r=>setTimeout(r,50));
    assert.ok(orphan.isDestroyed());
    assert.deepEqual((await state()).tabs[0].access,[]);
    assert.equal(picker,6);
    console.log('Offline presentation passed: hide, expand, compact audio, monitor, window, tab, cloned stream constraints, remote pixel and tone, both stops, fresh consent, legacy denied.');
  } finally {platform.dispose();}
}
void run().then(()=>app.exit(0),err=>{console.error(err);app.exit(1);});
