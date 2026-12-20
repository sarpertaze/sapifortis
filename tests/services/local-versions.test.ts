import assert from 'node:assert/strict';
import { test } from 'node:test';
import { archiveLabel,archiveCopy } from '../../src/renderer/archive-copy.js';
import { profileActions,archiveParts } from '../../src/shared/profile-archive.js';
import { isBridgeAction } from '../../src/shared/bridge.js';

test('Five profile file actions, ten languages and no legacy commands',()=>{
  const locales=['en-US','tr','sv','de','fr','es','pt-BR','ru','ar','zh-CN'];
  assert.deepEqual(profileActions,['create','update','delete','upload','download']);
  for(const key of [...profileActions,...Object.keys(archiveCopy)]){
    assert.equal(archiveCopy[key].length,10);
    locales.forEach((locale,i)=>{
      assert.ok(archiveCopy[key][i].trim());
      assert.equal(archiveLabel(locale,key),archiveCopy[key][i]);
    });
  }
  assert.ok(!archiveParts.some(p=>String(p)==='zoom'));
  assert.ok(isBridgeAction('profile.file'));
  for(const name of ['status','connect','confirm','now','archive','saveLocal','recover','localSettings'])
    assert.equal(isBridgeAction('sync.'+name),false);
});
