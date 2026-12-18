// Run after npm run build. SAPIFORTIS_TEST_CHATGPT_CRX optionally exercises the signed extension.
const assert = require('node:assert/strict');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const root = path.resolve(__dirname, '../..');
if (!process.versions.electron) {
  const { electron } = require('../../engine-lock.json');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(path.join(root,'.cache','electron',electron,'electron.exe'),
    [__filename, '--temporary-profile', '--hidden-test-window'], { env, windowsHide:true, stdio:'inherit', timeout:60000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
assert.ok(process.argv.includes('--temporary-profile') && process.argv.includes('--hidden-test-window'));
const { app, BaseWindow, dialog, webContents } = require('electron');
// A fully occluded test window otherwise stops delivering compositor frames on Windows.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.setAppPath(root);
require('../../dist/main.cjs');
const server = require('node:http').createServer((req,res) => {
  res.writeHead(200, { 'Content-Type':'text/html' });
  res.end('<title>Pane fixture</title><main>Local test</main>');
});
async function until(label, read) {
  for (let i = 0; i < 180; i++) {
    const result = await read();
    if (result) return result;
    await wait(40);
  }
  throw Error('Timed out waiting for ' + label);
}
async function run() {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const shell = await until('browser', () => webContents.getAllWebContents().find(w => w.getURL()==='sapifortis://app/index.html'));
  const win = BaseWindow.getAllWindows().find(w => w.contentView.children.some(v => v.webContents===shell));
  win.setContentSize(1600,850);
  win.setSkipTaskbar(true);
  win.setIgnoreMouseEvents(true);
  win.setOpacity(0.01);
  win.showInactive();
  const js = code => shell.executeJavaScript(code);
  const call = (name,payload={}) => js('sapifortis.invoke('+JSON.stringify(name)+','+JSON.stringify(payload)+')');
  await until('bridge',()=>js("!!window.sapifortis && !!document.querySelector('.app-shell')"));
  await call('prefs.update',{values:{locale:'tr',shellZoom:100}});
  await until('first run',()=>js("!document.querySelector('.onboarding') && document.documentElement.lang==='tr'"));
  await call('browser.navigate',{url:origin+'/one'});
  const view = suffix => win.contentView.children.find(v => v.getVisible() && v.webContents?.getURL()===origin+suffix);
  await until('first page',()=>view('/one'));
  shell.debugger.attach('1.3');
  const read = pane => js(`(() => {
    const node=document.querySelector('.pane-separator[data-pane="${pane}"]');
    if(!node)return null;
    const box=node.getBoundingClientRect();
    return {x:Math.round(box.left+box.width/2),y:Math.round(box.top+box.height/2),width:Number(node.ariaValueNow)};
  })()`);
  const mouse = (type,x,y,buttons,clickCount=1) => shell.debugger.sendCommand('Input.dispatchMouseEvent',
    {type,x,y,button:'left',buttons,clickCount});
  async function drag(pane,delta) {
    await js("window.panePainted=false;requestAnimationFrame(()=>requestAnimationFrame(()=>window.panePainted=true));void 0");
    await until(pane+' paint',()=>js("window.panePainted"));
    const {x,y,width}=await until(pane,()=>read(pane));
    assert.equal(await js(`document.elementFromPoint(${x},${y})?.dataset.pane`),pane);
    await shell.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none',buttons:0});
    await mouse('mousePressed',x,y,1);
    assert.equal(await js(`document.activeElement?.dataset.pane`),pane);
    await mouse('mouseMoved',x+Math.round(delta/2),y,1);
    await until(pane+' live resize',async()=> (await read(pane))?.width===width+(pane==='split'?1:-1)*Math.round(delta/2));
    await mouse('mouseMoved',x+delta,y,1);
    await mouse('mouseReleased',x+delta,y,0);
    await wait(120);
    const result=await read(pane);
    console.log(pane,width,'->',result?.width);
    return result?.width;
  }
  async function reset(pane) {
    const {x,y}=await read(pane);
    for(const n of [1,2]) {
      await mouse('mousePressed',x,y,1,n);
      await mouse('mouseReleased',x,y,0,n);
    }
    await wait(100);
  }
  const toggle = () => js("document.querySelector('.dock-toggle').click()");
  await toggle();
  const initialDock = (await until('dock',()=>read('dock'))).width;
  const dock = await drag('dock',-180);
  assert.equal(dock,initialDock+180);
  assert.ok(Math.abs(await js("document.querySelector('.tools-dock').getBoundingClientRect().width")-dock)<1);
  await toggle();
  await until('dock closed',async()=>!await read('dock'));
  await toggle();
  assert.equal((await until('dock reopened',()=>read('dock'))).width,dock);
  await reset('dock');
  assert.equal((await read('dock')).width,initialDock);
  await toggle();
  for (const pane of ['ai','research']) {
    if (pane==='ai') await js("document.querySelector('.nav-row .narrow-secondary').click()");
    else {
      await js("document.querySelector('[aria-label=\"Tarayıcı menüsü\"]').click()");
      await until('research menu',()=>js("[...document.querySelectorAll('.browser-menu button')].some(b=>b.textContent.includes('Kaynak araştırması'))"));
      await js("[...document.querySelectorAll('.browser-menu button')].find(b=>b.textContent.includes('Kaynak araştırması')).click()");
    }
    const before=(await until(pane,()=>read(pane))).width;
    assert.equal(await drag(pane,-120),before+120);
    assert.ok(Math.abs(await js(`document.querySelector('.panel-${pane}').getBoundingClientRect().width`)-before-120)<1);
    await reset(pane);
    assert.equal((await read(pane)).width,before);
    await js(`document.querySelector('.panel-${pane} .panel-header button').click()`);
    await until('sheet closed',async()=>!await read(pane));
  }
  const opened=await call('browser.open',{url:origin+'/two',background:true});
  const second=opened.tabs.find(tab=>tab.id!==opened.activeId);
  await call('browser.tabAction',{action:'split',id:second.id});
  await until('split pages',()=>view('/two'));
  const initialSplit=(await until('split',()=>read('split'))).width;
  assert.equal(await drag('split',-185),initialSplit-185);
  assert.equal(view('/one').getBounds().width,initialSplit-185);
  assert.equal(view('/two').getBounds().x,initialSplit-185+10);
  await call('browser.tabAction',{action:'unsplit'});
  await until('split closed',async()=>!await read('split'));
  await call('browser.tabAction',{action:'split',id:second.id});
  await until('split restored',()=>view('/one').getBounds().width===initialSplit-185);
  await until('split handle restored',()=>read('split'));
  await reset('split');
  assert.equal(view('/one').getBounds().width,initialSplit);
  const crx=process.env.SAPIFORTIS_TEST_CHATGPT_CRX;
  if(crx) {
    const id='hehggadaopoacecdllhhajmbjkdcmajg';
    const {showOpenDialog,showMessageBox}=dialog;
    try {
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path.resolve(crx)]});
      const candidate=await call('extensions.install',{source:'store-crx',url:'https://chromewebstore.google.com/detail/chatgpt/'+id});
      assert.equal(candidate.id,id);
      assert.equal(candidate.publisher,true);
      dialog.showMessageBox=async(_w,o)=>({response:o?.title==='Extension permissions'&&o.detail?.includes('ID '+id)?1:0,checkboxChecked:false});
      await call('extensions.permission',{id,mode:'all-sites',token:candidate.token});
      console.log('Signed ChatGPT',candidate.version);
    } finally { Object.assign(dialog,{showOpenDialog,showMessageBox}); }
    const open=()=>call('extensions.open',{id,surface:'sidebar'});
    const panel=()=>win.contentView.children.find(v=>v.getVisible()&&v.webContents?.getURL()==='chrome-extension://'+id+'/codex-work-sidepanel.html');
    await open();
    const initial=(await until('extension',()=>read('extension'))).width;
    const resized=await drag('extension',-230);
    assert.equal(resized,initial+230);
    assert.equal(panel().getBounds().width,resized);
    await until('extension viewport',async()=>await panel().webContents.executeJavaScript('innerWidth')===resized);
    assert.equal(view('/two').getBounds().x+view('/two').getBounds().width+10,panel().getBounds().x);
    await call('extensions.closeSidePanel');
    await until('extension closed',async()=>!await read('extension'));
    await open();
    await until('restored size',()=>panel()?.getBounds().width===resized);
    await toggle();
    await until('three separators',()=>js("document.querySelectorAll('.pane-separator').length===3"));
    await until('combined layout',()=>panel()?.getBounds().width<resized);
    assert.ok(view('/one').getBounds().width>=200 && view('/two').getBounds().width>=200);
    assert.equal(view('/two').getBounds().x+view('/two').getBounds().width+10,panel().getBounds().x);
    await toggle();
    await until('unclamped size',()=>panel()?.getBounds().width===resized);
    await until('unclamped handle',async()=>(await read('extension'))?.width===resized);
    await reset('extension');
    assert.equal(panel().getBounds().width,initial);
    await call('browser.tabAction',{action:'unsplit'});
    await until('split closed',async()=>!await read('split'));
    await js("document.querySelector('[data-pane=extension]').focus()");
    const key=async(key,windowsVirtualKeyCode)=>{
      for (const type of ['rawKeyDown','keyUp']) await shell.debugger.sendCommand('Input.dispatchKeyEvent',{type,key,windowsVirtualKeyCode});
    };
    await key('End',35);
    await until('75% maximum',()=>panel().getBounds().width===Math.floor(win.getContentSize()[0]*.75));
    await key('Home',36);
    await until('280 minimum',()=>panel().getBounds().width===280);
    await key('ArrowLeft',37);
    await until('keyboard resize',()=>panel().getBounds().width===290);
    await key('Enter',13);
    await until('keyboard reset',()=>panel().getBounds().width===initial);
    await call('prefs.update',{values:{shellZoom:125}});
    await wait(200);
    const handle=await read('extension');
    assert.ok(Math.abs(handle.x+5-panel().getBounds().x)<=1);
    assert.equal(await drag('extension',120),handle.width-120);
    await call('browser.open');
    await open();
    await until('home extension',()=>read('extension'));
    await wait(120);
    assert.ok(Math.abs(await js("document.querySelector('.home').getBoundingClientRect().right")+10-panel().getBounds().x)<=2);
  }
  shell.debugger.detach();
  console.log('Pane controls passed');
}
app.whenReady().then(run).then(()=>app.quit(),error=>{ console.error(error); app.exit(1); }).finally(()=>server.close());
