import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join,resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { app,protocol,session,webContents } from 'electron';
import { AgentBridge } from '../../src/main/agent/bridge';
import { createPlatform } from '../../src/main/platform';
import { createPreferences } from '../../src/main/preferences';
import { createServices } from '../../src/main/services';

async function run() {
  app.setPath('userData',__dirname);
  app.setPath('sessionData',join(__dirname,'Chromium'));
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([{scheme:'agent-fixture',privileges:{secure:true,standard:true}}]);
  await app.whenReady();
  session.defaultSession.protocol.handle('agent-fixture',()=>new Response('<title>Test shell</title>',{headers:{'Content-Type':'text/html'}}));
  const phase=process.argv[2];
  const helper=resolve('.cache/agent/SapifortisMCP.exe');
  const preferences=createPreferences(__dirname,resolve('assets'),{version:'1',origin:null,packs:{}});
  const services=createServices({dataRoot:__dirname,assetRoot:resolve('.cache/native'),notify:()=>{}});
  const platform=createPlatform({dataRoot:__dirname,hiddenTestWindow:true,preloadPath:join(__dirname,'preload.cjs'),
    credentialPreloadPath:join(__dirname,'credential-events.cjs'),
    extensionPreloadPath:resolve('src/preload/extension-context-menu.cjs'),shellUrl:'agent-fixture://app/index.html',
    notify:()=>{},onAgentBoundary:sender=>agent.disable(sender)});
  const prompts:string[]=[];
  const answered=new Set<string>();
  const agent=new AgentBridge({platform,preferences,services,fixture:true,changed:()=>{}},__dirname,helper,(s,state)=>{
    if (!state.request) return;
    const {scope,id}=state.request;
    if (answered.has(id)) return;
    answered.add(id);
    prompts.push(scope);
    void agent.control(s,{action:'decide',requestId:id,decision:scope==='connect'?'session':'remember'});
  });
  const window=await platform.openWindow({workspaceId:'work'});
  const shell=webContents.getAllWebContents().find(platform.owns)!;
  assert.ok(shell && !window.isVisible());
  await platform.handle(shell,'browser.viewport',{x:0,y:100,width:950,height:500});
  const control=(action:string)=>agent.control(shell,{action});
  const proc=spawn(helper,['--fixture'],{stdio:'pipe',windowsHide:true});
  const lines=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
  const receive=async()=>{
    const line=await lines.next();
    assert.ok(!line.done,'Helper exited before replying');
    return JSON.parse(line.value);
  };
  let seq=1;
  const send=(message:object)=>proc.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
  const call=async(name:string,args:object={})=>{
    send({id:++seq,method:'tools/call',params:{name,arguments:args}});
    const reply=await receive();
    assert.equal(reply.id,seq);
    assert.ok(!reply.result.isError,name+' '+reply.result.structuredContent.status);
    return reply.result.structuredContent;
  };
  try {
    send({id:1,method:'initialize',params:{protocolVersion:'2025-11-25',clientInfo:{name:'Testing',version:'1'},capabilities:{}}});
    assert.equal((await receive()).id,1);
    send({method:'notifications/initialized'});
    assert.equal((await control('state')).enabled,false);
    if (phase==='verify') assert.deepEqual((await control('state')).rules,[]);
    await control('enable');
    await delay(350);
    await call('session_connect');
    await call('tabs_list');
    await call('tabs_list');
    const tab=await call('tabs_create',{operationId:randomUUID()});
    const url='http://127.0.0.1:'+process.env.SAPIFORTIS_RESTART_PORT+'/';
    const page=await call('browser_navigate',{url,target:tab.target,operationId:randomUUID()});
    const snapshot=await call('page_snapshot',{target:page.target});
    assert.match(snapshot.text,/Remembered origin fixture/);
    const items=await call('widgets_list');
    if (phase==='first') {
      await call('market_watchlist',{widget:'market',action:'add',symbol:'AAPL',index:0,operationId:randomUUID()});
      await call('currency_watchlist',{action:'add',symbol:'XAG:g',index:0,operationId:randomUUID()});
      await call('widgets_reorder',{widget:'weather',index:0,operationId:randomUUID()});
      assert.deepEqual(prompts,['connect','tabs','navigate','read','widgets','editWidgets']);
    } else {
      assert.equal(items.widgets[0].id,'weather');
      assert.ok(items.widgets.find((w:{id:string})=>w.id==='market').watchlist.includes('AAPL'));
      assert.ok(items.widgets.find((w:{id:string})=>w.id==='rates').watchlist.includes('XAG:g'));
      assert.deepEqual(prompts,phase==='restore'?['connect']:['connect','tabs','navigate','read','widgets']);
      await control('revoke');
      await platform.handle(shell,'browser.workspaces.create',{label:'Second',isolated:true});
      const other=await control('state');
      assert.ok(!other.connected && !other.enabled && !other.rules?.length);
    }
    console.log(phase,JSON.stringify(prompts),'PASS');
  } finally {
    proc.stdin.end();
    agent.disable();
    platform.dispose();
    services.dispose();
  }
}
run().then(()=>app.exit(0),err=>{console.error(err);app.exit(1);});
