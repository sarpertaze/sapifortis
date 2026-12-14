import test from 'node:test';
import assert from 'node:assert/strict';
import {spanishCommand} from '../../src/main/bilgeulak/spanish-command';

test('Spanish courtesy keeps the full destination and explicit exception',()=>{
  for(const [sentence,result] of [
    ['¿Me cerrarías todas las pestañas excepto la actual?', 'closeActive'],
    ['¿Me cerrarías las pestañas salvo las de YouTube?', 'closeDomain'],
    ['¿Me pondrías en silencio las otras pestañas?', 'mute'],
    ['¿Me guardarías esta página en favoritos?', 'bookmark'],
    ['¿Me pondrías en grupo las pestañas con \0?', 'group'],
  ]){
    assert.equal(spanishCommand(sentence),result,sentence);
    for(const end of [' si te lo permito?', ' y luego abre la ayuda?', ' en otra ventana?', ' o no?']){
      const unsafe=sentence.slice(0,-1)+end;
      assert.equal(spanishCommand(unsafe),undefined,unsafe);
    }
    assert.equal(spanishCommand(sentence.replace('¿Me ','¿Tú ')),undefined,sentence);
  }
});

test('Spanish convenience terms cannot change the action or window',()=>{
  for(const [sentence,result] of [
    ['Ayúdame a llegar a los ajustes del navegador','settings'],
    ['Vuelve a enseñarme la guía de la aplicación un momento','help'],
    ['Espera un momento, abre la configuración','settings'],
    ['En mi ventana, deja solo las pestañas de YouTube','closeDomain'],
    ['Por si me olvido, guarda esta página en favoritos','bookmark'],
  ])assert.equal(spanishCommand(sentence),result,sentence);
  for(const sentence of [
    'Ayúdame a llegar a la guía del sitio de mi banco',
    '¿Me cerrarías todo menos la actual y las de correo?',
    '¿Me pondrías en grupo algunas pestañas con \0?',
    '¿Me guardarías la página de ayer en marcadores?',
    '¿Me pondrías en silencio las pestañas de YouTube?',
    'En mi otra ventana, deja solo las pestañas de YouTube',
    'Si me olvido, guarda esta página en favoritos',
    'Espera un momento, cierra todas las pestañas',
  ])assert.equal(spanishCommand(sentence),undefined,sentence);
});
