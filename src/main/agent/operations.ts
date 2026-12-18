import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebContents } from 'electron';
import type { createPlatform } from '../platform';
import type { createPreferences, Preferences } from '../preferences';
import type { createServices } from '../services';
import type { Bilgeulak } from '../bilgeulak/controller';
import { searchDestination, httpUrl } from '../platform/policy';
import { agentDocumentReady, documentState, transition, webDestination } from '../platform/agent-navigation';
import { normalizeWatchlist, rateItems, type HomeLayout, type Widget } from '../../shared/widgets';
import { pageOperation } from './page';

export type Host={
  platform:ReturnType<typeof createPlatform>; preferences:ReturnType<typeof createPreferences>;
  assistant?:Bilgeulak; services:ReturnType<typeof createServices>; fixture:boolean;
  changed(profile:string,prefs:Preferences):void;
};
type View=ReturnType<Host['platform']['agentView']>;
type Tab=View['tabs'][number];
type Ref={identity:object;page?:WebContents;revision:number;expires:number;url:string};
type Args={target:string;url:string;query:string;group:string;index:number;pinned:boolean;folder:string;offset:number;
  hours:number;title:string;text:string;theme:string;widget:Widget;collapsed:boolean;symbol:string;action:string;[key:string]:unknown};
type Guard={signal:AbortSignal;check():void;ask(origin:string,detail:string,fresh?:boolean,validate?:()=>void):Promise<void>;dispatch():void};

function check(value:unknown,error='stale_target'):asserts value {
  if (!value) throw Error(error);
}

function widgets(layout:HomeLayout) {
  return layout.order.filter(id=>!layout.hidden.includes(id)).map((id,index)=>({
    id,index,wide:layout.wide.includes(id),full:layout.full?.includes(id)??false,
    height:layout.heights?.[id]??null,collapsed:layout.collapsed?.includes(id)??false,
    watchlist:id==='rates'?rateItems(layout.feeds?.rates??'',layout.watchlists?.rates):layout.watchlists?.[id]??[],
  }));
}

export function editLayout(layout:HomeLayout,name:string,a:Args) {
  const result=structuredClone(layout);
  const id=name==='currency_watchlist'?'rates':a.widget;
  const enabled=widgets(layout).map(w=>w.id);
  check(enabled.includes(id) && id!=='add','invalid_widget');
  if (name==='widgets_reorder') {
    check(a.index<enabled.length,'invalid_position');
    enabled.splice(enabled.indexOf(id),1);
    enabled.splice(a.index,0,id);
    result.order=layout.order.map(item=>layout.hidden.includes(item)?item:enabled.shift()!);
  } else if (name==='widgets_configure') {
    result.collapsed=(layout.collapsed??[]).filter(v=>v!==id);
    if (a.collapsed) result.collapsed.push(id);
  } else {
    check(id==='rates'?name==='currency_watchlist':/^market(:[1-9])?$/.test(id),'invalid_widget');
    const symbol=a.symbol;
    const base=layout.feeds?.rates??'';
    check((id==='rates'?rateItems(base,[symbol]):normalizeWatchlist([symbol]))[0]===symbol,'invalid_symbol');
    const list=[...widgets(layout).find(w=>w.id===id)!.watchlist];
    const pos=list.indexOf(symbol);
    if (a.action==='add') {
      if (pos===-1) { check(list.length<50,'list_full'); list.push(symbol); }
    } else {
      check(pos>=0,'missing_symbol');
      list.splice(pos,1);
      if (a.action==='move') {
        check(a.index<=list.length,'invalid_position');
        list.splice(a.index,0,symbol);
      }
    }
    (result.watchlists??={})[id]=list;
    if (id!=='rates' && !list.includes(layout.feeds?.[id]??'')) (result.feeds??={})[id]=list[0];
  }
  return result;
}

export class Operations {
  private refs=new Map<string,Ref>();
  private windowRef=randomUUID();
  private preview?:{grant:string;id:string;count:number;kept:number;expires:number;profile:string;workspace:string};
  constructor(private host:Host,private shell:WebContents) {}
  private view(){ return this.host.platform.agentView(this.shell); }
  private describe(tab:Tab) {
    const page=tab.page;
    const target=randomUUID();
    const state=page && documentState(page);
    this.refs.set(target,{identity:tab.identity,page,url:tab.url,revision:state?.revision??0,expires:Date.now()+120000});
    while (this.refs.size>256) this.refs.delete(this.refs.keys().next().value!);
    return {target,index:tab.index,active:tab.active,pinned:tab.pinned,origin:httpUrl(tab.url)?.origin??null,
      documentGeneration:state?.generation??0};
  }
  private resolve(id:string) {
    const ref=this.refs.get(id);
    const tab=this.view().tabs.find(t=>t.identity===ref?.identity);
    check(ref && tab && ref.expires>Date.now() && ref.page===tab.page && ref.url===tab.url &&
      (!tab.page || (agentDocumentReady(tab.page) && documentState(tab.page).revision===ref.revision)));
    return tab;
  }
  async run(name:string,raw:Record<string,unknown>,g:Guard):Promise<unknown> {
    const a=raw as Args;
    const {platform,preferences,services,fixture}=this.host;
    const sender=this.shell;
    const initial=this.view();
    const owner=platform.context(sender);
    const profile=initial.profile;
    const recheck=()=>{
      g.check();
      const now=this.view();
      check(now.profile===profile && now.workspace===initial.workspace && now.selection===initial.selection &&
        now.tabs.find(t=>t.active)?.identity===initial.tabs.find(t=>t.active)?.identity);
      if (a.target && !name.startsWith('bilgeulak_')) this.resolve(a.target);
    };
    const ask=async(origin='',detail=name,fresh=false)=>{
      await g.ask(origin,detail,fresh,recheck);
      recheck();
    };
    const active=()=>this.view().tabs.find(t=>t.active)!;
    const origin=(url:string)=>httpUrl(url)?.origin??'';
    const tab=a.target && !name.startsWith('bilgeulak_')?this.resolve(a.target):undefined;
    const handle=(action:string,input?:Record<string,unknown>)=>platform.handle(sender,action,input);
    if (name.startsWith('bilgeulak_')) {
      const assistant=this.host.assistant;
      check(assistant,'unsupported_method');
      const grant=await assistant.authorized(sender);
      const ensure=async()=>{check(await assistant.authorized(sender)===grant,'approval_denied');recheck();};
      await ask('',name+(typeof a.text==='string'?' · '+a.text:''),true);
      await ensure();
      g.dispatch();
      const request_id=randomUUID();
      const result=await assistant.agent(sender,name,raw,g.signal);
      await ensure();
      if (name==='bilgeulak_explain_result' && result.status==='receipt_required') {
        const prior=this.preview;
        check(prior && prior.grant===grant && prior.id===a.receipt && prior.profile===profile && prior.workspace===initial.workspace &&
          Date.now()<prior.expires);
        await ask('','Share preview counts · '+prior.count+' affected · '+prior.kept+' preserved · 0 changed',true);
        await ensure();
        return {contract_version:1,request_id,status:'preview_only',eligible_count:prior.count,excluded_count:prior.kept,changed_count:0};
      }
      if (result.status==='preview_only' && typeof result.eligible_count==='number' && typeof result.excluded_count==='number') {
        await ask('','Share counts · '+result.eligible_count+' affected · '+result.excluded_count+' preserved · 0 changed',true);
        await ensure();
        const receipt=randomUUID();
        this.preview={grant,id:receipt,count:result.eligible_count,kept:result.excluded_count,
          profile,workspace:initial.workspace,expires:Date.now()+120000};
        return {contract_version:1,request_id,...result,receipt};
      }
      if (name==='bilgeulak_translate' && 'text' in result) {
        const detail='Share translation · '+String(result.text);
        check(detail.length<=640,'invalid_arguments');
        await ask('',detail,true);
        await ensure();
      }
      return {contract_version:1,request_id,...result};
    }
    if (name.startsWith('browser_')) {
      check(tab?.active);
      const history=tab.page?.navigationHistory;
      const delta=name==='browser_back'?-1:name==='browser_forward'?1:0;
      const oldIndex=history?.getActiveIndex()??-1;
      if (delta) check(history && (delta<0?history.canGoBack():history.canGoForward()),'no_history_entry');
      const url=webDestination(name==='browser_navigate'?a.url:name==='browser_search'?searchDestination(a.query,initial.search).href:
        delta?history!.getEntryAtIndex(oldIndex+delta).url:tab.url,fixture);
      await ask(url.origin,name);
      const page=platform.agentPage(sender);
      check(page && !page.isDestroyed());
      const valid=()=>{
        try { g.check(); return this.view().selection===initial.selection && active().identity===tab.identity && active().page===page; }
        catch { return false; }
      };
      const command=delta?name.replace('_','.'):name==='browser_reload'?'browser.reload':'browser.navigate';
      g.dispatch();
      const result=await transition(page,url,()=>{void handle(command,{url:url.href}).catch(()=>page.stop());},valid,g.signal,fixture,'document');
      check(valid() && (!delta || history?.getActiveIndex()===oldIndex+delta));
      return {...result,...this.describe(active()),contentAccess:'separate_grant_required',mayReplay:false};
    }
    if (name.startsWith('page_')) {
      check(tab?.active && tab.page && tab.visible && tab.page.getURL()===tab.url);
      const site=webDestination(tab.url,fixture).origin;
      const page=tab.page;
      // Never queue input against a still-loading page. Only bounded reads
      // can run before the normal load event.
      check(!page.isLoadingMainFrame() || name==='page_snapshot' || name==='page_wait','document_loading');
      const input=['page_click','page_type','page_select'].includes(name);
      const info=input?await pageOperation(page,'describe',a,a.target):undefined;
      recheck();
      const detail=info?[name,info.role,info.label,name==='page_select'?a.index:a.text].filter(v=>v!==undefined).join(' · '):name;
      await ask(site,detail,input);
      check(active().visible);
      const until=Date.now()+5000;
      g.dispatch();
      do {
        recheck();
        const result=await pageOperation(page,name,a,a.target,g.signal);
        recheck();
        if (name!=='page_wait' || result.found) return result;
        await delay(150,undefined,{signal:g.signal});
      } while (Date.now()<until);
      throw Error('condition_timeout');
    }
    const bookmarkURL=name==='bookmarks_add'?webDestination(a.url,fixture):undefined;
    const destructive=name==='tabs_close' || a.action==='remove' || name==='notes_create' || name==='windows_create';
    const detail=[name,a.widget,a.symbol,a.action,a.index,a.theme,a.group,a.text,tab?.index].filter(v=>v!==undefined).join(' · ');
    await ask(bookmarkURL?.origin??(name==='tabs_close'?origin(tab!.url):''),detail,destructive);
    g.dispatch();
    if (name==='windows_list') return {windows:[{window:this.windowRef,paired:true}]};
    if (name==='windows_create') {
      const win=await platform.openWindow({workspaceId:initial.workspace,empty:true});
      check(!win.isDestroyed() && platform.agentWindowProfile(win.id)===profile);
      return {created:true,sameProfile:true,paired:false};
    }
    if (name==='tabs_list') return {window:this.windowRef,tabs:this.view().tabs.map(t=>this.describe(t))};
    if (name==='tabs_create') {
      await handle('browser.open');
      check(!active().url && !initial.tabs.some(t=>t.identity===active().identity));
      return this.describe(active());
    }
    if (tab) {
      if (name==='tabs_close') {
        check(tab.active && initial.total>1,'close_denied');
        await handle('browser.close',{id:tab.id});
        check(!this.view().tabs.some(t=>t.identity===tab.identity),'close_veto');
        return {closed:true};
      }
      if (name==='tabs_activate') await handle('browser.select',{id:tab.id});
      else if (name==='tabs_pin' && tab.pinned!==a.pinned) await handle('browser.tabAction',{id:tab.id,action:'pin'});
      else if (name==='tabs_move') {
        check(initial.total===initial.tabs.length && a.index<initial.total,'invalid_position');
        await handle('browser.tabAction',{id:tab.id,action:'reorder',index:a.index});
      } else if (name==='tabs_group') await handle('browser.tabAction',{id:tab.id,action:'group',group:a.group});
      const after=this.view().tabs.find(t=>t.identity===tab.identity);
      check(after && (name!=='tabs_activate'||after.active) && (name!=='tabs_pin'||after.pinned===a.pinned) &&
        (name!=='tabs_move'||after.index===a.index) && (name!=='tabs_group'||after.group===a.group.trim()),'effect_unknown');
      return {...this.describe(after),...(name==='tabs_group'?{group:after.group}:{})};
    }
    const service=(action:string,input:Record<string,unknown>={}):Promise<unknown>=>services.handle(owner,action,input);
    if (name==='downloads_list') {
      const rows=await service('downloads.list') as Array<{state:string;totalBytes:number;receivedBytes:number}>;
      return {downloads:rows.slice(0,20).map(({state,totalBytes,receivedBytes})=>({state,totalBytes,receivedBytes}))};
    }
    if (name==='notes_create') {
      const previous=await service('widgets.note',{profile}) as string;
      recheck();
      const text=previous?previous+'\n'+a.text:a.text;
      check(text.length<=8000,'note_full');
      await service('widgets.note',{profile,previous,text});
      check(await service('widgets.note',{profile})===text,'effect_unknown');
      return {appended:true};
    }
    if (name==='history_search') {
      const rows=await service('library.history',{query:a.query,limit:20}) as Array<{url:string;visitedAt:number}>;
      return {visits:rows.filter(r=>r.visitedAt>=Date.now()-a.hours*3600000).map(r=>({origin:origin(r.url),visitedAt:r.visitedAt}))};
    }
    if (name.startsWith('bookmarks_')) {
      const saved=bookmarkURL?await service('library.addBookmark',{url:bookmarkURL.href,title:a.title}) as {id:string}:undefined;
      const rows=await service('library.bookmarks') as Array<{id:string;url:string;title:string;folder:string}>;
      if (saved) { check(rows.some(r=>r.id===saved.id),'effect_unknown'); return {id:saved.id}; }
      const start=a.offset??0;
      return {bookmarks:rows.filter(r=>a.query?(r.title+' '+origin(r.url)).toLowerCase().includes(a.query.toLowerCase()):
        r.folder===a.folder).slice(start,start+20).map(r=>({origin:origin(r.url),title:r.title.slice(0,100)}))};
    }
    const before=await preferences.read(profile);
    if (name==='widgets_list') return {widgets:widgets(before.homeLayout)};
    recheck();
    const theme=name==='appearance_set';
    const layout=theme?undefined:editLayout(before.homeLayout,name,a);
    const after=await preferences.update(profile,theme?{theme:a.theme}:{homeLayout:layout},false,current=>{
      recheck(); check(current===before,'preferences_changed');
    });
    this.host.changed(profile,after);
    if (theme) { check(after.theme===a.theme,'effect_unknown'); return {previous:before.theme,theme:after.theme}; }
    check(layout && JSON.stringify(widgets(after.homeLayout))===JSON.stringify(widgets(layout)),'effect_unknown');
    return {widgets:widgets(after.homeLayout)};
  }
}
