import { createServer } from 'node:http';
import { once } from 'node:events';

export const controlledStories = [
  { id: 'article-load', label: 'Article load', operation: 'article' },
  { id: 'long-scroll', label: 'Long-page scroll', operation: 'scroll' },
  { id: 'live-filter', label: 'Live list filtering', operation: 'filter' },
  { id: 'form-typing', label: 'Form input', operation: 'form' },
  { id: 'canvas-draw', label: 'Canvas rendering', operation: 'canvas' },
  { id: 'wasm-compute', label: 'WebAssembly arithmetic', operation: 'wasm' },
  { id: 'fetch-sequence', label: 'Local request sequence', operation: 'fetch' },
];

const fixtureDocument = (slot) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Bench fixture ${slot}</title>
<style>body{font:16px system-ui;max-width:970px;margin:24px auto;color:#1e2940;background:#f2f5fa}
article{padding:12px 18px;margin:8px;background:white;border:1px solid #d2d9e1;border-radius:7px}
input{display:block;margin:20px 0}canvas{display:block;width:540px;height:120px}</style>
<h1>Controlled browser scenario ${slot}</h1><label>Search fixture <input id="sample-input" autocomplete="off"></label>
<canvas id="plot" width="540" height="120"></canvas><main>${Array.from({ length: 96 }, (_, index) =>
    `<article data-filter="${index % 12}"><h2>Sample item ${index + 1}</h2><p>This document is served locally with fixed structure and no remote dependencies. Marker ${slot}-${index + 1}.</p></article>`).join('')}</main>
<script>
const articles = Array.from(document.querySelectorAll('[data-filter]'));
const retained = new Uint8Array(1024 * 1024);
for(let n=0;n<retained.length;n+=4096) retained[n]=n%251;
document.body.dataset.marker='fixture-${slot}';
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
window.runBenchmark = async (operation) => {
  const start = performance.now();
  let result;
  if (operation === 'article') result = articles.length;
  if (operation === 'scroll') {
    for (let n=0;n<8;n++) { window.scrollTo(0,scrollY+300); await frame(); }
    result=scrollY;
  }
  if (operation === 'filter') {
    for (let n=0;n<18;n++) for (const item of articles) item.hidden = item.dataset.filter !== String(n%12);
    await frame();
    result = articles.filter(item=>!item.hidden).length;
  }
  if (operation === 'form') {
    const input = document.querySelector('input');
    input.focus();
    for(const ch of 'controlled typed text') { input.value += ch; input.dispatchEvent(new Event('input',{bubbles:true})); }
    result = input.value;
  }
  if (operation === 'canvas') {
    const ctx = document.querySelector('canvas').getContext('2d');
    for(let n=0;n<1800;n++){ctx.fillStyle='hsl('+n%360+' 67% 46%)';ctx.fillRect(n*19%540,n*11%120,10,7);}
    result=ctx.getImageData(0,0,1,1).data[3];
  }
  if (operation === 'wasm') {
    const add = await WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0,1,7,1,96,2,127,127,1,127,3,2,1,0,7,7,1,3,97,100,100,0,0,10,9,1,7,0,32,0,32,1,106,11]));
    result=0;
    for(let n=0;n<100000;n++) result=add.instance.exports.add(result,n%100);
  }
  if (operation === 'fetch') {
    const responses = await Promise.all(Array.from({length:8},(_,n)=>fetch('/asset/'+n).then(response=>response.arrayBuffer())));
    result=responses.reduce((sum,bytes)=>sum+bytes.byteLength,0);
  }
  return {durationMs:performance.now()-start,result,retained:retained.byteLength,visible:document.visibilityState};
};
const selected = new URL(location).searchParams.get('auto');
if (selected) {
  window.runBenchmark(selected).then(result => {
    window.fixtureResult = result;
    document.body.dataset.fixtureStatus = 'complete';
  }, error => {
    window.fixtureResult = {error:String(error)};
    document.body.dataset.fixtureStatus = 'error';
  });
}
</script></html>`;

export async function startFixtures(count = 1) {
  const servers = [];
  const urls = [];
  const data = Buffer.alloc(128 * 1024, 0x53);
  for (let index = 0; index < count; index++) {
    const slot = index + 1;
    const html = fixtureDocument(slot);
    const server = createServer((request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      if (/^\/asset\/[0-7]$/u.test(request.url)) {
        response.setHeader('Content-Type', 'application/octet-stream');
        return response.end(data);
      }
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(html);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
    urls.push(`http://127.0.0.1:${server.address().port}/fixture/${slot}`);
  }
  return { urls, close: () => { for (const server of servers) server.close(); } };
}
