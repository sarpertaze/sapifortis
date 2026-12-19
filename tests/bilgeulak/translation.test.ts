import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localize } from '../../src/main/bilgeulak/language';

test('Opaque tuples and independent values keep order, whitespace, multiplicity and collision safety', async () => {
  const source = 'Visa "Test title"   148234 2026-12-12 example.org 3 och ERROR_123 före ٧٠٪';
  let legs = 0;
  const result = await localize(source,'sv','tr',async ({text}) => {
    legs++;
    assert.doesNotMatch(text,/Test title|148234|example\.org|2026-12-12|ERROR_123|٧٠٪/u);
    assert.equal(text.match(/\d+/gu)?.length,3);
    return {text};
  });
  assert.equal(legs,2);
  assert.equal(result,source);
  for (const broken of ['swap','duplicate','missing','bidi','injected']) {
    let calls=0;
    await assert.rejects(localize(source,'sv','tr',async ({text}) => {
      calls++;
      const [first,second]=text.match(/\d+/gu)!;
      return {text:broken==='swap'?text.replace(first,'@').replace(second,first).replace('@',second)
        :broken==='duplicate'?text.replace(first,second)
        :broken==='missing'?text.replace(first,'')
        :broken==='bidi'?text+'\u202e'
        :text+' 999'};
    }), /translation_failed/);
    assert.equal(calls,1);
  }
});

test('Meaning checks reject lost exceptions, negation and ambiguous support concepts',async()=>{
  const fixtures=[
    ['sv','Stäng inte fönstret.','Close the window.'],
    ['sv','Visa alla utom den första.','Show all.'],
    ['tr','Liste dışındaki sekmeleri kapat.','Close listed tabs.'],
    ['tr','Temayı nasıl düzenlerim?','How do I edit the contact?'],
    ['ru','Где мои закладки?','Where are my billings?'],
  ] as const;
  for (const [language,text,output] of fixtures) {
    await assert.rejects(localize(text,language,'en',async()=>({text:output})),/translation_failed/);
  }
});

