import { currencies, metals, rateItems, indexName, type Reading, type WidgetOption, type Period } from '../../shared/widgets';

async function json(url: string) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8500) });
  if (!response.ok || !response.body) throw new Error('Widget service unavailable');
  const reader = response.body.getReader();
  let length = 0;
  const parts: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 512 * 1024) throw new Error('Widget response too large');
      parts.push(value);
    }
  } finally { await reader.cancel(); }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

async function options(kind: string, query: string, language: string, index: boolean): Promise<WidgetOption[]> {
  if (query.length < 2 || !/^[\p{L}\p{M}\p{N} .^&,'\u2019-]+$/u.test(query)) return [];
  if (kind === 'weather') {
    const params = new URLSearchParams({ name: query, count: '6', language });
    const { results } = await json('https://geocoding-api.open-meteo.com/v1/search?' + params);
    return (results ?? []).slice(0, 6).map((item: { id: number; name: string; admin1?: string; country_code: string }) => ({
      value: String(item.id), label: [...new Set([item.name, item.admin1, item.country_code].filter(Boolean))].join(', '),
    }));
  }
  const params = new URLSearchParams({ q: query, quotesCount: '30', newsCount: '0' });
  const { quotes } = await json('https://query1.finance.yahoo.com/v1/finance/search?' + params);
  return (quotes ?? []).filter((item: { quoteType: string }) => item.quoteType === (index ? 'INDEX' : 'EQUITY')).slice(0, 12)
    .map((item: { symbol: string; shortname: string; exchDisp: string }) => ({
      value: index && !indexName(item.symbol) ? 'idx:' + item.symbol : item.symbol, label: [item.symbol, item.shortname, item.exchDisp].filter(Boolean).join(' \u00b7 '),
    }));
}

async function weather(id: string, language: string): Promise<Reading> {
  if (!/^\d{1,10}$/u.test(id)) throw new Error('Invalid city');
  const place = await json('https://geocoding-api.open-meteo.com/v1/get?' + new URLSearchParams({ id, language }));
  if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error('Unknown city');
  const params = new URLSearchParams({ latitude: String(place.latitude), longitude: String(place.longitude),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min', forecast_days: '5', timezone: 'auto', timeformat: 'unixtime' });
  const { current: data, daily, utc_offset_seconds } = await json('https://api.open-meteo.com/v1/forecast?' + params);
  if (!data || ![data.temperature_2m, data.wind_speed_10m, data.weather_code, data.apparent_temperature,
      data.relative_humidity_2m, data.time, utc_offset_seconds].every(Number.isFinite) || daily?.time?.length !== 5)
    throw new Error('Weather unavailable');
  const days = daily.time.map((time: number, i: number) => {
    const code = daily.weather_code[i], high = daily.temperature_2m_max[i], low = daily.temperature_2m_min[i];
    if (![time, code, high, low].every(Number.isFinite)) throw new Error('Forecast unavailable');
    return { time: (time + utc_offset_seconds) * 1000, high, low, code };
  });
  return { kind: 'weather', place: [place.name, place.country_code].join(', '), temperature: data.temperature_2m,
    code: data.weather_code, wind: data.wind_speed_10m, time: data.time * 1000, feels: data.apparent_temperature,
    humidity: data.relative_humidity_2m, days };
}

async function market(key: string, range: Period): Promise<Reading> {
  const custom = key.startsWith('idx:');
  const symbol = custom ? key.slice(4) : key;
  const name = indexName(symbol);
  if (custom && !/^\^?[A-Z0-9][A-Z0-9.&_-]{0,39}$/u.test(symbol)) throw new Error('Invalid index');
  if (!custom && !name && !/^[A-Z0-9][A-Z0-9.-]{0,19}$/u.test(symbol)) throw new Error('Invalid ticker');
  const interval = { '1d': '5m', '5d': '30m', '1mo': '1d' }[range];
  const result = (await json('https://query1.finance.yahoo.com/v8/finance/chart/' +
    encodeURIComponent(symbol) + '?range=' + range + '&interval=' + interval)).chart?.result?.[0];
  const meta = result?.meta;
  const previous = meta?.chartPreviousClose ?? meta?.previousClose;
  if (!meta || meta.symbol !== symbol || meta.instrumentType !== (custom || name ? 'INDEX' : 'EQUITY') ||
      ![previous, meta.regularMarketPrice, meta.regularMarketTime].every(Number.isFinite) || previous <= 0)
    throw new Error('Quote unavailable');
  const trend: { time: number; price: number }[] = [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  for (let i = 0; i < Math.min(500, closes.length); i++) {
    if (Number.isFinite(closes[i]) && Number.isFinite(result.timestamp?.[i]))
      trend.push({ price: closes[i], time: result.timestamp[i] * 1000 });
  }
  return { kind: 'market', label: name || symbol, name: name ? '' : meta.shortName || '', price: meta.regularMarketPrice,
    currency: custom || name ? '' : meta.currency, percent: (meta.regularMarketPrice / previous - 1) * 100,
    time: meta.regularMarketTime * 1000, trend };
}

type UnitPrice = { price: number; time: number };
const units = new Map<string, { until: number; reading: Promise<UnitPrice> }>();

async function fetchUnit(code: string): Promise<UnitPrice> {
  if (Object.hasOwn(metals, code)) {
    const data = await json('https://api.gold-api.com/price/' + code);
    if (data?.symbol !== code || data.currency !== 'USD' || !Number.isFinite(data.price) || data.price <= 0 ||
        !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('Metal unavailable');
    return {price: data.price, time: Date.parse(data.updatedAt)};
  }
  if (!currencies.includes(code)) throw new Error('Invalid currency');
  const symbol = 'USD' + code + '=X';
  const { chart } = await json('https://query1.finance.yahoo.com/v8/finance/chart/' +
    encodeURIComponent(symbol) + '?range=1d&interval=5m');
  const meta = chart?.result?.[0]?.meta;
  if ((meta?.symbol !== symbol && meta?.symbol !== code + '=X') || meta.currency !== code ||
      !Number.isFinite(meta.regularMarketTime) || !Number.isFinite(meta.regularMarketPrice) ||
      meta.regularMarketPrice <= 0) throw new Error('Rate unavailable');
  return {price: meta.regularMarketPrice,time: meta.regularMarketTime * 1000};
}

function unit(profile: string, code: string) {
  const key = JSON.stringify([profile,code]);
  const prior = units.get(key);
  if (prior && prior.until > Date.now()) return prior.reading;
  const reading = fetchUnit(code);
  units.set(key,{reading,until:Date.now()+300_000});
  if (units.size > 160) units.delete(units.keys().next().value!);
  void reading.catch(() => { if (units.get(key)?.reading === reading) units.delete(key); });
  return reading;
}

async function rates(profile: string, base: string, items: string[]): Promise<Reading> {
  if (!currencies.includes(base)) throw new Error('Invalid currency');
  const rates: Record<string, number> = {}, times: Record<string,number> = {};
  const prices = new Map<string,UnitPrice>([['USD',{price:1,time:Infinity}]]);
  const codes = new Set(items.map(item => item.split(':')[0]!));
  if (items.some(item => !item.endsWith(':oz'))) codes.add(base);
  codes.delete('USD');
  const pending = [...codes];
  async function worker() {
    while (pending.length) {
      const code = pending.shift()!;
      try { prices.set(code,await unit(profile,code)); }
      catch { /* Leave only the affected rows unavailable. */ }
    }
  }
  await Promise.all(Array.from({length:Math.min(4,pending.length)},worker));
  for (const item of items) {
    const [code, measure] = item.split(':');
    const quote = prices.get(code!);
    const conversion = prices.get(measure === 'oz' ? 'USD' : base);
    if (!quote || !conversion) continue;
    rates[item] = measure === 'oz' ? quote.price : measure === 'g' ?
      quote.price * conversion.price / 31.1034768 : conversion.price / quote.price;
    times[item] = Math.min(quote.time,conversion.time);
  }
  return {kind:'rates',rates,times};
}

const cache = new Map<string, { until: number; reading: Promise<Reading> }>();
export function widgetData(profile: string, input: Record<string, unknown>) {
  const { kind, value } = input;
  if ((kind !== 'weather' && kind !== 'market' && kind !== 'rates') || typeof value !== 'string' || !value || value.length > 64)
    throw new Error('Invalid widget');
  const locale = typeof input.locale === 'string' && /^[a-z]{2}$/u.test(input.locale) ? input.locale : 'en';
  if (kind === 'rates') return rates(profile,value,rateItems(value,Array.isArray(input.items) ? input.items : undefined));
  if (input.search === true) return options(kind, value, locale, input.index === true);
  const period = input.period === '1mo' || input.period === '5d' ? input.period : '1d';
  const key = JSON.stringify([profile, kind, value, locale, period]);
  const prior = cache.get(key);
  if (prior && prior.until > Date.now()) return prior.reading;
  const reading = kind === 'weather' ? weather(value, locale) : market(value, period);
  cache.set(key, { reading, until: Date.now() + (kind === 'weather' ? 900_000 : 300_000) });
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  void reading.catch(() => cache.delete(key));
  return reading;
}
