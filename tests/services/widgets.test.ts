import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeLayout, widgetLimit, baseWidgets, indexes, matchingIndexes } from '../../src/shared/widgets';
import { widgetData } from '../../src/main/services/widget-data';

test('older layouts retain ordering and visibility while gaining the new cards', () => {
  const old = ['clock','calculator','translator','add'];
  const layout = normalizeLayout(3,'center',old,['clock'],['translator'],{});
  assert.deepEqual(layout.order.slice(0,4),old);
  assert.deepEqual(layout.hidden,['clock']);
  assert.deepEqual(layout.wide,['translator']);
  assert.equal(layout.order.length,10);
});

test('duplicate and unknown cards are discarded and no more than ten are shown', () => {
  const layout = normalizeLayout(3,'center',['market:1','market:1','unknown',...baseWidgets],[],[],{'market:1':'^IXIC'});
  assert.equal(layout.order.length,11);
  assert.equal(layout.order.length-layout.hidden.length,widgetLimit);
  assert.equal(layout.feeds?.['market:1'],'^IXIC');
});

test('currency card accepts the EUR=X alias and converts gold to grams', async t => {
  const prices: Record<string,number> = {TRY:40, EUR:0.8, GBP:0.75, SEK:10};
  t.mock.method(globalThis,'fetch',async (url:string) => {
    if (url.includes('gold-api.com')) return Response.json({symbol:'XAU',currency:'USD',price:3110.34768,updatedAt:'2026-01-01T00:00:00Z'});
    const code = url.split('/USD')[1].slice(0,3);
    const meta = {symbol:code === 'EUR' ? 'EUR=X' : 'USD'+code+'=X',currency:code,regularMarketPrice:prices[code],regularMarketTime:100};
    return Response.json({chart:{result:[{meta}]}});
  });
  const result = await widgetData('test',{kind:'rates',value:'TRY'});
  assert.ok(!Array.isArray(result) && result.kind === 'rates');
  assert.equal(result.rates.EUR,50);
  assert.equal(result.rates['XAU:oz'],3110.34768);
  assert.ok(Math.abs(result.rates['XAU:g']!-4000)<0.0001);
});

test('sizes, order and folded state are scoped to valid cards', () => {
  const layout = normalizeLayout(3,'center',['notes','clock'],[],['clock'],{},['clock'],['notes','other'],
    {notes:355, clock:899, calculator:-1, market:260, other:210});
  assert.deepEqual(layout.heights,{notes:355,market:260});
  assert.deepEqual(layout.full,['notes']);
  assert.deepEqual(layout.collapsed,['clock']);
  assert.deepEqual(layout.order.slice(0,2),['notes','clock']);
});

test('index search by symbol, country and accent-insensitive label', () => {
  assert.equal(new Set(indexes.map(([id])=>id)).size,65);
  assert.equal(matchingIndexes('XU030','tr')[0]?.[0],'XU030.IS');
  assert.equal(matchingIndexes('ulasTIRMA','tr')[0]?.[0],'XULAS.IS');
  assert.equal(matchingIndexes('Türkiye','tr').length,8);
  assert.ok(matchingIndexes('ABD','tr').some(([id])=>id==='^NDX'));
});

test('custom index symbols are type checked before saving', async t => {
  t.mock.method(globalThis,'fetch',async () => Response.json({chart:{result:[{
    meta:{symbol:'^DJU',instrumentType:'INDEX',chartPreviousClose:50,regularMarketPrice:51,regularMarketTime:1}
  }]}}));
  const quote = await widgetData('test',{kind:'market',value:'idx:^DJU'});
  assert.ok(!Array.isArray(quote) && quote.kind==='market' && quote.label==='^DJU');
  await assert.rejects(async()=>widgetData('test',{kind:'market',value:'idx:../invalid'}));
  await assert.rejects(async()=>widgetData('test',{kind:'market',value:'AAPL'}));
});

test('old single-instrument cards migrate independently and retain the selected symbol', () => {
  const legacy = normalizeLayout(3,'center',['market','market:1'],[],[],{market:'XU100.IS','market:1':'JPM'});
  assert.deepEqual(legacy.watchlists,{market:['XU100.IS'],'market:1':['JPM']});
  const list = normalizeLayout(3,'center',['market','market:1'],[],[],{market:'AAPL'},[],[],{},
    {market:['XU100.IS','AAPL','idx:^DJU','AAPL','idx:XU100.IS',null,'../bad','THYAO.IS'], 'market:1':['JPM'],clock:['NVDA']});
  assert.deepEqual(list.watchlists,{market:['XU100.IS','AAPL','idx:^DJU','THYAO.IS'],'market:1':['JPM']});
  assert.equal(list.feeds?.market,'AAPL');
  assert.equal(list.feeds?.['market:1'],'JPM');
  assert.equal(list.order.length-list.hidden.length,10);
});

test('removing the last symbol clears the watchlist and selection', () => {
  const layout = normalizeLayout(3,'center',[],[],[],{market:''},[],[],{},{market:[]});
  assert.deepEqual(layout.watchlists,{});
  assert.equal(layout.feeds?.market,undefined);
});

test('rate preferences retain order, filter invalid duplicates and preserve an empty list', () => {
  const saved = (rates:unknown[])=>normalizeLayout(3,'center',[],[],[],{rates:'TRY'},[],[],{},{rates});
  assert.deepEqual(saved(['XAG:g','JPY','XAG:g','TRY','XPT:oz','unknown',42]).watchlists?.rates,['XAG:g','JPY','XPT:oz']);
  assert.deepEqual(saved([]).watchlists?.rates,[]);
});
test('metal units share a quote and one missing currency does not empty the card', async t => {
  let requests = 0;
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    if (url.includes('gold-api.com')) {
      requests++;
      return Response.json({symbol:'XAG',currency:'USD',price:31.1034768,updatedAt:'2026-01-01T00:00:00Z'});
    }
    return new Response(null,{status:503});
  });
  const data = await widgetData('rates-test',{kind:'rates',value:'USD',items:['XAG:oz','JPY','XAG:g']});
  assert.ok(!Array.isArray(data) && data.kind==='rates');
  assert.equal(data.rates['XAG:g'],1);
  assert.equal(data.rates['XAG:oz'],31.1034768);
  assert.equal(data.rates.JPY,undefined);
  assert.equal(requests,1);
});
