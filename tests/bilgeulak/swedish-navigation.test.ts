import test from 'node:test';
import assert from 'node:assert/strict';
import {swedishCommand} from '../../src/main/bilgeulak/swedish-command';
import {parseCommand} from '../../src/main/bilgeulak/command-grammar';

test('Speaker goals preserve the object and time of the immediate Swedish request',()=>{
  for(const [request,intent] of [
    ['jag förstår inte längre. hämta fram sapifortis manual','help'],
    ['medan jag har det i minnet, visa guiden till sapifortis','help'],
    ['hoppa över till webbläsarens inställningar','settings'],
    ['jag vill kolla om jag glömt något i inställningarna. visa dem','settings'],
    ['bokmärk aktuell webbsida så att jag kan läsa klart den på torsdag','bookmark'],
    ['jag vill slippa söka igen. bokmärk den sida som visas nu','bookmark'],
    ['sätt en stjärna på den här artikeln och markera den som ett bokmärke','bookmark'],
  ] as const){
    assert.equal(swedishCommand(request),intent,request);
    assert.equal(parseCommand(request,'sv')?.intent,intent,request);
    assert.equal(swedishCommand(request+', nej vänta'),undefined);
  }
  for(const request of [
    'hoppa över inställningarna',
    'jag förstår inte längre. hämta fram mobilens manual',
    'jag vill kolla om jag glömt något i telefonens inställningar. visa dem',
    'sätt en stjärna på den andra sidan och markera den som ett bokmärke',
    'när jag kommer hem, bokmärk den här sidan',
  ])assert.equal(swedishCommand(request),undefined,request);
  for(const request of [
    'bokmärk aktuell sida på torsdag',
    'öppna hjälpen på torsdag',
    'hämta upp guiden till min bank',
  ])assert.equal(parseCommand(request,'sv'),undefined,request);
});

test('Swedish local navigation binds requests to complete targets',()=>{
  for(const [text,expected] of [
    ['jag får inte upp hjälpmenyn själv. kan du visa den','help'],
    ['jag hittar inte webbläsarens inställningar, ta fram dem','settings'],
    ['jag behöver läsa på själv. visa manualen för sapifortis','help'],
    ['ta mig där jag kan se hur webbläsaren är inställd','settings'],
    ['jag vill återkomma till den här artikeln nästa vecka. favoritmarkera den','bookmark'],
    ['ta adressen i den aktiva fliken och spara den bland favoriterna','bookmark'],
    ['bilda en gemensam grupp för alla öppna flikar med sökträffen \x00','group'],
    ['skapa en grupp av flikarna som man hittar när man söker efter \x00','group'],
  ] as const){
    assert.equal(swedishCommand(text),expected,text);
    assert.equal(swedishCommand(text+', nej vänta'),undefined,text);
  }
});

test('Missing antecedents, foreign targets and altered tab scopes are rejected',()=>{
  for(const text of [
    'jag får inte upp inställningarna i mobilen. kan du visa dem',
    'jag hittar inte guiden. öppna inte den',
    'jag får inte fram dem, kan du öppna dem',
    'jag vill återkomma till en annan sida nästa vecka. favoritmarkera den',
    'ta adressen i den andra fliken och spara den bland favoriterna',
    'bilda en grupp av bara de två första flikarna med sökträffen \x00',
    'skapa en grupp av flikarna med sökträffen \x00 och döp gruppen till resa',
  ])assert.equal(swedishCommand(text),undefined,text);
});
