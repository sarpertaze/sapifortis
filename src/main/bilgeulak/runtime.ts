import { spawn } from 'node:child_process';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { diskSha256, verifyCpuRuntime } from '../services/llama-worker';

import selection from '../../../training/bilgeulak/product-selection.json';
import worker from '../../../training/bilgeulak/worker.lock.json';
import { PackageStore, type PackageTrust } from './packages';

type Pin={trust:PackageTrust};
const WORKER='bilgeulak-worker.exe';

// Trust is pinned in the compiled app. Standard builds without a model stay unpinned.
declare const __BILGEULAK_BUILD_TRUST__:PackageTrust|undefined;
const release: Pin | undefined = typeof __BILGEULAK_BUILD_TRUST__==='undefined'
  ? undefined : {trust:__BILGEULAK_BUILD_TRUST__};
export function bilgeulakRoot(native:string,profile:string){
  return release ? path.join(native,'bilgeulak-local') : profile;
}

export class Inference {
  private active=false;
  private store:PackageStore;
  constructor(private native:string,productRoot:string,private pin:Pin|undefined=release){
    this.store=new PackageStore(productRoot,pin?.trust);
  }
  private async paths() {
    const pin=this.pin;
    if (!pin) throw Error('model_unavailable');
    const verified=await this.store.active();
    if (!verified) throw Error('model_unavailable');
    // A release must also match the chosen single model. Isolated comparison
    // tests inject their own ephemeral trust and cannot install a release.
    if(pin===release && Object.entries(selection).some(([key,value])=>
      verified.manifest[key as keyof typeof selection]!==value))throw Error('model_unavailable');
    const model=verified.model;
    const root=path.join(this.native,'bilgeulak');
    const exe=path.join(root,WORKER);
    const runtime=path.join(this.native,'llama');
    if (!(await lstat(root)).isDirectory() || !(await lstat(runtime)).isDirectory() ||
        (await readdir(root)).some(f=>f!==WORKER) || !(await lstat(exe)).isFile() ||
        await diskSha256(exe)!==worker.sha256) throw Error('model_unavailable');
    await verifyCpuRuntime(runtime);
    return {root,model,exe,runtime};
  }
  async ready() {
    if (!this.pin) return false;
    try {await this.paths(); return true;} catch {return false;}
  }
  async generate(text:string, signal:AbortSignal, context?:{id:string;title:string;text:string;sha256:string}[]) {
    if (this.active) throw Error('busy');
    if (text.length>512 || /<\||\|>|\p{Cc}/u.test(text)) throw Error('invalid_arguments');
    const request=JSON.stringify(context?{text,context}:{text});
    if (Buffer.byteLength(request)>8192 || /<\||\|>/u.test(request))throw Error('invalid_arguments');
    this.active=true;
    try {
      const {model,exe,runtime}=await this.paths();
      signal.throwIfAborted();
      const systemRoot=process.env.SystemRoot??'C:\\Windows';
      return await new Promise<string>((resolve,reject)=>{
        const child=spawn(exe,['--generate',model],{
          cwd:runtime,windowsHide:true,stdio:['pipe','pipe','ignore'],signal,timeout:30000,
          env:{SystemRoot:systemRoot,PATH:path.join(systemRoot,'System32')},
        });
        let response=Buffer.alloc(0),invalid=false;
        child.once('error',()=>{invalid=true;});
        child.stdin.on('error',()=>{invalid=true;});
        child.stdout.on('data',(chunk:Buffer)=>{
          if (response.length+chunk.length>4096) {invalid=true; child.kill();}
          else response=Buffer.concat([response,chunk]);
        });
        child.once('close',code=>{
          if (invalid || code!==0 || signal.aborted || !response.length) return reject(Error('model_unavailable'));
          try {resolve(new TextDecoder('utf-8',{fatal:true}).decode(response));}
          catch {reject(Error('invalid_proposal'));}
        });
        child.stdin.end('Request: '+request+'\nProposal: ');
      });
    } finally {this.active=false;}
  }
}
