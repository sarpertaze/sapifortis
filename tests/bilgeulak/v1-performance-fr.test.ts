import test from 'node:test';
import assert from 'node:assert/strict';
import {translatedCommand} from '../../src/main/bilgeulak/query-preservation';

test('French active-tab exception is preserved only after source and translation agree',async()=>{
  const run=(source:string,translation:string)=>translatedCommand(source,'fr',async()=>translation,new AbortController().signal);
  const close='Ferme les autres onglets';
  assert.equal(await run(close,'Close the other tabs'),'Close all other tabs');
  await assert.rejects(run('Ferme tous les onglets sauf YouTube','Close the other tabs'));
  await assert.rejects(run(close,'Close all tabs except YouTube'));
  await assert.rejects(run(close,'Close all tabs'));
  await assert.rejects(run(close,'Close the other tabs in all open windows.'));
  await assert.rejects(run('Ne va surtout pas fermer les autres onglets.','Close the other tabs'));
});
