// Run after references.mjs --public. Regenerate summaries offline without new website traffic.
import { readFile, writeFile } from 'node:fs/promises';
import { run } from 'node:test';
import assert from 'node:assert/strict';

const dir='reports/option-c/';
const save=(name,data)=>writeFile(dir+name,data+'\n');
const json=(name,data)=>save(name+'.json',JSON.stringify(data,null,2));
const {sites,runs}=JSON.parse(await readFile(dir+'WEB_COMPATIBILITY_MATRIX.json','utf8'));
assert.equal(Object.keys(sites).length,30);
assert.deepEqual(runs.map(r=>r.name),['edge','chrome']);
for(const r of runs) {
  assert.equal(r.cleaned,true);
  assert.deepEqual(r.fixture.map(f=>f.kind),['fallback','rich','fallback','rich']);
  assert.equal(Object.keys(r.probes).length,30);
}
const results=[];
for await (const {type,data} of run({files:['tests/web-compatibility/policy.test.mjs']})) {
  if(type==='test:fail') throw Error('Failed: '+data.name);
  if(type==='test:pass') results.push({name:data.name,status:data.skip?'BLOCKED':'VERIFIED',ms:data.details.duration_ms});
}
assert.ok(results.length>=7);
const base={runAt:new Date().toISOString(),node:process.version,version:JSON.parse(await readFile('package.json','utf8')).version,
  command:'node --test tests/web-compatibility/policy.test.mjs',runtime:'Node, bundled TypeScript source with mocked Electron. No Sapifortis runtime.'};
await json('USER_AGENT_POLICY_TESTS',{...base,tests:results.filter(t=>t.name.startsWith('policy'))});
await json('NETWORK_REGRESSION_TESTS',{...base,tests:results.filter(t=>t.name.startsWith('network')),
  referenceCommand:'node tests/web-compatibility/references.mjs --public',
  referenceOnly:runs.map(({probes,...rest})=>rest),
  limitations:'Local HTTP reference runs alternate an appended synthetic Electron token with unmodified browser HTTP headers. Selection changes use scripted change events. No live site overrides or account access. The HTTPS fixture uses a per-request CA and Node only.',
  retries:'Initial fixture syntax and Electron mock errors corrected. Edge cleanup retried after lock contention. CDP event filter fixed after an event without params. Both affected temporary profiles removed after exit and individually checked. Full rerun successful.'});

const heading=['Website','Test date UTC','Browser version','Original behavior','Candidate behavior','Reference browser behavior',
  'Applicable policy','HTTP result','Functional result','Regression status','Evidence','Limitations','Recommended action'];
const rows=[];
for(const [site,host] of Object.entries(sites)) for(const r of runs) {
  const p=r.probes[site];
  const blocked=!!p.failure||p.challenge||p.status.at(-1)!==200;
  const status=blocked?'BLOCKED':'PARTIALLY VERIFIED';
  rows.push([site,r.at.slice(0,10),r.product,'BLOCKED','BLOCKED',p.failure||
    [p.ready,'nodes '+p.nodes,'controls '+p.controls,'decoded images '+p.images,'JS exceptions '+p.errors].join(', '),
    site==='ChatGPT'?'C native HTTPS document, simplified eligible XHR':'C simplified eligible web requests',
    p.status.join(' → ')||'No response',status,'NOT TESTED',host+' • '+r.name,
    blocked?'Reference access or navigation blocked':'Anonymous document snapshot only',
    site==='ChatGPT'?'Verify authorized GenUI, SVG, controls and reopening':'Retest actual Sapifortis workflow']);
}
assert.equal(rows.length,60);
const quote=s=>'"'+s.replaceAll('"','""')+'"';
await save('WEB_COMPATIBILITY_MATRIX.csv',[heading,...rows].map(row=>row.map(quote).join(',')).join('\r\n'));
await save('WEB_COMPATIBILITY_MATRIX.md',[
  '# Anonymous website samples',
  '',
  'Edge and Chrome ran with --headless=new, disposable profiles and separate contexts. HTTP sequences are main-frame document observations. DOM counts were sampled 2.5 seconds after navigation returned. Image counts use positive naturalWidth. Error counts cover observed Runtime.exceptionThrown events only. Consent pages, redirects and sign-in screens can all return 200.',
  '',
  'The policy column describes the intended Sapifortis candidate. All references retained their native public identity. A, B and C live Sapifortis checks are blocked pending genuine headless support. Authenticated features require separate authorization. No end-to-end service or regression verdict follows from the reference samples.',
  '',
  'Source data and per-run UTC start times are in WEB_COMPATIBILITY_MATRIX.json. The date column uses the UTC start date of each reference run.',
  '',
  ...[heading,heading.map(()=> '---'),...rows].map(row=>'| '+row.join(' | ')+' |'),
].join('\n'));
console.log(results.length,rows.length,rows.filter(r=>r[8]==='BLOCKED').length);
