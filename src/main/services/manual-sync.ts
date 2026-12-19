import { dialog, safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Collection, Provider, SyncIssue, SyncStatus } from '../../shared/cloud-sync';
import { isWebProvider } from '../../shared/cloud-sync';
import type { ServiceContext } from './downloads';
import type { BrowserDataStore } from './data-store';
import type { CredentialService } from './credentials';
import type { PasswordConsent } from '../windows-consent';
import { createKey, vaultId } from './sync-engine';
import { folderStore } from './sync-provider';
import { webFileStore } from './sync-web-file';
import { type Binding, type LocalStores, newBinding, planTransfer } from './sync-transfer';

export type SyncHost = {
  tabs:(profile:string)=>{title:string;url:string}[];
  theme:(profile:string)=>Promise<string>;
  setTheme:(profile:string,old:string,next:string,guard:()=>void)=>Promise<void>;
};
type Owner = ServiceContext & {localAiRestricted?: boolean};
type Opts = {
  syncHost?: SyncHost;
  credentialConsent?: PasswordConsent;
  credentialLocale?:(profile:string)=>Promise<string>;
  notify:(profile:string,event:string,value:unknown)=>void;
};
type Review = { binding:Binding; owner:number; expires:number; creating:boolean; digest:string; rows:SyncStatus['preview'] };
type Session = {
  approval?: {nonce:string; owner:number; session:Owner['session']; expires:number};
  job?: AbortController; review?: Review; issue?: SyncIssue; tabs?: SyncStatus['tabs'];
  conflicts:SyncStatus['conflicts']; decisions:Record<string,string>;
};
const setting = 'manual-sync.v1';
const allowed:Collection[] = ['bookmarks','history','passwords','addresses','tabs','appearance'];
const issues:SyncIssue[] = ['quota','retry','conflict','invalid','key','storage','cancelled','changed','missing','consent','verificationUnavailable'];
const title = {
  en:['Choose a local folder for encrypted Sapifortis files','Open the private recovery file','Save the private key offline, outside any cloud folder'],
  tr:['Şifreli Sapifortis dosyaları için yerel klasör seçin','Gizli kurtarma dosyasını açın','Gizli anahtarı tüm bulut klasörlerinin dışında, çevrimdışı saklayın'],
  sv:['Välj en lokal mapp för krypterade Sapifortis-filer','Öppna den privata återställningsfilen','Spara den privata nyckeln offline utanför alla molnmappar'],
};
const filter = [{ name:'Sapifortis', extensions:['sapikey'] }];
const webFilter = [{name:'Sapifortis', extensions:['sapisync']}];
const webTitles = {
  en:['Save a new encrypted .sapisync file','Select the latest .sapisync download to update after confirmation'],
  tr:['Yeni bir şifreli .sapisync dosyası kaydet','Onaydan sonra güncellenecek son .sapisync indirmesini seç'],
  sv:['Spara en ny krypterad .sapisync-fil','Välj den senaste hämtade .sapisync-filen som ska uppdateras efter bekräftelse'],
};
function select(value:unknown):Collection[] {
  if (!Array.isArray(value) || !value.length || value.some(x=>!allowed.includes(x))) throw Error('invalid');
  return allowed.filter(c=>value.includes(c));
}
function below(root:string, file:string) {
  const rel = path.relative(root,file);
  return !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep);
}
async function checkKeyPath(root:string,file:string) {
  if (!/^[a-z]:[\\/]/i.test(file) || file.slice(2).includes(':') || path.extname(file).toLowerCase()!=='.sapikey') throw Error('key');
  const absolute = path.join(await realpath(path.dirname(file)),path.basename(file));
  const reserved = [root,await realpath(root),process.env.OneDrive,process.env.OneDriveConsumer,process.env.OneDriveCommercial];
  if (reserved.some(base=>base && (below(base,file) || below(base,absolute)))) throw Error('key');
}

export class ManualSync {
  private readonly sessions = new Map<string,Session>();
  private closed = false;
  constructor(private data:BrowserDataStore, private credentials:CredentialService, private options:Opts) {}

  private stores(profile:string):LocalStores {
    const {syncHost:host,notify} = this.options;
    return {
      tabs:()=>host!.tabs(profile),
      journal:c=>c==='passwords'||c==='addresses' ? this.credentials.syncJournal(profile) : this.data.syncJournal(profile),
      view:async c=>{
        if (c==='passwords'||c==='addresses') return this.credentials.syncView(profile,c);
        if (c==='appearance') {
          const theme = await host!.theme(profile);
          return {rows:[{id:'theme',value:{theme}}],commit:async (rows,point,guard)=>{
            const next=rows[0]?.value.theme;
            if (rows.length!==1 || rows[0].id!=='theme' || typeof next!=='string' ||
                !['midnight','matrix','nordic','silicon','adaptive'].includes(next)) throw Error('invalid');
            guard();
            if (theme!==next) await host!.setTheme(profile,theme,next,guard);
            guard();
            this.data.syncJournal(profile).save(point);
          }};
        }
        if (c!=='bookmarks' && c!=='history') throw Error('invalid');
        const view = this.data.syncView(profile,c);
        return {rows:view.rows,commit:async (rows,point,guard)=>{
          await view.commit(rows,point,guard);
          notify(profile,c==='bookmarks'?'library.state':'library.historyChanged',{});
        }};
      },
    };
  }

  private async load(profile:string):Promise<Binding|undefined> {
    const raw = this.data.setting<string|null>(profile,setting);
    if (!raw) return;
    const saved = JSON.parse((await safeStorage.decryptStringAsync(Buffer.from(raw,'base64'))).result);
    if (saved.profile!==profile || !saved.binding || !vaultId(saved.binding.key)) throw Error('storage');
    return saved.binding;
  }

  private async save(profile:string,binding:Binding,guard:()=>void) {
    const protectedValue = await safeStorage.encryptStringAsync(JSON.stringify({profile,binding}));
    guard();
    this.data.saveSetting(profile,setting,protectedValue.toString('base64'));
  }

  boundary(profile:string) {
    const session=this.sessions.get(profile);
    session?.job?.abort();
    this.sessions.delete(profile);
  }
  dispose() {
    this.closed=true;
    for (const profile of this.sessions.keys()) this.boundary(profile);
  }

  async handle(owner:Owner, command:string, input:Record<string,unknown>, context:()=>Owner):Promise<SyncStatus> {
    const profile=owner.profileId;
    const scope = ()=>{
      const current=context();
      if (this.closed || owner.window.isDestroyed() || input.profile!==profile || current.profileId!==profile ||
          owner.privateMode || current.privateMode || owner.localAiRestricted || current.localAiRestricted ||
          current.window!==owner.window || current.session!==owner.session) throw Error('changed');
    };
    scope();
    const s:Session=this.sessions.get(profile) ?? {conflicts:{},decisions:{}};
    this.sessions.set(profile,s);
    const available=this.options.syncHost ? allowed : allowed.slice(0,4);
    if (s.review && s.review.expires<Date.now()) s.review=undefined;
    let binding:Binding|undefined;
    let verification:string|undefined;
    const status = ():SyncStatus=>{
      scope();
      const review = s.review?.owner===owner.window.id ? s.review : undefined;
      const target = review?.binding ?? binding;
      return {available,verification,provider:target?.provider,selected:target?.selected ?? ['bookmarks'],
        webFileName:target && isWebProvider(target.provider)?path.basename(target.root):undefined,
        phase:review?'preview':binding?'active':'off',last:binding?.last,issue:s.issue,
        busy:!!s.job || !!s.review && !review,pending:!!binding?.pending,preview:review?.rows,
        conflicts:s.conflicts,tabs:binding?.selected.includes('tabs')?s.tabs:undefined};
    };
    if (command==='cancel') {
      s.approval=undefined;
      if (!s.review || s.review.owner===owner.window.id) { s.job?.abort(); s.review=undefined; s.issue=undefined; }
    }
    if (command==='status' || command==='cancel' || s.job) {
      binding=await this.load(profile).catch(()=>{s.issue='storage';return undefined;});
      return status();
    }
    const controller = s.job = new AbortController();
    // One immediate checkbox approval covers one preview in this window only.
    const approval=s.approval;
    s.approval=undefined;
    const guard=()=>{scope(); if (controller.signal.aborted || this.sessions.get(profile)!==s) throw Error('cancelled');};
    const request = async ()=>{
      binding=await this.load(profile);
      guard();
      if (s.review && (s.review.owner!==owner.window.id || command!=='confirm')) throw Error('changed');
      if (command==='disconnect' && binding) {
        this.data.saveSetting(profile,setting,null);
        const prefix='sf1-'+vaultId(binding.key)+'-'+binding.device+'-';
        this.data.syncJournal(profile).forget(prefix);
        if (binding.selected.some(c=>c==='passwords'||c==='addresses') ||
            Object.keys(binding.seen).some(name=>name.startsWith(prefix) && /-(passwords|addresses)\.bin$/.test(name)))
          this.credentials.syncJournal(profile).forget(prefix);
        binding=undefined; s.tabs=undefined; s.conflicts={}; s.decisions={};
        return;
      }
      if (process.platform!=='win32' || !await safeStorage.isAsyncEncryptionAvailable()) throw Error('storage');
      const lang=await this.options.credentialLocale?.(profile) ?? 'en';
      const labels=title[lang==='tr'||lang==='sv'?lang:'en'];
      const webFile=async (create:boolean)=>{
        const names=webTitles[lang==='tr'||lang==='sv'?lang:'en'];
        guard();
        const file=create
          ? (await dialog.showSaveDialog(owner.window,{title:names[0],filters:webFilter,defaultPath:'Sapifortis.sapisync'})).filePath
          : (await dialog.showOpenDialog(owner.window,{title:names[1],filters:webFilter,properties:['openFile']})).filePaths[0];
        guard();
        if (!file) throw Error('cancelled');
        if (path.extname(file).toLowerCase()!=='.sapisync') throw Error('invalid');
        return file;
      };
      const consent=async (op:'sync'|'recovery')=>{
        guard();
        if (!this.options.credentialConsent) throw Error('verificationUnavailable');
        const granted=await this.options.credentialConsent(owner,lang,op).catch(()=>{throw Error('verificationUnavailable');});
        if (!granted) throw Error('consent');
        guard();
      };
      if (command==='verify') {
        await consent('sync');
        verification=randomUUID();
        s.approval={nonce:verification,owner:owner.window.id,session:owner.session,expires:performance.now()+60_000};
        return;
      }
      const verifyPasswords=async ()=>{
        if ((command==='connect'||command==='select') && approval && approval.nonce===input.verification &&
            approval.owner===owner.window.id && approval.session===owner.session && performance.now()<approval.expires) return;
        await consent('sync');
      };
      const exportKey=async (target:Binding)=>{
        await consent('recovery');
        const {filePath,canceled}=await dialog.showSaveDialog(owner.window,{title:labels[2],filters:filter,
          defaultPath:`Sapifortis-${vaultId(target.key).slice(0,8)}.sapikey`});
        if (canceled || !filePath) throw Error('cancelled');
        await checkKeyPath(isWebProvider(target.provider)?path.dirname(target.root):target.root,filePath);
        guard();
        const handle=await open(filePath,'wx',0o600);
        try {
          const value=JSON.stringify({format:'sapifortis-key-v1',key:target.key});
          await handle.writeFile(value);
          await handle.sync();
        } finally {await handle.close();}
        guard();
      };
      guard();
      if (command==='recover' && binding) return exportKey(binding);
      const preview = command==='connect'||command==='now'||command==='select';
      const review=s.review;
      let target = review?.binding ?? binding;
      let creating=review?.creating ?? false;
      if (command==='connect' && !binding) {
        const provider=input.provider as Provider;
        if (!['google','microsoft','local'].includes(provider) && !isWebProvider(provider)) throw Error('invalid');
        if (input.mode!=='create' && input.mode!=='join') throw Error('invalid');
        const selected=select(input.selected);
        if (selected.includes('passwords')) await verifyPasswords();
        creating=input.mode==='create';
        const root=isWebProvider(provider) ? await webFile(creating) :
          (await dialog.showOpenDialog(owner.window,{title:labels[0],properties:['openDirectory','createDirectory']})).filePaths[0];
        if (!root) throw Error('cancelled');
        guard();
        let key:string;
        if (creating) key=createKey();
        else {
          const result=await dialog.showOpenDialog(owner.window,{title:labels[1],filters:filter,properties:['openFile']});
          const file=result.filePaths[0];
          if (result.canceled || !file) throw Error('cancelled');
          await checkKeyPath(isWebProvider(provider)?path.dirname(root):root,file);
          const stat=await lstat(file);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink!==1 || stat.size>1024) throw Error('key');
          const handle=await open(file,'r');
          try {
            const bytes=Buffer.alloc(1025);
            const size=(await handle.read(bytes)).bytesRead;
            const value=JSON.parse(bytes.toString('utf8',0,size));
            if (value.format!=='sapifortis-key-v1'||!vaultId(value.key)) throw Error('key');
            key=value.key;
          } catch {throw Error('key');} finally {await handle.close();}
        }
        target=newBinding(root,provider,key,selected);
      } else if (command==='now' && binding && isWebProvider(binding.provider) && input.download===true)
        target={...binding,root:await webFile(false)};
      else if (command==='select' && binding) target={...binding,selected:select(input.selected)};
      else if (!(command==='now' && binding || command==='confirm' && review || command==='resolve' && binding)) throw Error('changed');
      guard();
      if (!target || target.selected.some(c=>!available.includes(c))) throw Error('invalid');
      const collection=input.collection as Collection;
      const expected=s.decisions[collection];
      const choice=input.choice;
      if (command==='resolve' && (!target.selected.includes(collection) || !expected ||
          (choice!=='local' && choice!=='remote'))) throw Error('changed');
      if (target.selected.includes('passwords') && (command==='select'||command==='now'||command==='resolve')) await verifyPasswords();
      const web=isWebProvider(target.provider) ? await webFileStore(target.root,target.key,creating,guard) : undefined;
      const store=web?.store ?? folderStore(target.root,controller.signal);
      const plan=await planTransfer(target,store,this.stores(profile),guard,creating,
        command==='resolve'?{collection,choice:choice as 'local'|'remote',expected}:undefined);
      guard();
      const digest=web ? web.fingerprint+':'+plan.digest : plan.digest;
      if (preview) {
        s.review={owner:owner.window.id,binding:target,creating,digest,rows:plan.preview,expires:Date.now()+180_000};
        return;
      }
      if (review && digest!==review.digest) {s.review=undefined;throw Error('changed');}
      if (creating) await exportKey(target);
      guard();
      s.review=undefined;
      target.pending=true;
      // Save the writer ID before any mutation, so an interrupted transfer
      // can be retried explicitly without forking its causal history.
      await this.save(profile,target,guard);
      binding=target;
      try { await plan.apply(); }
      catch (error) {
        guard();
        // Keep verified progress if the drive filled up between categories.
        if (creating && !Object.keys(target.seen).length) {
          this.data.saveSetting(profile,setting,null);
          binding=undefined;
        } else await this.save(profile,target,guard);
        throw error;
      }
      guard();
      if (command==='resolve') {delete s.conflicts[collection];delete s.decisions[collection];}
      else {
        s.decisions=plan.conflicts;
        s.conflicts=Object.fromEntries(plan.preview.filter(p=>p.conflicts).map(p=>[p.collection,p.conflicts]));
        s.tabs=plan.tabs;
      }
      target.pending=Object.keys(s.conflicts).length>0;
      if (!target.pending) target.last=Date.now();
      else s.issue='conflict';
      await this.save(profile,target,guard);
    };
    try {
      s.issue=undefined;
      await request();
    } catch (error) {
      const code=((error as {code?:string})?.code ?? (error as Error).message) as SyncIssue;
      s.issue=issues.includes(code)?code:'storage';
    } finally {s.job=undefined;}
    return status();
  }
}
