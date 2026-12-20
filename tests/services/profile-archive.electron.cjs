// All profiles, keys and archives in this test are disposable fixtures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
if(!process.versions.electron){
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sapifortis-archive-'));
  try{
    require('esbuild').buildSync({stdin:{resolveDir:root,loader:'ts',contents:
      ['profile-archive','profile-drive','data-store','credentials','profile-7z','sync-crypto'].map(m=>"export * from './src/main/services/"+m+"'").concat("export * from './src/renderer/archive-copy'").join(';\n')},
      bundle:true,platform:'node',external:['electron'],outfile:path.join(temp,'app.cjs')});
    const r=require('node:child_process').spawnSync(path.join(root,'.cache/electron',require('../../engine-lock.json').electron,'electron.exe'),
      [__filename,temp,'--user-data-dir='+path.join(temp,'electron')],{windowsHide:true,stdio:'inherit',timeout:220000});
    if(r.error)throw r.error;
    process.exitCode=r.status??1;
  }finally{fs.rmSync(temp,{force:true,recursive:true,maxRetries:4});}
}else{
  const {app,dialog,shell}=require('electron');
  app.disableHardwareAcceleration();
  app.whenReady().then(async()=>{
    const temp=fs.realpathSync.native(process.argv[2]);
    const {ProfileArchive,BrowserDataStore,CredentialService,encodeArchive,decodeArchive,portableImage,readArchive}=require(path.join(temp,'app.cjs'));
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
    assert.deepEqual(portableImage({...sample,parts:{zoom:[{id:'x'}],tabs:[{id:'t',value:{tabs:[{zoom:130,url:'x'}]}}],
      settings:[{id:'preferences',value:{shellZoom:120,theme:'midnight'}}]}}).parts,
      {tabs:[{id:'t',value:{tabs:[{url:'x'}]}}],settings:[{id:'preferences',value:{theme:'midnight'}}]});
    let probes=0;
    const reveals=[];
    shell.showItemInFolder=file=>reveals.push(file);
    const profile='pilot';
    function peer(name,roots=driveRoots){
      const local=path.join(temp,name);
      const data=new BrowserDataStore(local),credentials=new CredentialService(local,data,()=>{});
      const prefs={theme:name==='a'?'midnight':'matrix',shellZoom:name==='a'?125:90};
      const owner={profileId:profile,window:{id:1,isDestroyed:()=>false},privateMode:false,session:{}};
      const m=new ProfileArchive(local,data,{
        driveRoots:()=>{probes++;return roots();},preferences:async()=>({...prefs}),
        update:async(_,values)=>{assert.equal(values.shellZoom,undefined);Object.assign(prefs,values);},
        sessions:()=>[{id:'s',value:{tabs:[{url:'https://fixture.invalid/',zoom:125}]}}],
        restoreSessions:(_,rows)=>{assert.equal(rows[0].value.tabs[0].zoom,undefined);},
        inventory:()=>[],zoom:()=>{throw Error('zoom must stay local');},setZoom:()=>{throw Error('zoom must stay local');}
      },credentials,()=>{});
      return {prefs,data,owner,call:(op,extra={})=>m.handle(owner,{profile,op,...extra},()=>owner,async()=>{throw Error('consent');}),
        close:()=>{m.dispose();credentials.dispose();data.close();}};
    }
    const config={password:pass,repeat:pass,remember:true};
    let a=peer('a');
    assert.equal((await a.call('web')).error,'missing');
    assert.deepEqual(reveals,[]);
    a.data.addBookmark(profile,{url:'https://fixture.invalid/a',title:'Synthetic'});
    assert.equal((await a.call('create',{...config,passwords:true})).error,'consent');
    assert.equal((await a.call('create',{...config,repeat:'Wrong123!'})).error,'length');
    const created=await a.call('create',config);
    assert.equal(created.done,'created',created.error);
    assert.equal((await a.call('create',config)).error,'exists');
    const before=fs.readFileSync(created.file);
    const image=await decodeArchive(temp,before,pass);
    assert.ok(!('zoom' in image.parts));
    assert.ok(!JSON.stringify(image.parts).toLowerCase().includes('zoom'));
    assert.equal(image.parts.bookmarks.length,1);
    assert.equal(probes,0);
    a.close();a=peer('a');
    assert.equal((await a.call('status')).trusted,true);
    a.data.addBookmark(profile,{url:'https://fixture.invalid/b',title:'Another'});
    assert.equal((await a.call('update')).done,'updated');
    assert.equal(probes,0);
    const saved=fs.readFileSync(created.file);
    assert.notDeepEqual(saved,before);
    assert.equal(fs.readdirSync(path.dirname(created.file)).length,1);
    const web=await a.call('web',{file:'arbitrary.7z',url:'https://fixture.invalid/',select:true});
    assert.equal(web.done,'webReady');
    assert.deepEqual(reveals,[created.file]);
    assert.equal(probes,0);
    assert.deepEqual(fs.readFileSync(created.file),saved);
    fs.writeFileSync(created.file,before);
    assert.equal((await a.call('web')).error,'changed');
    fs.writeFileSync(created.file,saved);
    a.owner.privateMode=true;
    assert.equal((await a.call('web')).error,'restricted');
    a.owner.privateMode=false;
    assert.deepEqual(reveals,[created.file]);
    console.log('PASS manual Drive web reveals only a verified local archive without desktop access');
    // Reproduce Drive for desktop's zero-link metadata in a disposable directory.
    let upload;
    if(process.platform==='win32'){
      const io=require('node:fs/promises');
      const {lstat,open}=io;
      const virtual=file=>typeof file==='string'&&file.startsWith(drive+path.sep);
      let links=0;
      io.lstat=async(file,...args)=>{
        const stat=await lstat(file,...args);
        if(virtual(file))stat.nlink=links;
        return stat;
      };
      io.open=async(file,...args)=>{
        const handle=await open(file,...args);
        if(virtual(file)){
          const original=handle.stat.bind(handle);
          handle.stat=async(...params)=>Object.assign(await original(...params),{nlink:links});
        }
        return handle;
      };
      try{
        upload=await a.call('upload');
        assert.equal(upload.done,'uploaded',upload.error);
        await assert.rejects(readArchive(upload.drive),/invalid/);
        assert.deepEqual(await readArchive(upload.drive,'drive'),saved);
        links=2;
        await assert.rejects(readArchive(upload.drive,'drive'),/invalid/);
        assert.equal((await a.call('upload')).error,'transferInvalid');
        console.log('PASS zero links only on virtual Drive, multiple links rejected, no false password error');
      }finally{io.lstat=lstat;io.open=open;}
    }else upload=await a.call('upload');
    assert.equal(upload.done,'uploaded',upload.error);
    assert.deepEqual(fs.readFileSync(upload.drive),saved);
    assert.equal(path.basename(upload.drive),'Sapifortis-Profil.7z');
    assert.equal(path.basename(path.dirname(upload.drive)),'Sapifortis Yedekleri');
    console.log('PASS single local archive, restart, manual update/upload, three zoom exclusions');
    const b=peer('b',async()=>[]);
    assert.equal((await b.call('download')).prompt,'selectDrive');
    selected=drive;
    assert.equal((await b.call('download',{select:true})).prompt,'password');
    assert.equal((await b.call('download',{password:'Wrong123!'})).error,'invalid');
    const pending=await b.call('download',config);
    assert.equal(pending.prompt,'restore',pending.error);
    assert.equal(b.data.bookmarks(profile).length,0);
    const restored=await b.call('download',{...config,token:pending.token});
    assert.equal(restored.done,'restored',restored.error);
    assert.equal(b.data.bookmarks(profile).length,2);
    assert.equal(b.prefs.shellZoom,90);
    assert.equal(b.prefs.theme,'midnight');
    assert.deepEqual(fs.readFileSync(upload.drive),saved);
    assert.equal((await a.call('update')).done,'updated');
    assert.deepEqual(fs.readFileSync(upload.drive),saved);
    assert.equal((await a.call('upload')).done,'uploaded');
    const newest=fs.readFileSync(upload.drive);
    const conflict=await b.call('upload');
    assert.equal(conflict.prompt,'overwrite');
    assert.deepEqual(fs.readFileSync(upload.drive),newest);
    await b.call('cancel');
    const request=await b.call('delete',{file:upload.drive});
    assert.equal(request.prompt,'delete');
    assert.equal(request.target,restored.file);
    assert.ok(fs.existsSync(restored.file));
    await b.call('cancel');
    assert.equal((await b.call('delete',{token:request.token})).error,'changed');
    const verified=await b.call('delete');
    assert.equal((await b.call('delete',{token:verified.token,file:upload.drive})).done,'deleted');
    assert.equal(fs.existsSync(restored.file),false);
    assert.equal(b.data.bookmarks(profile).length,2);
    assert.deepEqual(fs.readFileSync(upload.drive),newest);
    assert.equal((await b.call('update')).error,'missing');
    b.owner.privateMode=true;
    assert.equal((await b.call('status')).error,'restricted');
    b.owner.privateMode=false;
    assert.equal((await b.call('sync')).error,'invalid');
    console.log('PASS Drive fallback, restore, local zoom unchanged, conflict, delete confirmation, Drive and profile preserved');
    a.close();b.close();
    app.quit();
  }).catch(e=>{console.error(e);app.exit(1);});
}
