import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const registry=JSON.parse(await readFile(path.join(root,'assets/languages/bergamot-artifacts.reference.json')));
const test=path.join(root,'.cache/bilgeulak-languages/Translation');
const output=path.join(root,'evidence/local/bilgeulak-v1');
// The pt-BR interface uses Mozilla's generic Portuguese translation pair.
const portugueseOnly=process.argv.includes('--pt-only');
const tasks=(portugueseOnly?['pt']:['fr','es','pt','ru','ar','zh']).flatMap(tag=>['en-'+tag,tag+'-en']);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const results=[];
if (!process.argv.includes('--test-only')) throw Error('Specify --test-only to fetch test packages into .cache');
if(!portugueseOnly)await mkdir(output,{recursive:true});
async function acquire(pair) {
  const dir=path.join(test,pair);
  await mkdir(dir,{recursive:true});
  for (const [role,entry] of Object.entries(registry.pairs[pair])) {
    const url=new URL(entry.url);
    if (!['model','vocab','srcvocab','trgvocab','targetVocab','lex'].includes(role) || entry.encoding!=='raw' ||
        url.origin!=='https://firefox-settings-attachments.cdn.mozilla.net' ||
        !/^\/main-workspace\/translations-models\/[a-z0-9.-]+$/i.test(url.pathname) ||
        url.username||url.password||url.search||url.hash||entry.packedBytes>50000000) throw Error('Unexpected manifest');
    const file=path.join(dir,role+'.bin');
    let data;
    try {data=await readFile(file);} catch(e) {if(e.code!=='ENOENT')throw e;}
    const cached=!!data;
    if (!cached) {
      const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(120000)});
      if(!res.ok)throw Error('HTTP '+res.status);
      const chunks=[];
      let bytes=0;
      for await(const chunk of res.body) {
        bytes+=chunk.length;
        if(bytes>entry.packedBytes) throw Error('Oversize');
        chunks.push(chunk);
      }
      data=Buffer.concat(chunks);
    }
    if(data.length!==entry.bytes || data.length!==entry.packedBytes || digest(data)!==entry.sha256 ||
        digest(data)!==entry.packedSha256)throw Error('Digest or length mismatch');
    if(!cached)await writeFile(file,data,{flag:'wx'});
    results.push({pair,role,sha256:entry.sha256,bytes:data.length});
  }
}
await Promise.all([0,1,2].map(async()=>{
  while(tasks.length) {
    const pair=tasks.shift();
    try {await acquire(pair); console.log('Verified',pair);}
    catch(error) {results.push({pair,error:error.message});console.error(pair,error.message,error.cause?.code??'');process.exitCode=1;}
    if(!portugueseOnly)await writeFile(path.join(output,'packs-'+pair+'.json'),JSON.stringify(results.filter(r=>r.pair===pair),null,2));
  }
}));
console.log('Bytes verified',results.reduce((sum,r)=>sum+(r.bytes??0),0));
