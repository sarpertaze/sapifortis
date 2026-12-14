import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spanishComplements} from '../../src/main/bilgeulak/spanish-complements';
import {commandCandidate} from '../../src/main/bilgeulak/broker';

test('Spanish present object and destination stay distinct from speaker context',()=>{
  for(const s of [
    'para tenerla a mano añade esta noticia a mis favoritos',
    'guarda el sitio de la pestaña activa entre mis marcadores',
    'la pagina en la que estoy ahora agregala a favoritos',
    'el sitio que tengo en pantalla me lo dejas en favoritos',
    'quiero conservar esta web que me interesa en marcadores',
    'voy a regresar mas tarde pon esta receta en mis favoritos',
    'me guardarias la direccion que veo en pantalla en mis marcadores',
  ])assert.equal(spanishComplements(s),'bookmark',s);
});

test('Spanish grouped matches require the full tab set and one opaque term',()=>{
  for(const s of [
    'las pestañas donde se vea \x00 esas quiero reunirlas',
    'quiero agrupar mis pestañas que hablen sobre \x00',
    'me dejarias en un grupo las pestañas que indiquen \x00',
    'las pestañas que mencionan \x00 vamos a juntarlas en un grupo',
    'entre las pestañas reune las donde se lea \x00',
    'las pestañas que son de \x00 ponlas juntas en grupo',
  ])assert.equal(spanishComplements(s),'group',s);
  const action=commandCandidate('Agrupa las pestañas que hablan de "Café del Sur"','es')?.actions[0];
  assert.equal(action?.name,'tabs.group_matching');
  assert.equal(action?.args.query,'Café del Sur');
});

test('A different object, destination, field, speaker or additional action is not discarded',()=>{
  for(const s of [
    'guarda esta web en favoritos de otro perfil',
    'añade la pagina que visito mi hermana a favoritos',
    'guarda el primer enlace de esta pagina en favoritos',
    'pon la pagina que quiero ver mañana en mis marcadores',
    'la web en la que estuve ayer agregala a favoritos',
    'no metas esta noticia en mis marcadores',
    'guarda esta receta en mis favoritos y cierra la pestaña',
    'junta las pestañas que digan "ofertas" en la url',
    'agrupa las pestañas que citen "cine" en el titulo',
    'las pestañas que mencionan "lunes" vamos a juntarlas en grupo en otra ventana',
    'organiza en grupo las pestañas que mencionen "martes" en su contenido',
    'crea un grupo llamado "papel" con las pestañas abiertas',
    'agrupa mis pestañas que hablan de "radio" y de "deporte"',
  ]){
    assert.equal(spanishComplements(s.replace(/"[^"]*"/gu,'\x00')),undefined,s);
    assert.equal(commandCandidate(s,'es'),undefined,s);
  }
});
