// Two actual Electron processes share one synthetic user-data directory and SQLite profile.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'../..');

if (!process.versions.electron) {
  const parent=fs.realpathSync(require('node:os').tmpdir());
  const work = fs.mkdtempSync(path.join(parent,'sapifortis-verification-'));
  const out = path.join(root,'evidence/local/models-20261212');
  fs.mkdirSync(out,{recursive:true});
  const evidence = fs.mkdtempSync(path.join(out,'verification-'));
  console.log(evidence);
  require('esbuild').buildSync({
    stdin:{resolveDir:root,contents:`
      export {AiService} from './src/main/services/ai';
      export {BrowserDataStore} from './src/main/services/data-store';
      export {ModelVerification} from './src/main/services/model-verification';
      export {OFFICIAL_MODELS} from './src/main/services/model-registry';
    `},bundle:true,platform:'node',target:'node24',format:'cjs',external:['electron'],outfile:path.join(work,'services.cjs'),
  });
  const {electron} = require('../../engine-lock.json');
  try {
    for (const stage of ['prime','restart']) {
      const child = require('node:child_process').spawnSync(path.join(root,'.cache','electron',electron,'electron.exe'),
        [__filename,work,evidence,stage,'--user-data-dir='+path.join(work,'profile'),...(process.argv.includes('--ultra')?['--ultra']:[])],
        {windowsHide:true,stdio:'inherit',timeout:180000});
      if (child.error) throw child.error;
      assert.equal(child.status,0,stage);
    }
  } finally {
    const target=fs.realpathSync(work);
    assert.equal(path.dirname(target),parent);
    assert.match(path.basename(target),/^sapifortis-verification-[A-Za-z0-9]+$/);
    fs.rmSync(target,{recursive:true,maxRetries:5});
  }
} else {
  const {app,safeStorage} = require('electron');
  const [work,evidence,stage] = process.argv.slice(2);
  const profile = 'fixture';
  const original = Buffer.alloc(2 * 1024 * 1024, 37);
  const sha256 = createHash('sha256').update(original).digest('hex');
  const pin = {id:'local-test',name:'Fixture',sha256,bytes:original.length,source:'local'};
  const key = 'ai.verified.'+sha256;
  const ultra=process.argv.includes('--ultra');
  let file = path.join(work,'Models',profile,sha256+'.gguf');
  const opened = [];
  // Observe actual GGUF reads without changing the returned handle or file contents.
  const promises = require('node:fs/promises');
  const open = promises.open;
  promises.open = async (...args) => {
    if (args[0]===file) opened.push(args[1]);
    return open(...args);
  };
  const {AiService,BrowserDataStore,ModelVerification,OFFICIAL_MODELS} = require(path.join(work,'services.cjs'));
  app.whenReady().then(async () => {
    assert.equal(path.resolve(app.getPath('userData')),path.join(work,'profile'));
    assert.equal(await safeStorage.isAsyncEncryptionAvailable(),true);
    const data = new BrowserDataStore(work);
    const owner = {profileId:profile,privateMode:false};
    const events = [];
    const service = new AiService(work,work,data,(_profile,_channel,value)=>events.push(value));
    const current = async () => (await service.handle(owner,'models',{})).models.find(model=>model.id===pin.id);
    const manual = () => service.handle(owner,'verify',{id:pin.id});
    const checks = [];
    if (ultra) {
      const official=OFFICIAL_MODELS.find(m=>m.id==='ultra');
      file=path.join(work,'Models',profile,official.sha256+'.gguf');
      if (stage==='prime') {
        const source=process.env.SAPIFORTIS_TEST_ULTRA_FILE;
        assert.equal(fs.lstatSync(source).size,official.bytes);
        fs.mkdirSync(path.dirname(file),{recursive:true});
        fs.copyFileSync(source,file,fs.constants.COPYFILE_EXCL);
        data.saveSetting(profile,'ai.settings',{selected:official.id});
      }
      const start=performance.now();
      const state=await service.handle(owner,'models',{});
      assert.equal(state.settings.selected,official.id);
      const entry=state.models.find(m=>m.id===official.id);
      if (stage==='prime') {
        assert.equal(entry.status,'verifying');
        while(!events.length && performance.now()-start<120000)await require('node:timers/promises').setTimeout(50);
        assert.equal(events.at(-1)?.models.find(m=>m.id===official.id)?.ready,true);
        assert.equal(opened.length,1);
      } else {
        assert.ok(entry.ready && entry.status==='installed');
        assert.equal(opened.length,0);
      }
      checks.push({modelId:official.id,bytes:official.bytes,ggufOpens:opened.length,ready:true,elapsedMs:Math.round(performance.now()-start)});
    } else if (stage==='prime') {
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,original,{flag:'wx'});
      data.saveSetting(profile,'model.pins',[pin]);
      data.saveSetting(profile,'ai.settings',{selected:pin.id});
      assert.equal((await current()).status,'verifying');
      for(let i=0;!events.length && i<100;i++)await require('node:timers/promises').setTimeout(40);
      assert.equal(events.at(-1)?.models.find(m=>m.id===pin.id)?.ready,true);
      assert.equal((await current()).ready,true);
      assert.equal(opened.length,1);
      const stored = data.setting(profile,key);
      assert.equal(typeof stored,'string');
      assert.ok(!stored.includes(sha256));
      const receipt = (await safeStorage.decryptStringAsync(Buffer.from(stored,'base64'))).result;
      assert.ok(receipt.includes(sha256) && receipt.includes(profile));
      checks.push('Selected migration verified once and saved an encrypted profile receipt.');
    } else {
      assert.equal((await current()).ready,true);
      assert.equal(opened.length,0);
      await manual();
      assert.equal(opened.length,1);
      checks.push('Fresh process restored readiness with zero GGUF opens. Manual verification opened the artifact again.');
      const cache = new ModelVerification(data);
      const saved = data.setting(profile,key);
      data.saveSetting('other',key,saved);
      await cache.restore('other',file,pin);
      assert.equal(cache.status(file,pin).ready,false);
      const corrupted = Buffer.from(saved,'base64');
      corrupted[corrupted.length-1]^=1;
      for(const bad of [corrupted.toString('base64'),'bad',{},null]) {
        data.saveSetting(profile,key,bad);
        await cache.restore(profile,file,pin);
        assert.equal(cache.status(file,pin).ready,false);
      }
      checks.push('Cross-profile replay, ciphertext change, malformed and missing cache entries fail closed.');
      data.saveSetting(profile,key,saved);
      const mtime=fs.statSync(file).mtime;
      const changed=Buffer.from(original);
      changed[changed.length-1]^=1;
      fs.writeFileSync(file,changed);
      fs.utimesSync(file,mtime,mtime);
      assert.equal((await current()).ready,false);
      await assert.rejects(manual(),/checksum/);
      assert.equal((await current()).ready,false);
      assert.equal(data.setting(profile,key),null);
      checks.push('Equal-size edit with old mtime restored invalidates readiness. Full checksum rejects last-byte mutation.');
      fs.writeFileSync(file,original);
      await manual();
      assert.equal((await current()).ready,true);
      fs.renameSync(file,file+'.previous');
      fs.writeFileSync(file,original,{flag:'wx'});
      assert.equal((await current()).ready,false);
      const pending=cache.verify(profile,file,pin,true);
      cache.invalidate(profile,file,pin);
      await assert.rejects(pending,/changed/);
      assert.equal(data.setting(profile,key),null);
      checks.push('Replacement with identical bytes invalidates the receipt. Concurrent invalidation prevents stale commit.');
      await manual();
      fs.renameSync(file,file+'.removed');
      const missing=await current();
      assert.equal(missing.ready,false);
      assert.equal(missing.installed,false);
      await assert.rejects(manual(),/Install or reverify/);
      checks.push('Missing file drops readiness and rejects verification.');
      cache.dispose();
    }
    service.dispose();
    data.close();
    fs.writeFileSync(path.join(evidence,stage+'.json'),JSON.stringify({
      stage,build:require('../../package.json').version,client:'Electron service harness',electron:process.versions.electron,
      pid:process.pid,expected:'Profile-specific encrypted receipt, strict verification and invalidation',observed:checks,
      passed:true,evidence,limitation:(ultra?'Official Ultra copy. ':'Synthetic local pin. ')+'Real safeStorage and SQLite. No inference or live profile writes.'
    },null,2));
    console.log('PASS',stage,checks.length);
    app.exit(0);
  }).catch(error=>{console.error(error);app.exit(1);});
}
