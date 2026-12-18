import type { WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import type { createPlatform } from '../platform';
import type { createServices } from '../services';
import type { createTranslation } from '../translation';
import type { createPreferences } from '../preferences';
import { inV1, laterLanguages, type Status, type Settings, type Answer, type Language } from '../../shared/bilgeulak';
import { Broker, commandCandidate, interpret, registry, type Host } from './broker';
import { commandModelInput, preserveQuotedQuery, translatedCommand } from './query-preservation';
import { HelpIndex, isHelpRequest } from './help';
import { localizedHelp } from './local-help';
import { asksForTabAdvice } from './tr-v63';
import { localeCode, localize, pair } from './language';
import { Inference } from './runtime';

type Args = Record<string,unknown>;
const refusal=(reason:string)=>({status:'unsupported',reason} as const);
const nativeHelp=(language:Language)=>['en','tr','sv'].includes(language);
function exact(p:Args,keys:string[]) {
  if (Object.keys(p).some(key=>!keys.includes(key))) throw Error('invalid_arguments');
}
function string(value:unknown,max=512) {
  if (typeof value!=='string' || !value.trim() || value.length>max || /[\ud800-\udfff]/u.test(value) ||
      /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)) throw Error('invalid_arguments');
  return value;
}
function language(value:unknown,research=false):Language {
  if (!inV1(value)&&!(research&&laterLanguages.some(l=>l===value))) throw Error('invalid_arguments');
  return value as Language;
}
export function patchSettings(current:Settings,p:Args,research=false):Settings {
  exact(p,['enabled','input','output','agentAccess']);
  for (const key of ['enabled','agentAccess']) if (key in p && typeof p[key]!=='boolean') throw Error('invalid_arguments');
  const enabled=p.enabled===true || (p.enabled===undefined && current.enabled===true);
  return {enabled,input:language(p.input===undefined?current.input:p.input,research),
    output:language(p.output===undefined?current.output:p.output,research),
    agentAccess:enabled && (p.agentAccess===true || (p.agentAccess===undefined && current.agentAccess===true))};
}

type Platform=ReturnType<typeof createPlatform>;
type Flight={owner:string; abort:AbortController};
export class Bilgeulak {
  private disposed=false;
  private broker=new Broker();
  private model:Inference;
  private help?:HelpIndex;
  private grants=new Map<string,string>();
  private watched=new WeakSet<WebContents>();
  private owners=new Map<WebContents,string>();
  private flight?:Flight;
  private panel?:{owner:string;panel:string;id:string;finish:(value:boolean)=>void};
  constructor(private platform:Platform,private services:ReturnType<typeof createServices>,
    private prefs:ReturnType<typeof createPreferences>,private notify:(sender:WebContents,channel:string,value:unknown)=>void,
    private nmt:ReturnType<typeof createTranslation>,private version:string,native:string,productRoot:string,
    private readonly researchLanguages=false){
    this.model=new Inference(native,productRoot);
  }
  private index(){if(this.disposed)throw Error('canceled');return this.help??=new HelpIndex(this.version);}
  boundary(sender:WebContents) {
    const owner=this.owners.get(sender);
    if (!owner) return;
    this.owners.delete(sender);
    this.broker.clear(owner);
    if (this.flight?.owner===owner) this.stop();
    if (this.panel?.owner===owner) this.panel.finish(false);
  }
  private stop(){this.flight?.abort.abort();this.nmt.dispose();}
  dispose(){
    if (this.disposed) return;
    this.disposed=true;
    for(const sender of this.owners.keys()) this.boundary(sender);
    this.stop();this.help?.close();this.help=undefined;
  }
  private scope(sender:WebContents) {
    if(this.disposed) throw Error('canceled');
    const context=this.platform.context(sender);
    if (context.privateMode || context.window.isDestroyed() || !this.platform.owns(sender)) throw Error('protected_context');
    const profile=context.profileId;
    if(!this.owners.has(sender)) {
      this.owners.set(sender,randomUUID());
      if (!this.watched.has(sender)) {
        this.watched.add(sender);
        sender.once('destroyed',()=>this.boundary(sender));
        sender.on('render-process-gone',()=>this.boundary(sender));
        sender.on('did-start-navigation',event=>{if(event.isMainFrame)this.boundary(sender);});
      }
    }
    const owner=this.owners.get(sender)!;
    const check=()=>{
      if (sender.isDestroyed() || this.owners.get(sender)!==owner || !this.platform.owns(sender)) throw Error('canceled');
      const now=this.platform.context(sender);
      if (now.privateMode || now.profileId!==profile || now.window!==context.window || now.session!==context.session)
        throw Error('protected_context');
      return now;
    };
    const host:Host={
      owner, state:async()=>{check();return this.platform.handle(sender,'browser.state',{});},
      live:()=>{check();return this.platform.agentView(sender);},
      handle:async(name,p)=>{
        const now=check();
        if (['library.addBookmark','library.hasBookmark'].includes(name)) return this.services.handle(now,name,p,check);
        if (!['browser.tabAction','browser.close'].includes(name)) throw Error('unsupported_method');
        return this.platform.handle(sender,name,p);
      },
      open:async panel=>{
        check();
        return new Promise<boolean>(resolve=>{
          const id=randomUUID();
          const timer=setTimeout(()=>finish(false),3000);
          const finish=(ok:boolean)=>{
            clearTimeout(timer);
            if (this.panel?.id===id) this.panel=undefined;
            resolve(ok);
          };
          this.panel={owner,panel,id,finish};
          this.notify(sender,'browser.command',{command:'open-'+panel,bilgeulakId:id});
        });
      },
    };
    return {host,check,profile};
  }
  private async settings(profile:string) {
    const preferred=localeCode((await this.prefs.read(profile)).locale??undefined);
    const code=inV1(preferred)?preferred:'en';
    const defaults={enabled:false,input:code,output:code,agentAccess:false};
    const chooseLanguage=!this.researchLanguages&&!inV1(preferred);
    try {
      const saved=this.services.bilgeulakSettings(profile);
      if(!saved)return chooseLanguage?{...defaults,chooseLanguage:true}:defaults;
      // Preserve unrelated settings when reading a language from an earlier pilot.
      const existing=(value:unknown)=>value==='it'||(!this.researchLanguages&&laterLanguages.some(l=>l===value))?code:value;
      const settings=patchSettings(defaults,{...saved,input:existing(saved.input),output:existing(saved.output)},this.researchLanguages);
      return chooseLanguage&&(!inV1(saved.input)||!inV1(saved.output))?{...settings,chooseLanguage:true}:settings;
    }
    catch {return defaults;}
  }
  private async status(profile:string):Promise<Status>{
    const [modelReady,installed]=await Promise.all([this.model.ready(),this.nmt.status().then(s=>s.available?s.installed:[]).catch(()=>[])]);
    return {...await this.settings(profile),modelReady,version:'1.0',installed};
  }
  async local(sender:WebContents,name:string,p:Args){
    const {host,profile,check}=this.scope(sender);
    if (name==='bilgeulak.panelReady'){
      exact(p,['requestId','panel']);
      if (this.panel?.owner!==host.owner || this.panel.id!==p.requestId || this.panel.panel!==p.panel) return false;
      this.panel.finish(true);
      return true;
    }
    if (name==='bilgeulak.cancel'){
      exact(p,['requestId']);
      if (p.requestId!==undefined) return this.broker.cancel(string(p.requestId,36),host.owner);
      if (this.flight?.owner===host.owner) {this.stop();return true;}
      return false;
    }
    if (name==='bilgeulak.status'){exact(p,[]);const info=await this.status(profile);check();return info;}
    if (name==='bilgeulak.settings'){
      const next=patchSettings(await this.settings(profile),p);
      check();
      this.services.bilgeulakSettings(profile,next);
      this.grants.set(profile,randomUUID());
      for (const [other,owner] of this.owners) {
        if (other.isDestroyed() || !this.platform.owns(other) || this.platform.context(other).profileId!==profile) continue;
        this.broker.clear(owner);
        if(this.flight?.owner===owner) this.stop();
        if(this.panel?.owner===owner) this.panel.finish(false);
      }
      if (!next.enabled && !this.flight) this.nmt.dispose();
      const info=await this.status(profile);
      for (const other of this.owners.keys()) {
        if(!other.isDestroyed() && this.platform.owns(other) && this.platform.context(other).profileId===profile)
          this.notify(other,'bilgeulak.state',info);
      }
      check();return info;
    }
    const state=await this.settings(profile);
    check();
    if (!state.enabled) return refusal('disabled');
    if (name==='bilgeulak.confirm'){
      exact(p,['requestId']);return this.broker.confirm(host,string(p.requestId,36));
    }
    if (name!=='bilgeulak.ask') throw Error('unsupported_method');
    exact(p,['text','helpOnly']);
    if ('helpOnly' in p && typeof p.helpOnly!=='boolean') throw Error('invalid_arguments');
    const text=string(p.text);
    return this.run(host,undefined,async signal=>{
      const candidate=!p.helpOnly && commandCandidate(text,state.input);
      if (candidate) {
        // An unprovisioned installation offers transparent rule-based previews only.
        const modelJson=await this.modelCommand(text,state.input,signal);
        signal.throwIfAborted();check();
        return this.broker.preview(host,text,modelJson);
      }
      if (!p.helpOnly && /^(?:close|mute|group|delete|stäng|gruppera)\b|(?:kapatma|kapat|grupla|sessize al)[.!]?$/iu.test(text))
        return interpret(text) ? {status:'clarify',reason:'unclear_request'} : this.broker.preview(host,text);
      const reply=await this.answer(text,state.input,state.output,signal,!p.helpOnly);
      check();return reply;
    });
  }
  private async modelCommand(text:string,input:Language,signal:AbortSignal) {
    if(!await this.model.ready()){
      if(!interpret(text))throw Error('model_unavailable');
      return;
    }
    const translate=(source:string)=>this.translate(source,input,'en',signal);
    const english=input==='tr'||input==='sv'||input==='es'||input==='fr'||input==='de'
      ? await translatedCommand(text,input,translate,signal)
      : await translate(commandModelInput(text));
    const raw=await this.model.generate(english,signal);
    return preserveQuotedQuery(text,raw);
  }
  async authorized(sender:WebContents) {
    const {profile,check}=this.scope(sender);
    const state=await this.settings(profile);
    check();
    if(!state.enabled || !state.agentAccess) {
      throw Object.assign(Error('approval_denied'),{reason:!state.enabled?'bilgeulak_disabled':'bilgeulak_agent_access_disabled'});
    }
    if (!this.grants.has(profile)) this.grants.set(profile,randomUUID());
    return this.grants.get(profile)!;
  }
  async agent(sender:WebContents,name:string,p:Args,external:AbortSignal){
    const {host,profile,check}=this.scope(sender);
    await this.authorized(sender);
    const state=await this.settings(profile);
    external.throwIfAborted();check();
    if (!state.agentAccess) throw Error('approval_denied');
    return this.run(host,external,async signal=>{
      if (name==='bilgeulak_status') {
        const {installed,modelReady,version}=await this.status(profile);
        return {status:'available',installed,modelReady,version};
      }
      if (name==='bilgeulak_capabilities') return {status:'available',preview:Object.keys(registry),execution:false,
        modelReady:await this.model.ready(),help:true,translation:(await this.nmt.status()).installed};
      if (name==='bilgeulak_explain_result') return {status:'receipt_required'};
      if (name==='bilgeulak_explain_error') {
        const id=p.code==='download_interrupted'?'download-recovery':p.code==='missing_language'?'offline-translation':'model-no-answer';
        const hit=this.index().article(id,state.output);
        return hit?{status:'help_answer',text:hit.text,sources:[{id,title:hit.title}]}:refusal('no_source');
      }
      const text=string(p.text);
      if(name==='bilgeulak_translate')return {status:'translated',text:await this.translate(text,language(p.source),language(p.target),signal)};
      if(name==='bilgeulak_ask')return this.answer(text,state.input,state.output,signal);
      if(['bilgeulak_interpret_command','bilgeulak_plan_action','bilgeulak_preview_action'].includes(name)){
        const proposal=commandCandidate(text,state.input);
        if(!proposal)return {status:'clarify',reason:'unclear_request'};
        const modelJson=await this.modelCommand(text,state.input,signal);
        signal.throwIfAborted();check();
        if(name!=='bilgeulak_preview_action')return {status:name==='bilgeulak_plan_action'?'plan':'proposal',
          proposal,requires_confirmation:true,prerequisites:['current_window','native_preview','local_confirmation']};
        const result=await this.broker.preview(host,text,modelJson);
        if(result.status!=='preview_only')return result;
        this.broker.cancel(result.requestId,host.owner);
        return {status:'preview_only',eligible_count:result.targets.length,excluded_count:result.kept.length,
          changed_count:0,requires_confirmation:true,evidence_kind:'native_snapshot'};
      }
      const query=nativeHelp(state.input)?text:await this.translate(text,state.input,'en',signal);
      const hits=this.index().find(query,state.output);
      if (!hits.length)return refusal('no_source');
      if(name==='bilgeulak_classify_context')return {status:'classified',topic:hits[0].id};
      if(name==='bilgeulak_find_setting')return {status:'setting',panel:hits[0].panel,article:hits[0].id,title:hits[0].title};
      if(name==='bilgeulak_search_help')return {status:'sources',sources:hits.map(({id,title})=>({id,title}))};
      return refusal('unsupported_request');
    });
  }
  private async translate(text:string,source:Language,target:Language,signal:AbortSignal) {
    if(source===target)return text;
    const {installed}=await this.nmt.status();
    if ((source!=='en' && !installed.includes(pair(source)+'-en')) ||
        (target!=='en' && !installed.includes('en-'+pair(target)))) throw Error('missing_language');
    return localize(text,source,target,p=>this.nmt.translate(p),signal);
  }
  private async answer(text:string,input:Language,output:Language,signal:AbortSignal,mixed=false):Promise<Answer|ReturnType<typeof refusal>|{status:'clarify';reason:'unclear_request'}>{
    const query=nativeHelp(input)?text:await this.translate(text,input,'en',signal);
    signal.throwIfAborted();
    if(/^\s*(?:show|view)\s/iu.test(query.normalize('NFKC')))return refusal('no_source');
    if(mixed && ((input==='tr' && asksForTabAdvice(text)) || !isHelpRequest(query,input)))return {status:'clarify',reason:'unclear_request'};
    const db=this.index();
    let answer=db.answer(query,output);
    // A strong topic locks the article. For weaker questions the worker sees
    // ranked context, but only a supported, verbatim citation can be returned.
    if (input!=='tr' && input!=='sv') {
      const context=db.modelContext(query);
      try {
        if(context && await this.model.ready()){
          signal.throwIfAborted();
          const raw=await this.model.generate(query,signal,context.passages);
          signal.throwIfAborted();
          answer=db.grounded(raw,context.eligible,output)??answer;
        }
      } catch {signal.throwIfAborted();} // A reviewed excerpt remains usable after a worker failure.
    }
    if(!answer)return refusal('no_source');
    // Prefer the reviewed translation of an excerpt over regenerating its instructions.
    if (!nativeHelp(output) && !localizedHelp(answer.sources[0].id,output))
      answer.text=await this.translate(answer.text,'en',output,signal);
    return answer;
  }
  private async run<T>(host:Host,external:AbortSignal|undefined,work:(s:AbortSignal)=>Promise<T>){
    if(this.flight)return {status:'busy',reason:'busy'} as const;
    const abort=new AbortController();
    this.flight={owner:host.owner,abort};
    const stop=()=>this.stop();
    external?.addEventListener('abort',stop,{once:true});
    try {
      external?.throwIfAborted();
      const result=await work(abort.signal);
      abort.signal.throwIfAborted();
      return result;
    } catch(e) {
      if (abort.signal.aborted) return refusal('canceled');
      return refusal(e instanceof Error && ['missing_language','model_unavailable','invalid_proposal','canceled','invalid_arguments'].includes(e.message)?e.message:'translation_failed');
    } finally {external?.removeEventListener('abort',stop);this.flight=undefined;}
  }
}
