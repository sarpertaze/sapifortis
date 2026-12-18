import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir,mkdtemp,realpath,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname,basename,join,resolve } from 'node:path';
import { build } from 'esbuild';
const root=await realpath(tmpdir());
const dir=await mkdtemp(join(root,'sapifortis-agent-restart-'));
const site=createServer((_,res)=>res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end('<title>Restart</title><p>Remembered origin fixture</p>'));
try {
  site.listen(0,'127.0.0.1');
  await once(site,'listening');
  const bundle=join(dir,'restart.cjs');
  await mkdir(join(dir,'Chromium'));
  await writeFile(join(dir,'preload.cjs'),'');
  await build({entryPoints:['src/preload/credential-events.ts'],platform:'node',target:'node24',
    external:['electron'],bundle:true,outfile:join(dir,'credential-events.cjs')});
  await build({entryPoints:['tests/agent/restart.electron.ts'],platform:'node',target:'node24',external:['electron'],bundle:true,outfile:bundle});
  for (const phase of ['first','restore','verify']) {
    const env={...process.env,SAPIFORTIS_MCP_TEST_CHANNEL:randomUUID(),SAPIFORTIS_RESTART_PORT:String(site.address().port)};
    delete env.ELECTRON_RUN_AS_NODE;
    const app=spawn(resolve('.cache/electron/45.7.0/electron.exe'),[bundle,phase],{stdio:'inherit',env,windowsHide:true});
    const timer=setTimeout(()=>app.kill(),30000);
    try {assert.equal((await once(app,'exit'))[0],0,phase);} finally {clearTimeout(timer);}
  }
} finally {
  site.close();
  assert.equal(dirname(await realpath(dir)),root);
  assert.match(basename(dir),/^sapifortis-agent-restart-/);
  await rm(dir,{recursive:true,maxRetries:5});
}
