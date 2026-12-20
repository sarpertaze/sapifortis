import { execFile } from 'node:child_process';
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const archiveName='Sapifortis-Profil.7z';
const backupFolder='Sapifortis Yedekleri';
const myDrive=['My Drive','Drive’ım',"Drive'ım",'Driveım','Drive’im', 'Min enhet','Meine Ablage','Mon Drive','Mi unidad','Meu Drive','Мой диск','ملفاتي','我的云端硬盘'];
async function directory(dir:string){
  const info=await lstat(dir).catch(()=>undefined);
  return info?.isDirectory() && !info.isSymbolicLink();
}

// Only called by the Drive button. Do not inspect provider credentials or contact Google.
async function mountedVolumes(){
  if(process.platform!=='win32')return [];
  const ps=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const command="[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady -and $_.VolumeLabel -like 'Google Drive*' } | ForEach-Object { $_.Name }";
  const result=await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',command],
    {windowsHide:true,timeout:5000,maxBuffer:4096}).catch(()=>undefined);
  return result?.stdout.split(/\r?\n/).filter(s=>/^[a-z]:\\$/i.test(s))??[];
}
export async function findDriveRoots(home=homedir(),volumes?:string[]){
  const roots=new Set<string>();
  const homeDirs=await readdir(home,{withFileTypes:true}).catch(()=>[]);
  const mirrors=homeDirs.filter(d=>d.isDirectory()&&/^Google Drive(?: \([^)]+\))?$/i.test(d.name)).map(d=>path.join(home,d.name));
  for(const base of [...(volumes??await mountedVolumes()),...mirrors]){
    if(!await directory(base))continue;
    const names=await readdir(base).catch(():string[]=>[]);
    const matches=names.filter(n=>myDrive.includes(n));
    for(const n of matches){
      const dir=path.join(base,n);
      if(await directory(dir))roots.add(await realpath(dir));
    }
    if(!matches.length&&mirrors.includes(base))roots.add(await realpath(base));
  }
  return [...roots];
}

export async function driveDestination(root:string,create:boolean){
  if(!await directory(root)||await realpath(root)!==root)throw Error('storage');
  const dir=path.basename(root)===backupFolder?root:path.join(root,backupFolder);
  if(create && dir!==root)await mkdir(dir,{recursive:false}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const info=await lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(info&&(!info.isDirectory()||info.isSymbolicLink()||await realpath(dir)!==dir))throw Error('storage');
  return path.join(dir,archiveName);
}
