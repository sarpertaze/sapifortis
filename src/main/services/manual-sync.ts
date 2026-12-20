import { ProfileArchive, type ArchiveHost } from './profile-archive';
import { LocalVersions } from './local-versions';
import { dialog, safeStorage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { lstat, open, realpath, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Collection, Provider, SyncIssue, SyncStatus, SyncRow } from '../../shared/cloud-sync';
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
  archive?:ArchiveHost;
  zoom?:(profile:string)=>SyncRow[];
  setZoom?:(profile:string,previous:SyncRow[],rows:SyncRow[])=>void;
  tabs:(profile:string)=>{title:string;url:string}[];
  theme:(profile:string)=>Promise<string>;
  setTheme:(profile:string,old:string,next:string,guard:()=>void)=>Promise<void>;
};
type Owner = ServiceContext & {localAiRestricted?: boolean};
type Opts = {
  dataRoot?:string;
  syncHost?: SyncHost;
  credentialConsent?: PasswordConsent;
  credentialLocale?:(profile:string)=>Promise<string>;
  notify:(profile:string,event:string,value:unknown)=>void;
};
type Review = { restore?:{id:string;category:Collection}; binding:Binding; owner:number; expires:number; creating:boolean; digest:string; rows:SyncStatus['preview'] };
type Session = {
  approval?: {nonce:string; owner:number; session:Owner['session']; expires:number};
  job?: AbortController; review?: Review; issue?: SyncIssue; tabs?: SyncStatus['tabs'];
  conflicts:SyncStatus['conflicts']; decisions:Record<string,string>;
};
const setting = 'manual-sync.v1';
const allowed:Collection[] = ['bookmarks','history','passwords','addresses','tabs','appearance','zoom'];
const issues:SyncIssue[] = ['quota','retry','conflict','invalid','key','storage','cancelled','changed','missing','consent','verificationUnavailable'];
const title = {
  de:['Lokalen Ordner für verschlüsselte Dateien auswählen','Private Wiederherstellungsdatei öffnen','Privaten Schlüssel offline außerhalb von Cloud-Ordnern speichern'],
  fr:['Choisir un dossier local pour les fichiers chiffrés','Ouvrir le fichier de récupération privé','Enregistrer la clé privée hors ligne en dehors des dossiers cloud'],
  es:['Seleccionar carpeta local para archivos cifrados','Abrir archivo de recuperación privado','Guardar la clave privada sin conexión fuera de las carpetas de la nube'],
  'pt-BR':['Escolher pasta local para arquivos criptografados','Abrir arquivo de recuperação privado','Salvar a chave privada offline fora das pastas na nuvem'],
  ru:['Выбрать локальную папку для зашифрованных файлов','Открыть личный файл восстановления','Сохранить закрытый ключ автономно вне облачных папок'],
  ar:['اختيار مجلد محلي للملفات المشفرة','فتح ملف الاسترداد الخاص','حفظ المفتاح الخاص دون اتصال خارج مجلدات السحابة'],
  'zh-CN':['为加密文件选择本地文件夹','打开私人恢复文件','请在云端文件夹之外离线保存私钥'],
  en:['Choose a local folder for encrypted Sapifortis files','Open the private recovery file','Save the private key offline, outside any cloud folder'],
  tr:['Şifreli Sapifortis dosyaları için yerel klasör seçin','Gizli kurtarma dosyasını açın','Gizli anahtarı tüm bulut klasörlerinin dışında, çevrimdışı saklayın'],
  sv:['Välj en lokal mapp för krypterade Sapifortis-filer','Öppna den privata återställningsfilen','Spara den privata nyckeln offline utanför alla molnmappar'],
};
const filter = [{ name:'Sapifortis', extensions:['sapikey'] }];
const webFilter = [{name:'Sapifortis', extensions:['sapisync']}];
const webTitles = {
  de:['Neue verschlüsselte .sapisync-Datei speichern','Zuletzt geladene .sapisync-Datei zum Aktualisieren nach Bestätigung auswählen'],
  fr:['Enregistrer un nouveau fichier .sapisync chiffré','Choisir le dernier fichier .sapisync téléchargé à mettre à jour après confirmation'],
  es:['Guardar un nuevo archivo .sapisync cifrado','Seleccionar el último .sapisync descargado para actualizarlo tras confirmar'],
  'pt-BR':['Salvar novo arquivo .sapisync criptografado','Escolher o último .sapisync baixado para atualizar após a confirmação'],
  ru:['Сохранить новый зашифрованный файл .sapisync','Выбрать последний скачанный .sapisync для обновления после подтверждения'],
  ar:['حفظ ملف ‎.sapisync مشفر جديد','اختيار آخر ملف ‎.sapisync تم تنزيله لتحديثه بعد التأكيد'],
  'zh-CN':['保存新的加密 .sapisync 文件','选择最新下载的 .sapisync 文件，确认后更新'],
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
async function checkKeyPath(root:string,provider:Provider,file:string) {
  if (!/^[a-z]:[\\/]/i.test(file) || file.slice(2).includes(':') || path.extname(file).toLowerCase()!=='.sapikey') throw Error('key');
  const absolute = path.join(await realpath(path.dirname(file)),path.basename(file));
  const reserved = [process.env.OneDrive,process.env.OneDriveConsumer,process.env.OneDriveCommercial];
  // A manually selected local pair is never an automatic cloud destination.
  if (!isWebProvider(provider) && provider!=='local') reserved.push(root,await realpath(root));
  if (reserved.some(base=>base && (below(base,file) || below(base,absolute)))) throw Error('key');
}

async function readRecovery(root:string,provider:Provider,file:string):Promise<string> {
  await checkKeyPath(root,provider,file);
  const stat=await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink!==1 || stat.size>1024) throw Error('key');
  const handle=await open(file,'r');
  const bytes=Buffer.alloc(1025);
  try {
    const actual=await handle.stat();
    if (actual.dev!==stat.dev || actual.ino!==stat.ino || actual.nlink!==1 || actual.size!==stat.size) throw Error('key');
    const size=(await handle.read(bytes)).bytesRead;
    if (size!==stat.size) throw Error('key');
    const value=JSON.parse(bytes.toString('utf8',0,size));
    if (value.format!=='sapifortis-key-v1'||!vaultId(value.key)) throw Error('key');
    return value.key;
  } catch {throw Error('key');} finally {bytes.fill(0);await handle.close();}
}

export class ManualSync {
  private readonly sessions = new Map<string,Session>();
  private closed = false;
  private readonly versions?: LocalVersions;
  private readonly archives?:ProfileArchive;
  private readonly timers = new Map<string,NodeJS.Timeout>();
  private readonly writes = new Map<string,Promise<void>>();
  private readonly localState = new Map<string,NonNullable<SyncStatus['local']>>();
  private readonly closedTabs = new Map<string,ReturnType<SyncHost['tabs']>>();
  private quitting = false;
  async archive(owner:Owner,input:Record<string,unknown>,context:()=>Owner) {
    const p=owner.profileId;
    const guard=()=>{
      const now=context();
      if(this.closed||this.quitting||owner.window.isDestroyed()||p!==input.profile||p!==now.profileId||
        now.window!==owner.window||now.session!==owner.session||owner.privateMode||now.privateMode||
        owner.localAiRestricted||now.localAiRestricted)throw Error('changed');
    };
    guard();
    if(!this.archives)throw Error('storage');
    await this.writes.get(p);
    guard();
    const session=this.sessions.get(p);
    if(this.writes.has(p)||session?.job||session?.review)throw Error('busy');
    if(input.op==='interval'){
      const minutes=input.minutes;
      if(typeof minutes!=='number'||![0,1,5,15,30].includes(minutes))throw Error('invalid');
      this.data.saveSetting(p,'local-versions.interval',minutes);
      this.local(p).minutes=minutes;
      this.schedule(p);
    }
    const job=this.archives.handle(owner,input,guard,async()=>{
      const locale=await this.options.credentialLocale?.(p)??'en';
      guard();
      if(!await this.options.credentialConsent?.(owner,locale,'restore'))throw Error('consent');
      guard();
    },this.local(p).minutes);
    this.writes.set(p,job.then(()=>{},()=>{}));
    try {
      const result=await job;
      guard();
      if(['save','link','update','change','forget'].includes(String(input.op)))this.schedule(p);
      return result;
    }finally{this.writes.delete(p);}
  }

  constructor(private data:BrowserDataStore, private credentials:CredentialService, private options:Opts) {
    if (options.dataRoot) this.versions=new LocalVersions(options.dataRoot);
    if(options.dataRoot&&options.syncHost?.archive)
      this.archives=new ProfileArchive(options.dataRoot,data,options.syncHost.archive,p=>this.stores(p));
  }

  private local(profile:string) {
    let state=this.localState.get(profile);
    if (!state) {
      const minutes=this.data.setting<number>(profile,'local-versions.interval') ?? 5;
      state={minutes:[0,1,5,15,30].includes(minutes)?minutes:5,versions:[]};
      this.localState.set(profile,state);
    }
    return state;
  }

  start(profile:string) {
    if (!this.versions || this.closed || this.quitting) return;
    this.closedTabs.delete(profile);
    this.schedule(profile);
  }

  private schedule(profile:string) {
    clearInterval(this.timers.get(profile));
    this.timers.delete(profile);
    if (!this.versions || this.closed || this.quitting || (!this.data.setting(profile,setting)&&!this.archives?.active(profile))) return;
    const {minutes}=this.local(profile);
    if (minutes) this.timers.set(profile,setInterval(()=>void this.checkpoint(profile),minutes*60000).unref());
  }

  private async checkpoint(profile:string) {
    if (!this.versions || this.closed || !this.local(profile).minutes || this.sessions.get(profile)?.job) return;
    const current=this.writes.get(profile);
    if (current) return current;
    const job=(async()=>{
      const state=this.local(profile);
      const guard=()=>{if(this.closed || this.sessions.get(profile)?.job) throw Error('changed');};
      try {
        await this.archives?.checkpoint(profile,guard);
        const binding=await this.load(profile);
        guard();
        if (!binding) return;
        await this.saveLocal(profile,binding,guard);
      } catch { if (!this.closed) state.failed=true; }
    })();
    this.writes.set(profile,job);
    try {await job;} finally {this.writes.delete(profile);}
  }

  closing(profile:string,tabs:ReturnType<SyncHost['tabs']>) {
    if (this.closed || this.quitting || !this.timers.has(profile)) return;
    clearInterval(this.timers.get(profile));
    this.timers.delete(profile);
    this.closedTabs.set(profile,tabs);
    void this.checkpoint(profile);
  }

  async flush() {
    this.quitting=true;
    const profiles=new Set([...this.timers.keys(),...this.closedTabs.keys()]);
    for (const timer of this.timers.values()) clearInterval(timer);
    await Promise.allSettled(this.writes.values());
    for (const profile of profiles) await this.checkpoint(profile);
  }

  private async saveLocal(profile:string,binding:Binding,guard:()=>void,passwordMode:'reuse'|'verified'|'synced'='reuse') {
    const state=this.local(profile);
    const stores=this.stores(profile);
    const tabs=this.closedTabs.get(profile);
    if (tabs) stores.tabs=()=>tabs;
    const saved=await this.versions!.save(profile,binding,stores,guard,passwordMode);
    guard();
    if (!state.versions.length || state.saved!==saved) state.versions=await this.versions!.list(profile,binding);
    state.saved=saved;
    state.checked=Date.now();
    state.failed=false;
  }


  stores(profile:string):LocalStores {
    const {syncHost:host,notify} = this.options;
    return {
      tabs:()=>host!.tabs(profile),
      journal:c=>c==='passwords'||c==='addresses' ? this.credentials.syncJournal(profile) : this.data.syncJournal(profile),
      view:async c=>{
        if (c==='passwords'||c==='addresses') return this.credentials.syncView(profile,c);
        if (c==='zoom' && host?.zoom && host.setZoom) {
          const rows=host.zoom(profile);
          return {rows,commit:async(next,point,guard)=>{
            guard();
            host.setZoom!(profile,rows,next);
            if (point) this.data.syncJournal(profile).save(point);
          }};
        }
        if (c==='appearance') {
          const theme = await host!.theme(profile);
          return {rows:[{id:'theme',value:{theme}}],commit:async (rows,point,guard)=>{
            const next=rows[0]?.value.theme;
            if (rows.length!==1 || rows[0].id!=='theme' || typeof next!=='string' ||
                !['midnight','matrix','nordic','silicon','adaptive'].includes(next)) throw Error('invalid');
            guard();
            if (theme!==next) await host!.setTheme(profile,theme,next,guard);
            guard();
            if (point) this.data.syncJournal(profile).save(point);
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
    this.archives?.clear(profile);
    const session=this.sessions.get(profile);
    session?.job?.abort();
    this.sessions.delete(profile);
  }
  dispose() {
    this.closed=true;
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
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
    await this.writes.get(profile);
    scope();
    const s:Session=this.sessions.get(profile) ?? {conflicts:{},decisions:{}};
    this.sessions.set(profile,s);
    const host=this.options.syncHost;
    const available=host ? allowed.filter(c=>c!=='zoom'||(host.zoom && host.setZoom)) : allowed.slice(0,4);
    if (s.review && s.review.expires<Date.now()) s.review=undefined;
    let binding:Binding|undefined;
    let verification:string|undefined;
    const status = ():SyncStatus=>{
      scope();
      const review = s.review?.owner===owner.window.id ? s.review : undefined;
      const target = review?.binding ?? binding;
      return {available,verification,
        local:binding && this.versions ? {...this.local(profile),restoring:!!review?.restore}:undefined,
        provider:target?.provider,selected:target?.selected ?? ['bookmarks'],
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
      if (binding && this.versions && !this.local(profile).versions.length) {
        const state=this.local(profile);
        try {
          state.versions=await this.versions.list(profile,binding);
          state.saved=state.versions[0]?.time;
        } catch {state.failed=true;}
      }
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
        this.schedule(profile);
        this.localState.delete(profile);
        binding=undefined; s.tabs=undefined; s.conflicts={}; s.decisions={};
        return;
      }
      if (process.platform!=='win32' || !await safeStorage.isAsyncEncryptionAvailable()) throw Error('storage');
      const lang=await this.options.credentialLocale?.(profile) ?? 'en';
      const locale=Object.hasOwn(title,lang) ? lang as keyof typeof title : 'en';
      const labels=title[locale];
      const webFile=async (create:boolean)=>{
        const names=webTitles[locale];
        guard();
        const file=create
          ? (await dialog.showSaveDialog(owner.window,{title:names[0],filters:webFilter,defaultPath:'Sapifortis.sapisync'})).filePath
          : (await dialog.showOpenDialog(owner.window,{title:names[1],filters:webFilter,properties:['openFile']})).filePaths[0];
        guard();
        if (!file) throw Error('cancelled');
        if (path.extname(file).toLowerCase()!=='.sapisync') throw Error('invalid');
        return file;
      };
      const consent=async (op:'sync'|'recovery'|'restore')=>{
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
          defaultPath:path.join(isWebProvider(target.provider) ? path.dirname(target.root) : target.provider==='local' ? target.root : '',
            'Sapifortis-'+vaultId(target.key).slice(0,8)+'.sapikey')});
        if (canceled || !filePath) throw Error('cancelled');
        await checkKeyPath(target.root,target.provider,filePath);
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
      const restore=review?.restore;
      if (binding && this.versions && (command==='restoreLocal' || (command==='confirm' && restore))) {
        const category=restore?.category ?? input.collection as Collection;
        const id=restore?.id ?? input.id;
        if (typeof id!=='string' || !binding.selected.includes(category) || binding.pending) throw Error('changed');
        if (category==='passwords') await consent('restore');
        const plan=await this.versions.preview(profile,binding,this.stores(profile),id,category,guard);
        guard();
        if (!restore) {
          s.review={owner:owner.window.id,binding,creating:false,digest:plan.digest,rows:plan.rows,
            expires:Date.now()+180000,restore:{id,category}};
          return;
        }
        s.review=undefined;
        if (review?.digest!==plan.digest) throw Error('changed');
        const mode=category==='passwords'?'verified':'reuse';
        if (category!=='tabs') await this.saveLocal(profile,binding,guard,mode);
        guard();
        const tabs=await plan.apply();
        if (tabs) {s.tabs=tabs;this.local(profile).restoredTabs=true;}
        else await this.saveLocal(profile,binding,guard,mode);
        return;
      }
      if (binding && this.versions && command==='localSettings') {
        const minutes=input.minutes;
        if (typeof minutes!=='number'|| ![0,1,5,15,30].includes(minutes)) throw Error('invalid');
        this.data.saveSetting(profile,'local-versions.interval',minutes);
        this.local(profile).minutes=minutes;
        this.schedule(profile);
        return;
      }
      if (binding && this.versions && command==='saveLocal') {
        if (binding.pending) throw Error('changed');
        await this.saveLocal(profile,binding,guard);
        return;
      }
      if (binding && this.versions && command==='showLocal') {
        const folder=await this.versions.directory(profile,binding);
        guard();
        if (await shell.openPath(folder)) throw Error('storage');
        return;
      }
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
          let nearby:string|undefined;
          if (isWebProvider(provider)) {
            const dir=path.dirname(root);
            const files=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
            const keys=files.filter(f=>f.isFile() && path.extname(f.name).toLowerCase()==='.sapikey');
            if (keys.length===1) {
              try {
                const candidate=await readRecovery(root,provider,path.join(dir,keys[0].name));
                // Only use the adjacent key after authenticating the selected file.
                await webFileStore(root,candidate,false,guard);
                nearby=candidate;
              } catch { /* A missing or unrelated key falls back to explicit selection. */ }
            }
          }
          guard();
          if (nearby) key=nearby;
          else {
            const result=await dialog.showOpenDialog(owner.window,{title:labels[1],filters:filter,properties:['openFile'],
              defaultPath:isWebProvider(provider)?path.dirname(root):undefined});
            const file=result.filePaths[0];
            if (result.canceled || !file) throw Error('cancelled');
            guard();
            key=await readRecovery(root,provider,file);
          }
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
      if (web?.original && this.versions) await this.versions.preserveOriginal(profile,target,web.original,guard);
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
        if (this.versions) this.local(profile).restoredTabs=false;
      }
      target.pending=Object.keys(s.conflicts).length>0;
      if (!target.pending) target.last=Date.now();
      else s.issue='conflict';
      await this.save(profile,target,guard);
      this.schedule(profile);
      if (this.versions && this.local(profile).minutes && !target.pending) {
        try { await this.saveLocal(profile,target,guard,'synced'); }
        catch { this.local(profile).failed=true; }
      }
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
