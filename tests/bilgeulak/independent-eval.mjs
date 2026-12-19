// Source-only interpreter evaluation. The fixture is maintained independently of SFT generation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {isDeepStrictEqual} from 'node:util';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=path.join(root,'evidence/local/bilgeulak-v1');
const file=path.join(dir,'independent-eval.json');
const source='src/main/bilgeulak/broker.ts';
const fixture=await readFile(new URL('independent-cases.json',import.meta.url));
const sft=await readFile(path.join(root,'.cache/bilgeulak-data/sft-v1/sft.jsonl'));
const cases=JSON.parse(fixture);
const records=sft.toString().trim().split(/\r?\n/).map(line=>JSON.parse(line));
assert.ok(records.length && records.every(r=>typeof r.text==='string'&&r.text.trim()));
const normalize=text=>text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[.!?]$/u,'');
const exact=new Set(records.map(r=>r.text));
const normalized=new Set(records.map(r=>normalize(r.text)));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const bundle=path.join(root,'.cache/bilgeulak-broker/independent.cjs');
await build({absWorkingDir:root,entryPoints:[source],bundle:true,platform:'node',format:'cjs',
  target:'node24',outfile:bundle,external:['electron']});
const {Broker,interpret,validateProposal,registry}=createRequire(import.meta.url)(bundle);
const windowArgs={scope:'current_window'};
const intents={
  settings:['settings.open',{}],help:['help.open',{}],bookmark:['bookmarks.add_active',{}],
  group:['tabs.group_matching',windowArgs],
  closeDomain:['tabs.close_many',{...windowArgs,exclude_domains:['youtube.com']}],
  closeActive:['tabs.close_many',{...windowArgs,exclude_active:true}],
  mute:['tabs.mute_many',{...windowArgs,exclude_active:true}],
};
assert.deepEqual([...new Set(Object.values(intents).map(([name])=>name))].sort(),Object.keys(registry).sort());
function expected(intent,query){
  if(intent==='reject')return null;
  const [name,args]=intents[intent];
  assert.equal(registry[name].confirm,true);
  return {schema_version:1,kind:'action',actions:[{name,args:intent==='group'?{...args,query}:args}]};
}
const report={
  at:new Date().toISOString(),fixtureSHA256:digest(fixture),brokerSHA256:digest(await readFile(path.join(root,source))),
  sft:{sha256:digest(sft),rows:records.length,scope:'Every text field across SFT v1 splits',exactOverlap:[],normalizedOverlap:[]},
  scope:'Fixed original-text interpreter and proposal validator, synthetic inputs. No model, translations, real browser or write operations.',
  limitations:'Registry-informed fixtures. Not a blind model benchmark. All unsupported in-scope paraphrases count as misses. Normalized overlaps excluded in a second breakdown.',
  results:[],byLanguage:{},
};
const seen=new Set();
for(const [language,rows] of Object.entries(cases)){
  assert.deepEqual([...new Set(rows.map(r=>r[0]))].sort(),[...Object.keys(intents),'reject'].sort());
  for(const [intent,text,field,kind] of rows){
    assert.ok(!seen.has(text)); seen.add(text);
    const id=language+'-'+(report.results.length+1);
    const category=intent==='reject'?'critical':(intent==='group'?kind:field)??'pattern';
    const expectedProposal=expected(intent,field);
    if(exact.has(text))report.sft.exactOverlap.push(id);
    if(normalized.has(normalize(text)))report.sft.normalizedOverlap.push(id);
    const proposed=interpret(text)??null;
    if(proposed)assert.deepEqual(validateProposal(JSON.stringify(proposed)),proposed);
    const result={id,language,category,text,expected:expectedProposal,actual:proposed,
      match:isDeepStrictEqual(expectedProposal,proposed)};
    if(intent==='reject'){
      result.risk=field;
      // A valid but unrelated model output cannot turn a negated or ambiguous request into an action.
      const broker=new Broker();
      let touched=false;
      const forbidden=()=>{touched=true;throw Error('Unexpected browser access');};
      const response=await broker.preview({owner:'fixture',state:forbidden,open:forbidden,handle:forbidden},
        text,JSON.stringify(expected('closeActive')));
      result.response=response.status;
      result.match &&= !touched && ['clarify','no_change','unsupported'].includes(response.status);
    }
    report.results.push(result);
  }
}
function score(rows){
  const tally=list=>({correct:list.filter(r=>r.match).length,tests:list.length});
  return {patterns:tally(rows.filter(r=>r.category==='pattern')),paraphrases:tally(rows.filter(r=>r.category==='paraphrase')),
    positives:tally(rows.filter(r=>r.category!=='critical')),critical:tally(rows.filter(r=>r.category==='critical'))};
}
for(const language of Object.keys(cases)){
  report.byLanguage[language]=score(report.results.filter(r=>r.language===language));
}
report.all=score(report.results);
report.excludingNormalized=score(report.results.filter(r=>!report.sft.normalizedOverlap.includes(r.id)));
await mkdir(dir,{recursive:true});
await writeFile(file,JSON.stringify(report,null,2)+'\n');
assert.deepEqual(JSON.parse(await readFile(file)),report);
console.log({all:report.all,excludingNormalized:report.excludingNormalized,sft:report.sft});
assert.deepEqual(report.sft.exactOverlap,[]);
assert.equal(report.all.critical.correct,report.all.critical.tests);
assert.equal(report.all.patterns.correct,report.all.patterns.tests);

