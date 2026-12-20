import assert from 'node:assert/strict';
import { test } from 'node:test';
import { optionalSyncCopy, syncLabels, versionCopy, versionLocales } from '../../src/renderer/local-version-copy.js';

test('Local profile, zoom and manual sync labels cover all ten languages', () => {
  assert.equal(new Set(['en-US',...versionLocales]).size,10);
  const tokens=(s:string)=>(s.match(/\{\w+\}/g)??[]).sort();
  for (const [copy,locales] of [[versionCopy,versionLocales],[optionalSyncCopy,versionLocales.slice(2)]] as const) {
    for (const [key,labels] of Object.entries(copy)) {
      assert.equal(labels.length,locales.length,key);
      locales.forEach((locale,i)=>{
        assert.ok(labels[i].trim(),key);
        assert.deepEqual(tokens(labels[i]),tokens(key),locale+' '+key);
        assert.equal(syncLabels(locale,()=> '')(key),labels[i]);
      });
    }
  }
  for (const locale of ['en-US',...versionLocales]) {
    const t=syncLabels(locale,key=>key);
    assert.ok(t('Site zoom').trim());
    assert.ok(t('Local profile file').trim());
  }
});
