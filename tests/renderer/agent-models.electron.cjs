// Historical model-import acceptance only. For Sapifortis Bilgeulak run bilgeulak.electron.cjs.
// Run after npm run build. Set SAPIFORTIS_MODELS_TEMP_RENDERER=1 to build only
// the renderer in a new temporary directory without changing the checkout's dist.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const wait = require('node:timers/promises').setTimeout;
if (!process.versions.electron) {
  (async () => {
    const {electron} = require('../../engine-lock.json');
    const dist = path.join(root, 'dist');
    let bundle = dist;
    if (process.env.SAPIFORTIS_MODELS_TEMP_RENDERER === '1') {
      bundle = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sapifortis-models-'));
      for (const entry of fs.readdirSync(dist,{withFileTypes:true})) {
        if (entry.isFile()) fs.copyFileSync(path.join(dist,entry.name),path.join(bundle,entry.name));
      }
      const {build} = await import('vite');
      await build({configFile:false,root:path.join(root,'src','renderer'),base:'/',publicDir:false,
        build:{outDir:path.join(bundle,'renderer'),target:'chrome156'},logLevel:'error'});
    }
    const parent = fs.realpathSync(require('node:os').tmpdir());
    const testTemp = fs.mkdtempSync(path.join(parent,'sapifortis-model-ui-'));
    const result = require('node:child_process').spawnSync(path.join(root,'.cache','electron',electron,'electron.exe'),
      [__filename,bundle,'--temporary-profile','--hidden-test-window','--offscreen-shell','--locale=sv',
        ...(process.argv.includes('--local-gguf')?['--local-gguf']:[])],
      {windowsHide:true,stdio:'inherit',env:{...process.env,TMP:testTemp,TEMP:testTemp},timeout:process.argv.includes('--local-gguf')?220000:50000});
    const resolved = fs.realpathSync(testTemp);
    assert.equal(path.dirname(resolved),parent);
    assert.match(path.basename(resolved),/^sapifortis-model-ui-[A-Za-z0-9]+$/);
    fs.rmSync(resolved,{recursive:true,maxRetries:5});
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  })().catch(error=>{console.error(error);process.exitCode=1;});
} else {
  const {app, BaseWindow, webContents} = require('electron');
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
    const parent = path.join(root,'evidence/local/ai-bridge-20261212/ui');
    fs.mkdirSync(parent,{recursive:true});
    const output = fs.mkdtempSync(path.join(parent,'models-'));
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
    await open('Inställningar');
    const settings = await bounds();
    await click('.panel-settings .panel-header button');
    await open('Modellcenter');
    await until('models',()=>run('!!document.querySelector(".panel-ai-models .model-row")'));
    const wide = await bounds();
    for (const key of ['top','bottom','height','width','titleWidth']) assert.equal(wide[key],settings[key],key);
    await shot('sv-125');
    win.setContentSize(820,700);
    await wait(250);
    const narrow = await bounds();
    await shot('sv-125-narrow');
    for (const page of [wide,narrow]) {
      assert.equal(page.heading,'Modellcenter');
      assert.equal(page.role,'region');
      assert.ok(page.newTab && page.models>0 && page.overflow<2);
      assert.ok(Math.abs(page.chrome-page.top)<2 && Math.abs(page.status-page.bottom)<2 && Math.abs(page.width-page.viewport)<2);
    }
    await click('.panel-ai-models .model-catalog summary');
    await run('document.querySelector(".panel-ai-models").scrollTop=100000');
    await shot('sv-125-catalog');
    assert.ok((await bounds()).overflow<2);
    if (process.argv.includes('--local-gguf')) {
      const source=process.env.SAPIFORTIS_TEST_ULTRA_FILE;
      assert.equal(fs.statSync(source).size,8343845472);
      const inventory=()=>run('window.sapifortis.invoke("ai.models",{})');
      const info=async()=> (await inventory()).models.find(m=>m.id==='ultra');
      assert.equal((await info()).installed,false);
      let picked=0;
      require('electron').dialog.showOpenDialog=async(_owner,params)=>{
        assert.equal(params.title,'Select a GGUF model');
        picked++;
        return {canceled:false,filePaths:[source]};
      };
      const start=Date.now();
      const imports=()=>click('.panel-ai-models .model-catalog button','Importera lokal GGUF-fil');
      await imports();
      const bar=()=>run(`(()=>{
        const el=document.querySelector('.gguf-progress');
        if(!el)return null;
        const r=el.getBoundingClientRect(), p=el.querySelector('progress');
        return {phase:el.dataset.phase,top:r.top,bottom:r.bottom,visible:r.top>=0&&r.bottom<=innerHeight,
          overflow:el.scrollWidth-el.clientWidth,progress:p?.value,text:el.innerText,
          disabled:document.querySelector('.model-catalog form.stack button:last-child').disabled};
      })()`);
      await until('import in progress',bar);
      await assert.rejects(run('window.sapifortis.invoke("ai.import",{})'),/already in progress/);
      assert.equal(picked,1);
      const phases=new Map();
      let previous=0;
      while(Date.now()-start<145000){
        const state=await bar();
        assert.ok(state?.visible && state.overflow<=1,JSON.stringify(state));
        const finished=state.phase==='complete';
        assert.equal(state.disabled,!finished);
        if (!finished) {
          assert.ok(state.progress>=previous && state.progress<=1);
          previous=state.progress;
          assert.ok(state.text.includes('%') && state.text.includes('Håll Sapifortis') && state.text.includes('7,8 GiB'));
        }
        if (!phases.has(state.phase) && (finished || state.progress>0)) {
          phases.set(state.phase,{...state,ms:Date.now()-start});
          console.log('phase',state.phase,Date.now()-start,state.progress??1);
          await shot('import-'+state.phase);
        }
        if(finished)break;
        await wait(160);
      }
      assert.deepEqual([...phases.keys()],['reading','copying','checking','verifying','complete']);
      assert.ok(phases.get('complete').text.includes('Ultra AI'));
      assert.equal((await info()).ready,true);
      assert.equal((await inventory()).models.length,7);
      await imports();
      for(let i=0;i<500 && (await bar())?.phase!=='existing';i++)await wait(100);
      assert.equal((await bar())?.phase,'existing');
      assert.equal(picked,2);
      assert.equal((await inventory()).models.length,7);
      const modelFiles=fs.readdirSync(path.join(app.getPath('userData'),'Models'),{recursive:true});
      assert.equal(modelFiles.filter(f=>f.endsWith('.gguf')).length,1);
      assert.equal(modelFiles.filter(f=>f.endsWith('.import')).length,0);
      assert.equal(win.isVisible(),false);
      fs.writeFileSync(path.join(output,'import.json'),JSON.stringify({phases:[...phases.values()],duplicate:'existing',passed:true},null,2));
      console.log('PASS local Ultra GGUF, picker simulated, no duplicate import or stage files');
    }
    const before = await run('window.sapifortis.invoke("browser.state",{})');
    await click('.tab-band [aria-label="Ny flik"]');
    await until('new tab with previous tab preserved',()=>run(`(async()=>{
      const state=await window.sapifortis.invoke("browser.state",{});
      return !document.querySelector(".panel-ai-models") && state.tabs.length===${before.tabs.length+1}
        && state.activeId!==${JSON.stringify(before.activeId)} && state.tabs.some(t=>t.id===${JSON.stringify(before.activeId)});
    })()`));
    fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,settings,wide,narrow,
      build:require('../../package.json').version,electron:process.versions.electron,client:'Hidden disposable development app',
      expected:'Model Center matches Settings at Swedish shell zoom 125%. New tab preserves source.',
      observed:'All assertions passed.',evidence:output,limitations:'Software paint, shell zoom only. No model downloads or native fullscreen.'},null,2));
    console.log('PASS Swedish Model Center');
    app.quit();
  })().catch(error=>{console.error(error);app.exit(1);});
}
