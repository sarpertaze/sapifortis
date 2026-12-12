import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

// Opt in with SAPIFORTIS_LIVE_MARKET=1. Uses the smoke runner's temporary profile.
export async function checkWatchlist({evaluate, click, selectSettings, until, send, invoke}) {
  const textInput=async (selector,value)=>evaluate(`(()=>{
    const input=document.querySelector(`+JSON.stringify(selector)+`);
    Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(input,`+JSON.stringify(value)+`);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  })()`);
  const ready=(sel)=>until(sel,()=>evaluate('!!document.querySelector('+JSON.stringify(sel)+')'));
  const market='.market-watch ';
  const count=async n=>until('watchlist '+n,()=>evaluate('document.querySelectorAll(".watch-row").length==='+n));
  const chart=async name=>until(name,()=>evaluate('document.querySelector(".feed-quote strong")?.innerText==='+JSON.stringify(name)));
  const add=async symbol=>{
    await click(market+'.watch-add');
    await click(market+'.feed-tabs button','Stock');
    await wait(150);
    await textInput(market+'form input',symbol);
    await click(market+'.feed-widget > button.link-button','Use symbol · '+symbol);
    await chart(symbol);
  };
  await selectSettings('select[aria-label="Choose an index"]','XU100.IS');
  await chart('BIST 100');
  await count(1);
  await add('AAPL');
  await count(2);
  await add('THYAO.IS');
  await count(3);
  await click(market+'.watch-add');
  await selectSettings('select[aria-label="Choose an index"]','^NDX');
  await chart('Nasdaq-100');
  await count(4);
  await add('JPM');
  await count(5);
  await add('AAPL');
  await count(5);
  await ready('.market-watch small[role=status]');
  await until('five prices',()=>evaluate('document.querySelectorAll(".watch-select b").length===5'));
  await click('.watch-row:first-child .watch-select');
  await chart('BIST 100');
  await click('.market-watch .feed-tabs button','5 days');
  await ready('.feed-quote svg');
  const order = () => evaluate('Array.from(document.querySelectorAll(".watch-select strong"), el => el.textContent).join(",")');
  const widgets = () => evaluate('Array.from(document.querySelectorAll(".widgets > .widget > h2"), el => el.id).join(",")');
  const original = await widgets();
  const dragRow = async (from,to,cancel=false) => {
    await evaluate('document.querySelector(".watch-rows").scrollIntoView({block:"center"});document.querySelector(".watch-rows").scrollTop=0');
    await wait(250);
    const point = index => evaluate('(()=>{const r=document.querySelectorAll(".watch-grip")['+index+'].getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
    const start = await point(from), end = await point(to);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...start});
    await ready('.watch-moving');
    if (cancel) {
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await until('drag cancelled',()=>evaluate('!document.querySelector(".watch-moving")'));
    }
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...end});
  };
  await dragRow(0,2,true);
  assert.equal(await order(),'BIST 100,AAPL,THYAO.IS,Nasdaq-100,JPM');
  await dragRow(0,2);
  const reordered = 'AAPL,THYAO.IS,BIST 100,Nasdaq-100,JPM';
  await until('index moved down',async()=>await order()===reordered);
  await chart('BIST 100');
  assert.equal(await widgets(),original);
  assert.equal(await evaluate('document.querySelector(".market-watch .feed-tabs [aria-pressed=true]").textContent'),'5 days');
  await click('#market .disclosure-toggle');
  await ready('#market [aria-expanded=false]');
  await click('#market .disclosure-toggle');
  await ready('#market [aria-expanded=true]');
  await wait(400);
  await send('Page.reload');
  await wait(700);
  await count(5);
  await chart('BIST 100');
  assert.equal(await evaluate('document.querySelectorAll(".widgets > .widget").length'),10);
  await until('five prices',()=>evaluate('document.querySelectorAll(".watch-select b").length===5'));
  assert.equal(await order(),reordered);
  await dragRow(2,0);
  await until('index moved up',async()=>await order()==='BIST 100,AAPL,THYAO.IS,Nasdaq-100,JPM');
  assert.equal(await widgets(),original);
  await chart('BIST 100');
  const keyMove = async (index,key) => {
    await evaluate('document.querySelectorAll(".watch-grip")['+index+'].focus()');
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:key==='ArrowUp'?38:40});
  };
  await keyMove(1,'ArrowDown');
  await until('stock moved by keyboard',async()=>await order()==='BIST 100,THYAO.IS,AAPL,Nasdaq-100,JPM');
  await keyMove(2,'ArrowUp');
  await until('stock restored by keyboard',async()=>await order()==='BIST 100,AAPL,THYAO.IS,Nasdaq-100,JPM');
  await chart('BIST 100');
  console.log('pointer and keyboard reordering, cancellation and persistence PASS');
  console.log('five prices in one card after reload',await evaluate('JSON.stringify([...document.querySelectorAll(".watch-select strong")].map(e=>e.textContent))'));
  await invoke('prefs.update',{values:{locale:'tr'}});
  await wait(700);
  await evaluate('document.querySelector(".market-watch").closest(".widget").scrollIntoView({block:"start"})');
  assert.ok(await evaluate('document.querySelector(".watch-add").innerText.includes("Hisse veya endeks ekle")'));
  assert.ok(await evaluate('[...document.querySelectorAll(".watch-row")].every(el=>el.scrollWidth<=el.clientWidth+1)'));
  await click('.watch-row:first-child .watch-remove');
  await count(4);
  await chart('AAPL');
  await click('.watch-row:last-child .watch-remove');
  await count(3);
  await chart('AAPL');
  await click('.watch-add');
  await click('.market-watch > button:last-child');
  await count(3);
  for(let i=2;i>=0;i--){
    await click('.watch-row:first-child .watch-remove');
    await count(i);
  }
  await ready('.market-watch select');
  await invoke('prefs.update',{values:{locale:'en-US'}});
  await until('English market restored',()=>evaluate('!!document.querySelector("select[aria-label^=Choose]")'));
}
