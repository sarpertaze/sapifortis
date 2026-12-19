// Local store + merge integration. This simulates two Windows peers in one
// Electron process. There are no OAuth grants, real cloud calls or user files.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');

if (!process.versions.electron) {
  const {electron} = require('../../engine-lock.json');
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sapifortis-sync-peers-'));
  require('esbuild').buildSync({
    stdin: {resolveDir:root,loader:'ts',contents:`
      export {BrowserDataStore} from './src/main/services/data-store';
      export {CredentialService} from './src/main/services/credentials';
      export {merge,createKey,seal,unseal} from './src/main/services/sync-engine';
    `}, bundle:true, platform:'node', format:'cjs', external:['electron'], outfile:path.join(temp,'fixture.cjs'),
  });
  const result = require('node:child_process').spawnSync(path.join(root,'.cache','electron',electron,'electron.exe'),
    [__filename,temp,'--user-data-dir='+path.join(temp,'test-profile')], {windowsHide:true,stdio:'inherit',timeout:45000});
  if (result.error) throw result.error;
  process.exit(result.status??1);
}
const {app}=require('electron');
app.disableHardwareAcceleration();

app.whenReady().then(async ()=>{
  const dir=process.argv[2];
  const {BrowserDataStore,CredentialService,merge,createKey,seal,unseal}=require(path.join(dir,'fixture.cjs'));
  const profileId='synthetic';
  const fake={profileId,privateMode:false};
  const peers=name=>{
    const deviceDir=path.join(dir,name);
    const library=new BrowserDataStore(deviceDir);
    const vault=new CredentialService(deviceDir,library,()=>{});
    return {
      device:name,library,vault,
      edit:(action,input)=>vault.handle(fake,action,input,()=>fake),
      store:category=>['passwords','addresses'].includes(category)?vault:library,
      close(){vault.dispose();library.close();},
    };
  };
  const key=createKey();
  const bucket=new Map();
  const categories=['bookmarks','history','passwords','addresses'];
  const sync=async (peer,collection,choice,interrupt=false)=>{
    const device=peer.device;
    const store=peer.store(collection);
    const journal=store.syncJournal(profileId);
    const name=collection+'.'+device;
    const prior=journal.read(name);
    const state=prior?unseal(key,name,prior.bytes):undefined;
    const remote=[...bucket.entries()].filter(([object])=>object.startsWith(collection+'.')&&object!==name)
      .map(([object,data])=>unseal(key,object,data));
    const view=await store.syncView(profileId,collection);
    const result=merge({device,collection,local:view.rows,state,remote,resolve:choice});
    if(result.conflicts) return result.conflicts;
    if(result.changed){
      await view.commit(result.rows,{name,bytes:seal(key,name,result.state)},()=>{});
    }
    const point=journal.read(name);
    if(point?.pending&&!interrupt){
      bucket.set(name,seal(key,name,result.outbound));
      journal.ack(name,point.bytes);
    }
    return 0;
  };
  const all=async peer=>{for(const category of categories) assert.equal(await sync(peer,category),0);};
  let a=peers('A');
  const url='https://fixture.invalid/example';
  const entry=a.library.addBookmark(profileId,{title:'Synthetic bookmark',url});
  a.library.recordVisit({profileId,url:url+'?query=discard',title:'Fixture',privateMode:false});
  a.library.recordVisit({profileId,url:url+'/private',title:'Hidden',privateMode:true});
  await a.edit('saveAddress',{name:'Test Person',country:'SE'});
  const fixture={origin:'https://fixture.invalid',username:'demo',password:'synthetic-fixture-initial'};
  await a.edit('savePassword',fixture);
  await all(a);
  a.close();
  const b=peers('B');
  await all(b);
  assert.deepEqual(b.library.history(profileId).map(row=>row.url),[url]);
  assert.equal(b.library.bookmarks(profileId).length,1);
  const read=peer=>peer.edit('list',{});
  const readSecret=async peer=>(await peer.vault.syncView(profileId,'passwords')).rows[0].value.password;
  assert.equal(await readSecret(b),fixture.password);
  b.library.moveBookmark(profileId,entry.id,'Moved');
  const address=(await read(b)).addresses[0];
  await b.edit('saveAddress',{...address, country:'TR'});
  await all(b);
  a=peers('A');
  await all(a);
  assert.equal(a.library.bookmarks(profileId)[0].folder,'Moved');
  assert.equal((await read(a)).addresses[0].country,'TR');
  assert.equal((await read(a)).addresses.length,1);

  for(const peer of [a,b]){
    const id=(await read(peer)).passwords[0].id;
    await peer.edit('savePassword',{...fixture,id,password:'synthetic-fixture-'+peer.device});
  }
  assert.equal(await sync(a,'passwords'),0);
  assert.equal(await sync(b,'passwords'),1);
  assert.equal(await readSecret(b),'synthetic-fixture-B');
  assert.equal(await sync(b,'passwords','local'),0);
  assert.equal(await sync(a,'passwords'),0);
  assert.equal(await readSecret(a),'synthetic-fixture-B');

  a.library.removeBookmark(profileId,entry.id);
  assert.equal(await sync(a,'bookmarks',undefined,true),0);
  a.close();
  a=peers('A');
  assert.equal(a.library.syncJournal(profileId).read('bookmarks.A').pending,true);
  await all(a);
  await all(b);
  assert.equal(b.library.bookmarks(profileId).length,0);
  assert.equal(a.library.syncJournal(profileId).read('bookmarks.A').pending,false);
  for(const bytes of bucket.values()){
    for(const marker of ['fixture.invalid','synthetic-fixture','Test Person','discard'])assert.equal(bytes.includes(marker),false);
  }
  assert.equal((await a.vault.syncView('empty','passwords')).rows.length,0);
  assert.equal((await b.vault.syncView('empty','addresses')).rows.length,0);
  a.close();
  b.close();
  console.log('PASS · two synthetic stores · real Windows safeStorage · 4 categories · restart · conflict · durable pending deletion · profile isolation');
  app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
