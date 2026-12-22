// Opt-in network suite. Only native, anonymous reference browsers leave loopback.
import { launchBrowser, browserPaths, until } from '../../benchmarks/browser.mjs';
import { fixture } from './fixture.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const sites = {
  ChatGPT:'chatgpt.com', Gemini:'gemini.google.com', Claude:'claude.ai', Copilot:'copilot.microsoft.com',
  Perplexity:'www.perplexity.ai', NotebookLM:'notebooklm.google.com', WhatsApp:'web.whatsapp.com',
  Telegram:'web.telegram.org', Discord:'discord.com/app', Teams:'teams.microsoft.com', Meet:'meet.google.com',
  Zoom:'app.zoom.us', Gmail:'mail.google.com', Outlook:'outlook.live.com', Drive:'drive.google.com',
  Docs:'docs.google.com/document/', Sheets:'docs.google.com/spreadsheets/', Slides:'docs.google.com/presentation/',
  'Microsoft 365':'www.microsoft365.com', OneDrive:'onedrive.live.com', Canva:'www.canva.com', Figma:'www.figma.com',
  YouTube:'www.youtube.com', Spotify:'open.spotify.com', Netflix:'www.netflix.com', X:'x.com',
  Instagram:'www.instagram.com', GitHub:'github.com/electron/electron', 'Google Maps':'www.google.com/maps',
  Wikipedia:'en.wikipedia.org/wiki/Web_browser',
};

async function isolated(cdp, visit) {
  const {browserContextId} = await cdp.call('Target.createBrowserContext', {disposeOnDetach:true});
  try {
    const {targetId} = await cdp.call('Target.createTarget', {url:'about:blank',browserContextId});
    const {sessionId} = await cdp.call('Target.attachToTarget', {targetId,flatten:true});
    await visit(sessionId);
  } finally {
    await cdp.call('Target.disposeBrowserContext',{browserContextId});
  }
}

async function local(cdp, url) {
  const outcomes = [];
  await isolated(cdp, async id => {
    const evaluate = expression => cdp.evaluate(id, expression);
    const native = await evaluate('navigator.userAgent');
    assert.match(native, /HeadlessChrome/);
    await cdp.call('Network.enable',{},id);
    for (const expected of ['fallback','rich','fallback','rich']) {
      // Local-only synthetic negative control. No overrides on live sites.
      const headers = expected === 'fallback' ? {'User-Agent': native + ' Electron/100.0.0'} : {};
      await cdp.call('Network.setExtraHTTPHeaders',{headers},id);
      await cdp.call('Page.navigate',{url:url+'/redirect'},id);
      await until(() => evaluate('document.querySelector("main")?.dataset.result'), value=>value===expected, 'fixture', 5000);
      const result = await evaluate(`(async () => {
        const controls = [...document.querySelectorAll('input[type=radio]')];
        const selected = [];
        for (const radio of controls) {
          radio.checked = true;
          radio.dispatchEvent(new Event('change'));
          selected.push(document.querySelector('output').value);
        }
        const {ua, language, hints} = await (await fetch('/headers')).json();
        return {kind: document.querySelector('main').dataset.result, selected, width:document.images[0]?.naturalWidth||0,
          httpElectron:ua.includes(' Electron/'), nativeMatch:ua===navigator.userAgent, hints:!!hints, language:!!language};
      })()`);
      assert.equal(result.kind,expected);
      assert.equal(result.httpElectron,expected==='fallback');
      assert.equal(result.nativeMatch,expected==='rich');
      assert.equal(result.width,expected==='rich'?240:0);
      assert.deepEqual(result.selected,expected==='rich'?['Periapsis','Midway','Apoapsis']:[]);
      outcomes.push(result);
    }
  });
  return outcomes;
}

async function probe(cdp, site) {
  const row = {status:[],errors:0};
  const start = performance.now();
  await isolated(cdp, async id => {
    const call = (method,params) => cdp.call(method,params,id,12000);
    await call('Page.enable');
    await call('Network.enable');
    await call('Runtime.enable');
    const {frameTree} = await call('Page.getFrameTree');
    function observe(event) {
      const {sessionId,method,params:p} = JSON.parse(event.data);
      if (sessionId !== id || !p) return;
      if (method==='Runtime.exceptionThrown') row.errors++;
      if (p.frameId!==frameTree.frame.id || p.type!=='Document') return;
      if (method==='Network.requestWillBeSent' && p.redirectResponse) row.status.push(p.redirectResponse.status);
      if (method==='Network.responseReceived') row.status.push(p.response.status);
    }
    cdp.socket.addEventListener('message',observe);
    try {
      const nav = await call('Page.navigate',{url:'https://'+site});
      if (nav.errorText) { row.failure = /^net::ERR_[A-Z0-9_]+$/.test(nav.errorText)?nav.errorText:'navigation'; return; }
      await delay(2500);
      const {result} = await call('Runtime.evaluate',{returnByValue:true,expression:`({
        ready: document.readyState, nodes: document.body?.querySelectorAll('*').length||0,
        controls:document.querySelectorAll('button,input,select,[role=button]').length,
        images:[...document.images].filter(i=>i.naturalWidth>0).length,
        challenge:/captcha|just a moment|verify you are human|access denied|security check/i.test(document.title)
      })`});
      if (!result.value) row.failure='no sample';
      else Object.assign(row,result.value);
    } finally {
      cdp.socket.removeEventListener('message',observe);
    }
  }).catch(()=>row.failure='timeout or navigation error');
  row.elapsedMs = Math.round(performance.now()-start);
  return row;
}

const dir = 'reports/option-c/';
const sample = await fixture();
const runs = [];
try {
  for (const name of ['edge','chrome']) {
    const browser = await launchBrowser(name,browserPaths[name],'about:blank',{headless:true});
    const run = {name,product:browser.version.product, mode:'--headless=new', at:new Date().toISOString(), probes:{}};
    runs.push(run);
    try {
      assert.match(browser.version.userAgent,/HeadlessChrome/);
      run.fixture = await local(browser.connection,sample.url);
      if (process.argv.includes('--public')) {
        const queue = Object.keys(sites);
        await Promise.all(Array.from({length:3},async()=>{
          while (queue.length) {
            const key = queue.shift();
            run.probes[key] = await probe(browser.connection,sites[key]);
          }
        }));
      }
    } finally {
      await until(async () => { await browser.close(); return true; }, Boolean, "profile cleanup", 15000);
      run.cleaned = !existsSync(browser.profile) && browser.child.exitCode!==null;
      assert.ok(run.cleaned);
    }
    console.log(name,run.product,run.fixture.length,Object.keys(run.probes).length);
  }
} finally { await sample.close(); }

if (process.argv.includes('--public')) {
  await mkdir(dir,{recursive:true});
  await writeFile(dir+'WEB_COMPATIBILITY_MATRIX.json',JSON.stringify({sites,runs},null,2)+'\n');
}
