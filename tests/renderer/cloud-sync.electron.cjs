// Isolated Electron component test. Only the synthetic IPC contract below is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');

if (!process.versions.electron) {
  const {electron} = require('../../engine-lock.json');
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sapifortis-sync-ui-'));
  require('esbuild').buildSync({
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {CloudSync} from './src/renderer/cloud-sync';
      import {syncLabels} from './src/renderer/local-version-copy';
      import {SettingsCatalog, settingsSections} from './src/renderer/settings-catalog';
      import {LocaleContext} from './src/renderer/ui';
      import {translator} from './src/renderer/logic';
      import {supplemental} from './src/renderer/copy';
      import en from './assets/languages/core/en-US.json';
      import tr from './assets/languages/core/tr.json';
      import sv from './assets/languages/core/sv.json';
      import './src/renderer/shell.css';

      const root=createRoot(document.querySelector('#root'));
      const initial={phase:'off',selected:[],available:['bookmarks','history','passwords','addresses','tabs','appearance'],conflicts:{},busy:false,pending:false};
      let state=initial, baseline, after;
      window.calls=[];
      window.sapifortis={invoke(name,payload){
        if(payload.profile!=='fixture') throw Error('missing profile');
        if(name!=='sync.status') calls.push([name,payload]);
        const selected=payload.selected??state.selected;
        switch(name){
          case 'sync.status': break;
          case 'sync.verify':return Promise.resolve(window.deny ? {...state,issue:'consent'} : {...state,verification:'test-only'});
          case 'sync.now':case 'sync.connect':case 'sync.select':
            baseline=state;
            after={...state,provider:state.provider||payload.provider,phase:'active',selected,last:Date.UTC(2026,5,1),
              available:[...initial.available,'zoom'],local:{minutes:5,saved:Date.now(),versions:[{id:'fixture-version',time:Date.now(),categories:['bookmarks','tabs','zoom']}]}};
            if(name==='sync.now') after={...after,issue:'conflict',conflicts:{passwords:2}};
            state={...after,phase:'preview',preview:selected.map(collection=>({collection,local:12,incoming:8,conflicts:0}))};break;
          case 'sync.confirm': state=after;break;
          case 'sync.cancel': state=baseline;break;
          case 'sync.recover':break;
          case 'sync.localSettings':state={...state,local:{...state.local,minutes:payload.minutes}};break;
          case 'sync.saveLocal':case 'sync.showLocal':break;
          case 'sync.restoreLocal':
            baseline=state;
            state={...state,phase:'preview',local:{...state.local,restoring:true},preview:[{collection:payload.collection,local:2,incoming:1,removed:1,conflicts:0}]};break;
          case 'sync.resolve':state={...state,issue:undefined,conflicts:{}};break;
          case 'sync.disconnect':state=initial;break;
          default:throw Error(name);
        }
        return state;
      }};
      window.render=(locale,theme,scale)=>{
        document.documentElement.dataset.theme=theme;
        const t=translator(locale,({tr,sv})[locale]||en,en,supplemental);
        window.t=syncLabels(locale,t);
        root.render(<LocaleContext.Provider value={{locale,t}}>
          <main className="panel-settings" style={{height:'100%',overflow:'auto',padding:'10px',zoom:scale}}>
            <SettingsCatalog categories={[{...settingsSections.profiles,content:
              <CloudSync profileId="fixture" profile={{id:"fixture",label:"Fixture PC",color:"blue"}} open={url=>{window.opened=url;}}/>}]}/>
          </main>
        </LocaleContext.Provider>);
      };
      window.q=s=>document.querySelector(s);
      window.btn=label=>[...document.querySelectorAll('.cloud-sync button')].find(el=>el.textContent===t(label));
      render('en-US','midnight',1);
    `},
    jsx:'automatic',bundle:true,outfile:path.join(temp,'fixture.js'),define:{'process.env.NODE_ENV':'"production"'},
  });
  const result=require('node:child_process').spawnSync(path.join(root,'.cache','electron',electron,'electron.exe'),
    [__filename,temp,'--user-data-dir='+path.join(temp,'profile')],{windowsHide:true,stdio:'inherit',timeout:45000});
  if(result.error) throw result.error;
  process.exit(result.status??1);
}

const {app,BrowserWindow,protocol}=require('electron');
const wait=require('node:timers/promises').setTimeout;
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'fixture',privileges:{standard:true,secure:true}}]);
app.whenReady().then(async ()=>{
  const dir=path.join(root,'evidence','local','cloud-sync');
  fs.mkdirSync(dir,{recursive:true});
  const output=fs.mkdtempSync(path.join(dir,'component-'));
  console.log(output);
  protocol.handle('fixture',request=>{
    const url=new URL(request.url).pathname;
    if(url==='/') return new Response('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>',{headers:{'Content-Type':'text/html'}});
    if(/^\/fixture\.(js|css)$/.test(url)) return new Response(fs.readFileSync(path.join(process.argv[2],url)),
      {headers:{'Content-Type':url.endsWith('.css')?'text/css':'text/javascript'}});
    if(url==='/assets/icons/search.svg')return new Response(fs.readFileSync(path.join(root,url)),{headers:{'Content-Type':'image/svg+xml'}});
    return new Response('',{status:404});
  });
  const win=new BrowserWindow({show:false,frame:false,width:1050,height:850,webPreferences:{offscreen:true,backgroundThrottling:false}});
  const run=source=>win.webContents.executeJavaScript(source);
  const update=async source=>{await run(source);await wait(90);};
  const click=label=>update('btn('+JSON.stringify(label)+').click()');
  const key=async keyCode=>{
    for(const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode});
    await wait(90);
  };
  const shot=async name=>{
    const overflow=await run(`[...document.querySelectorAll("main,.cloud-sync,.cloud-sync *")].filter(el=>el.clientWidth>0 && el.scrollWidth>el.clientWidth+2).map(el=>el.className+' '+el.scrollWidth+' '+el.clientWidth)`);
    assert.deepEqual(overflow,[],name+' overflow '+overflow);
    const frame=new Promise(resolve=>win.webContents.once('paint',(_,dirty,image)=>resolve(image.toPNG())));
    win.webContents.invalidate();
    const png=await frame;
    assert.ok(png.length>1000);
    fs.writeFileSync(path.join(output,name+'.png'),png);
  };
  await win.loadURL('fixture://app/');
  await wait(180);
  win.webContents.debugger.attach();
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await update('q("#cloud-sync button").focus()');
  await key('Space');
  assert.equal(await run('q("#cloud-sync button").ariaExpanded'),'true');
  await key('Tab');
  assert.equal(await run('document.activeElement.textContent'),'Google Drive');
  assert.equal(await run('document.activeElement.matches(":focus-visible")'),true);
  await shot('keyboard');
  await key('Tab');
  await key('Space');
  assert.equal(await run('btn("Microsoft OneDrive").ariaPressed'),'true');
  await click('USB or local folder');
  await shot('usb');
  await click('OneDrive Web');
  await click('Open OneDrive');
  assert.equal(await run('window.opened'),'https://onedrive.live.com/');
  await click('Open existing vault');
  await update('q("input[value=bookmarks]").click()');
  await click('Choose file and preview');
  assert.equal(await run('calls.at(-1)[1].provider'),'microsoftWeb');
  assert.equal(await run('calls.at(-1)[1].mode'),'join');
  await click('Cancel');
  await update('q("input[value=bookmarks]").click()');
  await click('Google Drive Web');
  await click('Open Google Drive');
  assert.equal(await run('window.opened'),'https://drive.google.com/');
  await click('Create new vault');
  await update('window.deny=true;q("input[value=passwords]").click()');
  assert.equal(await run('calls.at(-1)[0]'),'sync.verify');
  assert.equal(await run('q("input[value=passwords]").checked'),false);
  await update('window.deny=false;q("input[value=passwords]").click()');
  assert.equal(await run('q("input[value=passwords]").checked'),true);
  await update('render("sv","silicon",1)');
  win.setContentSize(1060,900);
  await shot('web-sv');
  await click('Choose file and preview');
  assert.equal(await run('calls.at(-1)[1].provider'),'googleWeb');
  assert.equal(await run('calls.at(-1)[1].verification'),'test-only');
  await click('Confirm sync');
  await click('Preview latest download');
  assert.equal(await run('calls.at(-1)[1].download'),true);
  await click('Cancel');
  await click('Disconnect');
  await update('q(".cloud-sync .danger").click()');
  await update('render("en-US","midnight",1)');
  await click('Google Drive');
  assert.equal(await run('q(".cloud-sync input:checked")===null'),true);
  assert.equal(await run('btn("Choose folder and preview").disabled'),true);
  await click('Create new vault');
  for(const value of ['bookmarks','addresses'])await update('q("input[value='+value+']").click()');
  for(const [locale,theme,word] of [['en-US','midnight','Devices and sync'],['tr','nordic','Cihazlar ve eşitleme'],['sv','silicon','Enheter och synkronisering']]){
    for(const [width,scale] of [[1050,1],[455,1.25]]){
      win.setContentSize(width,1050);
      await update('render("'+locale+'","'+theme+'",'+scale+')');
      assert.equal(await run('q("#cloud-sync button").textContent'),word);
      await shot(locale+'-'+width);
    }
  }
  win.setContentSize(1060,780);
  await update('render("tr","nordic",1)');
  await click('Choose folder and preview');
  assert.deepEqual(await run('calls.at(-1)'),['sync.connect',{profile:'fixture',provider:'google',selected:['bookmarks','addresses'],mode:'create'}]);
  await shot('preview');
  await click('Cancel');
  assert.equal(await run('calls.at(-1)[0]'),'sync.cancel');
  await click('Microsoft OneDrive');
  await click('Open existing vault');
  for(const value of ['bookmarks','passwords'])await update('q("input[value='+value+']").click()');
  await click('Choose folder and preview');
  assert.equal(await run('calls.at(-1)[1].mode'),'join');
  await click('Confirm sync');
  const beforeIdle=await run('calls.length');
  await wait(3200);
  assert.equal(await run('calls.length'),beforeIdle);
  await click('Save recovery file');
  await update('q("input[value=addresses]").click()');
  await click('Review changes');
  await click('Confirm sync');
  await click('Sync now');
  await click('Cancel');
  await click('Sync now');
  assert.equal(await run('calls.at(-1)[0]'),'sync.now');
  await click('Confirm sync');
  await click('Keep local versions');
  assert.equal(await run('calls.at(-1)[0]'),'sync.confirm');
  await shot('conflicts');
  await update('q(".cloud-sync .danger").click()');
  assert.deepEqual(await run('calls.at(-1)'),['sync.resolve',{profile:'fixture',collection:'passwords',choice:'local'}]);
  await update('q(".local-versions summary").click()');
  for(const locale of ['en-US','tr','sv','de','fr','es','pt-BR','ru','ar','zh-CN']){
    win.setContentSize(455,1050);
    await update('render("'+locale+'","midnight",1.25)');
    await update('q(".local-versions").scrollIntoView()');
    assert.equal(await run('q(".local-versions legend").textContent===window.t("Local profile file")'),true);
    await shot('local-'+locale);
  }
  await update('render("tr","nordic",1)');
  await update('q(".local-versions select").value="15";q(".local-versions select").dispatchEvent(new Event("change",{bubbles:true}))');
  assert.deepEqual(await run('calls.at(-1)'),['sync.localSettings',{profile:'fixture',minutes:15}]);
  await click('Save locally now');
  assert.equal(await run('calls.at(-1)[0]'),'sync.saveLocal');
  await update('q(".local-version-row button:last-child").click()');
  assert.deepEqual(await run('calls.at(-1)'),['sync.restoreLocal',{profile:'fixture',id:'fixture-version',collection:'zoom'}]);
  assert.equal(await run('!!btn("Restore on this PC")'),true);
  await click('Cancel');
  await click('Disconnect');
  await click('Cancel');
  assert.equal(await run('calls.at(-1)[0]'),'sync.cancel');
  await click('Disconnect');
  await update('q(".cloud-sync .danger").click()');
  assert.equal(await run('calls.at(-1)[0]'),'sync.disconnect');
  await update(`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(q(".settings-catalog-search input"),"onedrive");q(".settings-catalog-search input").dispatchEvent(new Event("input",{bubbles:true}))`);
  assert.equal(await run('q("#cloud-sync button").getBoundingClientRect().width>0'),true);
  console.log('PASS · component fixture · synthetic IPC · '+await run('calls.length')+' actions · 10 locales · 2 widths');
  win.destroy();
  app.quit();
}).catch(err=>{console.error(err);app.exit(1);});
