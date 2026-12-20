import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { menuLabel, menuLabels, menuLocales } from '../../src/main/platform/page-menu-copy';
import { localLabel } from '../../src/shared/local-ai-copy';

test('page menu covers core languages and every optional UI pack', () => {
  const { packs } = JSON.parse(readFileSync('assets/languages/optional/inventory.json', 'utf8'));
  assert.deepEqual([...menuLocales].sort(), ['tr', 'sv', ...Object.keys(packs)].sort());
  for (const key of Object.keys(menuLabels) as (keyof typeof menuLabels)[]) {
    assert.equal(menuLabels[key].length, menuLocales.length, key);
    assert.equal(menuLabel('en-US', key), key);
    assert.equal(menuLabel('unknown', key), key);
    for (const locale of menuLocales) {
      const label = menuLabel(locale, key);
      assert.ok(label.trim(), locale + ' ' + key);
      assert.deepEqual(label.match(/\{.*?\}/gu), key.match(/\{.*?\}/gu));
    }
  }
  for (const locale of menuLocales) {
    for (const key of [
      'Local AI',
      'Explain',
      'Summarize',
      'Rewrite',
      'Translate',
      'Ask about selection',
      'Key points',
      'Ask about page',
    ])
      assert.ok(localLabel(locale, key), locale + ' ' + key);
  }
});
