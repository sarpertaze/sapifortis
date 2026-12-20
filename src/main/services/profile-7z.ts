import { spawn } from 'node:child_process';
import { argon2idAsync } from '@noble/hashes/argon2';
import { randomBytes, randomUUID } from 'node:crypto';
import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { archiveParts, archivePassword, type Part } from '../../shared/profile-archive';
import type { SyncRow } from '../../shared/cloud-sync';
import { seal, unseal } from './sync-crypto';
import { hash } from './sync-local';

export type ProfileImage={format:'Sapifortis/1',time:number,device:string,parts:Partial<Record<Part,SyncRow[]>>};
// Also filter older SFP1 archives. Site zoom, UI zoom and per-tab zoom
// belong to this device and must never survive an import or export.
export function portableImage(image:ProfileImage):ProfileImage{
  const parts:ProfileImage['parts']={};
  for(const part of archiveParts){
    if(!Object.hasOwn(image.parts,part))continue;
    const rows=image.parts[part];
    if(!Array.isArray(rows))throw Error('invalid');
    if(part==='tabs'||part==='settings'){
      parts[part]=JSON.parse(JSON.stringify(rows,(key,v)=>/^(shellZoom|zoom|zoomFactor|defaultZoom|pageZoom)$/i.test(key)?undefined:v));
    }else parts[part]=rows;
  }
  return {format:'Sapifortis/1',time:image.time,device:image.device,parts};
}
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
type ArchiveLocation='local'|'drive';
export async function readArchive(file:string,location:ArchiveLocation='local'){
  const info=await lstat(file);
  if(!info.isFile() || info.isSymbolicLink() || info.size>cap || info.size<32) throw Error('invalid');
  // Drive for desktop on Windows can report zero links for both the file and
  // its directory. Never accept that layout for the managed local backup.
  if(info.nlink!==1){
    if(location!=='drive'||process.platform!=='win32'||info.nlink!==0||!info.ino)throw Error('invalid');
    const parent=await lstat(path.dirname(file));
    if(!parent.isDirectory()||parent.isSymbolicLink()||parent.nlink!==0||parent.dev!==info.dev||
       await realpath(file)!==file)throw Error('changed');
  }
  const handle=await open(file,'r');
  try {
    const actual=await handle.stat();
    if(!actual.isFile() || info.nlink!==actual.nlink || info.dev!==actual.dev || info.ino!==actual.ino || actual.size!==info.size) throw Error('changed');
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
    const bytes=Buffer.concat([format,salt,seal(key.toString('base64url'),context,portableImage(image))]);
    return await workspace(root,async dir=>{
      await writeFile(path.join(dir,entry),bytes,{flag:'wx',mode:0o600});
      await run(dir,['a','-t7z','-p','-mhe=on','-mx=0','profile.7z',entry],password);
      const check=await run(dir,['x','-so','-t7z','profile.7z',entry],password,cap);
      if(!check.equals(bytes)) throw Error('storage');
      return readArchive(path.join(dir,'profile.7z'));
    });
  }finally{key.fill(0);}
}

export async function decodeArchive(root:string,bytes:Buffer,password:string):Promise<ProfileImage>{
  if(!archivePassword(password)) throw Error('length');
  if(bytes.length>cap) throw Error('invalid');
  return workspace(root,async dir=>{
    await writeFile(path.join(dir,'profile.7z'),bytes,{flag:'wx',mode:0o600});
    // Never extract archive paths to disk. Only the encrypted profile payload is accepted.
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
    if(items.length!==1 || items[0].name!==entry)throw Error('invalid');
    const data=await extract(items[0]);
    if(!data.subarray(0,4).equals(format))throw Error('invalid');
    const key=await derive(password,data.subarray(4,28));
    try {
      const result=unseal(key.toString('base64url'),context,data.subarray(28)) as ProfileImage;
      if(result.format!=='Sapifortis/1' || typeof result.device!=='string'|| result.device.length>64 ||
        !Number.isSafeInteger(result.time)||!result.parts||Array.isArray(result.parts))throw Error('invalid');
      return portableImage(result);
    }finally{key.fill(0);}
  });
}
// Profiles share the main process. Serialize commits for the same destination
// even when two windows have different profile IDs.
const writing=new Set<string>();
export async function writeArchive(file:string,bytes:Buffer,expected:string|undefined,guard:()=>void,location:ArchiveLocation='local') {
  const key=path.resolve(file).toLowerCase();
  if(writing.has(key))throw Error('busy');
  writing.add(key);
  try{await commitArchive(file,bytes,expected,guard,location);}finally{writing.delete(key);}
}
async function commitArchive(file:string,bytes:Buffer,expected:string|undefined,guard:()=>void,location:ArchiveLocation) {
  const temp=path.join(path.dirname(file),'.sapifortis-'+randomUUID()+'.tmp');
  try{
    const h=await open(temp,'wx',0o600);
    try {await h.writeFile(bytes);await h.sync();}finally{await h.close();}
    if(!(await readArchive(temp,location)).equals(bytes))throw Error('storage');
    if(await realpath(path.dirname(file))!==path.dirname(file))throw Error('changed');
    const prior=await readArchive(file,location).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if((prior&&hash(prior))!==expected) throw Error('changed');
    guard();
    // Creation must never overwrite a file that appeared after the picker closed.
    if(expected===undefined)await copyFile(temp,file,constants.COPYFILE_EXCL);
    else await rename(temp,file);
    if(!(await readArchive(file,location)).equals(bytes))throw Error('storage');
  }finally{await rm(temp,{force:true}).catch(()=>undefined);}
}
