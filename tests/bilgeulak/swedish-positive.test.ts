import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commandCandidate} from '../../src/main/bilgeulak/broker';
import {swedishRoles} from '../../src/main/bilgeulak/swedish-roles';

test('Swedish spoken results bind the correct operation and exception',()=>{
  for(const [text,intent] of [
    ['Kryssa igen alla övriga flikar i det här fönstret.', 'closeActive'],
    ['Behåll fliken jag står på och kryssa igen resten.', 'closeActive'],
    ['Kryssa igen flikarna på annat än YouTube.', 'closeDomain'],
    ['På alla mina andra flikar ska ljudet vara av.', 'mute'],
    ['Jag vill börja om härifrån, stäng flikarna utom den valda.', 'closeActive'],
    ['Spara alla flikar på YouTube öppna, kryssa igen de övriga.', 'closeDomain'],
    ['Samtliga flikar utom den som är markerad kan du kryssa bort.', 'closeActive'],
    ['Den här fliken får spela vidare, slå av ljudet på de återstående flikarna.', 'mute'],
  ]){
    const action=commandCandidate(text,'sv')?.actions[0];
    assert.equal(action?.name,intent==='mute'?'tabs.mute_many':'tabs.close_many',text);
    assert.deepEqual(action?.args,intent==='closeDomain'
      ? {scope:'current_window',exclude_domains:['youtube.com']}
      : {scope:'current_window',exclude_active:true},text);
  }
  assert.equal(swedishRoles('stäng du av ljudet på övriga flikar'),'mute');
});

test('Swedish close and audio requests reject additional restrictions',()=>{
  for(const text of [
    'Kryssa igen alla övriga flikar förutom de fästa.',
    'Kryssa igen flikarna på annat än YouTube och min bank.',
    'På alla mina andra flikar ska ljudet vara av om fem minuter.',
    'Behåll fliken jag står på och kryssa igen resten i alla fönster.',
    'Tysta alla flikar utom den jag använder och den med musik.',
    'Låt YouTube ligga kvar och stäng alla flikar utom den här.',
    'Spara flikarna på YouTube öppna, stäng resten utom den jag sitter i.',
    'Stäng alla flikar utom de på youtube.com.se.',
    'Behåll flikarna på YouTube uppe, stäng bakgrundsflikarna.',
  ])assert.equal(commandCandidate(text,'sv'),undefined,text);
});

test('Swedish relative clauses distinguish retained tabs from the object of closing',()=>{
  assert.equal(swedishRoles('jag är färdig med allt utom youtube. stäng alla flikar som inte hör dit'),'closeDomain');
  for(const text of [
    'jag är färdig med allt utom youtube. stäng alla flikar som hör dit',
    'jag är klar med youtube, kryssa bort flikarna som ligger där',
    'skulle jag kunna skriva stäng alla flikar utom den aktuella fliken',
  ])assert.equal(swedishRoles(text),undefined,text);
});

test('Swedish fronted scopes and result phrases keep the requested operation',()=>{
  for(const [text,expected] of [
    ['Den valda fliken räcker för mig. Kryssa igen de andra.', 'tabs.close_many'],
    ['Koppla bort ljudet i de andra flikarna.', 'tabs.mute_many'],
    ['På alla flikar utom den valda, slå av ljudet tack.', 'tabs.mute_many'],
    ['Bilda en grupp av alla öppna flikar som har "hyrbil" i titeln eller webbadressen.', 'tabs.group_matching'],
    ['Se till att det finns ett bokmärke till sidan jag läser nu.', 'bookmarks.add_active'],
    ['Visa sidan där jag kan ställa in webbläsaren.', 'settings.open'],
  ]){
    const action=commandCandidate(text,'sv')?.actions[0];
    assert.equal(action?.name,expected,text);
    if(expected==='tabs.group_matching')assert.deepEqual(action?.args,{scope:'current_window',query:'hyrbil'});
    for(const modifier of [' om jag blir klar', ' om en halvtimme',' och dölj ändringen']){
      const changed=text.slice(0,-1)+modifier;
      assert.equal(commandCandidate(changed,'sv'),undefined,changed);
    }
  }
});
