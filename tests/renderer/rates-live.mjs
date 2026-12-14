import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

// Opt in with SAPIFORTIS_LIVE_MARKET=1. Uses the smoke runner's temporary profile.
export async function checkRates({evaluate, click, selectSettings, until, send, invoke}) {
  const textInput=async (selector,value)=>evaluate(`(()=>{
    const input=document.querySelector(`+JSON.stringify(selector)+`);
    Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(input,`+JSON.stringify(value)+`);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  })()`);
  const rowOrder = () => evaluate('Array.from(document.querySelectorAll(".rate-watch .watch-row"),el=>el.dataset.code).join(",")');
  const orderIs = expected => until(expected,async()=>await rowOrder()===expected);
  const prices = n=>until('prices '+n,()=>evaluate('document.querySelectorAll(".rate-row strong").length==='+n));
  const selectBase = value => selectSettings('.rate-watch select',value);
  const addRate = async code=>{
    await click('.rate-watch .watch-add');
    await click('.rate-watch .index-results button[data-code="'+code+'"]');
    await until(code,async()=>(await rowOrder()).split(',').includes(code));
  };
  await selectBase('TRY');
  await orderIs('USD,EUR,GBP,SEK,XAU:oz,XAU:g');
  await prices(6);
  await click('.rate-watch .watch-row[data-code="GBP"] .watch-remove');
  await orderIs('USD,EUR,SEK,XAU:oz,XAU:g');
  await addRate('JPY');
  await addRate('XAG:g');
  await addRate('XPT:oz');
  await addRate('XPD:g');
  await prices(9);
  const position = async code=>evaluate('(()=>{const r=document.querySelector(".rate-watch [data-code=\\"'+code+'\\"] .watch-grip").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
  await evaluate('const b=document.querySelector(".rate-watch .watch-rows");b.scrollIntoView({block:"center"});b.scrollTop=b.scrollHeight;true');
  await wait(350);
  const start = await position('XPD:g'), end = await position('JPY');
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...start});
  await until('moving metal',()=>evaluate('!!document.querySelector(".rate-watch .watch-moving")'));
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...end});
  const expected = 'USD,EUR,SEK,XAU:oz,XAU:g,XPD:g,JPY,XAG:g,XPT:oz';
  await orderIs(expected);
  await click('#rates .disclosure-toggle');
  await until('rates closed',()=>evaluate('!!document.querySelector("#rates [aria-expanded=false]")'));
  await click('#rates .disclosure-toggle');
  await until('rates open',()=>evaluate('!!document.querySelector("#rates [aria-expanded=true]")'));
  await wait(400);
  await send('Page.reload');
  await wait(700);
  await orderIs(expected);
  await prices(9);
  await selectBase('EUR');
  await orderIs('USD,TRY,SEK,XAU:oz,XAU:g,XPD:g,JPY,XAG:g,XPT:oz');
  await until('gram base',()=>evaluate('document.querySelector(".rate-watch [data-code=\\"XAG:g\\"] strong")?.innerText.includes("EUR")'));
  await invoke('prefs.update',{values:{locale:'tr'}});
  await wait(600);
  await click('.rate-watch .watch-add');
  await textInput('.rate-watch input','gumus');
  await until('silver search',()=>evaluate('document.querySelector(".rate-watch .index-results button")?.dataset.code==="XAG:oz"'));
  assert.ok(await evaluate('[...document.querySelectorAll(".rate-watch .watch-row")].every(el=>el.scrollWidth<=el.clientWidth+1)'));
  await click('.rate-watch .watch-add');
  for(let n=8;n>=0;n--){
    await click('.rate-watch .watch-remove');
    await until('remove row',()=>evaluate('document.querySelectorAll(".rate-watch .watch-row").length==='+n));
  }
  await wait(350);
  await send('Page.reload');
  await wait(700);
  await until('empty list retained',()=>evaluate('!!document.querySelector(".rate-watch .watch-add") && !document.querySelector(".rate-row")'));
  await addRate('XAU:g');
  await prices(1);
  await invoke('prefs.update',{values:{locale:'en-US'}});
  await wait(400);
  console.log('rates: four metals, JPY, remove, pointer, persistence, base change and Turkish search PASS');
}
