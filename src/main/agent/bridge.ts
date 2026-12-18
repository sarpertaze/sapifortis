import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { app,dialog,safeStorage,type WebContents } from 'electron';
import type { AgentState } from '../../shared/agent';
import { catalog,validateTool } from '../../shared/agent-catalog';
import { Operations,type Host } from './operations';

type Request={kind:string;connection:string;client:string;identity:string;launcher:string;id:string;name:string;args:Record<string,unknown>};
type Rule=NonNullable<AgentState['rules']>[number]&{identity:string;launcher?:string};
const empty=():AgentState=>({enabled:false,connected:false,paused:false,client:'',operation:'',origin:'',error:'',grants:[],activity:[]});
const failure=(status:string,reason?:string)=>({ok:false,data:{status,mayReplay:false,...(reason?{reason}:{})}});
const success=(data:unknown)=>({ok:true,data});
const known=new Set(['stale_target','invalid_arguments','unsupported_method','protected_page','blocked_destination',
  'model_not_installed','model_not_verified','model_busy','model_already_installed','model_verification_failed',
  'model_install_failed','model_selection_changed',
  'invalid_position','navigation_failed','invalid_widget','invalid_symbol','missing_symbol','stale_element','note_full',
  'condition_timeout','navigation_timeout','document_timeout','document_loading','effect_unknown','no_history_entry','close_denied','close_veto','preferences_changed',
  'profile_unavailable','approval_denied','approval_timeout','canceled','permission_store_unavailable','list_full','download_blocked']);

export class AgentBridge {
  private child?:ChildProcessWithoutNullStreams;
  private shell?:WebContents;
  private profile='';
  private connection='';
  private ops?:Operations;
  private state=empty();
  private rules:Rule[]=[];
  private seen=new Set<string>();
  private localPause=false;
  private pending?:{request:Request;abort:AbortController;resolve?:(decision:string)=>void};
  constructor(private host:Host,private root:string,private exe:string,private notify:(shell:WebContents,state:AgentState)=>void) {}

  private file(profile:string) {
    return join(this.root,'agent-'+createHash('sha256').update(profile).digest('hex')+'.dat');
  }
  private load(profile:string):Rule[] {
    const file=this.file(profile);
    if (!existsSync(file)) return [];
    const saved=JSON.parse(safeStorage.decryptString(readFileSync(file)));
    if (saved.profile!==profile || !Array.isArray(saved.rules)) throw Error('permission_store_unavailable');
    return saved.rules.filter((r:Rule)=>r.duration==='remember' && r.scope!=='connect');
  }
  private save(profile:string,rules:Rule[]) {
    const file=this.file(profile);
    const temp=file+'.'+randomUUID();
    try {
      if (!safeStorage.isEncryptionAvailable()) throw Error();
      const data=JSON.stringify({profile,rules:rules.filter(r=>r.duration==='remember' && r.scope!=='connect')});
      writeFileSync(temp,safeStorage.encryptString(data),{flag:'wx'});
      renameSync(temp,file);
    } catch { throw Error('permission_store_unavailable'); }
  }
  private snapshot(state=this.state,rules=this.rules):AgentState {
    return {...state,grants:rules.map(r=>[r.scope,r.origin].filter(Boolean).join(' ')),
      rules:rules.map(({id,scope,origin,duration,client})=>({id,scope,origin,duration,client}))};
  }
  private publish() {
    if (this.shell && !this.shell.isDestroyed()) this.notify(this.shell,this.snapshot());
  }
  private unpair(forgetSession=true) {
    this.pending?.abort.abort();
    this.pending=undefined;
    this.ops=undefined;
    this.connection='';
    if (forgetSession) this.rules=this.rules.filter(r=>r.duration==='remember');
    this.state={...this.state,request:undefined,connected:false,client:'',origin:'',operation:''};
    this.publish();
  }
  private boundary=()=>this.disable();
  disable(sender?:WebContents) {
    if (sender && sender!==this.shell) return;
    this.state.enabled=false;
    this.unpair();
    const child=this.child;
    this.child=undefined;
    child?.stdin.end();
    if (child) setTimeout(()=>{if (child.exitCode===null) child.kill();},1000).unref();
    this.shell?.off('destroyed',this.boundary).off('render-process-gone',this.boundary).off('did-start-navigation',this.boundary);
    this.shell=undefined;
    this.state=empty();
    this.localPause=false;
    this.rules=[];
  }
  private start(sender:WebContents) {
    if (this.shell) throw Error('already_enabled');
    const view=this.host.platform.agentView(sender);
    if (!existsSync(this.exe)) throw Error('helper_missing');
    this.rules=this.load(view.profile);
    this.profile=view.profile;
    this.shell=sender;
    sender.once('destroyed',this.boundary).once('render-process-gone',this.boundary).once('did-start-navigation',this.boundary);
    const child=spawn(this.exe,['--broker',...(this.host.fixture?['--fixture']:[])],{windowsHide:true,stdio:'pipe'});
    this.child=child;
    this.state.enabled=true;
    const failed=()=>{
      if (this.child!==child) return;
      this.state.error='broker_unavailable';
      this.disable();
    };
    child.once('error',failed).once('exit',failed);
    child.stdin.on('error',failed);
    child.stderr.resume();
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
    lines.on('line',line=>{
      if (child!==this.child) return;
      try {
        if (line.length>262144) throw Error();
        const r=JSON.parse(line) as Request;
        if (r.kind==='ready') return this.publish();
        if (r.kind==='closed') {
          if (this.connection===r.connection || this.pending?.request.connection===r.connection) this.unpair(false);
          return;
        }
        if (r.kind==='cancel') {
          if (this.pending?.request.connection===r.connection && this.pending.request.id===r.id) this.pending.abort.abort();
          return;
        }
        if (r.kind!=='call' || !r.connection || !r.identity || !r.client || !r.id) throw Error();
        void this.call(r).then(result=>{
          if (this.child!==child) return;
          const reply=JSON.stringify({id:r.id,connection:r.connection,...result});
          child.stdin.write((Buffer.byteLength(reply)<250000?reply:JSON.stringify({id:r.id,connection:r.connection,...failure('result_limit')}))+'\n');
        }).catch(failed);
      } catch { failed(); }
    });
    this.publish();
  }
  private pause(local:boolean) {
    this.localPause ||= local;
    this.state.paused=true;
    this.pending?.abort.abort();
    this.publish();
  }
  async control(sender:WebContents,payload:Record<string,unknown>) {
    const context=this.host.platform.context(sender);
    if (context.privateMode) return empty();
    const profile=context.profileId;
    const action=payload.action;
    if (this.shell && sender!==this.shell) return {...empty(),error:'another_window_enabled'};
    if (!this.shell && action!=='enable') {
      const rules=action==='revoke'?[]:this.load(profile);
      const next=action==='forget'?rules.filter(r=>r.id!==payload.requestId):rules;
      if (action==='forget'||action==='revoke') this.save(profile,next);
      return this.snapshot(empty(),next);
    }
    if (action==='enable' && !this.shell) this.start(sender);
    if (profile!==this.profile) { this.disable(); return empty(); }
    switch (action) {
      case 'disable': this.disable(); return this.snapshot(empty(),this.load(profile));
      case 'stop': this.unpair(); break;
      case 'revoke': this.unpair(); this.rules=[]; this.save(profile,[]); break;
      case 'forget': {
        const rule=this.rules.find(r=>r.id===payload.requestId);
        if (!rule) break;
        this.pending?.abort.abort();
        this.rules=this.rules.filter(r=>r!==rule);
        if (rule.scope==='connect') this.unpair();
        this.save(profile,this.rules);
        break;
      }
      case 'clear': this.state.activity=[]; break;
      case 'export': {
        const activity=this.state.activity;
        const answer=await dialog.showSaveDialog(context.window,{defaultPath:'Sapifortis-agent.json',filters:[{name:'JSON',extensions:['json']}]});
        if (!answer.canceled && answer.filePath && this.shell===sender) writeFileSync(answer.filePath,JSON.stringify(activity,null,2),{flag:'wx'});
        break;
      }
      case 'pause': this.pause(true); break;
      case 'resume': this.localPause=this.state.paused=false; break;
      case 'decide':
        if (this.state.request && this.state.request.id===payload.requestId) this.pending?.resolve?.(String(payload.decision));
        break;
    }
    this.publish();
    return this.snapshot();
  }
  private async call(r:Request) {
    const shell=this.shell;
    if (!shell || !this.state.enabled) return failure('disabled');
    let row;
    try { row=validateTool(r.name,r.args); } catch { return failure('invalid_arguments'); }
    const paired=this.connection===r.connection && !!this.ops;
    if (row.id===43) return success({connected:paired,version:app.getVersion(),protocol:1,toolCount:catalog.filter(x=>x.tool).length,
      groups:[...new Set(catalog.filter(x=>x.tool).map(x=>x.logical.split('.')[0]))]});
    const pairing=row.scope==='connect';
    if (!paired && !pairing) return failure('not_paired');
    if (paired && pairing) return success({connected:true});
    if (r.name==='bilgeulak_cancel') {
      const target=this.pending;
      if (!target || target.request.connection!==r.connection || target.request.identity!==r.identity ||
          !target.request.name.startsWith('bilgeulak_')) return failure('no_pending_request');
      target.abort.abort();
      return success({contract_version:1,status:'cancellation_requested'});
    }
    if (row.scope==='session') {
      if (row.id===47) return success({active:this.state.operation,paused:this.state.paused});
      if (row.id===48) this.pause(false);
      else if (row.id===49) {
        if (this.localPause) return failure('resume_in_browser');
        this.state.paused=false;
        this.publish();
      } else this.unpair(row.id===50);
      return success({connected:this.state.connected,paused:this.state.paused,completedEffectsRemain:true});
    }
    if (this.state.paused) return failure('paused');
    if (this.pending || (pairing && this.connection)) return failure('busy');
    const abort=new AbortController();
    const pending:NonNullable<AgentBridge['pending']>={request:r,abort};
    this.pending=pending;
    const start=Date.now(),ref=randomUUID().slice(0,8);
    // One 45 s consent prompt and up to 40 s for the main document, within the 90 s MCP deadline.
    const timer=setTimeout(()=>abort.abort(),row.scope==='navigate'?87000:70000);
    let dispatched=false, outcome='verified', permission='pending';
    const check=()=>{
      if (this.pending!==pending || this.shell!==shell || abort.signal.aborted || this.state.paused ||
          this.host.platform.agentView(shell).profile!==this.profile) throw Error('canceled');
    };
    const ask=async(origin:string,detail:string,fresh=false,validate?:()=>void)=>{
      check();
      this.state.origin=origin;
      const rule=this.rules.find(g=>g.identity===r.identity && g.client===r.client && g.scope===row.scope && g.origin===origin &&
        (g.duration==='remember'||(r.launcher && g.launcher===r.launcher)));
      if (!fresh && rule) { permission=rule.duration; this.publish(); return; }
      const id=randomUUID();
      this.state.request={id,scope:row.scope,origin,detail:detail.slice(0,640),client:r.client,remember:!fresh};
      const decision=await new Promise<string>(resolve=>{
        const deadline=setTimeout(()=>resolve('timeout'),45000);
        pending.resolve=value=>{clearTimeout(deadline);resolve(value);};
        abort.signal.addEventListener('abort',()=>pending.resolve?.('deny'),{once:true});
        this.publish();
      });
      check();
      this.state.request=undefined;
      if (decision==='timeout') throw Error('approval_timeout');
      if (!['once','session','remember'].includes(decision) || (fresh && decision!=='once') ||
          (pairing && decision==='remember') || (decision==='session' && !r.launcher)) throw Error('approval_denied');
      validate?.();
      permission=decision;
      if (decision==='session'||decision==='remember') {
        const next=[...this.rules,{id:randomUUID(),identity:r.identity,client:r.client,scope:row.scope,origin,
          duration:decision as 'session'|'remember',launcher:decision==='session'?r.launcher:undefined}];
        if (next.length>200) throw Error('permission_store_unavailable');
        if (decision==='remember') this.save(this.profile,next);
        this.rules=next;
      }
      this.publish();
    };
    this.state.operation=row.logical;
    this.state.client=r.client;
    this.state.error='';
    try {
      check();
      if (pairing) {
        await ask('','Sapifortis MCP');
        check();
        this.connection=r.connection;
        this.ops=new Operations(this.host,shell);
        this.state.connected=true;
        return success({connected:true});
      }
      const op=r.args.operationId;
      if (typeof op==='string' && this.seen.has(r.identity+':'+op)) { outcome='duplicate_operation'; return failure(outcome); }
      const dispatch=()=>{
        check();
        dispatched=true;
        if (typeof op==='string') {
          this.seen.add(r.identity+':'+op);
          if (this.seen.size>512) this.seen.delete(this.seen.values().next().value!);
        }
      };
      const result=await this.ops!.run(r.name,r.args,{check,ask,dispatch,signal:abort.signal});
      check();
      return success(result);
    } catch(error) {
      const message=error instanceof Error?error.message:'';
      outcome=abort.signal.aborted?(dispatched && row.mutating?'effect_unknown':'canceled'):
        known.has(message)?message:dispatched && row.mutating?'effect_unknown':'unavailable';
      if (outcome==='approval_denied' && row.scope==='bilgeulak' && error instanceof Error && 'reason' in error &&
          (error.reason==='bilgeulak_disabled' || error.reason==='bilgeulak_agent_access_disabled')) {
        return failure(outcome,error.reason);
      }
      return failure(outcome);
    } finally {
      clearTimeout(timer);
      if (this.shell===shell) {
        const line=[new Date().toISOString(),ref,row.logical,permission,dispatched?'dispatch':'preflight',outcome,(Date.now()-start)+'ms'].join(' · ');
        this.state.activity=[line,...this.state.activity].slice(0,80);
        if (this.pending===pending) {
          this.pending=undefined;
          this.state.operation=this.state.origin='';
          this.state.request=undefined;
          if (!this.connection) this.state.client='';
        }
        this.publish();
      }
    }
  }
}
