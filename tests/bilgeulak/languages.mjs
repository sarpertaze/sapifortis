import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const output=path.join(root,'evidence/local/bilgeulak-v1');
const work=path.join(root,'.cache/bilgeulak-languages');
const runtime=path.join(root,'.cache/translation');
const file=path.join(root,'assets/languages/bergamot-artifacts.reference.json');
const registry=JSON.parse(await readFile(file));
const sha=data=>createHash('sha256').update(data).digest('hex');
await mkdir(output,{recursive:true});
await mkdir(work,{recursive:true});
await build({absWorkingDir:root,entryPoints:{translation:'src/main/translation.ts','translation-worker':'src/main/translation-worker.ts',
  shared:'src/shared/bilgeulak.ts',language:'src/main/bilgeulak/language.ts',help:'src/main/bilgeulak/help.ts',controller:'src/main/bilgeulak/controller.ts'},
  external:['electron'],platform:'node',format:'cjs',target:'node24',
  outExtension:{'.js':'.cjs'},outdir:work,bundle:true});
const load=name=>createRequire(import.meta.url)(path.join(work,name+'.cjs'));
const nmt=load('translation').createTranslation(runtime,work,file,true);
const {localize}=load('language');
const {translationCode}=load('shared');
const version=JSON.parse(await readFile(path.join(root,'package.json'))).version;
const help=new (load('help').HelpIndex)(version);
const samples={
  en:'My download stopped. How can I resume it?',
  tr:'İndirmem durdu. Nasıl devam ettirebilirim?',
  sv:'Min nedladdning har stannat. Hur fortsätter jag?',
  de:'Mein Download wurde unterbrochen. Wie kann ich ihn fortsetzen?',
  fr:'Mon téléchargement est interrompu. Comment puis-je le reprendre ?',
  es:'Mi descarga se detuvo. ¿Cómo puedo reanudarla?',
  'pt-BR':'Meu download foi interrompido. Como posso retomá-lo?',
  ru:'Загрузка прервана. Как её возобновить?',
  ar:'توقف التنزيل. كيف يمكنني استئنافه؟',
  'zh-Hans':'我的下载中断了。如何恢复下载？',
};
const bookmarks = {
  en:'Show my bookmarks.', tr:'Yer imlerimi göster.', sv:'Visa mina bokmärken.', de:'Meine Lesezeichen anzeigen.',
  fr:'Afficher mes favoris.', es:'Mostrar mis marcadores.', 'pt-BR':'Mostre meus favoritos.', ru:'Покажите мои закладки.',
  ar:'اعرض إشاراتي المرجعية.', 'zh-Hans':'显示我的书签。',
};
const expected = {
  en:[/bookmarks/i,/do not close/i,/except/i],
  tr:[/yer im|işaret/i,/kapatmay/i,/hariç|dışında/i],
  sv:[/bokmärk/i,/stäng inte/i,/utom/i],
  de:[/lesezeichen/i,/keine|nicht/i,/außer/i],
  fr:[/favoris|signets/i,/ne .*aucun|ne .*pas/i,/sauf/i],
  es:[/marcadores/i,/no cierres/i,/excepto/i],
  'pt-BR':[/favoritos|marcadores/iu,/não (?:feche|fechar)/iu,/exceto|com exceção de|menos/iu],
  ru:[/закладки/iu,/не закрыва/iu,/кроме/iu],
  ar:[/المرجعية/u,/لا تغلق/u,/باستثناء/u],
  'zh-Hans':[/书签/u,/勿关闭|不要关闭/u,/除.*外/u],
};
const report={at:new Date().toISOString(),runtime:registry.runtimeVersion,registry:sha(await readFile(file)),directions:[],journeys:[]};
const info=await nmt.status();
let calls=0;
async function leg(text,source,target,run="download") {
  const record={source,target,run,text};
  const t=performance.now();
  try {
    const output=await localize(text,source,target,async p=>{calls++;return nmt.translate(p);});
    assert.ok(output.length && (source===target||output!==text));
    record.output=output;
    record.ms=Math.round(performance.now()-t);
    return output;
  } catch(e) {record.error=e.message;return '';}
  finally {if(source!==target)(run==="download"?report.directions:report.additional).push(record);}
}
try {
  assert.equal(info.pairs.length,18);
  assert.equal(info.installed.length,18);
  report.additional=[];
  report.identities={};
  for (const {pair,included} of info.pairs) {
    const dir=path.join(included?runtime:path.join(work,'Translation'),pair);
    report.identities[pair]=[];
    for (const [role,meta] of Object.entries(registry.pairs[pair])) {
      const bytes=await readFile(path.join(dir,role+'.bin'));
      assert.equal(bytes.length,meta.bytes);
      assert.equal(sha(bytes),meta.sha256);
      report.identities[pair].push({role,bytes:meta.bytes,sha256:meta.sha256});
    }
  }
  report.checks=[];
  report.installed=info.installed;
  for (const [language,text] of Object.entries(samples)) {
    const english=await leg(text,language,'en');
    const article=help.answer(english,'en');
    const response=await leg(article?.text.split('\n')[0]??'Check whether the download can resume.', 'en',language);
    const item={language,english,article:article?.sources[0].id,response};
    report.journeys.push(item);
    const bookmarkEnglish=await leg(bookmarks[language],language,'en','bookmark');
    const bookmarkArticle=help.answer(bookmarkEnglish,'en')?.sources[0].id;
    const outputs=[];
    for(const [k,phrase] of ['Show my bookmarks.','Do not close any tabs.','Close all tabs except YouTube.'].entries()){
      const translated=await leg(phrase,'en',language,['bookmark','negation','exception'][k]);
      const match=expected[language][k].test(translated);
      const literal=k!==2||translated.split('YouTube').length===2;
      outputs.push({phrase,translated,match,literal});
    }
    report.checks.push({language,bookmarkEnglish,bookmarkArticle,outputs});
    if(language==='en')assert.equal(calls,0);
    console.log(language,english,item.article,response.length);
  }
  const extras=['Stäng alla flikar förutom den aktiva.','Stäng inte några flikar.','YouTube dışındaki bütün sekmeleri kapat.','İndirmem %80\'de durdu, ne yapmalıyım?'];
  report.semantic=[];
  for(const [i,text] of extras.entries()){
    try {report.semantic.push({text,english:await localize(text,i<2?'sv':'tr','en',p=>nmt.translate(p))});}
    catch(e) {report.semantic.push({text,error:e.message});}
  }
  const [exceptActive,noClose,exceptYouTube,percentage]=report.semantic;
  assert.match(exceptActive.english,/close all .*tabs except .*active/i);
  assert.match(noClose.english,/(?:do not|don['’]t) close .*tabs/i);
  assert.match(exceptYouTube.english,/^close all (?:the )?tabs except YouTube[.!]?$/i);
  assert.match(percentage.english,/download.*%80/i);
  const mixed='Visa "Den viktiga sidan" 2026-12-12 example.org 3';
  report.mixed=await localize(mixed,'sv','tr',p=>nmt.translate(p));
  assert.ok(report.mixed.includes('"Den viktiga sidan" 2026-12-12 example.org 3'));
  assert.match(report.mixed,/(?:göster|görüntüle)(?:in|yin)?[.!]?$/iu);
  assert.doesNotMatch(report.mixed,/gösteri(?:\s|$)/iu);
  report.diagnostics=[];
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
  const ctx={profileId:'fixture',privateMode:false,window:{isDestroyed:()=>false},session:{}};
  const platform={owns:()=>true,context:()=>ctx};
  let input='en';
  const services={bilgeulakSettings:()=>({enabled:true,input,output:'en',agentAccess:false})};
  const controller=new (load('controller').Bilgeulak)(platform,services,{read:async()=>({locale:'en-US'})},()=>{},
    nmt,version,path.join(root,'.cache/native'),work,true);
  for (const [language,text] of [['tr','Tarayıcı temasını nasıl değiştirebilirim?'],['ru','Покажи мои закладки.'],
    ['de','Wie ändere ich das Browser-Design?'],['ar','كيف أغير مظهر المتصفح؟']]) {
    try {
      const english=await localize(text,language,'en',p=>nmt.translate(p));
      const id=help.answer(english,'en')?.sources[0].id;
      report.diagnostics.push({language,text,english,id,matched:id===(language==='ru'?'bookmarks-history':'themes-motion')});
    } catch (error) {report.diagnostics.push({language,text,error:error.message});}
  }
  try {
    for(const diagnostic of report.diagnostics){
      input=diagnostic.language;
      const reply=await controller.local(sender,'bilgeulak.ask',{text:diagnostic.text,helpOnly:true});
      diagnostic.controller={status:reply.status,reason:reply.reason,id:reply.sources?.[0].id};
      if(input==='tr'){
        // Native Turkish help remains available even if the NMT probe refuses the request.
        if(diagnostic.error)assert.equal(diagnostic.error,'translation_failed');
        else assert.ok(diagnostic.matched);
        assert.equal(reply.status,'help_answer');
        assert.equal(reply.sources[0].id,'themes-motion');
      }else if(diagnostic.error){
        assert.equal(input,'ru');
        assert.equal(diagnostic.error,'translation_failed');
        assert.equal(reply.status,'unsupported');
        assert.equal(reply.reason,'translation_failed');
      }else{
        assert.ok(diagnostic.matched);
        assert.equal(reply.status,'help_answer');
        assert.equal(reply.sources[0].id,diagnostic.id);
      }
    }
  }finally{controller.dispose();}
  report.population='Automated synthetic regression checks, not the human-reviewed acceptance population.';
  report.measurements=info.pairs.map(({pair})=>{
    const durations=[...report.directions,...report.additional].filter(r=>r.output && [r.source,r.target].map(translationCode).join('-')===pair)
      .map(r=>r.ms).sort((a,b)=>a-b);
    const quantile=q=>durations[Math.ceil(q*durations.length)-1];
    return {pair,n:durations.length,p50ms:quantile(.50),p95ms:quantile(.95)};
  });
  assert.equal(report.directions.filter(d=>d.output).length,18);
  assert.ok(report.journeys.every(j=>j.article==='download-recovery'));
  assert.ok(report.checks.every(j=>j.bookmarkArticle==='bookmarks-history'));
  assert.ok(report.checks.every(j=>j.outputs.every(o=>o.match&&o.literal)));
  assert.ok(report.measurements.every(m=>m.n>=2));
  assert.equal(report.directions.length+report.additional.length,54);
  console.log('Verified 10 input routes, 18 NMT directions, 54 local translations, 20 Help hits and 30 output checks.');
} finally {
  nmt.dispose();help.close();
  await writeFile(path.join(output,process.argv.includes('--v1-coverage')?'translation-matrix-pt-BR.json':process.argv.includes('--product')?'product/translation-matrix.json':'translation-matrix.json'),JSON.stringify(report,null,2));
}
