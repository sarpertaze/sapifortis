import { archiveName, driveDestination, findDriveRoots } from './profile-drive';
import { dialog, safeStorage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { lstat, mkdir, readdir, realpath, unlink, readFile, writeFile, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { archiveParts, archivePassword, type Part, type ArchiveStatus } from '../../shared/profile-archive';
import type { SyncRow } from '../../shared/cloud-sync';
import { paperUrl } from '../../shared/research-workspace';
import { languages } from '../../shared/bilgeulak';
import type { BrowserDataStore } from './data-store';
import type { ServiceContext } from './downloads';
import type { LocalStores } from './sync-transfer';
import { defaultZoomId } from '../platform/page-zoom';
import { hash, type LocalView } from './sync-local';
import { decodeArchive, encodeArchive, readArchive, writeArchive, type ProfileImage } from './profile-7z';

export type ArchiveHost={
  driveRoots?:()=>Promise<string[]>;
  preferences:(profile:string)=>Promise<object>;
  update:(profile:string,prefs:object,old:object,guard:()=>void)=>Promise<void>;
  sessions:(profile:string)=>SyncRow[];
  restoreSessions:(profile:string,rows:SyncRow[],apply:boolean)=>void;
  inventory:(profile:string)=>SyncRow[];
};
type Config={file?:string;revision?:string;folder?:string;device:string;parts:Part[];saved?:number;local?:number;digest?:string;trusted?:string;devices?:string[]};
type Guard=()=>void;
type Input=Record<string,unknown>;
type Review={owner:number;token:string;expires:number;path:string;digest:string;parts:Part[];mode:'restore'|'sync'};
const setting='profile.archive.1';
const defaults:Part[]=['bookmarks','history','zoom','settings','tabs','extensions'];
const version=/^(\d{13})-([a-f0-9]{64})\.7z$/;
const safeErrors=['stale','legacy','exists','length','invalid','changed','install','storage','cancelled','consent','quota','conflict','part','busy','rollback'];
const equal=(a:unknown,b:unknown)=>isDeepStrictEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)));
function panes(values:unknown){
  const sizes:Record<string,number>={};
  if(values&&typeof values==='object')for(const k of ['dock','split','ai','research']){
    const n=(values as Input)[k];
    if(typeof n==='number'&&Number.isInteger(n)&&(k==='split'?n>=2500&&n<=7500:n>=280&&n<=16384))sizes[k]=n;
  }
  return sizes;
}
function selection(value:unknown){
  if(!Array.isArray(value)||!value.length||value.some(p=>!archiveParts.includes(p))) throw Error('part');
  return archiveParts.filter(p=>value.includes(p));
}
function index(rows:SyncRow[]) {
  if(!Array.isArray(rows)||rows.length>100000)throw Error('invalid');
  const map=new Map<string,SyncRow>();
  for(const r of rows){
    if(typeof r?.id!=='string'||!r.id||r.id.length>16384||map.has(r.id)||!r.value||typeof r.value!=='object'||Array.isArray(r.value))throw Error('invalid');
    map.set(r.id,r);
  }
  return map;
}
function checkedPdfs(rows:SyncRow[]) {
  let total=0;
  if(rows.length>16)throw Error('quota');
  return rows.map(({id,value})=>{
    if(typeof value.data!=='string'||typeof value.name!=='string'||value.name.length>240)throw Error('invalid');
    const bytes=Buffer.from(value.data,'base64');
    total+=bytes.length;
    if(total>24*1024*1024||hash(bytes)!==id||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('invalid');
    return {id,bytes,name:value.name.replace(/[^\p{L}\p{N} _.-]/gu,'_').slice(0,72)};
  });
}
async function choosePdfs(owner:ServiceContext,guard:Guard){
  const result=await dialog.showOpenDialog(owner.window,{properties:['openFile','multiSelections'],filters:[{name:'PDF',extensions:['pdf']}]});
  if(result.canceled||!result.filePaths.length)throw Error('cancelled');
  if(result.filePaths.length>16)throw Error('quota');
  const rows:SyncRow[]=[];
  let total=0;
  for(const file of result.filePaths){
    guard();
    const stat=await lstat(file);
    total+=stat.size;
    if(!stat.isFile()||stat.isSymbolicLink()||path.extname(file).toLowerCase()!=='.pdf')throw Error('invalid');
    if(total>24*1024*1024)throw Error('quota');
    const bytes=await readFile(file);
    if(bytes.length!==stat.size)throw Error('changed');
    rows.push({id:hash(bytes),value:{name:path.parse(file).name,data:bytes.toString('base64')}});
  }
  checkedPdfs(rows);index(rows);
  return rows;
}
function notes(rows:SyncRow[]){
  const data={sources:[] as object[],notes:[] as object[],sessions:[] as object[]};
  for(const {id,value} of rows){
    const {type,...record}=value;
    if(!['sources','notes','sessions'].includes(String(type)) || typeof record.id!=='string'||id!==type+'-'+record.id)throw Error('invalid');
    if(type==='sources'){
      if(typeof record.url!=='string'||paperUrl(record.url)!==record.url||typeof record.title!=='string'||Object.values(record).some(v=>typeof v!=='string'))throw Error('invalid');
      data.sources.push(record);
    }else if(type==='notes'){
      if(typeof record.text!=='string'||Object.values(record).some(v=>typeof v!=='string'))throw Error('invalid');
      data.notes.push(record);
    }else{
      if(typeof record.name!=='string'||![record.sourceIds,record.noteIds].every(a=>Array.isArray(a)&&a.every(v=>typeof v==='string')))throw Error('invalid');
      data.sessions.push(record);
    }
  }
  if(Buffer.byteLength(JSON.stringify(data))>128*1024) throw Error('quota');
  return data;
}
function safeAi(key:string,obj:Input){
  const filtered:Input={};
  if(key==='ai.settings'){
    for(const [name,allowed] of Object.entries({language:['auto','en','en-US','sv','tr'],mode:['fast','thinking'],device:['cpu','vulkan','auto'],routing:['ask','manual','selected','automatic']})){
      if(typeof obj[name]==='string'&&allowed.includes(obj[name] as string))filtered[name]=obj[name];
    }
    if(typeof obj.selected==='string'&&/^[a-z0-9_.-]{1,96}$/i.test(obj.selected))filtered.selected=obj.selected;
  }else if(key==='bilgeulak.v1.settings'){
    for(const n of ['input','output']) if(languages.some(l=>l===obj[n]))filtered[n]=obj[n];
  }
  return filtered;
}
export class ProfileArchive {
  private drives=new Map<string,{root:string;token:string;owner:number;expires:number}>();
  private reviews=new Map<string,Review>();
  private pdfDirs=new Map<string,string>();
  private failures=new Set<string>();
  constructor(private root:string,private db:BrowserDataStore,private host:ArchiveHost,private stores:(p:string)=>LocalStores){}
  clear(p:string){this.reviews.delete(p);this.drives.delete(p);}
  private config(p:string):Config{
    return this.db.setting<Config>(p,setting)??{device:randomUUID(),parts:defaults};
  }
  active(p:string){return !!this.db.setting<Config>(p,setting)?.trusted;}
  private save(p:string,c:Config){this.db.saveSetting(p,setting,c);}
  private async directory(p:string){
    const root=await realpath(this.root);
    let dir=root;
    for(const component of ['ProfileArchives',hash(p)]){
      dir=path.join(dir,component);
      await mkdir(dir,{recursive:true});
      if((await lstat(dir)).isSymbolicLink()||await realpath(dir)!==dir)throw Error('storage');
    }
    return dir;
  }
  private async history(p:string){
    return (await readdir(await this.directory(p))).filter(f=>version.test(f)).sort().reverse();
  }
  private async local(p:string,c:Config,bytes:Buffer,guard:Guard){
    const dir=await this.directory(p);
    const time=Date.now();
    await writeArchive(path.join(dir,time+'-'+hash(bytes)+'.7z'),bytes,undefined,guard);
    c.local=time;
    for(const name of (await this.history(p)).slice(10)){
      const file=path.join(dir,name);
      if(hash(await readArchive(file))===version.exec(name)![2]){guard();await unlink(file);}
    }
  }
  private async view(p:string,key:Part):Promise<LocalView>{
    const db=this.db,host=this.host;
    if(key==='pdf')return {rows:[],commit:async()=>{}};
    if(key==='tabs')return {rows:host.sessions(p),commit:async(rows,_,guard)=>{guard();host.restoreSessions(p,rows,true);}};
    if(key==='extensions')return {rows:host.inventory(p),commit:async()=>{}};
    if(key==='settings'){
      const current=await host.preferences(p);
      const rows:SyncRow[]=[{id:'preferences',value:{...current}}];
      for(const id of ['ai.settings','bilgeulak.v1.settings']){
        const prefs=db.setting<Input>(p,id);
        if(prefs)rows.push({id,value:safeAi(id,prefs)});
      }
      return {rows,commit:async(incoming,_,guard)=>{
        const prefs=incoming.find(r=>r.id==='preferences');
        if(prefs)await host.update(p,prefs.value,current,guard);
        guard();
        for(const {id,value} of incoming) if(id==='ai.settings'||id==='bilgeulak.v1.settings'){
          db.saveSetting(p,id,{...db.setting<Input>(p,id),...safeAi(id,value)});
        }
      }};
    }
    if(key==='notes'){
      const read=()=>db.setting<Record<string,Input[]>>(p,'research.workspace')??{};
      const before=read();
      const rows=['sources','notes','sessions'].flatMap(type=>(before[type]??[]).map(r=>({id:type+'-'+r.id,value:{...r,type}})));
      return {rows,commit:async(next,_,guard)=>{guard();if(!equal(before,read()))throw Error('changed');db.saveSetting(p,'research.workspace',notes(next));}};
    }
    return this.stores(p).view(key);
  }
  private async image(p:string,c:Config,parts:Part[],guard:Guard){
    const image:ProfileImage={format:'Sapifortis/1',device:c.device,time:Date.now(),parts:{}};
    for(const part of parts){guard();image.parts[part]=(await this.view(p,part)).rows;}
    guard();
    return image;
  }
  async checkpoint(p:string,guard:Guard){
    const c=this.config(p);
    if(!c.trusted)return;
    try {
      // Background snapshots never touch a destination folder, cloud client or credential vault.
      const parts=c.parts.filter(k=>k!=='passwords'&&k!=='addresses'&&k!=='pdf');
      if(!parts.length)return;
      const image=await this.image(p,c,parts,guard);
      const digest=hash(JSON.stringify(image.parts));
      if(c.digest===digest && (await this.history(p)).length)return;
      const pass=(await safeStorage.decryptStringAsync(Buffer.from(c.trusted,'base64'))).result;
      await this.local(p,c,await encodeArchive(this.root,image,pass),guard);
      guard();c.digest=digest;this.save(p,c);this.failures.delete(p);
    }catch{this.failures.add(p);}
  }

  async handle(owner:ServiceContext,input:Input,guard:Guard,consent:()=>Promise<void>,minutes:number):Promise<ArchiveStatus>{
    const p=owner.profileId,c=this.config(p),op=input.op;
    const status=async(extra:Partial<ArchiveStatus>={}):Promise<ArchiveStatus>=>{
      const versions=(await this.history(p)).slice(0,10).map(id=>({id,time:Number(id.slice(0,13))}));
      guard();
      const zoomDefault=(await this.stores(p).view('zoom')).rows.find(r=>r.id===defaultZoomId)?.value.level as number|undefined;
      return {file:c.file,zoomDefault:zoomDefault??100,parts:c.parts,saved:c.saved,lastLocal:c.local,folder:c.folder&&path.basename(c.folder),
        devices:c.devices,trusted:!!c.trusted,auto:minutes,versions,error:this.failures.has(p)?'storage':undefined,...extra};
    };
    try{
      guard();
      if(op==='status'||op==='interval')return await status();
      if(op==='zoomDefault'){
        const level=input.level;
        if(typeof level!=='number'||!Number.isInteger(level)||level<50||level>250)throw Error('invalid');
        const view=await this.stores(p).view('zoom');
        await view.commit([...view.rows.filter(r=>r.id!==defaultZoomId),{id:defaultZoomId,value:{level}}],undefined,guard);
        return await status();
      }
      if(op==='cancel'){this.clear(p);return await status();}
      if(op==='forget'){delete c.trusted;delete c.digest;this.save(p,c);return await status({done:'forgot'});}
      if(op==='show'){
        const dir=input.pdf===true?this.pdfDirs.get(p):input.local===true?await this.directory(p):c.folder;
        guard();
        if(!dir||await shell.openPath(dir))throw Error('storage');
        return await status();
      }
      if(op==='drive'){
        this.drives.delete(p);
        const roots=await (this.host.driveRoots??findDriveRoots)();
        guard();
        const selected=roots.length===1?roots[0]:(await dialog.showOpenDialog(owner.window,{
          title:'Google Drive',defaultPath:roots[0],properties:['openDirectory']})).filePaths[0];
        guard();if(!selected)throw Error('cancelled');
        const root=await realpath(selected);
        const file=await driveDestination(root,false);
        const exists=!!await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
        const token=randomUUID();
        guard();
        this.drives.set(p,{root,token,owner:owner.window.id,expires:Date.now()+300000});
        return await status({drive:{token,file,exists}});
      }
      if(op==='save'||op==='link'||op==='update'||op==='change'){
        const reuse=op==='update'&&c.trusted&&input.reuse===true;
        const pass=reuse?(await safeStorage.decryptStringAsync(Buffer.from(c.trusted!,'base64'))).result:input.password;
        if(!archivePassword(pass)||(op==='save'&&input.repeat!==pass))throw Error('length');
        const next=op==='change'?input.next:pass;
        if(!archivePassword(next)||(op==='change'&&next!==input.repeat))throw Error('length');
        const parts=op==='save'||op==='update'?selection(input.parts):c.parts;
        if((op==='save'||op==='update')&&(parts.includes('passwords')||parts.includes('addresses')))await consent();
        guard();
        let file=c.file;
        const drive=input.drive!==undefined?this.drives.get(p):undefined;
        if(input.drive!==undefined){
          if(!drive||drive.token!==input.drive||drive.expires<Date.now()||drive.owner!==owner.window.id||
            (op!=='save'&&op!=='link'))throw Error('changed');
          file=await driveDestination(drive.root,false);
        }else if(op==='save'){
          file=(await dialog.showSaveDialog(owner.window,{defaultPath:path.join(c.folder??'',archiveName),
            filters:[{name:'Sapifortis',extensions:['7z']}]})).filePath;
        }else if(op==='link'){
          file=(await dialog.showOpenDialog(owner.window,{defaultPath:c.folder,properties:['openFile'],
            filters:[{name:'Sapifortis',extensions:['7z']}]})).filePaths[0];
        }
        guard();if(!file)throw Error('cancelled');
        if(!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.7z'||path.basename(file).includes(':'))throw Error('invalid');
        const internal=(await realpath(this.root)).toLowerCase()+path.sep;
        if(file.toLowerCase().startsWith(internal))throw Error('storage');
        if(drive&&op==='save')await driveDestination(drive.root,true);
        const dir=await realpath(path.dirname(file));
        if(dir.toLowerCase().startsWith(internal)||dir.toLowerCase()+path.sep===internal)throw Error('storage');
        file=path.join(dir,path.basename(file));
        if((op==='change'||op==='update')&&file!==c.file)throw Error('changed');
        let previous:ProfileImage|undefined,prior:Buffer|undefined;
        if(op!=='save'){
          prior=await readArchive(file);
          if(op!=='link'&&hash(prior)!==c.revision)throw Error('stale');
          previous=await decodeArchive(this.root,prior,pass).catch(e=>{if(e.message==='verifyLegacy')throw Error('legacy');throw e;});
          if(!archiveParts.some(k=>Object.hasOwn(previous!.parts,k)))throw Error('invalid');
          guard();
        }else if(await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;}))throw Error('exists');
        const secret=!reuse&&input.trust===true?await safeStorage.encryptStringAsync(next):undefined;
        guard();
        let bytes:Buffer;
        if(op==='link'){
          bytes=prior!;
          c.parts=archiveParts.filter(k=>Object.hasOwn(previous!.parts,k));
          c.saved=previous!.time;
        }else{
          const image=op==='change'?previous!:await this.image(p,c,parts,guard);
          if(op!=='change'){
            if(image.parts.settings&&Object.keys(panes(input.layout)).length)
              image.parts.settings.push({id:'panes',value:panes(input.layout)});
            if(parts.includes('pdf'))image.parts.pdf=await choosePdfs(owner,guard);
            // A partial update must not discard other categories from a linked archive.
            if(previous)image.parts={...previous.parts,...image.parts};
          }
          guard();
          bytes=await encodeArchive(this.root,image,next);
          guard();
          if(await realpath(dir)!==dir)throw Error('changed');
          if(prior&&op==='update'&&minutes)await this.local(p,c,prior,guard);
          await writeArchive(file,bytes,prior?hash(prior):undefined,guard);
          c.saved=image.time;c.parts=parts;
        }
        guard();
        c.folder=dir;c.file=file;c.revision=hash(bytes);
        if(!reuse){c.trusted=secret?.toString('base64');delete c.digest;}
        this.clear(p);
        this.save(p,c);
        if(op==='save'&&minutes)await this.local(p,c,bytes,guard);
        guard();this.save(p,c);this.failures.delete(p);
        return await status({done:op==='link'?'linked':op==='change'?'changedPassword':'saved'});
      }
      const review=this.reviews.get(p);
      const confirm=op==='apply';
      if(confirm&&(!review||review.owner!==owner.window.id||review.token!==input.token||review.expires<Date.now()))throw Error('changed');
      if(!confirm&&op!=='restore'&&op!=='sync')throw Error('invalid');
      const mode=confirm?review!.mode:op as 'restore'|'sync';
      const pass=input.password;
      if(!archivePassword(pass))throw Error('length');
      let file:string|undefined;
      if(confirm)file=review!.path;
      else if(typeof input.version==='string'&&version.test(input.version)&&mode==='restore'){
        file=path.join(await this.directory(p),input.version);
      }else if(c.file&&input.other!==true){
        file=c.file;
      }else{
        if(mode==='sync')throw Error('invalid');
        file=(await dialog.showOpenDialog(owner.window,{defaultPath:c.folder,properties:['openFile'],filters:[{name:'Sapifortis',extensions:['7z']}]})).filePaths[0];
      }
      guard();
      if(!file)throw Error('cancelled');
      if(path.extname(file).toLowerCase()!=='.7z')throw Error('invalid');
      if(mode==='sync'&&(file!==c.file||await realpath(path.dirname(file))!==c.folder))throw Error('changed');
      const bytes=await readArchive(file);
      let verified=false;
      const verify=async()=>{if(!verified){await consent();guard();verified=true;}};
      const incoming=await decodeArchive(this.root,bytes,pass).catch(async e=>{
        if(e.message!=='verifyLegacy')throw e;
        if(mode==='sync')throw Error('legacy');
        await verify();return decodeArchive(this.root,bytes,pass,true);
      });
      guard();
      const parts=confirm?review!.parts:selection(input.parts).filter(k=>Object.hasOwn(incoming.parts,k));
      if(!parts.length)throw Error('part');
      if(parts.includes('passwords')||parts.includes('addresses'))await verify();
      const current=await this.image(p,c,parts,guard);
      const includeLayout=(image:ProfileImage)=>{
        if(image.parts.settings&&Object.keys(panes(input.layout)).length)
          image.parts.settings.push({id:'panes',value:panes(input.layout)});
      };
      includeLayout(current);
      const digest=hash(JSON.stringify([hash(bytes),current.parts]));
      if(confirm&&digest!==review!.digest)throw Error('changed');
      const plans=new Map<Part,SyncRow[]>();
      const items=parts.map(part=>{
        const local=current.parts[part]!,remote=incoming.parts[part]!;
        const here=index(local),there=index(remote);
        let conflicts=0;
        if(mode==='sync'){
          for(const [id,item] of there){
            const own=here.get(id);
            if(own&&!equal(own.value,item.value)){
              conflicts++;
              if(input.choice==='local')continue;
            }
            here.set(id,item);
          }
        }
        const rows=mode==='sync'?[...here.values()]:remote;
        if(part==='pdf')checkedPdfs(rows);
        if(part==='notes')notes(rows);
        if(part==='tabs'&&!equal(rows,local))this.host.restoreSessions(p,rows,false);
        plans.set(part,rows);
        const removed=mode==='sync'||part==='tabs'||part==='extensions'?0:local.filter(r=>!there.has(r.id)).length;
        return {part,here:local.length,there:remote.length,removed,conflicts};
      });
      if(!confirm){
        const token=randomUUID();
        this.reviews.set(p,{token,owner:owner.window.id,expires:Date.now()+180000,path:file,digest,mode,parts});
        return await status({preview:{token,mode,time:incoming.time,items}});
      }
      if(items.some(i=>i.conflicts)&&input.choice!=='local'&&input.choice!=='remote')throw Error('conflict');
      this.clear(p);
      // Preserve the exact local categories before the first mutation.
      const rollback=await encodeArchive(this.root,current,pass);
      await this.local(p,c,rollback,guard);
      guard();this.save(p,c);
      const merged:ProfileImage={format:'Sapifortis/1',time:Date.now(),device:c.device,parts:{...incoming.parts,...Object.fromEntries(plans)}};
      const output=mode==='sync'?await encodeArchive(this.root,merged,pass):undefined;
      const recheck=await this.image(p,c,parts,guard);
      includeLayout(recheck);
      if(!equal(recheck.parts,current.parts)||hash(await readArchive(file))!==hash(bytes))throw Error('changed');
      guard();
      const applied:Part[]=[];
      try{
        for(const [part,rows] of plans){
          if(part==='extensions'||part==='tabs'||part==='pdf'||equal(current.parts[part],rows))continue;
          const view=await this.view(p,part);
          if(!equal(view.rows,part==='settings'?current.parts.settings!.filter(r=>r.id!=='panes'):current.parts[part]))throw Error('changed');
          await view.commit(rows,undefined,guard);applied.push(part);
        }
        if(plans.get('pdf')?.length) {
          const folder=await mkdtemp(path.join(await this.directory(p),'PDF-'));
          for(const {id,name,bytes} of checkedPdfs(plans.get('pdf')!)){
            guard();
            await writeFile(path.join(folder,id.slice(0,10)+'-'+name+'.pdf'),bytes,{flag:'wx',mode:0o600});
          }
          this.pdfDirs.set(p,folder);
        }
        const tabs=plans.get('tabs');
        if(tabs&&!equal(current.parts.tabs,tabs)){guard();this.host.restoreSessions(p,tabs,true);}
        if(output){
          if(await realpath(path.dirname(file))!==c.folder)throw Error('changed');
          await writeArchive(file,output,hash(bytes),guard);
          c.revision=hash(output);c.saved=merged.time;
        }
      }catch(e){
        for(const part of applied.reverse()){
          const view=await this.view(p,part);
          if(!equal(view.rows,part==='settings'?plans.get(part)?.filter(r=>r.id!=='panes'):plans.get(part)))throw Error('rollback');
          await view.commit(current.parts[part]!,undefined,guard);
        }
        throw e;
      }
      guard();
      if(mode==='restore'&&file===c.file&&archiveParts.every(k=>!Object.hasOwn(incoming.parts,k)||parts.includes(k)))
        c.revision=hash(bytes);
      c.devices=[...new Set([incoming.device,...(c.devices??[])])].filter(id=>id!==c.device&&/^[a-zA-Z0-9.-]{1,64}$/.test(id)).slice(0,12);
      this.save(p,c);
      const extensions=plans.get('extensions')?.map(row=>String(row.value.name??'').slice(0,90)).filter(Boolean).slice(0,100);
      return await status({done:'applied',extensions,layout:panes(plans.get('settings')?.find(r=>r.id==='panes')?.value),pdfSaved:!!plans.get('pdf')?.length});
    }catch(e){
      const reason=(e as Error)?.message;
      return {parts:c.parts,folder:c.folder&&path.basename(c.folder),trusted:!!c.trusted,saved:c.saved,
        error:safeErrors.includes(reason)?reason:'storage'};
    }
  }
}
