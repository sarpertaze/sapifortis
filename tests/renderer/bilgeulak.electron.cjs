// Hidden development app with a disposable profile and real preload IPC. Run after npm run build.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const wait = require('node:timers/promises').setTimeout;
if (!process.versions.electron) {
  (async () => {
    const {electron} = require('../../engine-lock.json');
    const dist = path.join(root, 'dist');
    const parent = fs.realpathSync(require('node:os').tmpdir());
    const testTemp = fs.mkdtempSync(path.join(parent,'sapifortis-bilgeulak-ui-'));
    let bundle = dist;
    if (process.env.SAPIFORTIS_BILGEULAK_TEMP_BUILD === '1') {
      bundle = fs.mkdtempSync(path.join(testTemp,'app-'));
      for (const entry of fs.readdirSync(dist,{withFileTypes:true})) {
        if (entry.isFile()) fs.copyFileSync(path.join(dist,entry.name),path.join(bundle,entry.name));
      }
      await require('esbuild').build({entryPoints:{main:'src/main/index.ts',preload:'src/preload/index.ts',
        'translation-worker':'src/main/translation-worker.ts','credential-events':'src/preload/credential-events.ts'},
        bundle:true,platform:'node',target:'node24',format:'cjs',outdir:bundle,outExtension:{'.js':'.cjs'},external:['electron']});
      const {build} = await import('vite');
      await build({configFile:false,root:path.join(root,'src','renderer'),base:'/',publicDir:false,
        build:{outDir:path.join(bundle,'renderer'),target:'chrome156'},logLevel:'error'});
    }
    const result = require('node:child_process').spawnSync(path.join(root,'.cache','electron',electron,'electron.exe'),
      [__filename,bundle,'--temporary-profile','--hidden-test-window','--offscreen-shell','--locale=sv'],
      {windowsHide:true,stdio:'inherit',env:{...process.env,TMP:testTemp,TEMP:testTemp},timeout:65000});
    const resolved = fs.realpathSync(testTemp);
    assert.equal(path.dirname(resolved),parent);
    assert.match(path.basename(resolved),/^sapifortis-bilgeulak-ui-[A-Za-z0-9]+$/);
    fs.rmSync(resolved,{recursive:true,maxRetries:5});
    if (result.error) throw result.error;
    if(result.status===0)console.log('PASS Sapifortis Bilgeulak UI and shutdown');
    process.exitCode = result.status ?? 1;
  })().catch(error=>{console.error(error);process.exitCode=1;});
} else {
  const {app, BaseWindow, webContents} = require('electron');
  process.on('uncaughtException',error=>{console.error(error);app.exit(1);});
  process.on('unhandledRejection',error=>{console.error(error);app.exit(1);});
  app.setAppPath(root);
  app.disableHardwareAcceleration();
  require(path.join(process.argv[2],'main.cjs'));
  async function until(label, read) {
    const end = Date.now()+10000;
    while (Date.now()<end) {
      const value = await read();
      if (value) return value;
      await wait(60);
    }
    throw Error('Timed out: '+label);
  }
  (async () => {
    const parent = path.join(root,'evidence/local/bilgeulak-v1/ui');
    fs.mkdirSync(parent,{recursive:true});
    const output = fs.mkdtempSync(path.join(parent,'app-'));
    console.log(output);
    const shell = await until('shell',()=>webContents.getAllWebContents().find(c=>c.getURL()==='sapifortis://app/index.html'));
    const win = BaseWindow.getAllWindows()[0];
    assert.equal(win.isVisible(),false);
    win.setContentSize(1340,850);
    const run = code => shell.executeJavaScript(code,true);
    const click = async (selector,label='') => {
      await until(selector,()=>run(`(()=>{
        const b=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.checkVisibility()&&
          !e.matches(':disabled')&&!e.closest('[inert]')&&(!${JSON.stringify(label)}||e.textContent.trim()===${JSON.stringify(label)}));
        if(!b)return false;b.scrollIntoView({block:'nearest'});b.click();return true;
      })()`));
      await wait(120);
    };
    const shot = async name => {
      await wait(200);
      for (let i=0;i<8;i++) {
        const frame = new Promise(resolve=>shell.once('paint',(_event,_dirty,image)=>resolve(image.toPNG())));
        shell.invalidate();
        const png = await frame;
        if (png.length>1000 && png.toString('ascii',1,4)==='PNG') {
          fs.writeFileSync(path.join(output,name+'.png'),png);
          return;
        }
        await wait(100);
      }
      throw Error('No readable frame for '+name);
    };
    await click('.onboard-choices button[lang=sv]');
    await click('.onboarding .primary');
    await until('onboarding closed',()=>run('!document.querySelector(".onboarding")'));
    await run('window.sapifortis.invoke("prefs.update",{values:{locale:"sv",shellZoom:125}})');
    await until('Swedish shell at 125%',()=>run('document.documentElement.lang==="sv" && getComputedStyle(document.querySelector(".app-shell")).zoom==="1.25"'));
    const open = async label => {
      await click('.nav-row button[aria-haspopup=menu]');
      await click('.browser-menu button[role=menuitem]',label);
    };
    const bounds = () => run(`(()=>{
      const panel=document.querySelector(".settings-page > .browser-panel");
      const rect=el=>el.getBoundingClientRect();
      const r=rect(panel), bar=rect(document.querySelector(".status-bar"));
      const plus=document.querySelector('.tab-band [aria-label="Ny flik"]'), p=rect(plus);
      return {heading:panel.querySelector('h1').textContent,role:panel.role,width:r.width,height:r.height,
        top:r.top,bottom:r.bottom,chrome:rect(document.querySelector(".chrome")).bottom,status:bar.top,
        viewport:innerWidth,overflow:panel.scrollWidth-panel.clientWidth,models:panel.querySelectorAll(".model-row").length,
        newTab:!plus.closest("[inert]")&&plus.contains(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2)),
        titleWidth:rect(panel.querySelector(".panel-header")).width};
    })()`);
    const localLayout = async title => {
      await wait(200);
      const overflow = await run(`Array.from(document.querySelectorAll(
        ".home-modes, .local-ai, .local-ai .form-row, .panel-local-models, .local-models, .model-row, .model-catalog"
      )).filter(el=>el.checkVisibility()&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth])`);
      await shot(title);
      assert.deepEqual(overflow,[],title+' '+JSON.stringify(overflow));
    };
    assert.deepEqual(await run('Array.from(document.querySelectorAll(".home-modes button"),b=>b.textContent.trim())'),
      ['Terminal OS','Webbsökning','Sapifortis Bilgeulak','Lokal AI']);
    await click('.home-modes button','Lokal AI');
    await until('local picker',()=>run('!!document.querySelector(".local-ai-picker")'));
    await localLayout('sv-local-ai');
    await click('.local-ai .ai-toolbar button');
    await until('model rows',()=>run('document.querySelectorAll(".panel-local-models .model-row").length===6'));
    await localLayout('sv-models');
    await click('[data-model-id="ultra"] .form-row button:first-child');
    await until('download approval',()=>run('!!document.querySelector("[data-model-id=ultra] .permission-review")'));
    await click('[data-model-id="ultra"] .permission-review .form-row button','Avbryt');
    assert.ok(await run('!document.querySelector(".permission-review")'));
    win.setContentSize(820,700);
    await localLayout('sv-models-narrow');
    await click('.panel-local-models .panel-header button');
    await localLayout('sv-local-ai-narrow');
    await click('.home-modes button','Terminal OS');
    win.setContentSize(1340,850);
    await wait(250);
    await open('Inställningar');
    const settings = await bounds();
    await click('.panel-settings .panel-header button');
    await open('Inställningar för Sapifortis Bilgeulak');
    const read = () => run('window.sapifortis.invoke("bilgeulak.status",{})');
    const ready = selector => until(selector,()=>run('!!document.querySelector('+JSON.stringify(selector)+')'));
    const ask = async value => {
      await ready('.bilge-panel textarea');
      await run(`(()=>{
        const input=document.querySelector('.bilge-panel textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)});
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      await click('.bilge-panel button[type=submit]');
    };
    await ready('.bilge-settings .bilge-status');
    const initial=await read();
    assert.equal(initial.enabled,false);
    assert.equal(initial.agentAccess,false);
    assert.equal(initial.version,'1.0');
    assert.equal(initial.input,'sv');
    assert.equal(initial.output,'sv');
    assert.deepEqual(await run('Array.from(document.querySelectorAll(".bilge-settings select"),s=>Array.from(s.options,o=>o.value))'),Array.from({length:2},()=>['en','tr','sv','fr','es']));
    assert.ok(await run('document.querySelector(".bilge-status").innerText.includes("Sapifortis Bilgeulak v1.0")'));
    if(!initial.modelReady) assert.match(await run('document.querySelector(".bilge-status").innerText'),/pilotversionen/);
    const wide=await bounds();
    for(const key of ['top','bottom','height','width','titleWidth'])assert.equal(wide[key],settings[key],key);
    await shot('sv-125-off');
    win.setContentSize(820,700);
    await wait(250);
    const narrow=await bounds();
    for(const page of [wide,narrow]){
      assert.equal(page.heading,'Inställningar för Sapifortis Bilgeulak');
      assert.equal(page.role,'region');
      assert.ok(page.newTab && page.models===0 && page.overflow<2,JSON.stringify(page));
      assert.ok(Math.abs(page.chrome-page.top)<2 && Math.abs(page.status-page.bottom)<2 && Math.abs(page.width-page.viewport)<2);
    }
    await click('.bilge-settings label.check input');
    await until('enabled',async()=>(await read()).enabled);
    await shot('sv-125-enabled');
    // Local AI has its own catalog and enable switch. Bilgeulak cannot grant it access.
    const local = await run('window.sapifortis.invoke("ai.models",{})');
    assert.equal(local.settings.enabled,false);
    assert.deepEqual(local.models.filter(m=>m.architecture!=='clip').map(m=>m.id).sort(),
      ['light','medium','pro','pro-q6','ultra']);
    for(const name of ['ai.run','ai.download','ai.select','ai.apply']){
      assert.equal(await run(`(async()=>{try{await window.sapifortis.invoke("${name}",{});return false;}catch{return true;}})()`),true,name);
    }
    const before = await run('window.sapifortis.invoke("browser.state",{})');
    await click('.tab-band [aria-label="Ny flik"]');
    await until('new tab with previous tab preserved',()=>run(`(async()=>{
      const state=await window.sapifortis.invoke("browser.state",{});
      return !document.querySelector(".panel-ai-models") && state.tabs.length===${before.tabs.length+1}
        && state.activeId!==${JSON.stringify(before.activeId)} && state.tabs.some(t=>t.id===${JSON.stringify(before.activeId)});
    })()`));
    await open('Sapifortis Bilgeulak');
    await ask('Öppna inställningar');
    await ready('.bilge-preview');
    assert.equal(await run('!!document.querySelector(".panel-settings")'),false);
    await click('.bilge-preview .form-row button:first-child');
    assert.equal(await run('!!document.querySelector(".panel-settings")'),false);
    await ask('Öppna inställningar');
    await ready('.bilge-preview');
    await click('.bilge-preview .primary');
    await ready('.panel-settings');
    await click('.panel-settings .panel-header button');
    for(const [locale,zoom] of [['tr',150],['en-US',100],['sv',150]]){
      const language=locale==='en-US'?'en':locale;
      await run(`window.sapifortis.invoke("prefs.update",{values:{locale:"${locale}",shellZoom:${zoom}}})`);
      await run(`window.sapifortis.invoke("bilgeulak.settings",{input:"${language}",output:"${language}"})`);
      await until('language switch',()=>run(`document.documentElement.lang==="${locale}"`));
      await open('Sapifortis Bilgeulak');
      await ready('.bilge-examples');
      await click('.bilge-examples summary');
      await shot(locale+'-'+zoom+'-commands');
      const overflow = await run('Array.from(document.querySelectorAll(".panel-ai, .bilge-panel, .bilge-examples button")).filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>[e.className,e.scrollWidth,e.clientWidth])');
      assert.deepEqual(overflow,[]);
      const original='??? "İzmir  Åsa"';
      await ask(original);
      await ready('.bilge-examples[open] p');
      await shot(locale+'-'+zoom+'-clarify');
      await click('.bilge-examples button:nth-of-type(4)');
      assert.ok(await run(`document.querySelector('.bilge-panel textarea').value.includes('"İzmir  Åsa"')`));
      assert.equal(await run('!!document.querySelector(".bilge-preview")'),false);
      assert.deepEqual(await run('Array.from(document.querySelectorAll(".bilge-panel, .bilge-panel .form-row")).filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)'),[]);
      await click('.bilge-panel form .link-button');
      assert.equal(await run('document.querySelector(".bilge-panel textarea").value'),original);
      await ask('???');
      await ready('.bilge-examples[open] p');
      await click('.bilge-examples button:nth-of-type(4)');
      assert.equal(await run(`(()=>{const el=document.querySelector('.bilge-panel textarea');return el.value.slice(el.selectionStart,el.selectionEnd)})()`),
        {tr:'haber',en:'news',sv:'nyheter'}[language]);
      await click('.bilge-panel form .link-button');
      if(!await run('document.querySelector(".bilge-examples").open'))await click('.bilge-examples summary');
      await click('.bilge-examples button:first-of-type');
      await click('.bilge-panel button[type=submit]');
      await ready('.bilge-preview');
      await shot(locale+'-'+zoom+'-preview');
      await click('.panel-ai .panel-header button');
      await wait(150);
    }
    await run('window.sapifortis.invoke("prefs.update",{values:{locale:"en-US",shellZoom:100}})');
    await run('window.sapifortis.invoke("bilgeulak.settings",{input:"en",output:"en"})');
    await until('English UI',()=>run('document.documentElement.lang==="en-US"'));
    await open('Sapifortis Bilgeulak');
    await ask('Close all tabs except YouTube');
    await ready('.bilge-panel .notice');
    assert.equal(await run('!!document.querySelector(".bilge-preview")'),false);
    await ask('Open Help Center');
    await ready('.bilge-preview');
    await click('.bilge-preview .primary');
    await ready('.panel-help');
    await click('.help-center .disclosure-heading button','Sapifortis Bilgeulak');
    await ask('Open settings');
    await ready('.help-center .bilge-panel :is(.notice,.bilge-answer)');
    assert.equal(await run('!!document.querySelector(".bilge-preview,.panel-settings")'),false);
    await ask('My download stopped at 80%');
    await ready('.help-center .bilge-answer button');
    assert.match(await run('document.querySelector(".bilge-answer button").textContent'),/download/i);
    await shot('help-reference');
    await click('.help-center .bilge-answer button');
    await ready('.help-article');
    assert.match(await run('document.querySelector(".help-article h2").textContent'),/download/i);
    await click('.panel-help .panel-header button');
    await run('window.sapifortis.invoke("bilgeulak.settings",{input:"es",output:"es"})');
    if(!(await read()).installed.includes('es-en')){
      await open('Sapifortis Bilgeulak');
      await ready('.bilge-status');
      assert.match(await run('document.querySelector(".bilge-status").innerText'),/es-en/);
      await click('.panel-ai .panel-header button');
    }
    await run('window.sapifortis.invoke("prefs.update",{values:{locale:"sv",shellZoom:150}})');
    await run('window.sapifortis.invoke("bilgeulak.settings",{enabled:false})');
    await open('Sapifortis Bilgeulak');
    await ready('.bilge-panel > button');
    assert.equal(await run('!!document.querySelector(".bilge-panel textarea")'),false);
    await shot('sv-150-off');
    fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,initial,settings,wide,narrow,
      build:require('../../package.json').version,electron:process.versions.electron,
      client:'Hidden disposable development app', limitations:'Software paint and shell zoom only. No private profile, downloads or model quality claims.'},null,2));
    console.log('UI assertions passed, checking shutdown.');
    app.quit();
  })().catch(error=>{console.error(error);app.exit(1);});
}
