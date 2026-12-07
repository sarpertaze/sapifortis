import { mkdir, writeFile } from 'node:fs/promises';
import {
  active, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until,
} from './browser-fixture.mjs';

const profile = await disposableDirectory();
const samples = [
  ['Example Domain', 'https://example.com/'],
  ['GitHub', 'https://github.com/'],
  ['arXiv', 'https://arxiv.org/'],
  ['PubMed', 'https://pubmed.ncbi.nlm.nih.gov/'],
];
let browser;
const observed = [];
try {
  browser = await launchBrowser(profile);
  for (const [site, url] of samples) {
    const result = await invoke(browser.shell, { type: 'tabs:new', url });
    try {
      if (!result.ok) throw Error(result.message);
      const tab = await until(async () => {
        const current = active(await state(browser.shell));
        return current?.url && !current.loading ? current : null;
      }, 'site response', 10_000);
      const title = tab.title.slice(0, 120);
      observed.push({ site, requested: url, committed: tab.url, title, outcome: tab.error ?? 'Loaded a public document' });
    } catch (error) {
      observed.push({ site, requested: url, outcome: error.message });
    }
  }
  console.table(observed);
  await mkdir('test-results', { recursive: true });
  await writeFile('test-results/public-sites.json', JSON.stringify(observed, null, 2) + '\n');
} finally {
  await browser?.app.close().catch(() => undefined);
  await removeDisposable(profile).catch((error) => console.warn('Profile cleanup:', error.code));
}
