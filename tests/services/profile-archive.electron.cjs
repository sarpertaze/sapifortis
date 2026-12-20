// All profiles, keys and archives in this test are disposable fixtures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
if(!process.versions.electron){
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sapifortis-archive-'));
  try{
    require('esbuild').buildSync({stdin:{resolveDir:root,loader:'ts',contents:
      ['manual-sync','profile-drive','data-store','credentials','profile-7z','sync-crypto','sync-web-file'].map(m=>"export * from './src/main/services/"+m+"'").concat("export * from './src/renderer/archive-copy'").join(';\n')},
      bundle:true,platform:'node',external:['electron'],outfile:path.join(temp,'app.cjs')});
    const r=require('node:child_process').spawnSync(path.join(root,'.cache/electron',require('../../engine-lock.json').electron,'electron.exe'),
      [__filename,temp,'--user-data-dir='+path.join(temp,'electron')],{windowsHide:true,stdio:'inherit',timeout:220000});
    if(r.error)throw r.error;
    process.exitCode=r.status??1;
  }finally{fs.rmSync(temp,{force:true,recursive:true,maxRetries:4});}
}else{
  const {app,dialog}=require('electron');
  app.disableHardwareAcceleration();
  app.whenReady().then(async()=>{
    const temp=fs.realpathSync.native(process.argv[2]);
    const {ManualSync,BrowserDataStore,CredentialService,encodeArchive,decodeArchive,createKey,vaultId,seal,pack}=require(path.join(temp,'app.cjs'));
    const {archiveLabel,archiveCopy,findDriveRoots}=require(path.join(temp,'app.cjs'));
    const locales=['en-US','tr','sv','de','fr','es','pt-BR','ru','ar','zh-CN'];
    for(const [key,translations] of Object.entries(archiveCopy)){
      assert.equal(translations.length,locales.length);
      locales.forEach((locale,i)=>{
        assert.ok(translations[i].trim());
        assert.equal(archiveLabel(locale,key),translations[i]);
      });
    }
    console.log('PASS backup messages in 10 languages');
    const dir=path.join(temp,'USB');
    fs.mkdirSync(dir);
    let selected=path.join(dir,'fixture.7z');
    const drive=path.join(temp,'G','My Drive');
    fs.mkdirSync(drive,{recursive:true});
    const driveRoots=()=>findDriveRoots(temp,[path.dirname(drive)]);
    assert.deepEqual(await driveRoots(),[drive]);
    assert.deepEqual(await findDriveRoots(temp,[]),[]);
    dialog.showSaveDialog=async()=>({filePath:selected});
    dialog.showOpenDialog=async()=>({filePaths:[selected]});
    const sample={format:'Sapifortis/1',time:123,device:'device',parts:{bookmarks:[]}};
    for(const password of ['!abc123','        ','abcdefgh\u{1f1f9}\u{1f1f7}','abc1234#\ufe0f\u20e3','abcdefg\u{1f44b}\u{1f3fd}','abc🤍1234','abcdefgh'+'?'.repeat(31),'a1b2c3d4\n']){
      await assert.rejects(encodeArchive(temp,sample,password),/length/);
    }
    const pass='Güç!@#?2';
    for(const password of [pass,'İ'.repeat(37)+'!',' -=?!$&%+*#@. ']){
      const bytes=await encodeArchive(temp,sample,password);
      assert.deepEqual(await decodeArchive(temp,bytes,password),sample);
      assert.ok(!bytes.includes('Sapifortis.sfp'));
      await assert.rejects(decodeArchive(temp,bytes,'Wrong987!'));
      const damaged=Buffer.from(bytes);damaged[42]^=3;await assert.rejects(decodeArchive(temp,damaged,password));
    }
    console.log('PASS 7z bounds, punctuation, Unicode, emoji rejection, wrong password, tampering');
    const key=createKey(),id=vaultId(key),prefix='sf1-'+id+'-'+require('node:crypto').randomUUID()+'-';
    const marker=prefix+'vault.bin';
    const sealed=seal(key,JSON.stringify(['sapifortis',1,'googleWeb','folder-v1',marker]),{revision:1,data:{vault:id}});
    fs.writeFileSync(path.join(temp,'fixture.sapisync'),pack(key,new Map([[marker,sealed]])));
    fs.writeFileSync(path.join(temp,'fixture.sapikey'),JSON.stringify({format:'sapifortis-key-v1',key}));
    const result=require('node:child_process').spawnSync(path.join(process.env.ProgramFiles,'7-Zip','7z.exe'),
      ['a','-t7z','-mhe=on','-p','-sccUTF-8','old.7z','fixture.sapisync','fixture.sapikey'],{cwd:temp,input:pass+'\n'+pass+'\n',windowsHide:true});
    assert.equal(result.status,0);
    assert.equal((await decodeArchive(temp,fs.readFileSync(path.join(temp,'old.7z')),pass,true)).device,'1.2.3');
    console.log('PASS read original paired .7z fixture');
    const profile='pilot';
    function peer(name){
      const local=path.join(temp,name);
      const data=new BrowserDataStore(local),credentials=new CredentialService(local,data,()=>{});
      let zoom=120,theme='midnight';
      const rows=()=>[{id:'a'.repeat(64),value:{level:zoom}}];
      const owner={window:{id:name==='a'?1:2,isDestroyed:()=>false},session:{},privateMode:false,profileId:profile};
      const m=new ManualSync(data,credentials,{dataRoot:local,notify:()=>{},credentialConsent:async()=>false,
        syncHost:{theme:async()=>theme,setTheme:async()=>{},tabs:()=>[],zoom:rows,setZoom:(_,old,fresh)=>{assert.deepEqual(old,rows());zoom=fresh[0].value.level;},
          archive:{driveRoots,preferences:async()=>({theme}),update:async(_,p)=>{theme=p.theme;},sessions:()=>[],restoreSessions:()=>{},inventory:()=>[]}}});
      m.start(profile);
      return {m,owner,rows,change:n=>zoom=n,call:(op,args={})=>m.archive(owner,{profile,op,...args},()=>owner),
        close:()=>{m.dispose();data.close();credentials.dispose();},data};
    }
    const a=peer('a'),b=peer('b');
    const parts=['settings','zoom','history','bookmarks','notes','tabs','extensions'];
    a.data.addBookmark(profile,{url:'https://fixture.invalid/a',title:'Synthetic'});
    const config={parts,password:pass,repeat:pass,trust:true};
    assert.equal((await a.call('save',{...config,repeat:'Another1!'})).error,'length');
    assert.equal((await a.call('save',{...config,parts:['passwords']})).error,'consent');
    const saved=await a.call('save',config);
    assert.equal(saved.done,'saved',saved.error);assert.equal(saved.trusted,true);
    selected=path.join(dir,fs.readdirSync(dir)[0]);
    const original=fs.readFileSync(selected);
    assert.ok(!original.includes('fixture.invalid'));
    assert.equal((await b.call('restore',{parts,password:'Wrong123!'})).error,'invalid');
    assert.equal((await b.call('link',{password:'Wrong123!'})).error,'invalid');
    assert.equal((await b.call('link',{password:pass})).file,selected);
    assert.equal(b.data.bookmarks(profile).length,0);
    assert.equal((await a.call('save',config)).error,'exists');
    assert.deepEqual(fs.readFileSync(selected),original);
    b.change(140);
    const preview=async(op='restore')=>b.call(op,{parts,password:pass});
    const apply=(s,more={})=>b.call('apply',{token:s.preview.token,password:pass,...more});
    const old=await preview();assert.ok(old.preview,old.error);
    b.change(160);assert.equal((await apply(old)).error,'changed');
    const restored=await apply(await preview());
    assert.equal(restored.done,'applied',restored.error);
    assert.equal(b.rows()[0].value.level,120);
    assert.equal(b.data.bookmarks(profile).length,1);
    b.change(150);
    assert.deepEqual(fs.readFileSync(selected),original);
    const merge=await preview('sync');
    assert.equal(merge.preview.items.find(i=>i.part==='zoom').conflicts,1);
    assert.equal((await apply(merge)).error,'conflict');
    assert.equal((await apply(merge,{choice:'remote'})).done,'applied');
    assert.equal(b.rows()[0].value.level,120);
    const merged=fs.readFileSync(selected);
    assert.notDeepEqual(merged,original);
    assert.equal(fs.readdirSync(dir).length,1);
    assert.equal((await a.call('update',{parts,reuse:true})).error,'stale');
    assert.deepEqual(fs.readFileSync(selected),merged);
    const count=fs.readdirSync(dir).length;
    a.change(165);await a.m.checkpoint(profile);
    const local=await a.call('status');
    assert.ok(!local.error&&local.versions.length>=2);
    await a.m.checkpoint(profile);
    assert.deepEqual((await a.call('status')).versions,local.versions);
    assert.equal(fs.readdirSync(dir).length,count);
    assert.equal((await a.call('interval',{minutes:0})).auto,0);
    a.change(177);await a.m.checkpoint(profile);
    assert.deepEqual((await a.call('status')).versions,local.versions);
    a.owner.privateMode=true;await assert.rejects(a.call('status'),/changed/);
    a.owner.privateMode=false;assert.equal((await a.call('forget')).trusted,false);
    assert.deepEqual(fs.readFileSync(selected),merged);
    const next='Next!234';
    const change={password:pass,next,repeat:next,trust:true};
    assert.equal((await b.call('change',{...change,password:'Wrong123!'})).error,'invalid');
    assert.deepEqual(fs.readFileSync(selected),merged);
    assert.equal((await b.call('change',change)).done,'changedPassword');
    const changed=fs.readFileSync(selected);
    await assert.rejects(decodeArchive(temp,changed,pass));
    assert.deepEqual(await decodeArchive(temp,changed,next),await decodeArchive(temp,merged,pass));
    b.change(135);
    assert.equal((await b.call('update',{parts:['zoom'],reuse:true})).done,'saved');
    assert.equal(fs.readdirSync(dir).length,1);
    const updated=await decodeArchive(temp,fs.readFileSync(selected),next);
    assert.equal(updated.parts.zoom[0].value.level,135);
    assert.equal(updated.parts.bookmarks.length,1);
    console.log('PASS linked file, stale writer, rotation, selective update, single file');
    const cancelled=await a.call('drive');
    await a.call('cancel');
    assert.equal((await a.call('save',{...config,drive:cancelled.drive.token})).error,'changed');
    const plan=await a.call('drive');
    assert.equal(plan.drive.exists,false);
    assert.equal(fs.readdirSync(drive).length,0);
    assert.equal((await a.call('save',{...config,drive:plan.drive.token})).done,'saved');
    const dest=path.join(drive,'Sapifortis Yedekleri','Sapifortis-Profil.7z');
    const first=fs.readFileSync(dest);
    const again=await b.call('drive');
    assert.equal(again.drive.exists,true);
    assert.equal((await b.call('link',{password:pass,drive:again.drive.token})).file,dest);
    assert.deepEqual(fs.readFileSync(dest),first);
    a.change(170);
    assert.equal((await a.call('update',{parts,reuse:true})).done,'saved');
    assert.notDeepEqual(fs.readFileSync(dest),first);
    assert.deepEqual(fs.readdirSync(path.dirname(dest)),[path.basename(dest)]);
    assert.equal((await b.call('update',{parts,password:pass})).error,'stale');
    console.log('PASS Drive detection, creation, relink and same-file update');
    const names=new Set(fs.readdirSync(dir));
    const pdfTarget=path.join(dir,'pdf.7z');
    dialog.showSaveDialog=async()=>({filePath:pdfTarget});
    selected=path.join(temp,'example.pdf');
    const pdf=Buffer.from('%PDF-1.7\n% test data\n%%EOF');
    fs.writeFileSync(selected,pdf);
    const pdfSave=await a.call('save',{...config,parts:['pdf'],trust:false});
    assert.equal(pdfSave.done,'saved',pdfSave.error);
    selected=path.join(dir,fs.readdirSync(dir).find(f=>!names.has(f)));
    const pdfPreview=await b.call('restore',{parts:['pdf'],password:pass,other:true});
    assert.ok(pdfPreview.preview,pdfPreview.error);
    const pdfRestore=await apply(pdfPreview);
    assert.equal(pdfRestore.pdfSaved,true,pdfRestore.error);
    const target=path.join(temp,'b','ProfileArchives');
    const files=fs.readdirSync(target,{recursive:true}).filter(f=>f.endsWith('.pdf'));
    assert.equal(files.length,1);
    assert.deepEqual(fs.readFileSync(path.join(target,files[0])),pdf);
    console.log('PASS explicitly selected PDF restored byte for byte');
    const persistent=peer('persist');
    selected=dest;
    assert.equal((await persistent.call('link',{password:pass,trust:true})).file,dest);
    persistent.close();
    const reopened=peer('persist');
    assert.equal((await reopened.call('status')).file,dest);
    assert.equal((await reopened.call('status')).trusted,true);
    const before=fs.readFileSync(dest);
    reopened.change(150);
    await reopened.m.checkpoint(profile);
    assert.deepEqual(fs.readFileSync(dest),before);
    assert.equal((await reopened.call('update',{parts:['zoom'],reuse:true})).done,'saved');
    assert.notDeepEqual(fs.readFileSync(dest),before);
    fs.renameSync(dest,dest+'.unavailable');
    assert.equal((await reopened.call('update',{parts:['zoom'],reuse:true})).error,'storage');
    assert.equal(fs.existsSync(dest),false);
    reopened.close();
    console.log('PASS restart, remembered file, manual-only Drive writes and missing destination');
    a.close();b.close();console.log('PASS DPAPI, explicit save, preview, rollback copy, restore, merge conflicts, local only, private mode');
    app.quit();
  }).catch(e=>{console.error(e);app.exit(1);});
}
