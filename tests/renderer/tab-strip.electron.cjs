const assert = require('node:assert/strict');
const path = require('node:path');
const wait = require('node:timers/promises').setTimeout;
const root = path.resolve(__dirname, '../..');
if (!process.versions.electron) {
  const { electron } = require('../../engine-lock.json');
  const result = require('node:child_process').spawnSync(path.join(root, '.cache/electron', electron, 'electron.exe'),
    [__filename], { windowsHide: true, stdio: 'inherit', timeout: 45000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BaseWindow, webContents } = require('electron');
app.setAppPath(root);
process.argv.push('--temporary-profile','--hidden-test-window','--offscreen-shell','--locale=sv');
require(path.join(root, 'dist/main.cjs'));
async function until(label, fn) {
  for (let i=0;i<80;i++) { const value=await fn(); if(value) return value; await wait(70); }
  throw Error('Timed out: '+label);
}
(async()=>{
  const shell=await until('shell',()=>webContents.getAllWebContents().find(c=>c.getURL()==='sapifortis://app/index.html'));
  const win=BaseWindow.getAllWindows()[0];
  assert(!win.isVisible());
  win.setContentSize(1250,810);
  const js=code=>shell.executeJavaScript(code,true);
  const click=async selector=>{
    await until(selector,()=>js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');if(el&&!el.disabled){el.click();return true}})()'));
    await wait(160);
  };
  const call=(action,payload={})=>js('window.sapifortis.invoke('+JSON.stringify(action)+','+JSON.stringify(payload)+')');
  const tabs=async()=> (await call('browser.state')).tabs;
  const shot=async name=>{
    if (process.env.SAPIFORTIS_TAB_SHOTS) require('fs').writeFileSync(path.join(root,'.cache',name+'.png'),(await shell.capturePage()).toPNG());
  };
  await click('.onboard-choices button[lang=sv]');
  await click('.onboarding .primary');
  await wait(400);
  for(let i=0;i<3;i++) await call('browser.open');
  await wait(300);
  const ids=(await tabs()).map(t=>t.id);
  const tab=id=>'.tab[data-tab-id="'+id+'"]';
  const rect=sel=>js('document.querySelector('+JSON.stringify(sel)+').getBoundingClientRect().toJSON()');
  const drag=async (id,sel,vertical=false)=>{
    const a=await rect(tab(id)+' .tab-select'), b=await rect(sel);
    const x=a.x+a.width*.4,y=a.y+a.height*.5;
    const dx=b.x+b.width*(vertical?.5:.78)-x,dy=b.y+b.height*(vertical?.8:.5)-y;
    for(let i=0;i<=7;i++){
      const type=!i?'mouseDown':i===7?'mouseUp':'mouseMove';
      shell.sendInputEvent({type,button:'left',clickCount:1,modifiers:i===7?[]:['leftButtonDown'],
        x:Math.round(x+dx*i/6),y:Math.round(y+dy*i/6)});
      await wait(40);
    }
    await wait(250);
  };
  const context=async id=>{
    await js('document.querySelector('+JSON.stringify(tab(id))+').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}))');
    await until('menu',()=>js('!!document.querySelector(".tab-options")'));
  };
  const input=async text=>js('(()=>{const i=document.querySelector(".tab-options input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(i,'+JSON.stringify(text)+');i.dispatchEvent(new Event("input",{bubbles:true}))})()');
  await drag(ids[0],tab(ids[2]));
  assert.deepEqual((await tabs()).map(t=>t.id),[ids[1],ids[2],ids[0],ids[3]]);
  await context(ids[1]);
  await input('Projekt');
  await click('.tab-palette button[aria-label="Turkos"]');
  await click('.tab-options .primary');
  await drag(ids[0],'.tab-group-chip');
  assert.deepEqual((await tabs()).map(t=>t.group),['Projekt','Projekt',undefined,undefined]);
  await context(ids[1]);
  await input('Forskning');
  await click('.tab-palette button[aria-label="Orange"]');
  await click('.tab-options .primary');
  assert.deepEqual((await tabs()).slice(0,2).map(t=>[t.group,t.tabColor]),[['Forskning','Orange'],['Forskning','Orange']]);
  await click('.tab-group-chip');
  assert.equal(await js('document.querySelectorAll(".tab-strip .tab").length'),2);
  await click('.tab-group-chip');
  await context(ids[2]);
  await click('.tab-palette button[aria-label="Blå"]');
  await click('.tab-options .primary');
  assert.equal((await tabs())[2].tabColor,'Blue');
  await context(ids[1]);
  await shot('tab-colors');
  await js('document.querySelector(".menu-layer").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}))');
  await wait(180);
  await call('browser.tabAction',{action:'vertical'});
  await wait(320);
  await drag(ids[2],tab(ids[3]),true);
  assert.equal((await tabs())[3].id,ids[2]);
  await call('browser.tabAction',{action:'vertical'});
  for(let i=0;i<10;i++) await call('browser.open');
  await wait(400);
  await shot('tab-many');
  const offset=()=>js('document.querySelector(".tab-strip").scrollLeft');
  const last=await offset();
  assert.ok(last>0);
  await click('.tab-scroll');
  const earlier=await offset();
  assert.ok(earlier<last);
  const r=await rect('.tab-strip');
  shell.sendInputEvent({type:'mouseWheel',x:Math.round(r.x+80),y:Math.round(r.y+16),deltaX:0,deltaY:-120});
  await wait(350);
  assert.ok(await offset()>earlier);
  console.log('PASS horizontal and vertical drag, group drop, rename, colors, collapse, overflow arrows and wheel');
  app.exit(0);
})().catch(error=>{console.error(error);app.exit(1)});
