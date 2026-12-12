// Local English training candidates. Preserve all v3 validation and test rows.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {examples as groups} from './sft-group.mjs';
import {examples as singles} from './sft-single.mjs';
import {examples as tabs} from './sft-tabs.mjs';
import {examples as negatives} from './sft-negative.mjs';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const hash = value => createHash('sha256').update(value).digest('hex');
const base = '.cache/bilgeulak-data/sft-v3/';
const data = read(base+'sft.jsonl');
const old = JSON.parse(read(base+'inventory.json'));
assert.equal(hash(data),old.sha256.sft);
const rows = data.toString().trimEnd().split('\n').map(JSON.parse);
const fixture = Object.values(JSON.parse(read(old.independent.fixture))).flat().map(entry=>entry[1]);
const canonical = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim().replace(/[.!?]$/u,'');
const words = text => new Set(canonical(text).match(/[\p{L}\p{N}_]+/gu));
const protectedSets = [...fixture,...rows.filter(r=>r.split!=='train').map(r=>r.text)].map(words);
const seen = new Set([...fixture,...rows.map(r=>r.text)].map(canonical));
const ids = new Set(rows.map(r=>r.id));
let train = rows.filter(r=>r.split==='train').length;
const skipped = {duplicate:0, resemblance:0};
function add({text,task,target,family,context}, parent) {
  const key = canonical(text);
  if (seen.has(key)) { skipped.duplicate++; return; }
  const terms = words(text);
  for (const test of protectedSets) {
    if (Math.min(terms.size,test.size) < 0.8*Math.max(terms.size,test.size)) continue;
    let n = 0;
    for (const term of test) if (terms.has(term)) n++;
    if (5*n >= 4*(terms.size+test.size-n)) { skipped.resemblance++; return; }
  }
  assert.equal(task,target.actions?.[0].name ?? target.kind);
  assert.ok(family && key);
  const id = 'bu-'+hash(key).slice(0,20);
  assert.ok(!ids.has(id));
  ids.add(id);
  seen.add(key);
  rows.push({id,source:old.source,reviewed:false,language:'en',split:'train',
    family:parent?.family ?? 'bu-v4-'+family,cluster:parent?.cluster ?? 'bu-v4-'+family,
    text,task,...(context ? {context} : {}),target});
  train++;
}

const {outputFiles} = await build({stdin:{resolveDir:fileURLToPath(root),
  contents:"export {HelpIndex} from './src/main/bilgeulak/help.ts';"},
  platform:'node',format:'esm',bundle:true,external:['electron'],write:false});
const {HelpIndex} = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const db = new HelpIndex(old.version);
try {
  for (const row of rows.filter(r=>r.split==='train' && r.task==='help_answer')) {
    for (const lead of ['From the user guide:', 'I am new to Sapifortis.', 'A teammate asked me this.',
      'I need a reference for a support reply.', 'Please check the documentation.',
      'I am putting together a short tutorial.', 'What does the manual say about this?',
      'I am following a walkthrough.', 'I need advice for a browser workshop.', 'Can you explain this to a beginner?']) {
      const text = lead+' '+row.text;
      const context = db.passages(text);
      if (context[0]?.id===row.target.sources[0].id && db.grounded(JSON.stringify(row.target),context,'en'))
        add({...row,text,context},row);
    }
  }
} finally {db.close();}
for (const generate of [singles,tabs,negatives,groups]) {
  for (const sample of generate()) {
    if (train===100000) break;
    add(sample);
  }
}
assert.equal(train,100000);
rows.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
const jsonl = rows.map(r=>JSON.stringify(r)+'\n').join('');
const check = spawnSync(process.execPath,[fileURLToPath(new URL('check-targets.mjs',import.meta.url)),'-'],
  {input:jsonl,encoding:'utf8',windowsHide:true,timeout:300000});
assert.equal(check.status,0,check.stderr);
const splits = {};
for (const split of ['train','valid','test']) {
  const part = rows.filter(r=>r.split===split);
  const tasks = {};
  for (const row of part) tasks[row.task]=(tasks[row.task]??0)+1;
  assert.deepEqual(Object.keys(tasks).sort(),Object.keys(old.splits.train.tasks).sort());
  splits[split]={count:part.length,tasks,families:new Set(part.map(r=>r.family)).size};
}
const sha256 = {sft:hash(jsonl)};
const files = ['expand-sft','sft-group','sft-single','sft-tabs','sft-negative','check-targets'].map(n=>'training/bilgeulak/'+n+'.mjs');
const inputs = Object.fromEntries([...files,old.independent.fixture,base+'sft.jsonl',base+'inventory.json',
  'src/main/bilgeulak/broker.ts','src/main/bilgeulak/help.ts'].map(n=>[n,hash(read(n))]));
const inventory = {state:'unreviewed_candidates',revision:4,source:old.source,version:old.version,
  count:rows.length,reviewed:0,sha256,splits,skipped,inputs,
  provenance:'Synthetic template variations and local Help retrieval. No user profile data. Repeated patterns limit diversity. Evaluation sets retained from v3.'};
const review = {human_reviewed:false,sha256,sources:{[old.source]:{source:files[0],revision:sha256.sft,
  license:'pending',reviewer:null,evidence:'inventory.json',training:false,commercial:false,distribution:false,no_personal_data:false}}};
const dest = new URL('.cache/bilgeulak-data/sft-v4/',root);
const pretty = obj=>JSON.stringify(obj,null,2)+'\n';
if (!existsSync(dest)) mkdirSync(dest);
for (const [name,content] of Object.entries({'sft.jsonl':jsonl,'inventory.json':pretty(inventory),'review.json':pretty(review)})) {
  const url = new URL(name,dest);
  if (!existsSync(url)) writeFileSync(url,content,{flag:'wx'});
  assert.ok(readFileSync(url).equals(Buffer.from(content)));
}
console.log(check.stdout,JSON.stringify({splits,sha256,skipped}));
