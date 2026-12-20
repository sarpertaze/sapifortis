import { archiveName, driveDestination, findDriveRoots } from './profile-drive';
import { dialog, safeStorage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { lstat, mkdir, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { archiveParts, profileActions, archivePassword, type Part, type ArchiveStatus } from '../../shared/profile-archive';
import type { SyncRow } from '../../shared/cloud-sync';
import { paperUrl } from '../../shared/research-workspace';
import { languages } from '../../shared/bilgeulak';
import type { BrowserDataStore } from './data-store';
import type { ServiceContext } from './downloads';
import type { CredentialService } from './credentials';
import { defaultZoomId } from '../platform/page-zoom';
import { hash, type LocalView } from './sync-local';
import { portableImage, decodeArchive, encodeArchive, readArchive, writeArchive, type ProfileImage } from './profile-7z';

export type ArchiveHost={
  zoom:(profile:string)=>SyncRow[];
  setZoom:(profile:string,before:SyncRow[],after:SyncRow[])=>void;
  driveRoots?:()=>Promise<string[]>;
  preferences:(profile:string)=>Promise<object>;
  update:(profile:string,prefs:object,old:object,guard:()=>void)=>Promise<void>;
  sessions:(profile:string)=>SyncRow[];
  restoreSessions:(profile:string,rows:SyncRow[],apply:boolean)=>void;
  inventory:(profile:string)=>SyncRow[];
};
type Config={device:string;parts:Part[];saved?:number;trusted?:string;revision?:string;drive?:string;remote?:string};
type Owner=ServiceContext&{localAiRestricted?:boolean};
type Guard=()=>void;
type Input=Record<string,unknown>;
type Review={token:string;kind:string;target:string;owner:number;expires:number;local?:string;remote?:string};
const setting='profile.file.sfp1';
const defaults:Part[]=['bookmarks','history','settings','tabs','notes','extensions'];
const safeErrors=['length','invalid','exists','missing','storage','restricted','busy','install','quota','consent','changed','rollback','noDriveFile'];
const equal=(a:unknown,b:unknown)=>isDeepStrictEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)));
function panes(values:unknown){
  const sizes:Record<string,number>={};
  if(values&&typeof values==='object')for(const k of ['dock','split','ai','research']){
    const n=(values as Input)[k];
    if(typeof n==='number'&&Number.isInteger(n)&&(k==='split'?n>=2500&&n<=7500:n>=280&&n<=16384))sizes[k]=n;
  }
  return sizes;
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
  private pending=new Map<string,Promise<ArchiveStatus>>();
  private reviews=new Map<string,Review>();
  private closed=false;
  constructor(private root:string,private db:BrowserDataStore,private host:ArchiveHost,
    private credentials:CredentialService,private notify:(profile:string,channel:string,value:unknown)=>void){}
  clear(p:string){this.reviews.delete(p);}
  dispose(){this.closed=true;this.reviews.clear();}
  async finish(){await Promise.allSettled([...this.pending.values()]);}
  private async directory(p:string){
    let dir=await realpath(this.root);
    for(const component of ['ProfileFiles',hash(p)]){
      dir=path.join(dir,component);
      await mkdir(dir,{recursive:true});
      if((await lstat(dir)).isSymbolicLink()||await realpath(dir)!==dir)throw Error('storage');
    }
    return dir;
  }
  private async view(p:string,key:Part):Promise<LocalView>{
    const db=this.db,host=this.host;
    if(key==='tabs')return {rows:host.sessions(p),commit:async(rows,_,guard)=>{guard();host.restoreSessions(p,rows,true);}};
    if(key==='extensions')return {rows:host.inventory(p),commit:async()=>{}};
    if(key==='settings'){
      const current=await host.preferences(p);
      const {shellZoom:_localZoom,...portable}=current as Input;
      const rows:SyncRow[]=[{id:'preferences',value:portable}];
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
    if(key==='passwords'||key==='addresses')return this.credentials.syncView(p,key);
    const view=db.syncView(p,key);
    return {rows:view.rows,commit:async(rows,_,guard)=>{
      await view.commit(rows,undefined,guard);
      this.notify(p,key==='bookmarks'?'library.state':'library.historyChanged',{});
    }};
  }
  private async image(p:string,c:Config,parts:Part[],guard:Guard){
    const image:ProfileImage={format:'Sapifortis/1',device:c.device,time:Date.now(),parts:{}};
    for(const part of parts){guard();image.parts[part]=(await this.view(p,part)).rows;}
    guard();
    return portableImage(image);
  }
  async handle(owner:Owner,input:Input,context:()=>Owner,consent:()=>Promise<void>):Promise<ArchiveStatus>{
    const p=owner.profileId;
    const guard=()=>{
      const now=context();
      if(this.closed||owner.window.isDestroyed()||p!==input.profile||now.profileId!==p||
        owner.window!==now.window||now.session!==owner.session||owner.privateMode||now.privateMode||
        owner.localAiRestricted||now.localAiRestricted)throw Error('restricted');
    };
    try{
      guard();
      if(this.pending.has(p)){
        if(input.op!=='status')return {error:'busy'};
        await this.pending.get(p);guard();
      }
      if(input.op==='status')return await this.run(owner,input,guard,consent);
      const job=this.run(owner,input,guard,consent);
      this.pending.set(p,job);
      try{return await job;}finally{this.pending.delete(p);}
    }catch(e){
      const reason=(e as Error).message;
      if(reason==='invalid'&&(input.op==='upload'||input.op==='web'))return {error:'transferInvalid'};
      return {error:safeErrors.includes(reason)?reason:'storage'};
    }
  }
  private async run(owner:Owner,input:Input,guard:Guard,consent:()=>Promise<void>):Promise<ArchiveStatus>{
    const p=owner.profileId,op=input.op;
    if(op==='readZoom'||op==='setZoom'){
      const rows=this.host.zoom(p);
      if(op==='setZoom'){
        const level=input.level;
        if(typeof level!=='number'||!Number.isInteger(level)||level<50||level>250)throw Error('invalid');
        guard();this.host.setZoom(p,rows,[...rows.filter(r=>r.id!==defaultZoomId),{id:defaultZoomId,value:{level}}]);
      }
      return {zoomDefault:Number(this.host.zoom(p).find(r=>r.id===defaultZoomId)?.value.level??100)};
    }
    const c=this.db.setting<Config>(p,setting)??{device:randomUUID(),parts:defaults};
    const dir=await this.directory(p),file=path.join(dir,archiveName);
    const info=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(info&&(!info.isFile()||info.isSymbolicLink()||info.nlink!==1))throw Error('storage');
    guard();
    const status=(extra:ArchiveStatus={}):ArchiveStatus=>({
      file:info?file:undefined,saved:info?.mtimeMs,trusted:!!c.trusted,...extra
    });
    if(op==='status')return status();
    if(op==='cancel'){this.clear(p);return status();}
    if(op!=='web'&&!profileActions.some(a=>a===op))throw Error('invalid');
    const local=info?await readArchive(file):undefined;
    const revision=local&&hash(local);
    const review=this.reviews.get(p);
    const confirm=(kind:'delete'|'overwrite'|'restore',target:string,remote?:string)=>{
      guard();
      if(input.token!==undefined){
        if(!review||review.token!==input.token||review.kind!==kind||review.target!==target||
          review.owner!==owner.window.id||review.expires<Date.now()||review.local!==revision||
          review.remote!==remote)throw Error('changed');
        this.clear(p);return;
      }
      const token=randomUUID();
      this.reviews.set(p,{token,kind,target,owner:owner.window.id,expires:Date.now()+180000,local:revision,remote});
      return status({prompt:kind,token,target});
    };
    if(op==='delete'){
      if(!local)throw Error('missing');
      const prompt=confirm('delete',file);if(prompt)return prompt;
      // Neither the renderer nor an old folder binding can supply a deletion target.
      if(await this.directory(p)!==dir||hash(await readArchive(file))!==revision)throw Error('changed');
      guard();await unlink(file);
      delete c.saved;delete c.trusted;delete c.revision;c.parts=defaults;
      this.db.saveSetting(p,setting,c);
      return {done:'deleted'};
    }
    if(op==='create'&&local)throw Error('exists');
    if((op==='update'||op==='upload'||op==='web')&&(!local||revision!==c.revision))throw Error(local?'changed':'missing');
    if(op==='web'){
      // Reveal only the managed, verified archive. The website never receives its path.
      if(await this.directory(p)!==dir)throw Error('changed');
      guard();
      shell.showItemInFolder(file);
      return status({done:'webReady'});
    }
    const remember=async(pass:string)=>{
      const secret=input.remember===true?await safeStorage.encryptStringAsync(pass):undefined;
      guard();c.trusted=secret?.toString('base64');
    };
    const password=async()=>{
      if(typeof input.password==='string'&&input.password)return input.password;
      if(c.trusted&&op!=='create')return (await safeStorage.decryptStringAsync(Buffer.from(c.trusted,'base64'))).result;
    };
    const store=async(bytes:Buffer,saved:number,parts:Part[])=>{
      if(await this.directory(p)!==dir)throw Error('changed');
      await writeArchive(file,bytes,revision,guard);
      c.revision=hash(bytes);c.saved=saved;c.parts=parts;
      this.db.saveSetting(p,setting,c);
      return status({file,saved,trusted:!!c.trusted});
    };
    if(op==='create'||op==='update'){
      const pass=await password();
      if(!pass)return status({prompt:'password'});
      if(!archivePassword(pass)||(op==='create'&&input.repeat!==pass))throw Error('length');
      if(local)await decodeArchive(this.root,local,pass);
      const parts:Part[]=op==='create'?[...defaults]:[...c.parts];
      if(op==='create'){
        if(input.passwords===true)parts.push('passwords');
        if(input.addresses===true)parts.push('addresses');
      }
      if(parts.includes('passwords')||parts.includes('addresses')){guard();await consent();}
      guard();
      const image=await this.image(p,c,parts,guard);
      if(image.parts.settings&&Object.keys(panes(input.layout)).length)image.parts.settings.push({id:'panes',value:panes(input.layout)});
      const bytes=await encodeArchive(this.root,image,pass);
      if(input.password)await remember(pass);
      return {...await store(bytes,image.time,parts),done:op==='create'?'created':'updated'};
    }

    // Only the two explicit Drive actions can probe a mounted drive.
    if(op!=='upload'&&op!=='download')throw Error('invalid');
    let root=c.drive;
    if(input.select===true){
      const picked=await dialog.showOpenDialog(owner.window,{title:'Google Drive',properties:['openDirectory']});
      guard();if(picked.canceled||!picked.filePaths[0])return status();
      root=await realpath(picked.filePaths[0]);
      guard();c.drive=root;delete c.remote;this.db.saveSetting(p,setting,c);
    }else if(!root){
      const candidates=await (this.host.driveRoots??findDriveRoots)();
      if(candidates.length===1)root=candidates[0];
    }
    if(!root||await realpath(root).catch(()=>null)!==root)return status({prompt:'selectDrive'});
    const target=await driveDestination(root,false);
    if(target.toLowerCase().startsWith((await realpath(this.root)).toLowerCase()+path.sep))throw Error('storage');
    guard();
    const remote=await readArchive(target,'drive').catch(e=>{if(e.code!=='ENOENT')throw e;});
    const remoteHash=remote?hash(remote):undefined;
    if(op==='upload'&&local){
      if(input.token!==undefined||(remote&&remoteHash!==c.remote&&remoteHash!==revision)){
        const prompt=confirm('overwrite',target,remoteHash);if(prompt)return prompt;
      }
      guard();
      if(await driveDestination(root,true)!==target)throw Error('changed');
      if(hash(await readArchive(file))!==revision)throw Error('changed');
      if(remoteHash!==revision)await writeArchive(target,local,remoteHash,guard,'drive');
      guard();c.drive=root;c.remote=revision;
      this.db.saveSetting(p,setting,c);
      return status({done:'uploaded',drive:target});
    }
    if(!remote)throw Error('noDriveFile');
    const pass=await password();
    const challenge=()=>status({prompt:'password',target});
    if(!pass)return challenge();
    if(!archivePassword(pass))throw Error('length');
    const incoming=await decodeArchive(this.root,remote,pass).catch(e=>{
      if(!input.password&&e.message==='invalid')return undefined;
      throw e;
    });
    if(!incoming)return challenge();
    const parts=archiveParts.filter(k=>Object.hasOwn(incoming.parts,k));
    if(!parts.length)throw Error('invalid');
    const sensitive=parts.includes('passwords')||parts.includes('addresses');
    for(const k of parts)index(incoming.parts[k]!);
    const prompt=confirm('restore',target,remoteHash);
    if(prompt){
      return {...prompt,protectedData:sensitive};
    }
    if(sensitive){guard();await consent();}
    guard();
    if(input.password)await remember(pass);
    const current=await this.image(p,c,parts,guard);
    if(incoming.parts.notes)notes(incoming.parts.notes);
    if(incoming.parts.tabs)this.host.restoreSessions(p,incoming.parts.tabs,false);
    const sanitized=await encodeArchive(this.root,incoming,pass);
    if(hash(await readArchive(target,'drive'))!==remoteHash)throw Error('changed');
    const applied:Part[]=[];
    try{
      for(const part of parts){
        const rows=incoming.parts[part]!;
        if(part==='extensions'||part==='tabs'||equal(current.parts[part],rows))continue;
        const view=await this.view(p,part);
        if(!equal(view.rows,current.parts[part]))throw Error('changed');
        guard();await view.commit(rows,undefined,guard);applied.push(part);
      }
      const tabs=incoming.parts.tabs;
      if(tabs&&!equal(current.parts.tabs,tabs)){guard();this.host.restoreSessions(p,tabs,true);}
      c.drive=root;c.remote=remoteHash;
      const result=await store(sanitized,incoming.time,parts);
      return {...result,done:'restored',layout:panes(incoming.parts.settings?.find(r=>r.id==='panes')?.value)};
    }catch(e){
      for(const part of applied.reverse()){
        const view=await this.view(p,part);
        const rows=incoming.parts[part]!;
        if(!equal(view.rows,part==='settings'?rows.filter(r=>r.id!=='panes'):rows))throw Error('rollback');
        await view.commit(current.parts[part]!,undefined,guard);
      }
      throw e;
    }
  }
}
