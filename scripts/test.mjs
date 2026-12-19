import { build } from 'esbuild';
import { cp, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = (await readdir(path.join(root, 'tests'), { recursive: true }))
  .filter(file => /\.(?:test|spec)\.(?:ts|mjs)$/.test(file))
  .map(file => path.join(root, 'tests', file));
if (files.length === 0) throw new Error('No test files were found');
// Native ESM tests use top-level await and import.meta.url to compile fixtures.
const modules = files.filter(file => file.endsWith('.mjs'));
const compiled = await build({
  entryPoints: files.filter(file => !file.endsWith('.mjs')),
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron'],
  outbase: path.join(root, 'tests'),
  outdir: path.join(root, '.cache', 'test-bundles'),
  outExtension: { '.js': '.cjs' },
  write: true,
  metafile: true,
});
const outputs = Object.entries(compiled.metafile.outputs)
  .filter(([, detail]) => detail.entryPoint)
  .map(([file]) => path.resolve(file));
async function run(cwd, tests) {
  const child=spawn(process.execPath,['--test',...tests],{stdio:'inherit',cwd});
  const [code]=await once(child,'exit');
  if(code!==0)process.exitCode=code??1;
}
// Historical overlays inspect and patch the exact pre-integration import graph.
// Run them against its frozen host. Production tests use the current sources.
const history=modules.filter(f=>/^tr-(candidate|review-runner|final-safety|semantic-safety|v59-preservation)\.test\.mjs$/.test(path.basename(f)));
if(history.length){
  const cache=await realpath(path.join(root,'.cache'));
  const dir=await mkdtemp(path.join(cache,'bilgeulak-history-'));
  try {
    const base='evidence/local/bilgeulak-v1';
    const host=path.join(root,base,'frozen/es-v58-94_5-primary');
    const manifest=await readFile(path.join(host,'manifest.json'));
    const plan=JSON.parse(await readFile(path.join(root,'training/bilgeulak/language-acceptance.json')));
    const digest=b=>createHash('sha256').update(b).digest('hex');
    if(digest(manifest)!==plan.accepted.es.manifestSha256)throw Error('Historical host hash mismatch');
    for(const [name,hash] of Object.entries(JSON.parse(manifest))){
      if(!name.startsWith('src/'))continue;
      const file=path.join(host,name);
      if(digest(await readFile(file))!==hash)throw Error('Historical source mismatch: '+name);
      await cp(file,path.join(dir,name));
    }
    for(const name of ['package.json','engine-lock.json','tests/bilgeulak','assets/languages/core',
        base+'/frozen/tr-v34-90',base+'/product/tr-candidate/fresh-v40'])
      await cp(path.join(root,name),path.join(dir,name),{recursive:true});
    for(const name of (await readdir(path.join(root,'training/bilgeulak'))).filter(f=>f.endsWith('.json')))
      await cp(path.join(root,'training/bilgeulak',name),path.join(dir,'training/bilgeulak',name));
    await run(dir,history);
  } finally {
    if(path.dirname(await realpath(dir))!==cache||!path.basename(dir).startsWith('bilgeulak-history-'))throw Error('Unexpected temporary directory');
    await rm(dir,{recursive:true,maxRetries:3});
  }
}
await run(root,[...outputs,...modules.filter(f=>!history.includes(f))]);
