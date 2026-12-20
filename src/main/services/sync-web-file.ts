import { lstat, open, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { CloudFile, CloudStore } from '../../shared/cloud-sync';
import { seal, unseal, vaultId } from './sync-crypto';
import { hash } from './sync-local';
import { fileName } from './sync-provider';

// A sealed index authenticates the entire set, including omitted/extra records.
// The following bytes are existing sealed envelopes, never paths to extract.
const context = 'sapifortis/web-file/index/v1';
const maxSize = 64 * 1024 * 1024;
type Entry = {name:string; size:number; version:string};

export function pack(key:string, records:Map<string,Buffer>) {
  const index = Array.from(records, ([name,data]) => ({name,size:data.length,version:hash(data)}));
  const encrypted = seal(key,context,index);
  const prefix = Buffer.alloc(8);
  prefix.write('SFW1');
  prefix.writeUInt32LE(encrypted.length,4);
  if (records.size>256 || index.reduce((n,r)=>n+r.size,8+encrypted.length)>maxSize) throw Error('quota');
  return Buffer.concat([prefix,encrypted,...records.values()]);
}

export function unpack(key:string, bytes:Buffer) {
  if (bytes.length<8 || bytes.toString('latin1',0,4)!=='SFW1') throw Error('invalid');
  let pos = 8+bytes.readUInt32LE(4);
  if (pos>bytes.length || pos>128*1024) throw Error('invalid');
  const index=unseal(key,context,bytes.subarray(8,pos)) as Entry[];
  if (!Array.isArray(index) || !index.length || index.length>256) throw Error('invalid');
  const records = new Map<string,Buffer>();
  const prefix='sf1-'+vaultId(key)+'-';
  for (const item of index) {
    if (!item || typeof item.name!=='string' || !item.name.startsWith(prefix) || !fileName.test(item.name) ||
        records.has(item.name) || !Number.isSafeInteger(item.size) || item.size<=64 || item.size>16*1024*1024 ||
        pos+item.size>bytes.length) throw Error('invalid');
    const data=bytes.subarray(pos,pos+item.size);
    if (hash(data)!==item.version || data.toString('latin1',0,4)!=='SFS1') throw Error('invalid');
    records.set(item.name,data);
    pos+=item.size;
  }
  if (pos!==bytes.length) throw Error('invalid');
  return records;
}

export async function webFileStore(file:string,key:string,creating:boolean,guard:()=>void) {
  if (!/^[a-z]:[\\/]/i.test(file) || file.slice(2).includes(':') || path.extname(file).toLowerCase()!=='.sapisync')
    throw Error('invalid');
  const parent=await realpath(path.dirname(file));
  const dest=path.join(parent,path.basename(file));
  if (!/^[a-z]:[\\/]/i.test(dest)) throw Error('invalid');
  const temp=path.join(parent,'.sapifortis-'+hash(path.basename(dest).toLowerCase())+'.tmp');
  async function snapshot() {
    guard();
    const before=await lstat(dest,{bigint:true}).catch(e=>{
      if (e.code!=='ENOENT') throw e;
      return undefined;
    });
    if (!before) return;
    if (!before.isFile() || before.isSymbolicLink() || before.nlink!==1n) throw Error('invalid');
    if (before.size>maxSize) throw Error('quota');
    const handle=await open(dest,'r');
    try {
      const verify=(info:typeof before)=>{
        if (info.dev!==before.dev || info.ino!==before.ino || info.size!==before.size ||
            info.mtimeNs!==before.mtimeNs || info.nlink!==1n) throw Error('changed');
      };
      verify(await handle.stat({bigint:true}));
      const data=Buffer.alloc(Number(before.size));
      for(let offset=0;offset<data.length;){
        guard();
        const {bytesRead}=await handle.read(data,offset,data.length-offset,offset);
        if (!bytesRead) throw Error('changed');
        offset+=bytesRead;
      }
      verify(await lstat(dest,{bigint:true}));
      guard();
      return data;
    } finally {await handle.close();}
  }
  const initial=await snapshot();
  if (creating && initial) throw Error('changed');
  if (!creating && !initial) throw Error('missing');
  let version=initial && hash(initial);
  let records=initial ? unpack(key,initial) : new Map<string,Buffer>();
  async function unchanged() {
    const current=await snapshot();
    if ((current && hash(current))!==version) throw Error('changed');
    guard();
  }
  const store:CloudStore={
    identity:async()=>'web-file-v1',
    async list(){
      await unchanged();
      return Array.from(records,([name,data])=>({name,id:name,version:hash(data)}));
    },
    async read(entry:CloudFile){
      guard();
      const data=records.get(entry.name);
      if (!data || hash(data)!==entry.version) throw Error('changed');
      return data;
    },
    async write(name,data,previous){
      guard();
      const old=records.get(name);
      if (!fileName.test(name) || !name.startsWith('sf1-'+vaultId(key)+'-') || data.length>16*1024*1024 ||
          data.length<=64 || data.toString('latin1',0,4)!=='SFS1') throw Error('invalid');
      if (previous ? previous.name!==name || !old || hash(old)!==previous.version : !!old) throw Error('changed');
      const next=new Map(records).set(name,data);
      const bytes=pack(key,next);
      // Only one writer may stage this destination. Never remove another writer's file.
      const handle=await open(temp,'wx',0o600).catch(e=>{
        if (e.code==='EEXIST') throw Error('changed');
        throw e;
      });
      let staged=true;
      const owner=await handle.stat({bigint:true});
      async function ours(){
        const info=await lstat(temp,{bigint:true});
        return info.dev===owner.dev && info.ino===owner.ino && info.isFile() && info.nlink===1n;
      }
      try {
        try {await handle.writeFile(bytes); await handle.sync();} finally {await handle.close();}
        await unchanged();
        if (!await ours()) throw Error('changed');
        guard();
        await rename(temp,dest);
        staged=false;
        version=hash(bytes);
        await unchanged();
        records=next;
        return {name,id:name,version:hash(data)};
      } finally {
        if (staged && await ours().catch(()=>false)) await unlink(temp).catch(()=>undefined);
      }
    },
  };
  return {store,fingerprint:version??'new',original:initial};
}
