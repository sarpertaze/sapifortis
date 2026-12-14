import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { WebContents } from 'electron';
import { version } from '../../package.json';
import english from '../../assets/languages/core/en-US.json';
import turkish from '../../assets/languages/core/tr.json';
import swedish from '../../assets/languages/core/sv.json';
import { Bilgeulak } from '../../src/main/bilgeulak/controller';
import { HelpIndex } from '../../src/main/bilgeulak/help';
import { localizedHelp } from '../../src/main/bilgeulak/local-help';
import reviews from '../../src/main/bilgeulak/reviews.json';
import { v1Languages, type Settings } from '../../src/shared/bilgeulak';

const topics = [
  ['model-hub','ai-models','How do I activate Bilgeulak?'],
  ['model-no-answer','ai','Bilgeulak is not responding'],
  ['ai-web-search','research','How can I choose a search provider?'],
  ['download-recovery','downloads','My download stopped at 80%'],
  ['download-center','downloads','Where are my downloads?'],
  ['download-engine','settings','How do I check the download engine?'],
  ['tab-management','tabs','How can I restore a closed tab?'],
  ['bookmarks-history','bookmarks','Where are bookmarks?'],
  ['resource-monitor','resources','Where is Resource Monitor?'],
  ['themes-motion','settings','How do I change the browser design?'],
  ['display-language','languages','How do I change display language?'],
  ['site-privacy','privacy','How do I review site permissions?'],
  ['offline-translation','languages','How does offline translation work?'],
  ['workspaces-private','workspaces','What are private windows?'],
] as const;

function fixture(t:TestContext, locale:string, saved?:Settings) {
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false}) as unknown as WebContents;
  const context={profileId:'test',privateMode:false,window:{isDestroyed:()=>false},session:{}};
  let translations=0;
  const deps=[{owns:()=>true,context:()=>context},
    {bilgeulakSettings:(_:string,next?:Settings)=>{if(next)saved=next;return saved;}},
    {read:async()=>({locale})},()=>{},
    {status:async()=>({available:false,installed:[]}),translate:()=>{translations++;throw Error('unexpected translation');},dispose(){}},
    version,resolve('.cache/native'),resolve('.cache')] as unknown as ConstructorParameters<typeof Bilgeulak>;
  const controller=new Bilgeulak(...deps);
  Object.assign(controller,{model:{ready:async()=>false}});
  t.after(()=>{controller.dispose();assert.equal(translations,0);});
  return (method:string,args:Record<string,unknown>={})=>controller.local(sender,'bilgeulak.'+method,args);
}

test('v1 Help routes all 14 reviewed articles to five local outputs without translation',async t=>{
  assert.deepEqual([...v1Languages],['en','tr','sv','fr','es']);
  assert.deepEqual(reviews.map(r=>r.id).sort(),topics.map(([id])=>id).sort());
  const db=new HelpIndex(version);
  t.after(()=>db.close());
  const native={en:english.help,tr:turkish.help,sv:swedish.help};
  const local=fixture(t,'en');
  for(const [id,panel,text] of topics){
    const titles=new Set<string>(), bodies=new Set<string>();
    for(const output of v1Languages){
      const key=id+'/'+output;
      const hit=db.article(id,output);
      assert.ok(hit,key);
      if(output==='fr'||output==='es'){
        const excerpt=localizedHelp(id,output);
        assert.ok(excerpt,key);
        assert.deepEqual(hit,{id,panel,...excerpt},key);
      }else{
        const [title,summary,,steps,note]=native[output][id];
        assert.deepEqual(hit,{id,panel,title,text:[summary,steps[0],note].join('\n\n')},key);
      }
      assert.ok(hit.title.trim(),key);
      const paragraphs=hit.text.split('\n\n');
      assert.equal(paragraphs.length,3,key);
      assert.ok(paragraphs.every(p=>p.trim()),key);
      titles.add(hit.title);
      bodies.add(hit.text);
      await local('settings',{input:'en',output,enabled:true,agentAccess:false});
      assert.deepEqual(await local('ask',{text,helpOnly:true}),
        {status:'help_answer',text:hit.text,sources:[{id,title:hit.title}]},key);
    }
    assert.equal(titles.size,5,id);
    assert.equal(bodies.size,5,id);
  }
});

test('Unapproved Help cannot return excerpts even when localized copies exist',t=>{
  for(const patch of [{version:'stale'},{reviewed:''},{panel:'wrong'},{sha256:'invalid'}]){
    const db=new HelpIndex(version,reviews.map(row=>({...row,...patch})));
    t.after(()=>db.close());
    for(const [id,,text] of topics){
      assert.deepEqual(db.passages(text),[]);
      for(const language of v1Languages){
        assert.equal(db.article(id,language),undefined,id);
        assert.equal(db.answer(text,language),undefined,id);
      }
    }
  }
});

test('Browser locales outside v1 prompt for language selection until a supported pair is saved',async t=>{
  for(const locale of ['de','pt-BR','ru','ar','zh-CN']){
    const local=fixture(t,locale);
    const defaults={enabled:false,input:'en',output:'en',agentAccess:false,modelReady:false,version:'1.0',installed:[]};
    assert.deepEqual(await local('status'),{...defaults,chooseLanguage:true},locale);
    await local('settings',{input:'fr',output:'es'});
    assert.deepEqual(await local('status'),{...defaults,input:'fr',output:'es'},locale);
  }
});
