export const widgetLimit = 10;
export const baseWidgets = ['calculator', 'translator', 'clock', 'weather', 'market', 'rates', 'calendar', 'notes', 'focus', 'add'] as const;
export type Feed = 'weather' | 'market';
export type Widget = typeof baseWidgets[number] | `${Feed}:${number}`;
export type HomeLayout = {
  columns: number; align: 'center' | 'start'; order: Widget[]; hidden: Widget[]; wide: Widget[];
  collapsed?: Widget[];
  full?: Widget[];
  heights?: Partial<Record<Widget, number>>;
  watchlists?: Partial<Record<Widget, string[]>>;
  feeds?: Partial<Record<Widget, string>>;
};
export const defaultLayout: HomeLayout = {
  columns: 3, align: 'center', order: [...baseWidgets], hidden: [], wide: [],
};

export function feedKind(id: Widget): Feed | undefined {
  if (id.startsWith('weather')) return 'weather';
  if (id.startsWith('market')) return 'market';
}

export function normalizeLayout(columns: number, align: HomeLayout['align'], ids: string[], hidden: string[], wide: string[],
  settings: Record<string, unknown>, collapsed: string[] = [], full: string[] = [],
  sizes: Record<string, unknown> = {}, lists: Record<string, unknown> = {}): HomeLayout {
  const order = [...new Set([...ids, ...baseWidgets])].filter((id): id is Widget =>
    baseWidgets.some(base => base === id) || /^(weather|market):[1-9]$/u.test(id));
  const watchlists: HomeLayout["watchlists"] = {};
  const heights: HomeLayout["heights"] = {};
  const feeds: HomeLayout['feeds'] = {};
  for (const id of order) {
    const height = sizes[id];
    if (typeof height === 'number' && Number.isInteger(height) && height >= 140 && height <= 800) heights[id] = height;
    const value = settings[id];
    if (feedKind(id) === 'market') {
      const list = lists[id];
      const symbols = normalizeWatchlist(Array.isArray(list) ? list : []);
      const selected = normalizeWatchlist([value])[0];
      if (selected && !symbols.includes(selected)) symbols.push(selected);
      if (symbols.length) {
        watchlists[id] = symbols;
        feeds[id] = selected ?? symbols[0]!;
      }
      continue;
    }
    if (id === 'rates') {
      if (typeof value === 'string' && currencies.includes(value)) feeds.rates = value;
      if (Array.isArray(lists.rates)) watchlists.rates = rateItems(feeds.rates ?? '', lists.rates);
      continue;
    }
    if (feedKind(id) && typeof value === 'string' && value.length <= 64) feeds[id] = value.trim();
  }
  const visible = order.filter(id => !hidden.includes(id)).slice(0, widgetLimit);
  return { columns, align, order, heights, watchlists, full: order.filter(id => full.includes(id)), collapsed: order.filter(id => collapsed.includes(id)), wide: order.filter(id => wide.includes(id)), hidden: order.filter(id => !visible.includes(id)), feeds };
}

export function normalizeWatchlist(values: unknown[]): string[] {
  const unique = new Set<string>();
  for (const raw of values) {
    if (typeof raw !== 'string' || raw.length > 64) continue;
    const key = raw.trim();
    const symbol = key.replace(/^idx:/, '');
    if (indexName(symbol)) unique.add(symbol);
    else if (/^idx:\^?[A-Z0-9][A-Z0-9.&_-]{0,39}$/.test(key) || /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(key)) unique.add(key);
  }
  return [...unique];
}

export const indexes = [
  ['XU100.IS', 'BIST 100', 'TR'],
  ['XU030.IS', 'BIST 30', 'TR'],
  ['XU050.IS', 'BIST 50', 'TR'],
  ['XBANK.IS', 'BIST Banka', 'TR'],
  ['XUSIN.IS', 'BIST Sınai', 'TR'],
  ['XUTEK.IS', 'BIST Teknoloji', 'TR'],
  ['XTRZM.IS', 'BIST Turizm', 'TR'],
  ['XULAS.IS', 'BIST Ulaştırma', 'TR'],
  ['^IXIC', 'Nasdaq Composite', 'US'],
  ['^NDX', 'Nasdaq-100', 'US'],
  ['^GSPC', 'S&P 500', 'US'],
  ['^DJI', 'Dow Jones Industrial Average', 'US'],
  ['^RUT', 'Russell 2000', 'US'],
  ['^VIX', 'CBOE Volatility Index', 'US'],
  ['^NYA', 'NYSE Composite', 'US'],
  ['^DJT', 'Dow Jones Transportation Average', 'US'],
  ['^SOX', 'PHLX Semiconductor', 'US'],
  ['^MID', 'S&P 400', 'US'],
  ['^OEX', 'S&P 100', 'US'],
  ['^GSPTSE', 'S&P/TSX Composite', 'CA'],
  ['^BVSP', 'Ibovespa', 'BR'],
  ['^MXX', 'S&P/BMV IPC', 'MX'],
  ['^MERV', 'MERVAL', 'AR'],
  ['^STOXX50E', 'Euro Stoxx 50', 'EU'],
  ['^STOXX', 'STOXX Europe 600', 'EU'],
  ['^N100', 'Euronext 100', 'EU'],
  ['^FTSE', 'FTSE 100', 'GB'],
  ['^FTMC', 'FTSE 250', 'GB'],
  ['^FTAS', 'FTSE All-Share', 'GB'],
  ['^GDAXI', 'DAX', 'DE'],
  ['^FCHI', 'CAC 40', 'FR'],
  ['^OMX', 'OMX Stockholm 30', 'SE'],
  ['^OMXC25', 'OMX Copenhagen 25', 'DK'],
  ['^OMXH25', 'OMX Helsinki 25', 'FI'],
  ['^AEX', 'AEX', 'NL'],
  ['^BFX', 'BEL 20', 'BE'],
  ['^SSMI', 'Swiss Market Index', 'CH'],
  ['^IBEX', 'IBEX 35', 'ES'],
  ['^ATX', 'ATX', 'AT'],
  ['FTSEMIB.MI', 'FTSE MIB', 'IT'],
  ['PSI20.LS', 'PSI', 'PT'],
  ['WIG20.WA', 'WIG 20', 'PL'],
  ['^N225', 'Nikkei 225', 'JP'],
  ['^HSI', 'Hang Seng', 'HK'],
  ['^HSCE', 'Hang Seng China Enterprises', 'HK'],
  ['000001.SS', 'Shanghai Composite', 'CN'],
  ['000300.SS', 'CSI 300', 'CN'],
  ['399001.SZ', 'Shenzhen Component', 'CN'],
  ['399006.SZ', 'ChiNext', 'CN'],
  ['^KS11', 'KOSPI', 'KR'],
  ['^BSESN', 'BSE Sensex', 'IN'],
  ['^NSEI', 'Nifty 50', 'IN'],
  ['^CNXIT', 'Nifty IT', 'IN'],
  ['^NSEBANK', 'Nifty Bank', 'IN'],
  ['^TWII', 'TAIEX', 'TW'],
  ['^STI', 'Straits Times', 'SG'],
  ['^JKSE', 'IDX Composite', 'ID'],
  ['^KLSE', 'FTSE Bursa Malaysia KLCI', 'MY'],
  ['^NZ50', 'S&P/NZX 50', 'NZ'],
  ['^AXJO', 'ASX 200', 'AU'],
  ['^AORD', 'All Ordinaries', 'AU'],
  ['^TA125.TA', 'TA-125', 'IL'],
  ['^TASI.SR', 'Tadawul All Share', 'SA'],
  ['^CASE30', 'EGX 30', 'EG'],
  ['^JN0U.JO', 'Top 40 USD Net TRI', 'ZA'],
] as const;

export function matchingIndexes(input: string, locale: string) {
  const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/ı/g,'i').replace(/[^a-z0-9]/g,'');
  const query = normalize(input);
  if (!query) return indexes;
  const countries = new Intl.DisplayNames([locale], { type: 'region' });
  return indexes.filter(([symbol,name,region]) =>
    [symbol, name, region, countries.of(region) ?? '', region === 'US' ? 'ABD USA' : region === 'TR' ? 'Turkey Türkiye' : '']
      .some(field => normalize(field).includes(query)));
}
export const indexName = (value: string) => indexes.find(([symbol]) => symbol === value)?.[1];
export type WidgetOption = { value: string; label: string };
export type Period = '1d' | '5d' | '1mo';
export const currencies = 'TRY USD EUR GBP SEK CHF JPY CAD AUD NZD NOK DKK CNY HKD SGD INR KRW AED SAR QAR KWD BHD OMR ILS ZAR BRL MXN PLN CZK HUF RON RUB UAH EGP THB IDR MYR PHP TWD PKR AZN GEL KZT ISK MAD VND CLP COP ARS RSD'.split(' ');
export const metals = { XAU: 'Gold', XAG: 'Silver', XPT: 'Platinum', XPD: 'Palladium' };
export const metalItems = Object.keys(metals).flatMap(code => [code + ':g',code + ':oz']);
export function rateItems(base: string, saved?: unknown[]): string[] {
  const items = saved ?? ['TRY','USD','EUR','GBP','SEK','XAU:oz','XAU:g'];
  return [...new Set(items.filter((key): key is string => typeof key === 'string' && key !== base &&
    (currencies.includes(key) || metalItems.includes(key))))];
}
export type Reading =
  | { kind: 'rates'; times: Record<string, number>; rates: Record<string, number> }
  | { kind: 'weather'; place: string; temperature: number; code: number; wind: number; time: number; feels: number; humidity: number;
      days: { time: number; code: number; high: number; low: number }[] }
  | { kind: 'market'; label: string; price: number; currency: string; percent: number; time: number; trend: { time: number; price: number }[]; name: string };
