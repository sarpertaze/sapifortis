// Component test only. The bridge and client below are synthetic. No local broker is started.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.resolve(__dirname, '../..');
if (!process.versions.electron) {
  const { electron } = require('../../engine-lock.json');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sapifortis-agent-ui-'));
  require('esbuild').buildSync({
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import {createRoot} from "react-dom/client";
      import {AgentBar, AgentProvider, AgentSettings} from "./src/renderer/agent-control";
      import {SettingsSession, SettingsCatalog, settingsSections} from "./src/renderer/settings-catalog";
      import {LocaleContext} from "./src/renderer/ui";
      import {translator} from "./src/renderer/logic";
      import {supplemental} from "./src/renderer/copy";
      import "./src/renderer/shell.css";
      const root = createRoot(document.querySelector("#root"));
      let state = {enabled:false,connected:false,paused:false,client:"",operation:"",origin:"",error:"",
        grants:["read https://fixture.invalid","tabs"],activity:["fixture"]};
      window.calls = [];
      window.sapifortis = {
        on(name, callback) { if(name==="agent.state") window.push = patch => callback(state = {...state,...patch}); },
        invoke(name, payload) { if(name!=="agent.control") throw Error(name); calls.push(payload); return state; }
      };
      window.render = (locale,theme,settings,zoom,catalog=false,available=true) => {
        document.documentElement.dataset.theme = theme;
        const t = translator(locale,{}, {},supplemental);
        root.render(<LocaleContext.Provider value={{locale,t}}>
          <AgentProvider available={available} profile="Fixture">
          <SettingsSession>
            <div className="app-shell" style={{"--shell-zoom":zoom}}>
              <div className="chrome" style={{padding:10}}>Sapifortis · {t("AI & Integrations")}</div>
              <div className="settings-sections" style={{display:"block",overflow:"auto",padding:12}}>
                {settings && (catalog ? <SettingsCatalog categories={[
                  {...settingsSections.search,content:null},
                  {...settingsSections.ai,content:<AgentSettings/>},
                ]}/> : <AgentSettings/>)}
              </div>
              <footer className="status-bar">Sapifortis</footer>
              <AgentBar openBilgeulak={()=>window.openedBilgeulak=true}/>
            </div>
          </SettingsSession>
          </AgentProvider>
        </LocaleContext.Provider>);
      };
      render("en-US","midnight",true,1);
    ` },
    jsx:'automatic', bundle:true, outfile:path.join(temp,'fixture.js'), define:{'process.env.NODE_ENV':'"production"'},
  });
  const result = require('node:child_process').spawnSync(path.join(root,'.cache','electron',electron,'electron.exe'),
    [__filename, temp, '--user-data-dir=' + path.join(temp,'data')], {windowsHide:true, stdio:'inherit', timeout:45000});
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

const {app, BrowserWindow, protocol} = require('electron');
app.disableHardwareAcceleration();
const wait = require('node:timers/promises').setTimeout;
protocol.registerSchemesAsPrivileged([{scheme:'fixture',privileges:{standard:true, secure:true}}]);
app.whenReady().then(async () => {
  const dir = path.join(root,'evidence/local/ai-bridge-20261212/ui');
  fs.mkdirSync(dir,{recursive:true});
  const output = fs.mkdtempSync(path.join(dir,'component-'));
  console.log(output);
  protocol.handle('fixture', request => {
    const url = new URL(request.url).pathname;
    if (url === '/') return new Response('<!doctype html><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>',
      {headers:{'Content-Type':'text/html'}});
    if (/^\/fixture\.(js|css)$/.test(url)) return new Response(fs.readFileSync(path.join(process.argv[2],url)),
      {headers:{'Content-Type':url.endsWith('.css')?'text/css':'text/javascript'}});
    if (/^\/assets\/branding\/sapifortis-icon-(24|48)\.png$/.test(url))
      return new Response(fs.readFileSync(path.join(root,url)), {headers:{'Content-Type':'image/png'}});
    return new Response('',{status:404});
  });
  const win = new BrowserWindow({show:false,frame:false,width:940,height:740,webPreferences:{offscreen:true,backgroundThrottling:false}});
  const run = code => win.webContents.executeJavaScript(code);
  const update = async code => { await run(code); await wait(90); };
  const shot = async name => {
    for (let i=0;i<10;i++) {
      const frame = new Promise(resolve => win.webContents.once('paint',(_event,_dirty,image) => resolve(image.toPNG())));
      win.webContents.invalidate();
      const bytes = await frame;
      if (bytes.length>1000 && bytes.toString('ascii',1,4)==='PNG') {
        fs.writeFileSync(path.join(output,name+'.png'),bytes);
        return;
      }
      await wait(100);
    }
    throw Error('No readable offscreen frame for '+name);
  };
  await win.loadURL('fixture://app/');
  await wait(180);
  assert.equal(await run('document.querySelectorAll(".agent-bar").length'),0);
  assert.equal(await run('document.querySelectorAll(".agent-settings h3 button").length'),6);
  assert.equal(await run('document.querySelector(".agent-brand img").naturalWidth'),48);
  await shot('setup');
  await update('document.querySelector("[data-agent-action=enable]").click()');
  assert.deepEqual(await run('calls.at(-1)'),{action:'enable'});
  await update('push({enabled:true})');
  for (const [locale,label] of [['en-US','Bilgeulak access'],['tr','Bilgeulak erişimi'],['sv','Bilgeulak-åtkomst']]) {
    await update('render("'+locale+'","midnight",true,1)');
    assert.equal(await run('document.querySelector("[data-agent-action=bilgeulak-settings]").innerText'),label);
  }
  await update('document.querySelector("[data-agent-action=bilgeulak-settings]").click()');
  assert.equal(await run('window.openedBilgeulak'),true);
  assert.deepEqual(await run('calls.at(-1)'),{action:'enable'});
  await update('render("en-US","midnight",true,1)');
  await update('push({enabled:true,request:{scope:"connect",client:"fixture.exe",detail:"MCP",id:"abc",remember:true}})');
  assert.equal(await run('document.querySelector("[data-agent-action=bilgeulak-settings]")'),null);
  const choices = () => run('[...document.querySelectorAll("[data-agent-decision]")].map(el=>el.dataset.agentDecision)');
  assert.deepEqual(await choices(),['deny','once','session']);
  assert.equal(await run('document.querySelector(".agent-summary img").naturalWidth'),24);
  await shot('pair');
  await update('render("tr","nordic",true,1)');
  await shot('pair-tr');
  await update('document.querySelector("[data-agent-decision=session]").click()');
  assert.deepEqual(await run('calls.at(-1)'),{action:'decide',decision:'session',requestId:'abc'});
  await update('render("en-US","midnight",true,1)');
  await update('document.querySelector("[data-agent-decision=once]").click()');
  assert.deepEqual(await run('calls.at(-1)'),{action:'decide',decision:'once',requestId:'abc'});
  // Legacy model-management grants must not enable a different operation.
  for (const scope of ['models','verifyModel','selectModel','installModel']) {
    await update('push({request:'+JSON.stringify({id:scope,scope,client:'fixture.exe',remember:true,detail:scope,origin:''})+'})');
    assert.deepEqual(await choices(),['deny']);
  }
  await update('push({request:{id:"bilge",scope:"bilgeulak",client:"fixture.exe",remember:false,detail:"bilgeulak_ask",origin:""}})');
  assert.deepEqual(await choices(),['deny','once']);
  for (const [locale,label] of [['tr','Sapifortis Bilgeulak’ı kullan'],['sv','Använd Sapifortis Bilgeulak']]) {
    await update('render("'+locale+'","midnight",true,1.25)');
    const content=await run('document.querySelector(".agent-request").innerText');
    assert.ok(content.includes(label) && content.includes('bilgeulak_ask'),content);
    await shot('bilgeulak-'+locale);
  }
  await update('render("en-US","midnight",true,1)');
  await update('push({connected:true,client:"fixture.exe",request:null,operation:"tabs.list",rules:['+
    '{id:"conn",scope:"connect",client:"fixture.exe",origin:"",duration:"session"},'+
    '{id:"read",scope:"read",client:"fixture.exe",origin:"https://fixture.invalid",duration:"remember"}]})');
  await update('document.querySelector("#agent-apps button").click()');
  await update('document.querySelector("#agent-permissions button").click()');
  assert.equal(await run('document.querySelector("#agent-permissions button").ariaExpanded'),'true');
  await update('document.querySelector("#agent-sites button").click()');
  assert.match(await run('document.querySelector("#agent-sites + div").innerText'),/fixture\.invalid/);
  await shot('active');
  for (const [scope,requestId] of [['connect','conn'],['read','read']]) {
    await update('document.querySelector("[data-agent-action=forget][data-agent-scope='+scope+']").click()');
    assert.deepEqual(await run('calls.at(-1)'),{action:'forget',requestId});
  }
  await update('render("tr","nordic",true,1)');
  await shot('reset-tr');
  await update('render("en-US","midnight",true,1)');
  // Offscreen windows do not acquire OS focus. Emulate it inside this fixture only.
  win.webContents.debugger.attach();
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await update('document.querySelector("[data-agent-action=pause]").focus()');
  const key = async keyCode => {
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode});
    await wait(80);
  };
  await key('Tab');
  assert.equal(await run('document.activeElement.dataset.agentAction'),'stop');
  assert.ok(await run('document.activeElement.matches(":focus-visible")'));
  await key('Space');
  assert.deepEqual(await run('calls.at(-1)'),{action:'stop'});
  await shot('keyboard');
  win.webContents.debugger.detach();
  for (const action of ['pause','stop','revoke']) {
    await update('document.querySelector("[data-agent-action='+action+']").click()');
    assert.deepEqual(await run('calls.at(-1)'),{action});
  }
  win.setContentSize(580,640);
  for (const [locale,theme] of [['en-US','midnight'],['tr','nordic'],['sv','silicon']]) {
    for (const zoom of [1,1.25,1.5,2]) {
      await update(`render("${locale}","${theme}",false,${zoom});push({request:{id:"read",scope:"read",client:"fixture.exe",origin:"https://fixture.invalid",detail:"tabs.read",remember:true}})`);
      assert.deepEqual(await choices(),['deny','once','session','remember']);
      assert.equal(await run('document.querySelector("[data-agent-decision=deny]").textContent'),
        {'en-US':'Deny',tr:'Reddet',sv:'Neka'}[locale]);
      assert.ok(await run(`[...document.querySelectorAll(".agent-bar, .agent-summary, .agent-request")].every(el=>el.scrollWidth<=el.clientWidth+1)`));
      assert.ok(await run(`(()=>{const el=document.querySelector("[data-agent-action=stop]"),r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`));
      await shot(locale+'-'+zoom);
    }
  }
  await update('push({request:{scope:"type",id:"type",remember:false}})');
  assert.deepEqual(await choices(),['deny','once']);
  await update('push({request:{scope:"unknown",id:"bad",remember:true}})');
  assert.deepEqual(await choices(),['deny']);
  await shot('unsupported');
  win.setContentSize(940,740);
  await update('push({request:null});render("tr","nordic",true,1,true)');
  await update('document.querySelector("#settings-category-ai button").click()');
  await update('document.querySelector("#agent-diagnostics button").click()');
  await update('document.querySelector("[data-agent-action=export]").click()');
  assert.deepEqual(await run('calls.at(-1)'),{action:'export'});
  await update('render("tr","nordic",false,1,true)');
  await update('render("tr","nordic",true,1,true)');
  assert.equal(await run('document.querySelector("#agent-diagnostics button").ariaExpanded'),'true');
  assert.equal(await run('document.activeElement.parentElement.id'),'settings-category-ai');
  await shot('restored');
  await update('render("tr","nordic",true,1,true,false)');
  assert.equal(await run('document.querySelectorAll(".agent-bar,[data-agent-action]").length'),0);
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,electron:process.versions.electron,
    build:require('../../package.json').version,client:'Synthetic fixture',expected:'Pairing, scoped choices, stop reachable, no horizontal overflow',
    observed:'All assertions passed, including connection duration choices, per-grant reset, keyboard stop, locale and setting restoration.',
    evidence:output,limitations:'Component only. Offscreen software paint, emulated focus, CSS zoom, not Windows DPI. No broker or packaged browser.'},null,2));
  console.log('PASS synthetic Agent Control UI');
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
