import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp,writeFile,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve,join,dirname,basename } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { launchBrowser,prepareSapifortis,until } from '../../benchmarks/browser.mjs';

const marker='Sapifortis '+randomUUID().slice(0,8);
let pendingImage;
const second=createServer((_req,res)=>res.end('<h1>Different origin</h1>'));
second.listen(0,'127.0.0.1');
await once(second,'listening');
const site=createServer((req,res)=>{
  if (req.url==='/slow-image') { pendingImage=res; return; }
  if (req.url==='/slow-page') {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.end('<h1>'+marker+' ready</h1><img src="/slow-image">');
  }
  if (req.url==='/cross') {res.writeHead(302,{Location:'http://127.0.0.1:'+second.address().port+'/two'});return res.end();}
  if (req.url==='/redirect') {res.writeHead(302,{Location:'/two'});return res.end();}
  if (req.url==='/broken') {res.writeHead(404);return res.end('Not found');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<title>Same title</title><main><h1>'+marker+' '+(req.url==='/two'?'Fixture two':'Fixture one')+'</h1>'+
    '<button type="button" onclick="const other=this.cloneNode(true);other.style.marginTop=\'70px\';other.innerText=this.innerText===\'First\'?\'Second\':\'Done\';this.replaceWith(other)">First</button>'+
    '<input type="search" aria-label="Topic"><select aria-label="Choice"><option>A</option><option>B</option></select>'+
    '<p style="height:3000px">Public text</p></main>');
});
site.listen(0,'127.0.0.1');
await once(site,'listening');
const origin='http://127.0.0.1:'+site.address().port;
const url=origin+'/one';
const tools=JSON.parse(await readFile('.cache/agent/tools.json','utf8'));
const cwd=await mkdtemp(join(tmpdir(),'Sapifortis Codex İzmir '));
const exe=process.argv.slice(2).find(a=>!a.startsWith('--'));

const helper=resolve('.cache/agent/marketplace/plugins/sapifortis-browser/bin/SapifortisMCP.exe');
if (exe) assert.deepEqual(await readFile(helper),await readFile(join(dirname(exe),'resources/agent/SapifortisMCP.exe')));
const env={CODEX_HOME:cwd,GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0'};
for (const key of ['SystemRoot','Path','PATHEXT','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP']) if (process.env[key]) env[key]=process.env[key];
await writeFile(join(cwd,'config.toml'),"[mcp_servers.sapifortis]\ncommand = '"+helper+"'\nargs = ['--fixture']\ntool_timeout_sec = 100\n");
let browser,child,seq=0;
const pending=new Map();
const passed=new Set();
async function rpc(method,params){
  const id=++seq;
  const promise=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('timeout '+method)),params?.tool?95000:25000);
    pending.set(id,m=>{clearTimeout(timer);pending.delete(id);if(m.error)reject(Error(method+' '+m.error.message));else resolve(m.result);});
  });
  child.stdin.write(JSON.stringify({id,method,params})+'\n');
  return promise;
}
try {
  browser=await launchBrowser('sapifortis',exe??'.cache/electron/45.7.0/electron.exe',url,
    {headless:!!exe,appArguments:exe?[]:[resolve('.'),'--hidden-test-window']});
  const {invoke,shell}=await prepareSapifortis(browser,{x:0,y:120,width:1024,height:550},url);
  const ui=(code)=>browser.connection.evaluate(shell.sessionId,code);
  const control=(action,extra={})=>invoke('agent.control',{action,...extra});
  await until(()=>ui('!document.querySelector(".onboarding") || !!document.querySelector(".onboarding-scrim button.primary")'),Boolean,'startup');
  await ui('document.querySelector(".onboarding-scrim button.primary")?.click()');
  await until(()=>invoke('prefs.read'),p=>!!p.locale,'onboarding locale');
  const native=()=>invoke('browser.state');
  const original=(await native()).activeId;
  assert.equal((await native()).windowVisible,false);
  assert.equal((await control('enable')).enabled,true);
  await until(()=>ui('!!document.querySelector(".agent-bar")'),Boolean,'Agent Control chrome');
  const started=Date.now();
  child=spawn('codex.exe',['app-server','--stdio'],{cwd,env,windowsHide:true,stdio:['pipe','pipe','ignore']});
  createInterface({input:child.stdout}).on('line',line=>{
    const answer=JSON.parse(line); if (!answer.method) pending.get(answer.id)?.(answer);
  });
  await rpc('initialize',{clientInfo:{name:'sapifortis_test',version:'1.0.0'},capabilities:{experimentalApi:true}});
  child.stdin.write('{"method":"initialized","params":{}}\n');
  const {thread}=await rpc('thread/start',{cwd,ephemeral:true,sandbox:'read-only'});
  const {data}=await rpc('mcpServerStatus/list',{threadId:thread.id,serverName:'sapifortis'});
  assert.equal(data[0].runtimeStatus,'connected');
  assert.deepEqual(Object.keys(data[0].tools).sort(),tools.map(t=>t.name).sort());
  console.log('Codex app-server discovery',tools.length,Date.now()-started,'ms');
  const call=(tool,args={})=>rpc('mcpServer/tool/call',{threadId:thread.id,server:'sapifortis',tool,arguments:args});
  const approve=async(decision,req)=>{
    assert.ok(req);
    const button='[data-agent-decision="'+decision+'"]';
    await until(()=>ui('!!document.querySelector('+JSON.stringify(button)+')'),Boolean,'approval '+decision,3000);
    assert.equal((await control('state')).request?.id,req.id);
    await ui('document.querySelector('+JSON.stringify(button)+').click()');
  };
  let prompts=0;
  async function run(name,args={},decision='session',error=''){
    const start=Date.now();
    let done=false;
    const task=call(name,args).finally(()=>{done=true;});
    let last;
    while (!done) {
      await delay(35);
      const req=(await control('state')).request;
      if (req && req.id!==last) {
        last=req.id;
        prompts++;
        assert.ok(decision,'unexpected prompt for '+name);
        await approve(req.remember||req.scope==='connect'?decision:decision==='deny'?'deny':'once',req);
      }
    }
    const result=await task;
    const out=result.structuredContent;
    console.log(name, Date.now()-start,'ms',result.isError?out?.status:'ok',last?'prompt':'no-prompt');
    if (error) {assert.equal(out?.status,error,name);return out;}
    assert.ok(!result.isError && out,name+' '+out?.status);
    passed.add(name);
    return out;
  }
  const change=(extra={})=>({operationId:randomUUID(),...extra});
  const session=await run('session_status');
  assert.equal(session.connected,false);
  assert.equal(session.protocol,1);
  assert.equal(session.toolCount,tools.length);
  assert.ok(session.groups.includes('bilgeulak'));
  if (exe) assert.equal(session.version,JSON.parse(await readFile('package.json','utf8')).version);
  await run('tabs_list',{},null,'not_paired');
  await run('session_connect',{},'deny','approval_denied');
  assert.ok((await run('session_connect')).connected);
  assert.equal((await control('state')).rules.find(r=>r.scope==='connect').duration,'session');
  assert.equal(tools.some(t=>t.name.startsWith('models_')),false);
  assert.equal((await run('bilgeulak_status',{},null,'approval_denied')).reason,'bilgeulak_disabled');
  await invoke('bilgeulak.settings',{enabled:true,agentAccess:false,input:'en',output:'en'});
  assert.equal((await run('bilgeulak_status',{},null,'approval_denied')).reason,'bilgeulak_agent_access_disabled');
  const state=await invoke('bilgeulak.settings',{enabled:true,agentAccess:true,input:'en',output:'en'});
  assert.equal((await run('bilgeulak_status',{},'deny','approval_denied')).reason,undefined);
  assert.equal(state.modelReady,process.argv.includes('--local-integrated'));
  const status=await run('bilgeulak_status');
  const capabilities=await run('bilgeulak_capabilities');
  assert.equal(status.modelReady,state.modelReady);
  assert.equal(capabilities.modelReady,state.modelReady);
  assert.deepEqual(status.installed,state.installed);
  assert.deepEqual(capabilities.translation,state.installed);
  assert.equal(capabilities.execution,false);
  const question={text:'How do I resume an interrupted download?'};
  const command={text:'Group tabs matching "Same title"'};
  assert.equal((await run('bilgeulak_ask',question)).sources[0].id,'download-recovery');
  assert.equal((await run('bilgeulak_interpret_command',command)).proposal.actions[0].name,'tabs.group_matching');
  assert.equal((await run('bilgeulak_plan_action',command)).requires_confirmation,true);
  await run('bilgeulak_preview_action',command,'deny','approval_denied');
  const preview=await run('bilgeulak_preview_action',command);
  assert.equal(preview.eligible_count,1);
  assert.equal(preview.changed_count,0);
  assert.ok(!JSON.stringify(preview).includes('Same title') && !JSON.stringify(preview).includes(origin));
  assert.equal((await run('bilgeulak_explain_result',{receipt:preview.receipt})).changed_count,0);
  await run('bilgeulak_explain_result',{receipt:randomUUID()},'once','stale_target');
  assert.equal((await run('bilgeulak_find_setting',{text:'theme'})).panel,'settings');
  assert.equal((await run('bilgeulak_search_help',question)).sources[0].id,'download-recovery');
  assert.equal((await run('bilgeulak_explain_error',{code:'download_interrupted'})).status,'help_answer');
  assert.equal((await run('bilgeulak_classify_context',question)).topic,'download-recovery');
  const translated=await run('bilgeulak_translate',{text:'Good morning!',source:'en',target:'tr'});
  assert.ok(translated.text && translated.text!=='Good morning!');
  assert.equal((await native()).tabs[0].group,undefined);
  await run('bilgeulak_cancel',{},null,'no_pending_request');
  const interrupt=call('bilgeulak_ask',question);
  await until(()=>control('state'),s=>s.request?.scope==='bilgeulak','Bilgeulak consent');
  const cancel=await call('bilgeulak_cancel');
  assert.equal(cancel.structuredContent?.status,'cancellation_requested');
  assert.equal((await interrupt).structuredContent?.status,'canceled');
  passed.add('bilgeulak_cancel');
  await invoke('bilgeulak.settings',{enabled:false});
  await run('bilgeulak_status',{},null,'approval_denied');
  const first=(await run('tabs_list',{},'remember')).tabs[0];
  const initial=prompts;
  await run('tabs_list',{},null);
  await run('session_connect',{},null);
  assert.equal(initial,prompts);
  const create=change();
  let {target}=await run('tabs_create',create,null);
  await run('tabs_create',create,null,'duplicate_operation');
  assert.equal((await native()).tabs.length,2);
  await run('browser_navigate',change({target,url:'file:///C:/blocked'}),null,'blocked_destination');
  const nav=async(name,extra={},decision='session')=>{
    const out=await run(name,change({target,...extra}),decision);
    target=out.target;
    return out;
  };
  if (process.argv.includes('--search')) {
    const local=target;
    const query='NASA solar eclipse';
    await invoke('prefs.update',{values:{searchEngine:'bing'}});
    target=(await run('tabs_create',change())).target;
    const search=await nav('browser_search',{query});
    const current=await native();
    const result=new URL(current.url);
    assert.equal(result.origin,'https://www.bing.com');
    assert.equal(result.searchParams.get('q'),query);
    assert.equal(search.contentAccess,'separate_grant_required');
    await invoke('browser.close',{id:current.activeId});
    await run('tabs_activate',change({target:local}));
    target=local;
  }
  if (process.argv.includes('--public')) {
    const local=target;
    if (process.argv.includes('--bing')) await invoke('prefs.update',{values:{searchEngine:'bing'}});
    for (const [name,extra] of [['browser_search',{query:'OpenAI public documentation'}],
      ...['https://www.google.com/','https://onedio.com/','https://en.wikipedia.org/wiki/Solar_System'].map(url=>['browser_navigate',{url}])]) {
      target=(await run('tabs_create',change())).target;
      const started=Date.now();
      const out=await run(name,change({target,...extra})).catch(()=>null);
      await delay(600);
      const state=await until(native,s=>!s.loading,'public readiness',10000).catch(native);
      const result={name,site:extra.url?new URL(extra.url).origin:state.searchProvider,final:state.url?new URL(state.url).origin:'none',
        elapsed:Date.now()-started,committed:!!out,loading:state.loading,consent:/consent|captcha|robot/i.test(state.url+' '+state.tabs.find(t=>t.id===state.activeId)?.title)};
      target=(await run('tabs_list')).tabs.find(t=>t.active).target;
      if (out && result.final===result.site && !result.consent && !result.loading) {
        const observed=await run('page_snapshot',{target},'once').catch(()=>null);
        result.read=!!observed?.text;
      }
      console.log('PUBLIC',JSON.stringify(result));
      await invoke('browser.close',{id:state.activeId});
    }
    await run('tabs_activate',change({target:local}));
    target=local;
  }
  if (process.argv.includes('--sites')) {
    let connection;
    for (const [url,title] of [['https://en.wikipedia.org/wiki/Solar_System','Solar System'],
      ['https://www.iana.org/domains/reserved','Reserved Domains']]) {
      if (connection) await browser.connection.call('Network.enable',{},connection);
      const result=await nav('browser_navigate',{url},'once');
      assert.equal(result.origin,new URL(url).origin);
      assert.ok(['dom','load'].includes(result.readiness));
      const snapshot=await run('page_snapshot',{target},'once');
      assert.ok(snapshot.title.includes(title)&&snapshot.text.includes(title));
      console.log('PUBLIC verified',result.origin,result.readiness,snapshot.title);
      if (!connection && process.argv.includes('--observe-network')) {
        const current=(await browser.connection.call('Target.getTargets')).targetInfos.find(t=>t.url===url);
        connection=(await browser.connection.call('Target.attachToTarget',{targetId:current.targetId,flatten:true})).sessionId;
        browser.connection.socket.addEventListener('message',({data})=>{
          const message=JSON.parse(data);
          if(message.sessionId!==connection || message.params?.type!=='Document')return;
          if(message.method==='Network.responseReceived')console.log('Document HTTP',message.params.response.status);
          if(message.method==='Network.loadingFailed')console.log('Document failure',message.params.errorText);
        });
      }
    }
  }
  const slow=await nav('browser_navigate',{url:origin+'/slow-page'},'once');
  assert.equal(slow.readiness,'dom');
  await until(()=>Promise.resolve(!!pendingImage),Boolean,'slow image pending');
  assert.ok((await run('page_snapshot',{target},'once')).text.includes(marker+' ready'));
  assert.ok((await run('page_wait',{target,text:marker},'once')).found);
  await run('page_scroll',change({target,pixels:25}),null,'document_loading');
  assert.equal(pendingImage.writableEnded,false);
  console.log('Main document readable while an image is still pending');
  const blank=target;
  await nav('browser_navigate',{url});
  pendingImage.end();
  await run('page_snapshot',{target:blank},null,'stale_target');
  await nav('browser_navigate',{url:origin+'/two'},null);
  await run('page_snapshot',{target},'deny','approval_denied');
  const snap=async()=>run('page_snapshot',{target});
  let snapshot=await snap();
  assert.ok(snapshot.text.includes(marker+' Fixture two'));
  console.log('N01/N13 unique marker verified, intended second tab');
  for (const label of ['First','Second']) {
    const button=snapshot.elements.find(e=>e.name===label);
    const args=change({target,element:button.element});
    assert.ok((await run('page_click',args)).eventObserved);
    await run('page_click',args,null,'duplicate_operation');
    snapshot=await snap();
  }
  assert.ok(snapshot.elements.some(e=>e.name==='Done'));
  assert.ok((await run('page_type',change({target,element:snapshot.elements.find(e=>e.role==='input').element,text:'ordinary'}))).matched);
  assert.equal((await run('page_select',change({target,element:snapshot.elements.find(e=>e.role==='select').element,index:1}))).index,1);
  assert.ok((await run('page_scroll',change({target,pixels:225}))).moved);
  assert.ok((await run('page_wait',{target,text:marker})).found);
  await nav('browser_back');
  assert.equal((await native()).url,url);
  await nav('browser_forward');
  assert.equal((await native()).url,origin+'/two');
  await nav('browser_reload');
  await nav('browser_navigate',{url:origin+'/two#anchor'});
  await nav('browser_navigate',{url:origin+'/redirect'});
  assert.equal((await native()).url,origin+'/two');
  await run('tabs_pin',change({target,pinned:true}));
  await run('tabs_group',change({target,group:'Research'}));
  await run('tabs_move',change({target,index:0}));
  await run('tabs_activate',change({target:first.target}));
  assert.equal((await native()).activeId,original);
  await run('page_snapshot',{target},null,'stale_target');
  await run('tabs_activate',change({target}));
  const close=call('tabs_close',change({target}));
  await until(()=>control('state'),s=>s.request?.scope==='close','close approval');
  await invoke('browser.select',{id:original});
  await approve('once',(await control('state')).request);
  assert.equal((await close).structuredContent.status,'stale_target');
  assert.equal((await native()).tabs.length,2);
  await run('tabs_activate',change({target}));
  const paused=call('page_wait',{target,text:'This will never appear'});
  await until(()=>control('state'),s=>s.operation==='page.wait','wait');
  const then=Date.now();
  await control('pause');
  assert.equal((await paused).structuredContent.status,'canceled');
  console.log('cancel observed',Date.now()-then,'ms');
  await run('tasks_resume',{},null,'resume_in_browser');
  await control('resume');
  await run('tasks_list');
  await run('tasks_pause');
  await run('tabs_list',{},null,'paused');
  await run('tasks_resume');
  const widgets=async()=> (await run('widgets_list')).widgets;
  const before=await widgets();
  for(const symbol of ['XU100.IS','^IXIC','AAPL','THYAO.IS'])
    await run('market_watchlist',change({widget:'market',action:'add',symbol,index:0}));
  await run('currency_watchlist',change({action:'add',symbol:'XAG:g',index:0}));
  await run('widgets_configure',change({widget:'clock',collapsed:true}));
  await run('widgets_reorder',change({widget:'weather',index:0}));
  const after=await widgets();
  assert.equal(after[0].id,'weather');
  assert.equal(after.length,before.length);
  const saved=(await invoke('prefs.read')).homeLayout;
  assert.equal(saved.order[0],'weather');
  assert.ok(saved.watchlists.rates.includes('XAG:g'));
  assert.deepEqual(saved.watchlists.market,['XU100.IS','^IXIC','AAPL','THYAO.IS']);
  await run('notes_create',change({text:'Fixture only'}));
  await run('appearance_set',change({theme:'nordic'}));
  await run('bookmarks_add',change({url,title:'Public fixture'}));
  assert.ok((await run('bookmarks_list',{folder:'',offset:0})).bookmarks.length);
  assert.ok((await run('bookmarks_search',{query:'fixture'})).bookmarks.length);
  await run('history_search',{query:'Fixture',hours:1});
  await run('downloads_list');
  await run('windows_list');
  await run('windows_create',change());
  await run('tabs_close',change({target}));
  assert.equal((await native()).activeId,original);
  await run('tabs_activate',change({target}),null,'stale_target');
  if (process.argv.includes('--recovery')) {
    for (const [route,expected] of [['cross','blocked_destination'],['broken','navigation_failed']]) {
      const test=await run('tabs_create',change());
      await run('browser_navigate',change({target:test.target,url:origin+'/'+route}),null,expected);
      const check=await native();
      assert.ok(!check.url.includes(':'+second.address().port+'/'));
      await invoke('browser.close',{id:check.activeId});
    }
    const active=(await run('tabs_list')).tabs.find(t=>t.active);
    const pages=(await browser.connection.call('Target.getTargets')).targetInfos;
    const source=pages.find(t=>t.url===url);
    const {sessionId}=await browser.connection.call('Target.attachToTarget',{targetId:source.targetId,flatten:true});
    await browser.connection.evaluate(sessionId,'history.pushState({},"","/route");true');
    await run('page_snapshot',{target:active.target},null,'stale_target');
    console.log('N04/05 failed load, different origin redirect and SPA invalidation passed');
  }
  await run('session_disconnect');
  await run('session_reconnect',{},null);
  await run('tabs_list',{},null);
  await control('disable');
  await delay(500);
  assert.equal((await control('state')).rules.filter(r=>r.duration==='session').length,0);
  assert.equal((await control('state')).rules.find(r=>r.scope==='tabs').duration,'remember');
  assert.equal((await control('enable')).enabled,true);
  await delay(500);
  await run('session_reconnect');
  await run('tabs_list',{},null);
  const rule=(await control('state')).rules.find(r=>r.scope==='tabs');
  await control('forget',{requestId:rule.id});
  await run('tabs_list',{},'once');
  await run('tabs_list',{},'deny','approval_denied');
  await run('tasks_stop');
  await run('tabs_list',{},null,'not_paired');
  await run('session_connect');
  const waiting=call('tabs_create',change());
  await until(()=>control('state'),s=>s.request?.scope==='tabs','permission');
  await control('revoke');
  assert.equal((await waiting).structuredContent.status,'canceled');
  assert.equal((await native()).tabs.length,1);
  assert.deepEqual((await control('state')).rules,[]);
  const activity=(await control('state')).activity.join(' ');
  assert.ok(![origin,marker,'ordinary','Fixture only'].some(x=>activity.includes(x)));
  await control('clear');
  assert.equal((await control('state')).activity.length,0);
  await control('disable');
  const missing=tools.map(t=>t.name).filter(n=>!passed.has(n));
  console.log(JSON.stringify({passed:[...passed].sort(),missing,prompts}));
  if (process.argv.includes('--search')) assert.deepEqual(missing,[]);
  else assert.deepEqual(missing.filter(n=>n!=='browser_search'),[]);
} finally {
  pendingImage?.end();
  if (child) { child.stdin.end();await Promise.race([once(child,'exit'),delay(1800)]); if(child.exitCode===null)child.kill(); }
  await browser?.close();
  site.close();
  second.close();
  if (dirname(cwd)===resolve(tmpdir()) && basename(cwd).startsWith('Sapifortis Codex İzmir ')) await rm(cwd,{recursive:true,force:true,maxRetries:5}).catch(e=>console.warn('Temporary cleanup',e.code));
}
