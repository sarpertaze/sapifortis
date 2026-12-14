import assert from 'node:assert/strict';
import {test} from 'node:test';
import {commandCandidate} from '../../src/main/bilgeulak/broker';

test('Spanish topical objects, pronouns and speech register retain the exact operation',()=>{
  for(const [text,expected] of [
    ['Déjame a la vista las preferencias de este navegador.', 'settings.open'],
    ['Diríjase al centro de ayuda de Sapifortis.', 'help.open'],
    ['Quiero leer el manual del navegador, muéstramelo.', 'help.open'],
    ['Para tenerlo a mano, mete este artículo en mis marcadores.', 'bookmarks.add_active'],
    ['Crea un marcador para la dirección actual.', 'bookmarks.add_active'],
    ['Entre las pestañas busca "Café frío" y mete las que coincidan en un grupo.', 'tabs.group_matching'],
    ['Pon en un grupo mis pestañas correspondientes a la búsqueda "Café frío".', 'tabs.group_matching'],
    ['Respeta las pestañas de YouTube y cierra el resto de las pestañas.', 'tabs.close_many'],
    ['Mantén el sonido de la pestaña activa y silencia todas las otras.', 'tabs.mute_many'],
    ['¿Puedes cerrarme de golpe todas las pestañas excepto la seleccionada?', 'tabs.close_many'],
  ]){
    const action=commandCandidate(text,'es')?.actions[0];
    assert.equal(action?.name,expected,text);
    if(expected==='tabs.group_matching')assert.deepEqual(action?.args,{scope:'current_window',query:'Café frío'});
    if(expected==='tabs.close_many'||expected==='tabs.mute_many')assert.deepEqual(action?.args,text.includes('YouTube')
      ? {scope:'current_window',exclude_domains:['youtube.com']} : {scope:'current_window',exclude_active:true});
    for(const prefix of ['Estoy ensayando, ','El anuncio dice que ','No hagas esto, ','Repite esta frase, ']){
      assert.equal(commandCandidate(prefix+text,'es'),undefined,prefix+text);
    }
  }
});

test('Spanish detached clauses never authorize missing, narrower or competing targets',()=>{
  for(const text of [
    'Quiero leer el manual del teléfono, muéstramelo.',
    'Deja abierta la ayuda de la página de mi banco.',
    'Crea un marcador para el enlace de la primera foto.',
    'Guarda esta página en favoritos y cierra las demás pestañas.',
    'Silencia las pestañas que tengan un vídeo.',
    'Conserva YouTube y silencia las demás pestañas.',
    'Pon en un grupo las pestañas con "Café frío" solo en la URL.',
    'Busca "Café frío" entre mis pestañas y mete las dos primeras en un grupo.',
    'Conserva la pestaña seleccionada y las de YouTube y cierra las demás.',
    'Respeta las pestañas de YouTube y cierra solo las que están sonando.',
    'Silencia todas las otras pestañas durante diez minutos.',
    'Cierra las pestañas de YouTube y conserva todas las demás.',
    '¿Cerrarías el resto de pestañas en mi lugar?',
  ])assert.equal(commandCandidate(text,'es'),undefined,text);
});
