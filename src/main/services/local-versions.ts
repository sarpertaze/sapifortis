import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, realpath, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Collection, SyncRow, SyncStatus } from '../../shared/cloud-sync';
import { merge, seal, unseal, vaultId } from './sync-engine';
import { hash } from './sync-local';
import { parseTabs, type Binding, type LocalStores } from './sync-transfer';
import { pack, unpack } from './sync-web-file';

type Version = NonNullable<SyncStatus['local']>['versions'][number];
type Guard = () => void;
const current = 'Profile.sapisync';
const versionPattern = /^(\d{13})-([a-f0-9]{64})\.sapisync$/;
const limit = 64*1024*1024;
const context = (b:Binding, name:string) => JSON.stringify(['sapifortis',1,b.provider,'folder-v1',name]);
const suffix = (category:Collection) => '-' + category + '.bin';

async function read(file:string) {
  const info = await lstat(file).catch(e => {if (e.code !== 'ENOENT') throw e;});
  if (!info) return;
  if (!info.isFile() || info.isSymbolicLink() || info.nlink!==1 || info.size>limit) throw Error('invalid');
  const handle=await open(file,'r');
  try {
    const actual=await handle.stat();
    if (actual.ino!==info.ino || actual.size!==info.size || actual.dev!==info.dev) throw Error('changed');
    const bytes=await handle.readFile();
    if (bytes.length!==info.size) throw Error('changed');
    return {bytes,time:Math.trunc(info.mtimeMs),id:hash(bytes)};
  } finally { await handle.close(); }
}

async function stage(file:string,bytes:Buffer) {
  const handle=await open(file,'wx',0o600);
  try {await handle.writeFile(bytes);await handle.sync();}
  finally {await handle.close();}
  if (!(await read(file))?.bytes.equals(bytes)) throw Error('storage');
}

// These snapshots have their own writer and no access to the peer store or its outbox.
// Neither a provider path nor an imported file is ever used as the automatic destination.
export class LocalVersions {
  constructor(private root:string) {}

  async directory(profile:string, b:Binding) {
    const home=await realpath(this.root);
    const managed=path.join(home,'LocalProfiles').toLowerCase()+path.sep;
    const external=path.resolve(b.root).toLowerCase()+path.sep;
    if (external.startsWith(managed) || managed.startsWith(external)) throw Error('invalid');
    let folder=home;
    for (const part of ['LocalProfiles',hash(JSON.stringify([profile,vaultId(b.key),b.provider]))]) {
      folder=path.join(folder,part);
      await mkdir(folder,{recursive:true,mode:0o700});
      const stat=await lstat(folder);
      if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(folder)!==folder) throw Error('storage');
    }
    return folder;
  }

  async preserveOriginal(profile:string,b:Binding,bytes:Buffer,guard:Guard) {
    const folder=await this.directory(profile,b);
    const dest=path.join(folder,'Original.sapisync');
    const prior=await read(dest);
    if (prior) {unpack(b.key,prior.bytes);return;}
    const tmp=path.join(folder,randomUUID()+'.tmp');
    try {
      await stage(tmp,bytes);
      guard();
      await link(tmp,dest);
    } finally {await unlink(tmp).catch(()=>undefined);}
  }

  private async history(folder:string) {
    return (await readdir(folder)).filter(n=>versionPattern.test(n)).sort().reverse();
  }

  async list(profile:string,b:Binding):Promise<Version[]> {
    const folder=await this.directory(profile,b);
    const versions:Version[]=[];
    for (const name of [current,...(await this.history(folder)).slice(0,9)]) {
      const file=await read(path.join(folder,name));
      if (!file) continue;
      const match=versionPattern.exec(name);
      if (match && match[2]!==file.id) throw Error('changed');
      const keys=[...unpack(b.key,file.bytes).keys()];
      versions.push({id:file.id,time:match?Number(match[1]):file.time,
        categories:b.selected.filter(c=>keys.some(k=>k.endsWith(suffix(c))))});
    }
    return versions;
  }

  async save(profile:string,b:Binding,stores:LocalStores,guard:Guard,passwordMode:'reuse'|'verified'|'synced'='reuse') {
    const folder=await this.directory(profile,b);
    const dest=path.join(folder,current);
    const old=await read(dest);
    const previous=old ? unpack(b.key,old.bytes) : new Map<string,Buffer>();
    const vault=vaultId(b.key);
    const prefix='sf1-'+vault+'-';
    const marker=[...previous.keys()].find(n=>n.endsWith('-vault.bin')) ?? prefix+randomUUID()+'-vault.bin';
    const device=marker.slice(prefix.length,-'-vault.bin'.length);
    const records=new Map<string,Buffer>();
    records.set(marker,previous.get(marker) ?? seal(b.key,context(b,marker),{revision:1,data:{vault}}));
    for (const c of b.selected) {
      guard();
      if (c==='passwords' && passwordMode!=='verified') {
        const localName=prefix+device+suffix(c);
        const verified=previous.get(localName);
        if (verified && passwordMode==='reuse') {
          records.set(localName,verified);
          continue;
        }
        // No unattended vault decryption. Reuse only the last manually approved sealed checkpoint.
        const name=prefix+b.device+suffix(c);
        const approved=stores.journal(c).read(name);
        const sealed=approved && !approved.pending ? approved.bytes : previous.get(name);
        if (sealed) records.set(name,sealed);
        else if (verified) records.set(localName,verified);
        continue;
      }
      const name=prefix+device+suffix(c);
      const last=previous.get(name);
      const prior=last && unseal(b.key,context(b,name),last) as {revision:number;data:unknown}|undefined;
      let data:unknown;
      if (c==='tabs') data=parseTabs(stores.tabs());
      else {
        const {rows}=await stores.view(c);
        const result=merge({collection:c,device,local:rows,state:prior?.data,remote:[]});
        data=result.outbound;
      }
      guard();
      const revision=(prior?.revision??0)+1;
      if (!Number.isSafeInteger(revision)) throw Error('invalid');
      const next=last && isDeepStrictEqual(data,prior?.data) ? last : seal(b.key,context(b,name),{revision,data});
      if (next.length>16*1024*1024) throw Error('quota');
      records.set(name,next);
    }
    if (records.size===1 || (records.size===previous.size &&
      [...records].every(([name,bytes])=>previous.get(name)?.equals(bytes)))) return old?.time;
    const bytes=pack(b.key,records);
    const temp=path.join(folder,randomUUID()+'.tmp');
    guard();
    try {
      await stage(temp,bytes);
      if (old) {
        const copy=path.join(folder,old.time+'-'+old.id+'.sapisync');
        const existing=await read(copy);
        if (!existing) await stage(copy,old.bytes);
        else if (existing.id!==old.id) throw Error('changed');
      }
      if ((await read(dest))?.id!==old?.id) throw Error('changed');
      guard();
      await rename(temp,dest);
    } finally { await unlink(temp).catch(()=>undefined); }
    const saved=await read(dest);
    if (!saved?.bytes.equals(bytes)) throw Error('storage');
    for (const name of (await this.history(folder)).slice(9)) {
      const file=path.join(folder,name);
      const entry=await read(file);
      if (entry && entry.id===versionPattern.exec(name)![2]) {
        unpack(b.key,entry.bytes);
        guard();
        await unlink(file);
      }
    }
    return saved.time;
  }

  async preview(profile:string,b:Binding,stores:LocalStores,id:string,c:Collection,guard:Guard) {
    if (!b.selected.includes(c) || !/^[a-f0-9]{64}$/.test(id)) throw Error('invalid');
    const folder=await this.directory(profile,b);
    const archived=(await this.history(folder)).find(n=>versionPattern.exec(n)![2]===id);
    const saved=await read(path.join(folder,archived??current));
    if (!saved || saved.id!==id) throw Error('changed');
    const records=unpack(b.key,saved.bytes);
    const name=[...records.keys()].find(k=>k.endsWith(suffix(c)));
    if (!name) throw Error('missing');
    const {data}=unseal(b.key,context(b,name),records.get(name)!) as {data:unknown};
    const writer=name.slice(('sf1-'+vaultId(b.key)+'-').length,-suffix(c).length);
    guard();
    if (c==='tabs') {
      const tabs=parseTabs(data).map(row=>({...row,device:writer}));
      return {digest:hash(id+c), rows:[{collection:c,local:stores.tabs().length,incoming:tabs.length,removed:0,conflicts:0}],
        apply:async()=>tabs};
    }
    const view=await stores.view(c);
    if ((data as {device?:string})?.device!==writer) throw Error('invalid');
    const restored:SyncRow[]=merge({collection:c,device:b.device,local:[],remote:[data]}).rows;
    const retained=new Map(restored.map(row=>[row.id,row.value]));
    const local=new Map(view.rows.map(row=>[row.id,row.value]));
    const incoming=restored.filter(row=>!isDeepStrictEqual(local.get(row.id),row.value)).length;
    const removed=view.rows.filter(row=>!retained.has(row.id)).length;
    return {digest:hash(JSON.stringify([id,c,view.rows])),
      rows:[{collection:c,local:view.rows.length,incoming,removed,conflicts:0}],
      apply:async()=>{
        guard();
        // A restore is a local edit. Keep the last confirmed sync clocks for the next manual merge.
        await view.commit(restored,undefined,guard);
        return undefined;
      }};
  }
}
