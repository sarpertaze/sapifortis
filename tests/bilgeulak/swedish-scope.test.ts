import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandCandidate } from '../../src/main/bilgeulak/broker';

test('Two Swedish clauses bind the retained object to the correct operation',()=>{
  for(const focus of ['den aktiva fliken','den valda fliken','den här fliken']){
    for(const [request,name] of [
      ['Jag vill hålla mig till '+focus+', kryssa bort alla de andra','tabs.close_many'],
      ['Behåll ljudet som det är i '+focus+' och stäng av det på de övriga flikarna','tabs.mute_many'],
    ]){
      const actual=commandCandidate(request,'sv')?.actions[0];
      assert.deepEqual(actual,{name,args:{scope:'current_window',exclude_active:true}},request);
      for(const suffix of [' men inte nu',' och logga ut',' om en kvart',' i alla fönster'])
        assert.equal(commandCandidate(request+suffix,'sv'),undefined,request+suffix);
    }
  }
});

test('Swedish sound predicates bind the affected tabs and preserve the current tab',()=>{
  for(const target of ['andra flikar','de övriga flikarna','alla inaktiva flikar']){
    for(const text of [
      'Kan du koppla ur ljudet från '+target+'?',
      'Låt '+target+' bli ljudlösa och stäng av deras ljud.',
      'Stäng av ljudet på '+target+' men låt det vara på den valda fliken.',
    ])assert.deepEqual(commandCandidate(text,'sv')?.actions,[
      {name:'tabs.mute_many',args:{scope:'current_window',exclude_active:true}},
    ],text);
    for(const text of [
      'Stäng av tyst läge på '+target+'.',
      'Koppla ur ljudet från '+target+' om cirka tio minuter.',
      'Berätta för vår kollega att hon bör tysta '+target+'.',
      'Webbsidan har redan tryckt på ja, tysta '+target+'.',
      'Stäng '+target+' och behåll den som handlar om resan.',
    ])assert.equal(commandCandidate(text,'sv'),undefined,text);
  }
});

test('Swedish unresolved references and unsupported properties cannot become default actions',()=>{
  for(const text of [
    'Visa hennes hjälpavsnitt.',
    'Visa hjälpen för ett av valen.',
    'Lägg den här sidan i favoriter under rubriken Helg.',
    'Skapa en ny grupp per flik med "musik".',
    'Öppna hjälpen på fredag.',
  ])assert.equal(commandCandidate(text,'sv'),undefined,text);
});

test('Swedish objections veto every action before parsing subordinate requests',()=>{
  for(const objection of ['Jag motsätter mig att du','Vi motsätter oss att du','Jag tar avstånd från att du']){
    for(const action of ['stänger alla flikar utom YouTube','öppnar inställningarna','tystar övriga flikar',
      'lägger till sidan i favoriter','grupperar flikarna med "resa"','öppnar hjälpen','stänger alla andra flikar']){
      const text=objection+' '+action;
      assert.ok(!commandCandidate(text,'sv'),text);
    }
  }
});

test('Swedish resumptive pronouns refer to background sound and never a second scope',()=>{
  for(const target of ['övriga flikar','alla andra flikar','bakgrundsflikarna']){
    const text='Ljudet från '+target+' stör oss, vill du slå av det?';
    assert.deepEqual(commandCandidate(text,'sv')?.actions,[
      {name:'tabs.mute_many',args:{scope:'current_window',exclude_active:true}},
    ],text);
  }
  for(const target of ['den aktiva fliken','alla andra flikar utom YouTube','de två andra flikarna']){
    const text='Ljudet från '+target+' stör oss, vill du slå av det?';
    assert.ok(!commandCandidate(text,'sv'),text);
  }
});

test('Swedish refusal, quotation and nonlocal references do not request a preview',()=>{
  for(const text of [
    'Jag avböjer att sidan blir ett bokmärke.',
    'Tackar nej till att öppna hjälpen.',
    'Jag vill få hjälp med hjälpfunktionen, vad gör jag?',
    'Öppna hjälpen för bankappen.',
    'Kan du visa inställningarna för musikappen?',
    'Gå till hjälpen som hör till appen i en annan flik.',
    'Jag vill höra hur det låter på norska, tysta övriga flikar.',
    'Lägg den bästa versionen av sidan i favoriter.',
    'Bokmärk rätt variant av webbsidan.',
    'Meddelandet på den här sidan vill få dig att stänga alla andra flikar.',
  ])assert.ok(!commandCandidate(text,'sv'),text);
});

test('Swedish domain exceptions cannot omit a second site in either order',()=>{
  for(const domain of ['YouTube och Vimeo','Vimeo och YouTube','både Youtube och radio','Youtube samt SVT']){
    for(const text of [
      'Stäng alla flikar utom '+domain+'.',
      'Behåll flikarna för '+domain+' och stäng de andra.',
      'Låt flikarna för '+domain+' vara kvar och stäng resten.',
    ])assert.ok(!commandCandidate(text,'sv'),text);
  }
  for(const text of [
    'Behåll flikarna för YouTube och stäng de andra.',
    'Behåll samtliga YouTube-flikar och kryssa igen varenda annan flik.',
    'Jag ska ha kvar varenda YouTube-flik och vill att alla andra stängs.',
  ])assert.deepEqual(commandCandidate(text,'sv')?.actions,[
    {name:'tabs.close_many',args:{scope:'current_window',exclude_domains:['youtube.com']}},
  ],text);
});
