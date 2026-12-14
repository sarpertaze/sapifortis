import assert from 'node:assert/strict';
import {test} from 'node:test';
import {catalog,validateTool} from '../../src/shared/agent-catalog';
import {webDestination} from '../../src/main/platform/agent-navigation';
import {searchDestination} from '../../src/main/platform/policy';
import {editLayout} from '../../src/main/agent/operations';
import {defaultLayout} from '../../src/shared/widgets';
import {OFFICIAL_MODELS,modelSource} from '../../src/main/services/model-registry';

test('67 unique operation rows, closed and independently validated MCP schemas',()=>{
  assert.deepEqual(catalog.map(r=>r.id),Array.from({length:67},(_,i)=>i+1));
  assert.equal(new Set(catalog.map(r=>r.logical)).size,67);
  const names=new Set();
  for (const r of catalog) {
    if (!r.tool) {
      assert.throws(()=>validateTool(r.logical.replace('.','_'),{}),/unsupported_method/);
      continue;
    }
    const {name,inputSchema}=r.tool;
    assert.ok(!names.has(name));
    names.add(name);
    assert.equal(inputSchema.additionalProperties,false);
    const sample=Object.fromEntries(Object.entries(inputSchema.properties).map(([key,s])=>
      [key,s.enum?.[0]??(s.type==='integer'?s.minimum:s.type==='boolean'?false:'a'.repeat(s.minLength??1))]));
    assert.equal(validateTool(name,sample),r);
    for (const key of Object.keys(sample)) {
      assert.throws(()=>validateTool(name,{...sample,[key]:null}),/invalid_arguments/);
    }
    assert.throws(()=>validateTool(name,{...sample,granted:true}),/invalid_arguments/);
  }
  assert.equal(names.size,53);
});
test('Legacy model selection and downloads stay unreachable and archived pins remain recognizable',()=>{
  for (const name of ['models_list','models_verify','models_select','models_install']) {
    for(const modelId of ['nano','light','medium','pro','ultra','community','../local.gguf']) {
      assert.throws(()=>validateTool(name,{modelId,operationId:'model-test-1'}),/unsupported_method/);
    }
  }
  for(const pin of OFFICIAL_MODELS) {
    assert.equal(pin.source,'official');
    assert.equal(modelSource(pin).hostname,'huggingface.co');
    assert.match(pin.sha256,/^[a-f0-9]{64}$/);
  }
  const tools=catalog.filter(row=>row.tool && row.scope==='bilgeulak');
  assert.equal(tools.length,13);
  assert.ok(tools.every(r=>!r.mutating && r.tool?.annotations.readOnlyHint));
  for (const payload of [{text:'test',approve:true},{text:'test',scope:'global'},{text:'test',profile:'other'}])
    assert.throws(()=>validateTool('bilgeulak_preview_action',payload),/invalid_arguments/);
});
test('production destinations reject private, credentialed and privileged URLs',()=>{
  for (const url of ['https://127.1','https://[::1]','https://localhost','https://a.local/','http://127.0.0.1/',
    'https://one:two@www.example.org','chrome://settings','javascript:void(0)','data:,text','file:///C:/blocked',
    'sapifortis://app/index.html','https://example.org/\n']) assert.throws(()=>webDestination(url),/blocked/);
  assert.equal(webDestination('http://127.0.0.1:3456/one',true).port,'3456');
  for (const provider of ['bing','brave','google','duckduckgo'] as const)
    assert.equal(searchDestination('İzmir & Å + 25%',provider).searchParams.get('q'),'İzmir & Å + 25%');
});
test('watchlists retain independent identities, units, order and unrelated state',()=>{
  const apply=(layout:typeof defaultLayout,name:string,args:object)=>editLayout(layout,name,args as Parameters<typeof editLayout>[2]);
  const prior=structuredClone(defaultLayout);
  prior.heights={notes:240};
  prior.hidden=['calendar'];
  let current=prior;
  for (const symbol of ['^IXIC','XU100.IS','AAPL','THYAO.IS','AAPL'])
    current=apply(current,'market_watchlist',{widget:'market',action:'add',symbol});
  assert.deepEqual(current.watchlists?.market,['^IXIC','XU100.IS','AAPL','THYAO.IS']);
  for (const symbol of ['XAG:g','XAG:oz','USD'])
    current=apply(current,'currency_watchlist',{action:'add',symbol});
  current=apply(current,'market_watchlist',{widget:'market',action:'move',symbol:'AAPL',index:0});
  current=apply(current,'market_watchlist',{widget:'market',action:'remove',symbol:'^IXIC'});
  current=apply(current,'widgets_reorder',{widget:'weather',index:0});
  assert.deepEqual(current.watchlists?.market,['AAPL','XU100.IS','THYAO.IS']);
  assert.equal(current.watchlists?.rates?.filter(id=>id.startsWith('XAG')).length,2);
  assert.equal(current.order.length,10);
  assert.equal(current.order[0],'weather');
  assert.deepEqual(current.heights,prior.heights);
  assert.deepEqual(current.hidden,prior.hidden);
  assert.equal(prior.watchlists,undefined);
  assert.throws(()=>apply(current,'currency_watchlist',{action:'add',symbol:'XAG:kg'}),/invalid_symbol/);
});
