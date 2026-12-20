// Native Windows encryption and SQLite with synthetic directory pickers.
// No network transport or personal browser profile is used.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname,'../..');
if (!process.versions.electron) {
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sapifortis-manual-'));
  try {
    require('esbuild').buildSync({stdin:{resolveDir:root,loader:'ts',contents:`
      export { ManualSync } from './src/main/services/manual-sync';
      export { BrowserDataStore } from './src/main/services/data-store';
      export { CredentialService } from './src/main/services/credentials';
    `},bundle:true,platform:'node',external:['electron'],format:'cjs',outfile:path.join(dir,'app.cjs')});
    const exe=path.join(root,'.cache','electron',require('../../engine-lock.json').electron,'electron.exe');
    const result=require('node:child_process').spawnSync(exe,[__filename,dir,'--user-data-dir='+path.join(dir,'profile')],
      {windowsHide:true,stdio:'inherit',timeout:90000});
    if (result.error) throw result.error;
    process.exitCode=result.status??1;
  } finally {
    if (path.dirname(dir)===path.resolve(require('node:os').tmpdir()) && path.basename(dir).startsWith('sapifortis-manual-'))
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
} else {
  const {app,dialog}=require('electron');
  app.disableHardwareAcceleration();
  app.whenReady().then(async ()=>{
    const dir=process.argv[2];
    const {ManualSync,BrowserDataStore,CredentialService}=require(path.join(dir,'app.cjs'));
    for (const provider of ['google','microsoft','local','googleWeb','microsoftWeb']) {
      const base=path.join(dir,provider), folder=path.join(base,'drive'), key=path.join(base,'offline.sapikey');
      fs.mkdirSync(folder,{recursive:true});
      const web=provider==='googleWeb'||provider==='microsoftWeb';
      let file=path.join(folder,'one.sapisync');
      let recovery=key;
      const webDialog=props=>props.filters?.[0]?.extensions.includes('sapisync');
      dialog.showOpenDialog=async (_,props)=>({filePaths:[props.properties.includes('openDirectory')?folder:webDialog(props)?file:recovery]});
      dialog.showSaveDialog=async (_,props)=>({filePath:webDialog(props)?file:recovery});
      const profile='pilot', selected=['bookmarks','history','passwords','addresses','tabs','appearance'];
      const files=()=>fs.readdirSync(folder).sort().map(name=>fs.readFileSync(path.join(folder,name)).toString('base64'));
      let grant=true, prompts=0;
      function peer(name) {
        const local=path.join(base,name);
        const db=new BrowserDataStore(local);
        const vault=new CredentialService(local,db,()=>{});
        const owner={session:{},profileId:profile,privateMode:false,window:{id:name==='A'?1:2,isDestroyed:()=>false}};
        const service=new ManualSync(db,vault,{dataRoot:local,notify:()=>{},credentialConsent:async()=>{
          prompts++;
          if(grant==='unavailable')throw Error('unavailable');
          return grant;
        },
          syncHost:{zoom:()=>db.setting(profile,'zoom')??[],setZoom:(p,old,rows)=>{
            assert.deepEqual(db.setting(p,'zoom')??[],old);db.saveSetting(p,'zoom',rows);
          },theme:async()=>db.setting(profile,'theme')??'nordic',setTheme:async(p,old,t,check)=>{check();db.saveSetting(p,'theme',t);},
            tabs:()=>[{url:'https://'+name+'.invalid/',title:name}]}});
        const call=(action,args={})=>service.handle(owner,action,{profile,...args},()=>owner);
        const edit=(op,input={})=>vault.handle(owner,op,input,()=>owner);
        service.start(profile);
        return {call,edit,owner,db,vault,local,service,close(){service.dispose();db.close();vault.dispose();}};
      }
      async function round(p,mode) {
        const preview=mode?await p.call('connect',{provider,selected,mode}):await p.call('now');
        assert.equal(preview.issue,undefined,provider+' preview '+preview.issue);
        assert.equal(preview.phase,'preview');
        assert.equal(preview.preview.length,6);
        const result=await p.call('confirm');
        assert.equal(result.phase,'active');
        return result;
      }
      let a=peer('A');
      const entry=a.db.addBookmark(profile,{url:'https://fixture.invalid/one',title:'Synthetic bookmark'});
      a.db.recordVisit({profileId:profile,privateMode:false,url:'https://fixture.invalid/public?q=never',title:'Synthetic title'});
      a.db.recordVisit({profileId:profile,privateMode:true,url:'https://fixture.invalid/private',title:'Hidden'});
      const login={username:'test',origin:'https://fixture.invalid',password:'fake-credential-123'};
      await a.edit('savePassword',login);
      await a.edit('saveAddress',{name:'Fixture',country:'SE'});
      assert.equal((await a.call('status')).phase,'off');
      await assert.rejects(a.call('now',{profile:'unrelated'}));
      a.owner.privateMode=true;
      await assert.rejects(a.call('status'));
      a.owner.privateMode=false;
      grant='unavailable';
      assert.equal((await a.call('verify')).issue,'verificationUnavailable');
      grant=false;
      assert.equal((await a.call('verify')).issue,'consent');
      assert.equal((await a.call('connect',{provider,selected,mode:'create'})).issue,'consent');
      grant=true;
      const {verification}=await a.call('verify');
      assert.ok(verification);
      assert.equal((await a.call('status')).verification,undefined);
      const count=prompts;
      assert.equal((await a.call('connect',{provider,selected,mode:'create',verification})).phase,'preview');
      assert.equal(prompts,count);
      await a.call('cancel');
      grant=false;
      assert.equal((await a.call('connect',{provider,selected,mode:'create',verification})).issue,'consent');
      grant=true;
      await a.call('connect',{provider,selected,mode:'create'});
      await a.call('cancel');
      assert.deepEqual(files(),[]);
      assert.equal((await round(a,'create')).issue,undefined);
      assert.equal(files().length,web?1:7);
      const before=files();
      a.close();
      const b=peer('B');
      if(web){
        const original=fs.readFileSync(file);
        const damaged=Buffer.from(original);
        damaged[damaged.length-1]^=1;
        file=path.join(folder,'download.sapisync');
        fs.writeFileSync(file,damaged);
        const join=()=>b.call('connect',{provider,selected,mode:'join'});
        assert.equal((await join()).issue,'invalid');
        fs.writeFileSync(file,original);
        recovery=path.join(dir,'google','offline.sapikey');
        assert.equal((await join()).issue,'invalid');
        recovery=key;
        assert.equal((await join()).phase,'preview');
        fs.writeFileSync(file,damaged);
        assert.equal((await b.call('confirm')).issue,'invalid');
        assert.equal(b.db.bookmarks(profile).length,0);
        await b.call('cancel');
        fs.writeFileSync(file,original);
      }
      const joined=await round(b,'join');
      assert.equal(joined.issue,undefined);
      assert.equal(joined.tabs[0].title,'A');
      assert.equal(b.db.history(profile).length,1);
      assert.equal(b.db.history(profile)[0].url,'https://fixture.invalid/public');
      assert.equal((await b.vault.syncView(profile,'passwords')).rows[0].value.password,login.password);
      assert.equal(b.db.bookmarks(profile).length,1);
      const beforeEdit=files();
      b.db.moveBookmark(profile,entry.id,'Moved');
      const address=(await b.edit('list')).addresses[0];
      await b.edit('saveAddress',{...address,country:'TR'});
      b.db.saveSetting(profile,'theme','matrix');
      await b.call('status');
      assert.deepEqual(files(),beforeEdit);
      assert.equal((await round(b)).issue,undefined);
      a=peer('A');
      assert.equal((await a.call('status')).phase,'active');
      assert.equal(a.db.bookmarks(profile)[0].folder,'');
      if(web){
        assert.equal((await a.call('now',{download:true})).phase,'preview');
        assert.equal((await a.call('confirm')).issue,undefined);
      } else assert.equal((await round(a)).issue,undefined);
      assert.equal(a.db.bookmarks(profile)[0].folder,'Moved');
      assert.equal((await a.edit('list')).addresses[0].country,'TR');
      assert.equal(a.db.setting(profile,'theme'),'matrix');
      for (const [p,password] of [[a,'first-fixture'],[b,'second-fixture']]) {
        const id=(await p.edit('list')).passwords[0].id;
        await p.edit('savePassword',{...login,id,password});
      }
      assert.equal((await round(a)).issue,undefined);
      const conflict=await round(b);
      assert.equal(conflict.conflicts.passwords,1);
      assert.equal((await b.call('resolve',{collection:'passwords',choice:'remote'})).issue,undefined);
      assert.equal((await b.vault.syncView(profile,'passwords')).rows[0].value.password,'first-fixture');
      await a.call('now');
      b.db.removeBookmark(profile,entry.id);
      await round(b);
      assert.equal((await a.call('confirm')).issue,'changed');
      assert.equal(a.db.bookmarks(profile).length,1);
      assert.equal((await round(a)).issue,undefined);
      assert.equal(a.db.bookmarks(profile).length,0);
      assert.notDeepEqual(files(),before);
      for (const f of files()) {
        const bytes=Buffer.from(f,'base64');
        assert.equal(bytes.subarray(0,4).toString(),web?'SFW1':'SFS1');
        assert.equal(bytes.includes(JSON.parse(fs.readFileSync(key,'utf8')).key),false);
        for (const value of ['fixture.invalid','fake-credential','first-fixture','Synthetic title','Fixture'])
          assert.equal(bytes.includes(value),false);
      }
      // Upgrade a six-category vault without replacing the recovery file or syncing in the background.
      const keyBefore=fs.readFileSync(key);
      const zoom=level=>[{id:'a'.repeat(64),value:{level}}];
      const manual=async(p,action='now',args={})=>{
        const preview=await p.call(action,args);
        assert.equal(preview.phase,'preview',preview.issue);
        return p.call('confirm');
      };
      const original=files();
      const extended=[...selected,'zoom'];
      a.db.saveSetting(profile,'zoom',zoom(120));
      assert.equal((await a.call('select',{selected:extended})).phase,'preview');
      assert.deepEqual(files(),original);
      const synced=await a.call('confirm');
      assert.equal(synced.issue,undefined);
      assert.equal(synced.local.failed,false);
      assert.equal((await manual(b,'select',{selected:extended})).issue,undefined);
      assert.deepEqual(b.db.setting(profile,'zoom'),zoom(120));
      const localBefore=files(),approved=prompts;
      const getLocal=()=>fs.readdirSync(path.join(a.local,'LocalProfiles'),{recursive:true})
        .filter(n=>n.endsWith('Profile.sapisync')).map(n=>fs.readFileSync(path.join(a.local,'LocalProfiles',n)))[0];
      const oldFile=getLocal();
      assert.ok(oldFile && !oldFile.includes('first-fixture') && !oldFile.includes('fixture.invalid'));
      const oldVersion=synced.local.versions[0].id;
      a.db.saveSetting(profile,'zoom',zoom(150));
      await a.service.checkpoint(profile);
      const localNow=getLocal();
      assert.notDeepEqual(oldFile,localNow);
      assert.deepEqual(files(),localBefore);
      assert.equal(prompts,approved);
      await a.service.checkpoint(profile);
      assert.deepEqual(getLocal(),localNow);
      const restore=()=>a.call('restoreLocal',{collection:'zoom',id:oldVersion});
      assert.equal((await restore()).local.restoring,true);
      assert.deepEqual(a.db.setting(profile,'zoom'),zoom(150));
      a.db.saveSetting(profile,'zoom',zoom(160));
      assert.equal((await a.call('confirm')).issue,'changed');
      assert.equal((await restore()).phase,'preview');
      assert.equal((await a.call('confirm')).issue,undefined);
      assert.deepEqual(a.db.setting(profile,'zoom'),zoom(120));
      assert.deepEqual(files(),localBefore);
      assert.equal(prompts,approved);
      const restorePassword=()=>a.call('restoreLocal',{collection:'passwords',id:oldVersion});
      grant=false;
      assert.equal((await restorePassword()).issue,'consent');
      grant=true;
      assert.equal((await restorePassword()).phase,'preview');
      assert.equal((await a.call('confirm')).issue,undefined);
      const verified=getLocal();
      await a.service.checkpoint(profile);
      assert.deepEqual(getLocal(),verified);
      for(let level=125;level<137;level++) {
        a.db.saveSetting(profile,'zoom',zoom(level));
        await a.service.checkpoint(profile);
      }
      assert.equal((await a.call('status')).local.versions.length,10);
      assert.equal((await restore()).issue,'changed');
      assert.deepEqual(files(),localBefore);
      assert.equal((await a.call('localSettings',{minutes:0})).local.minutes,0);
      const disabled=getLocal();
      a.db.saveSetting(profile,'zoom',zoom(130));
      await a.service.checkpoint(profile);
      assert.deepEqual(getLocal(),disabled);
      await a.call('localSettings',{minutes:1});
      await a.service.flush();
      assert.notDeepEqual(getLocal(),disabled);
      assert.deepEqual(files(),localBefore);
      a.close(); a=peer('A');
      assert.equal((await a.call('status')).local.minutes,1);
      assert.equal((await manual(a)).issue,undefined);
      b.db.saveSetting(profile,'zoom',zoom(170));
      assert.equal((await manual(b)).conflicts.zoom,1);
      assert.equal((await b.call('resolve',{collection:'zoom',choice:'remote'})).issue,undefined);
      assert.deepEqual(b.db.setting(profile,'zoom'),zoom(130));
      assert.deepEqual(fs.readFileSync(key),keyBefore);
      console.log('PASS',provider,'local saves, restore, stale preview, restart, zoom merge and explicit conflicts');
      if(web) {
        const same=path.join(folder,'pair.sapikey');
        fs.writeFileSync(same,keyBefore,{flag:'wx'});
        const c=peer('C');
        recovery=path.join(base,'not-selected.sapikey');
        const join=()=>c.call('connect',{provider,selected:extended,mode:'join'});
        assert.equal((await join()).phase,'preview');
        await c.call('cancel');
        fs.writeFileSync(path.join(folder,'other.sapikey'),'{}',{flag:'wx'});
        recovery=key;
        assert.equal((await join()).phase,'preview');
        await c.call('cancel');
        assert.deepEqual(fs.readFileSync(same),keyBefore);
        c.close();
        console.log('PASS',provider,'same-folder recovery and explicit choice for multiple keys');
      }
      const marker=web?file:path.join(folder,fs.readdirSync(folder).find(name=>name.endsWith('-vault.bin')));
      fs.renameSync(marker,marker+'.missing');
      assert.equal((await a.call('now')).issue,'missing');
      const remaining=files();
      assert.equal((await a.call('disconnect')).phase,'off');
      assert.deepEqual(files(),remaining);
      assert.equal((await a.edit('list')).passwords.length,1);
      a.close(); b.close();
      console.log('PASS',provider,'manual only, SQLite, Windows safeStorage, 6 categories, restart, conflict, stale review, missing marker, disconnect');
    }
    app.quit();
  }).catch(error=>{console.error(error);app.exit(1);});
}
