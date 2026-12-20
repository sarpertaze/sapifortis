import { spawn } from 'node:child_process';
import { argon2idAsync } from '@noble/hashes/argon2';
import { randomBytes, randomUUID } from 'node:crypto';
import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { archivePassword, type Part } from '../../shared/profile-archive';
import type { SyncRow } from '../../shared/cloud-sync';
import { seal, unseal, vaultId } from './sync-crypto';
import { merge } from './sync-engine';
import { unpack } from './sync-web-file';
import { parseTabs } from './sync-transfer';
import { hash } from './sync-local';

export type ProfileImage={format:'Sapifortis/1',time:number,device:string,parts:Partial<Record<Part,SyncRow[]>>};
const entry='Sapifortis.sfp';
const cap=66*1024*1024;
const format=Buffer.from('SFP1');
const context='Sapifortis/1/portable-backup';
const program=path.join(process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files','7-Zip','7z.exe');

// Both stdin and stdout are private pipes. No password on the command line or in a log.
async function run(dir:string,args:string[],password:string,max=8192):Promise<Buffer>{
  if (!archivePassword(password)) throw Error('length');
  const exe=await lstat(program).catch(()=>undefined);
  if (!exe?.isFile() || exe.isSymbolicLink()) throw Error('install');
  return new Promise((resolve,reject)=>{
    const child=spawn(program,[args[0],'-sccUTF-8','-bsp0',...args.slice(1)],{cwd:dir,windowsHide:true,stdio:['pipe','pipe','ignore'],timeout:45000});
    const chunks:Buffer[]=[];
    let size=0;
    child.on('error',()=>reject(Error('install')));
    child.stdin.on('error',()=>{});
    child.stdin.end(password+'\n'+password+'\n','utf8');
    child.stdout.on('data',(data:Buffer)=>{
      size+=data.length;
      if(size>max) child.kill();
      else chunks.push(data);
    });
    child.once('close',code=>{
      if(code!==0 || size>max) reject(Error(args[0]==='a'?'storage':'invalid'));
      else resolve(Buffer.concat(chunks));
      for(const chunk of chunks) chunk.fill(0);
    });
  });
}
async function derive(password:string,salt:Buffer) {
  const message=Buffer.from(password);
  try {
    // The Windows Electron build uses BoringSSL and lacks Node's native Argon2 provider.
    const derived=await argon2idAsync(message,salt,{p:1,t:3,m:65536,dkLen:32,asyncTick:8});
    return Buffer.from(derived.buffer,derived.byteOffset,derived.length);
  } finally {message.fill(0);}
}
async function workspace<T>(root:string,fn:(dir:string)=>Promise<T>) {
  const temp=path.join(await realpath(root),'ArchiveScratch');
  await mkdir(temp,{recursive:true});
  if((await lstat(temp)).isSymbolicLink() || await realpath(temp)!==temp) throw Error('storage');
  const dir=await mkdtemp(path.join(temp,'job-'));
  try{return await fn(dir);} finally{await rm(dir,{recursive:true,force:true,maxRetries:3});}
}
export async function readArchive(file:string){
  const info=await lstat(file);
  if(!info.isFile() || info.isSymbolicLink() || info.nlink!==1 || info.size>cap || info.size<32) throw Error('invalid');
  const handle=await open(file,'r');
  try {
    const actual=await handle.stat();
    if(info.dev!==actual.dev || info.ino!==actual.ino || actual.size!==info.size) throw Error('changed');
    const data=await handle.readFile();
    if(data.length!==info.size || data.subarray(0,6).toString('hex')!=='377abcaf271c') throw Error('invalid');
    return data;
  } finally {await handle.close();}
}
export async function encodeArchive(root:string,image:ProfileImage,password:string){
  if(!archivePassword(password)) throw Error('length');
  const salt=randomBytes(24);
  const key=await derive(password,salt);
  try{
    // Only the already authenticated, encrypted payload ever touches the staging directory.
    const bytes=Buffer.concat([format,salt,seal(key.toString('base64url'),context,image)]);
    return await workspace(root,async dir=>{
      await writeFile(path.join(dir,entry),bytes,{flag:'wx',mode:0o600});
      await run(dir,['a','-t7z','-p','-mhe=on','-mx=0','profile.7z',entry],password);
      const check=await run(dir,['x','-so','-t7z','profile.7z',entry],password,cap);
      if(!check.equals(bytes)) throw Error('storage');
      return readArchive(path.join(dir,'profile.7z'));
    });
  }finally{key.fill(0);}
}

function legacy(sync:Buffer,recovery:Buffer):ProfileImage{
  const raw=JSON.parse(recovery.toString('utf8'));
  if(raw.format!=='sapifortis-key-v1') throw Error('invalid');
  const vault=vaultId(raw.key);
  const files=unpack(raw.key,sync);
  const markers=[...files.keys()].filter(n=>n.endsWith('-vault.bin'));
  if(markers.length!==1) throw Error('invalid');
  const read=(p:string,n:string)=>unseal(raw.key,JSON.stringify(['sapifortis',1,p,'folder-v1',n]),files.get(n)!) as {data:unknown};
  const provider=['googleWeb','microsoftWeb','local','google','microsoft'].find(p=>{
    try{return (read(p,markers[0]).data as {vault:string}).vault===vault;}catch{return false;}
  });
  if(!provider) throw Error('invalid');
  const parts:ProfileImage['parts']={};
  for(const c of ['bookmarks','history','zoom','addresses','passwords','appearance','tabs'] as const){
    const entries=[...files.keys()].filter(n=>n.endsWith('-'+c+'.bin'));
    if(!entries.length)continue;
    const remote=entries.map(n=>read(provider,n).data);
    if(c==='tabs') {
      parts.tabs=remote.flatMap(t=>parseTabs(t).map(row=>({id:hash(row.url),value:row})));
      parts.tabs=[...new Map(parts.tabs.map(t=>[t.id,t])).values()];
    } else {
      const result=merge({device:randomUUID(),collection:c,local:[],remote});
      if(result.conflicts) throw Error('conflict');
      if(c==='appearance') {
        const theme=result.rows.find(r=>r.id==='theme')?.value.theme;
        if(typeof theme==='string')parts.settings=[{id:'preferences',value:{theme}}];
      } else parts[c]=result.rows;
    }
  }
  return {format:'Sapifortis/1',time:0,device:'1.2.3',parts};
}
export async function decodeArchive(root:string,bytes:Buffer,password:string,allowSensitive=false):Promise<ProfileImage>{
  if(!archivePassword(password)) throw Error('length');
  if(bytes.length>cap) throw Error('invalid');
  return workspace(root,async dir=>{
    await writeFile(path.join(dir,'profile.7z'),bytes,{flag:'wx',mode:0o600});
    // Never extract archive paths to disk. Accept one current payload or the two original files only.
    const list=(await run(dir,['l','-slt','-t7z','profile.7z'],password,16384)).toString('utf8').replace(/\r/g,'');
    const items=list.split('\n----------\n')[1]?.trim().split(/\n\n+/).map(block=>{
      const names=[...block.matchAll(/^Path = (.+)$/gm)];
      const size=Number(/^Size = (\d+)$/m.exec(block)?.[1]);
      if(names.length!==1 || !/^[\p{L}\p{N} _().-]{1,160}$/u.test(names[0][1]) || !/^Encrypted = \+$/m.test(block)
        || !Number.isSafeInteger(size) || size<=0 || size>cap)throw Error('invalid');
      return {name:names[0][1],size};
    });
    if(!items?.length)throw Error('invalid');
    const extract=async(item:typeof items[number])=>{
      const content=await run(dir,['x','-so','-t7z','profile.7z','--',item.name],password,item.size);
      if(content.length!==item.size)throw Error('invalid');
      return content;
    };
    if(items.length===2){
      const sync=items.find(f=>f.name.endsWith('.sapisync')),key=items.find(f=>f.name.endsWith('.sapikey'));
      if(!sync || !key || key.size>1024) throw Error('invalid');
      if(!allowSensitive) throw Error('verifyLegacy');
      const recovery=await extract(key);
      try{return legacy(await extract(sync),recovery);}finally{recovery.fill(0);}
    }
    if(items.length!==1 || items[0].name!==entry)throw Error('invalid');
    const data=await extract(items[0]);
    if(!data.subarray(0,4).equals(format))throw Error('invalid');
    const key=await derive(password,data.subarray(4,28));
    try {
      const result=unseal(key.toString('base64url'),context,data.subarray(28)) as ProfileImage;
      if(result.format!=='Sapifortis/1' || typeof result.device!=='string'|| result.device.length>64 ||
        !Number.isSafeInteger(result.time)||!result.parts||Array.isArray(result.parts))throw Error('invalid');
      return result;
    }finally{key.fill(0);}
  });
}
// Profiles share the main process. Serialize commits for the same destination
// even when two windows have different profile IDs.
const writing=new Set<string>();
export async function writeArchive(file:string,bytes:Buffer,expected:string|undefined,guard:()=>void) {
  const key=path.resolve(file).toLowerCase();
  if(writing.has(key))throw Error('busy');
  writing.add(key);
  try{await commitArchive(file,bytes,expected,guard);}finally{writing.delete(key);}
}
async function commitArchive(file:string,bytes:Buffer,expected:string|undefined,guard:()=>void) {
  const temp=path.join(path.dirname(file),'.sapifortis-'+randomUUID()+'.tmp');
  try{
    const h=await open(temp,'wx',0o600);
    try {await h.writeFile(bytes);await h.sync();}finally{await h.close();}
    if(!(await readArchive(temp)).equals(bytes))throw Error('storage');
    if(await realpath(path.dirname(file))!==path.dirname(file))throw Error('changed');
    const prior=await readArchive(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if((prior&&hash(prior))!==expected) throw Error('changed');
    guard();
    // Creation must never overwrite a file that appeared after the picker closed.
    if(expected===undefined)await copyFile(temp,file,constants.COPYFILE_EXCL);
    else await rename(temp,file);
    if(!(await readArchive(file)).equals(bytes))throw Error('storage');
  }finally{await rm(temp,{force:true}).catch(()=>undefined);}
}
