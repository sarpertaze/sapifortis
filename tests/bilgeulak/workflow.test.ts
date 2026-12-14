import {test} from 'node:test';
import assert from 'node:assert/strict';
import { HelpIndex } from '../../src/main/bilgeulak/help';
import { localize, localeCode } from '../../src/main/bilgeulak/language';
import { Bilgeulak, patchSettings } from '../../src/main/bilgeulak/controller';
import { catalog } from '../../src/shared/agent-catalog';
import { localeLabels } from '../../src/renderer/logic';
import { languages, v1Languages, laterLanguages, translationCode, type Settings } from '../../src/shared/bilgeulak';
import reviews from '../../src/main/bilgeulak/reviews.json';
import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import path from 'node:path';

import { version } from '../../package.json';
test('Help requires a reviewed revision, exact version and verified panel',()=>{
  const index=new HelpIndex(version);
  try {
    assert.equal(index.answer('My download stopped at 80%','tr')?.sources[0].id,'download-recovery');
    assert.equal(index.answer('How can I restore a tab?','en')?.sources[0].id,'tab-management');
    assert.equal(index.answer('quantum entanglement','en'),undefined);
    const hits=index.passages('interrupted download');
    const {id,sha256,text}=hits[0];
    assert.ok(index.article(id,'en')!.text.startsWith(text+'\n\n'));
    const response={schema_version:1,kind:'help_answer',text,sources:[{id,sha256}]};
    assert.equal(index.grounded(JSON.stringify(response),hits,'en')?.text,index.article(id,'en')!.text);
    assert.equal(index.grounded(JSON.stringify(response),hits,'sv')?.sources[0].id,id);
    assert.equal(index.grounded(JSON.stringify({...response,text:'invented'}),hits,'en'),undefined);
    assert.equal(index.grounded(JSON.stringify({...response,sources:[{id,sha256:'old'}]}),hits,'en'),undefined);
    assert.equal(index.grounded(JSON.stringify({...response,approved:true}),hits,'en'),undefined);
    assert.equal(index.answer('""" ((( AND *','en'),undefined);
  } finally {index.close();index.close();}
  for(const overrides of [{reviewed:''},{sha256:'0'.repeat(64)},{panel:'invalid'},{version:'1.1.0-rc.9'}]){
    const db=new HelpIndex(version,reviews.map(r=>({...r,...overrides})));
    try{assert.equal(db.find('download').length,0);}finally{db.close();}
  }
});

test('Language and opt-in settings have no fallback to retired model names',()=>{
  const state:Settings={input:'tr',output:'en',enabled:false,agentAccess:false};
  assert.deepEqual([...languages].sort(),Object.keys(localeLabels).map(localeCode).sort());
  assert.deepEqual(v1Languages,['en','tr','sv','fr','es']);
  const props=catalog.find(r=>r.logical==='bilgeulak.translate')!.tool!.inputSchema.properties;
  for(const key of ['source','target'])assert.deepEqual(props[key].enum,v1Languages);
  for(const input of laterLanguages){
    assert.throws(()=>patchSettings(state,{input}),/invalid_arguments/);
    assert.throws(()=>patchSettings(state,{output:input}),/invalid_arguments/);
  }
  for(const input of v1Languages)assert.equal(patchSettings(state,{input}).input,input);
  assert.equal(localeCode('zh-CN'),'zh-Hans');
  assert.equal(localeCode('en-US'),'en');
  assert.equal(localeCode('pt-BR'),'pt-BR');
  assert.equal(translationCode('pt-BR'),'pt');
  assert.equal(translationCode('zh-Hans'),'zh');
  for(const p of [{input:'it'},{input:'pt'},{enabled:1},{selected:'nano'},{routing:'manual'},{agentAccess:'true'},{output:null}])
    assert.throws(()=>patchSettings(state,p),/invalid_arguments/);
  assert.equal(patchSettings({...state,enabled:true,agentAccess:true},{enabled:false}).agentAccess,false);
});

test('English bypass, per-leg cancellation and slot corruption checks',async()=>{
  const calls:string[]=[];
  const translate=async({text,source,target}:{text:string;source:string;target:string})=>{
    calls.push(source+'-'+target);
    assert.doesNotMatch(text,/youtube\.com|ERROR_123|2026-01-01|Test title/i);
    return {text};
  };
  assert.equal(await localize('Find it','en','en',translate),'Find it');
  assert.equal(calls.length,0);
  const mixed='Visa "Test title" 2026-01-01 youtube.com ERROR_123';
  assert.equal(await localize(mixed,'sv','tr',translate),mixed);
  assert.deepEqual(calls,['sv-en','en-tr']);
  await assert.rejects(localize('Open youtube.com','en','sv',async()=>({text:'öppna'})),/translation_failed/);
  await assert.rejects(localize('Open youtube.com','en','sv',async({text})=>({text:text+text})),/translation_failed/);
  const abort=new AbortController();
  await assert.rejects(localize('Visa','sv','tr',async()=>{abort.abort();return {text:'show'};},abort.signal),/abort/i);
});

test('Help use followed by repeated shutdown does not close SQLite twice or recreate the index',async()=>{
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false}) as unknown as WebContents;
  const ctx={profileId:'fixture',privateMode:false,window:{isDestroyed:()=>false},session:{}};
  const platform={owns:()=>true,context:()=>ctx};
  let saved:Settings|undefined;
  const services={bilgeulakSettings:(_:string,p?:Settings)=>saved=p??saved};
  const deps=[platform,services,{read:async()=>({locale:'en-US'})},()=>{},
    {status:async()=>({available:true,installed:[]}),dispose(){}},version,path.resolve('.cache/native'),path.resolve('.cache')] as unknown as ConstructorParameters<typeof Bilgeulak>;
  const controller=new Bilgeulak(...deps);
  const invoke=(name:string,p={})=>controller.local(sender,'bilgeulak.'+name,p);
  assert.equal((await invoke('status') as Settings).enabled,false);
  await assert.rejects(invoke('settings',{modelId:'light'}),/invalid_arguments/);
  await invoke('settings',{enabled:true});
  await assert.rejects(invoke('ask',{text:'Open Help',owner:'another'}),/invalid_arguments/);
  const answer=await invoke('ask',{text:'My download stopped',helpOnly:true}) as {status:string};
  assert.equal(answer.status,'help_answer');
  ctx.privateMode=true;
  await assert.rejects(invoke('status'),/protected_context/);
  ctx.privateMode=false;
  controller.dispose();controller.dispose();
  await assert.rejects(invoke('status'),/canceled/);
});
