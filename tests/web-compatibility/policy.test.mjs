import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fixture } from './fixture.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { get } from 'node:https';

const read = path => readFileSync(path, 'utf8');
const {chrome, electron} = JSON.parse(read('engine-lock.json'));
const {version} = JSON.parse(read('package.json'));
const native = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) SapifortisBrowser/${version} Chrome/${chrome} Electron/${electron} Safari/537.36`;
const standard = native.replace(' Electron/'+electron,'');
const require = createRequire(import.meta.url);
async function load(file, append='') {
  const {outputFiles} = await build({
    stdin:{contents:read('src/main/platform/'+file)+append,loader:'ts',resolveDir:'src/main/platform'},
    platform:'node',format:'cjs',bundle:true,write:false,external:['electron'],
  });
  const mod = {exports:{}};
  new Function('module','require','__dirname',outputFiles[0].text)(mod,id=>id==='electron'?{nativeTheme:{on(){}},app:{on(){}},ipcMain:{on(){},handle(){}}}:require(id),import.meta.dirname);
  return mod.exports;
}
const {createUserAgentPolicy: create, simplifyUserAgent: simplify} = await load('user-agent-policy.ts');
const policy = create(native);
function check(url,expected,resourceType='mainFrame',p=policy,initial=native,initiatorOrigin) {
  const requestHeaders = {'uSeR-aGENT':initial, Authorization:'fixture','Accept-Language':'sv','Sec-CH-UA':'sample'};
  const before = {...requestHeaders};
  const req = {url,requestHeaders,resourceType,initiatorOrigin};
  assert.equal(p.apply(req),initial!==expected,url);
  assert.deepEqual(requestHeaders,{...before,'uSeR-aGENT':expected});
  assert.equal(p.apply(req),false);
}

test('policy | preserve OS, Chromium, product, ordering and comments',()=>{
  assert.equal(simplify(native),standard);
  assert.equal(simplify(standard),standard);
  assert.equal(simplify(native.replace(' Electron/'+electron+' ','   Electron/120.234.567-beta.2\t ')),standard);
  const extra = ' TestElectron/2.3.4   (Electron/99.99.99) Add/5';
  assert.equal(simplify(native+extra),standard+extra);
  for(const value of ['', 'Electron/1.2.3',native+' Electron/2.0.1',native.replace('SapifortisBrowser','Other'),
    native.replace('Chrome/','X/'),native.replace(electron,'bad'),native+'\r\n',native+' (broken']) {
    assert.equal(simplify(value),value);
  }
});

test('policy | ChatGPT exact HTTPS document exception, redirects, concurrent A/B/C',async()=>{
  const url='https://chatgpt.com/';
  check(url,native);
  check('https://CHATGPT.com.:8080/',native,'subFrame');
  check(url,standard,'xhr');
  check(url,standard,'mainFrame',create(native,'standard'));
  check('https://example.org/',native,'mainFrame',create(native,'native'),standard);
  check(url,native,'mainFrame',policy,standard);
  for(const host of ['x.chatgpt.com','notchatgpt.com','chatgpt.com.example','127.0.0.1','[::1]','localhost']) check('https://'+host,standard);
  check('http://chatgpt.com',standard);
  for(const type of ['image','font','script','media','stylesheet','other']) check(url,standard,type,policy,native,'https://example.org');
  check(url,native,'unknown');
  check(url,native,'webSocket');
  await Promise.all(Array.from({length:32},async(_,i)=>{
    const details={webContentsId:i+1,url:i%2?url:'https://example.org',resourceType:'mainFrame',requestHeaders:{'User-Agent':native}};
    policy.apply(details);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(details.requestHeaders['User-Agent'],i%2?native:standard);
    details.url=i%2?'https://example.org':url;
    policy.apply(details);
    assert.equal(details.requestHeaders['User-Agent'],i%2?standard:native);
  }));
});

test('policy | IDN, immutable explicit subdomains and native precedence',()=>{
  const rule={hostname:'BÜCHER.test',includeSubdomains:true,schemes:['https:'],mode:'native'};
  const custom=create(native,'site-specific',[{...rule,mode:'standard'},rule]);
  rule.schemes.length=0;
  check('https://a.xn--bcher-kva.test',native,'xhr',custom);
  check('https://abücher.test',standard,'xhr',custom);
  check('http://bücher.test',standard,'xhr',custom);
  assert.throws(()=>create(native,'site-specific',[{...rule,hostname:'bad.test/path'}]));
});

test('policy | privileged, malformed, custom, missing and duplicate headers',()=>{
  const url='https://example.org';
  for(const protectedUrl of ['sapifortis://new','sapifortis-local://local','chrome-extension://id','devtools://devtools',
    'file:///test','data:text/plain,x','blob:https://example.org/id','about:blank','wss://example.org','invalid','https://bad..host']) {
    check(protectedUrl,native);
    check(url,native,'xhr',policy,native,protectedUrl);
  }
  check(url,'custom','xhr',policy,'custom');
  for(const headers of [{},{'User-Agent':native,'user-agent':native}]) {
    assert.equal(policy.apply({url,resourceType:'xhr',requestHeaders:Object.freeze(headers)}),false);
  }
});

test('network | synthetic HTTP wire capture and rich vs fallback response',async()=>{
  const server=await fixture();
  try {
    for(const p of [create(native,'native'),create(native,'standard'),policy]) {
      const headers={'User-Agent':native};
      p.apply({url:server.url+'/api',resourceType:'xhr',requestHeaders:headers});
      const get=async path=>(await fetch(server.url+path,{headers})).json();
      assert.equal((await get('/headers')).ua,headers['User-Agent']);
      assert.equal((await get('/api')).kind,headers['User-Agent']===native?'fallback':'rich');
    }
  } finally { await server.close(); }
});

test('network | HTTPS isolated trust and outgoing identity',async t=>{
  const gitTool='C:/Program Files/Git/usr/bin/openssl.exe';
  // Fresh synthetic TLS material stays in this test process. No trust-store writes.
  const run=spawnSync(existsSync(gitTool)?gitTool:'openssl',[
    'req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout','-','-out','-',
  ],{encoding:'utf8',windowsHide:true});
  if(run.error?.code==='ENOENT') return t.skip('OpenSSL unavailable');
  assert.equal(run.status,0);
  const key=run.stdout.match(/-----BEGIN PRIVATE KEY-----[^-]+-----END PRIVATE KEY-----/)?.[0];
  const cert=run.stdout.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/)?.[0];
  assert.ok(key && cert);
  const server=await fixture({key,cert});
  try {
    const headers={'User-Agent':native};
    policy.apply({url:server.url+'/headers',resourceType:'xhr',requestHeaders:headers});
    const wire=await new Promise((resolve,reject)=>{
      get(server.url+'/headers',{headers,ca:cert,agent:false},res=>{
        let data='';
        res.on('data',part=>data+=part);
        res.on('end',()=>resolve(data));
        res.on('error',reject);
      }).on('error',reject);
    });
    assert.equal(JSON.parse(wire).ua,standard);
  } finally {await server.close();}
});

test('network | production listener registration, cookie pairing, callback count, blocking and isolation',async()=>{
  const {BrowserPlatform}=await load('index.ts','\nexport {BrowserPlatform};');
  function session(isolated,privateMode) {
    const handlers={};
    const partition={getUserAgent:()=>native,webRequest:new Proxy({}, {get:(_,name)=>(...args)=>{
      assert.ok(!handlers[name]);
      handlers[name]=args.at(-1);
    }})};
    const top='https://example.org';
    const owner={session:partition,profileId:'test',privateMode};
    const tab={access:{origin:top},isolated:isolated?'isolated':undefined};
    const seen=[];
    const platform={mediaHandlers(){},scope:()=>({}),sites:new Map([[1,{owner,tab,contents:{getURL:()=>top}}]]),
      windows:new Map([[1,owner]]),policies:new Map(),options:{shouldBlockRequest:()=>true},
      protection:{matches:host=>host==='bad.test',profile:(profile,privacy)=>{
        seen.push([profile,privacy]);
        return {rules:{[top]:{cookies:'block'}}};
      }}};
    BrowserPlatform.prototype.network.call(platform,owner,partition,isolated);
    const call=(name,details)=>{
      const results=[];
      handlers[name](details,result=>results.push(result));
      assert.equal(results.length,1);
      return results[0];
    };
    return {call,tab,seen,handlers};
  }
  const request=()=>({id:123,url:'https://chatgpt.com/',resourceType:'xhr',webContentsId:1,
    requestHeaders:{'user-agent':native,'Sec-Fetch-Site':'cross-site',CoOkIe:'sample',Authorization:'sample'}});
  const response=()=>({id:123,responseHeaders:{'Set-Cookie':['sample'],Other:['ok']}});
  const send='onBeforeSendHeaders', receive='onHeadersReceived';
  const contexts=[session(false,false),session(true,false),session(false,true)];
  for(const [index,{call,tab,seen,handlers}] of contexts.entries()) {
    const result=call(send,request());
    assert.deepEqual(result.requestHeaders,{'user-agent':standard,'Sec-Fetch-Site':'cross-site',Authorization:'sample'});
    assert.deepEqual(seen,[[index===1?'isolated':'test',index!==0]]);
    assert.deepEqual(call(receive,response()).responseHeaders,{Other:['ok']});
    assert.deepEqual(call(receive,response()),{});
    call(send,request());
    handlers.onErrorOccurred({id:123});
    assert.deepEqual(call(receive,response()),{});
    assert.deepEqual(call(send,{...request(),webContentsId:undefined}),{});
    assert.deepEqual(call(send,{...request(),resourceType:'mainFrame'}),{});
    assert.equal(call(send,{...request(),requestHeaders:null}).cancel,true);
    tab.cookiePass={top:tab.access.origin,embedded:'https://chatgpt.com',until:Date.now()+5000};
    assert.equal(call(send,request()).requestHeaders.CoOkIe,'sample');
    tab.extensionId='test';
    assert.deepEqual(call(send,request()),{});
    const before=details=>call('onBeforeRequest',{method:'GET',resourceType:'mainFrame',...details});
    assert.equal(before({url:'https://bad.test'}).cancel,true);
    assert.equal(before({url:'http://example.org/'}).redirectURL,'https://example.org/');
    assert.equal(before({url:'https://example.org/',resourceType:'image'}).cancel,true);
  }
  contexts[0].tab.cookiePass=undefined;
  contexts[0].call(send,request());
  assert.deepEqual(contexts[1].call(receive,response()),{});
  assert.deepEqual(contexts[0].call(receive,response()).responseHeaders,{Other:['ok']});
});
