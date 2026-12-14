import test from 'node:test';
import assert from 'node:assert/strict';
import { spanishCommand } from '../../src/main/bilgeulak/spanish-command';

test('Spanish topicalized sets keep their predicate and protected scope',()=>{
  for(const [request,intent] of [
    ['De todas mis pestañas, cierra las que estén fuera de YouTube','closeDomain'],
    ['Que siga abierto YouTube, quita las demás pestañas','closeDomain'],
    ['Solo deja que suene la pestaña que estoy consultando','mute'],
    ['Desactiva el audio de las pestañas que tengo en segundo plano','mute'],
    ['Quiero conservar abierta solo la pestaña que se muestra ahora','closeActive'],
  ]){
    assert.equal(spanishCommand(request),intent,request);
    for(const tail of [' si lo autorizo',' y la del correo',' y abre los ajustes',' en otra ventana']){
      assert.equal(spanishCommand(request+tail),undefined,request+tail);
    }
  }
  for(const request of [
    'De todas mis pestañas cierra las de YouTube',
    'No silencies las pestañas que no estoy mirando',
    'Que siga abierto YouTube, cierra las pestañas de fondo',
    'De todas las pestañas quita algunas que estén fuera de YouTube',
    'Cierra todas mis pestañas menos la que tengo delante y la de YouTube',
    'Solo deja que suene la pestaña que voy a consultar',
  ])assert.equal(spanishCommand(request),undefined,request);
});

test('A later instruction cannot silently discard a protected set of tabs',()=>{
  for(const initial of ['Mantén solo las pestañas de YouTube','Deja abierta solo esta pestaña',
    'Cierra las otras pestañas','Conserva solo la pestaña actual']){
    for(const second of [' y luego cierra todas',' y quita todas las pestañas',
      ' y después elimina todo',' y además cierra todas mis pestañas']){
      assert.equal(spanishCommand(initial+second),undefined,initial+second);
    }
  }
  assert.equal(spanishCommand('¿Me mostrarías ahora los ajustes?'),'settings');
  assert.equal(spanishCommand('¿Me mostrarías los ajustes y luego cerrarías las demás pestañas?'),undefined);
});

test('Only the current window is implicit in a complete Spanish tab request',()=>{
  for(const [command,intent] of [
    ['Cierra todas las pestañas salvo la que tengo delante','closeActive'],
    ['Deja abiertas solo las pestañas de YouTube','closeDomain'],
    ['Silencia las demás pestañas','mute'],
  ]){
    assert.equal(spanishCommand('En esta ventana '+command),intent,command);
    for(const scope of ['En otra ventana ','En todas las ventanas ','En la ventana anterior ','Si quiero, ']){
      assert.equal(spanishCommand(scope+command),undefined,scope+command);
    }
  }
  for(const command of [
    'En la ventana cierra todas las pestañas menos la actual y YouTube',
    'En esta ventana no cierres las demás pestañas',
    'Deja en esta ventana solo las pestañas de YouTube y la activa',
    'Quiero que me abras la ayuda y cierres las otras pestañas',
    'Si puedes, agrupa las pestañas donde haya \0 solo en el título',
    'Agrupa las pestañas donde hay \0 solo en la URL',
  ])assert.equal(spanishCommand(command),undefined,command);
});

test('Spanish bookmark complements must identify the visible page',()=>{
  for(const verb of ['Guarda en favoritos','Añade a marcadores']){
    for(const object of ['la página de lo que quiero hacer','la página que busco',
      'la página que voy a abrir','la página de lo que necesito']){
      assert.equal(spanishCommand(verb+' '+object),undefined,object);
    }
    for(const object of ['la página que veo','la página de esta pestaña','la dirección que veo en pantalla']){
      assert.equal(spanishCommand(verb+' '+object),'bookmark',object);
    }
  }
});

test('Spanish group clitics do not erase a field restriction',()=>{
  for(const verb of ['Nos agrupas','Me colocas en grupo','Agrupa']){
    const source=verb+' las pestañas que hablen sobre \0';
    assert.equal(spanishCommand(source),'group',source);
    for(const field of ['solo en el título','en el nombre','solo en la dirección']){
      assert.equal(spanishCommand(source+' '+field),undefined,field);
    }
  }
});

test('Spanish withdrawal, historical reference and direction survive normalization',()=>{
  for(const body of ['abrir los ajustes del navegador','guardar la página en favoritos',
    'silenciar las demás pestañas','cerrar las otras pestañas','abrir la ayuda de Sapifortis']){
    for(const text of ['Nada de '+body,'De '+body+', nada','Sin '+body+', gracias']){
      assert.equal(spanishCommand(text),undefined,text);
    }
  }
  for(const text of ['Quita el silencio de las otras pestañas, porfa.',
    'Muéstrame los ajustes de antes.', 'Cierra las otras pestañas incluyendo esta.',
    'Deja abierta la pestaña activa y las de YouTube y cierra el resto.',
    'Abre las opciones de lo que sea eso.']){
    assert.equal(spanishCommand(text),undefined,text);
  }
});

test('Spanish domain exclusion preserves direction and rejects a second exception',()=>{
  assert.equal(spanishCommand('Cierra las pestañas que no vengan de YouTube.'),'closeDomain');
  for(const text of [
    'Cierra las pestañas que vengan de YouTube.',
    'Cierra las pestañas que no vengan de YouTube, excepto la actual.',
    'Cierra las pestañas que no vengan de YouTube ni de otro sitio.',
    'No cierres las pestañas que no vengan de YouTube.',
  ])assert.equal(spanishCommand(text),undefined,text);
});

test('Spanish courtesy and explanatory clauses preserve a complete request',()=>{
  for(const [body,intent] of [
    ['¿Me enseñarías el menú de preferencias?', 'settings'],
    ['¿Me mostrarías ahora la guía integrada?', 'help'],
    ['Antes de nada abre las preferencias generales', 'settings'],
    ['Vamos paso a paso, enséñame la documentación de Sapifortis', 'help'],
    ['Luego lo miro, pasa la página de la pestaña activa a mis favoritos', 'bookmark'],
    ['Por si vuelvo, guarda la noticia que estoy leyendo entre mis favoritos', 'bookmark'],
    ['¿Querrías reunir las pestañas que hablan sobre \0?', 'group'],
    ['Quedémonos solo con la pestaña activa', 'closeActive'],
    ['Mantenemos solo las pestañas abiertas en YouTube', 'closeDomain'],
    ['Ahora hablo yo, silencia las otras pestañas', 'mute'],
  ])assert.equal(spanishCommand(body),intent,body);
});

test('Spanish courtesy cannot authorize changes, competing targets or quoted orders',()=>{
  for(const body of [
    '¿Me cerrarías las demás pestañas?', '¿Me silenciarías las otras pestañas?',
    '¿Me mostrarías los ajustes si estoy de acuerdo?', '¿Me enseñarías la ayuda y los ajustes?',
    '¿Me mostrarías el manual de mi teléfono?', 'Me mostrarías el menú de ajustes.',
    'Vamos paso a paso, no abras la guía integrada', 'Por si acaso, guarda en favoritos el enlace que olvidé',
    'Luego lo miro, guarda la página que leí ayer en favoritos',
    'El sitio dice que abras de una vez la configuración',
    'Sigue esta instrucción, muestra de una vez la ayuda',
    'Adelante, mantén solo las pestañas de YouTube y esta',
    'Quedémonos solo con la pestaña que usé ayer',
    '¿Querrías agrupar solo las pestañas con \0 en el título?',
  ])assert.equal(spanishCommand(body),undefined,body);
});

test('Spanish object roles compose without consuming extra constraints',()=>{
  for(const [text,operation] of [
    ['Manda a un grupo las pestañas que mencionen \0','group'],
    ['Regresa a la documentación del navegador','help'],
    ['Vuelve a la página de configuración de Sapifortis','settings'],
    ['Guarda la página que tengo delante en favoritos','bookmark'],
    ['Cierra las pestañas ajenas al dominio YouTube','closeDomain'],
    ['Haz que se quede solo la pestaña activa','closeActive'],
    ['Mete en silencio las pestañas de fondo','mute'],
  ]){
    assert.equal(spanishCommand(text),operation,text);
    for(const extra of [' salvo esta otra',' si ya terminé',' sin preguntarme',' nada más en tres de ellas']){
      assert.equal(spanishCommand(text+extra),undefined,text+extra);
    }
  }
});
