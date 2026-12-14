type Intent = 'settings'|'help'|'bookmark'|'mute'|'closeActive'|'closeDomain'|'group';

// A pattern is a sequence of complete grammatical constituents. Compile
// each constituent separately to avoid expanding every possible sentence.
// Only developer-defined vocabulary is compiled, never the quoted query.
type Part=RegExp;
function part(...choices:string[]):Part {
  return new RegExp('^(?:'+choices.join('|')+')(?= |$)','u');
}
function sequence(text:string,...slots:Part[]):boolean {
  for(const slot of slots){
    const value=slot.exec(text)?.[0];
    if(!value)return false;
    text=text.slice(value.length).trimStart();
  }
  return !text;
}

// Accent variants include voseo, tú/usted and clitic forms. The letter ñ
// remains distinct. Only polite prefixes and speaker-owned goals can
// frame a complete request. No fallback extracts an embedded imperative.
const polite='(?:por favor|porfa|porfi|gracias|muchas gracias|por mi|un momento|un segundo|ahora mismo|ahora|ya)';
const greeting=new RegExp('^(?:(?:'+polite+'|oye|a ver(?! si )|bueno|para empezar|mejor|venga),? ){1,3}','u');
const courtesy=new RegExp('(?:,? '+polite+'){1,3}$','u');
const speaker='(?:quiero|quisiera|necesito|me gustaria|me vendria bien|preferiria)';
const politeModal='(?:puedes?|podrias?|pueden|podrian|podeis|podriais|podes|vas a|dejas?(?= ver ))';
const request=new RegExp('^(?:(?:a ver si |ya )?(?:me )?'+politeModal+'|(?:me )?(?:haces|harias|hace|haria) el favor de|te import(?:a|aria)|serias tan amable de|hazme un favor y|vamos a|'+speaker+'(?: que)?|te pido que|haz que) +','u');
const speakerReason=part(
  'no se (?:como seguir|como continuar|por donde empezar)','(?:me he perdido|me quede atascad[ao]|ando perdid[ao])',
  'a ver si lo entiendo','igual lo explican (?:ahi|alli)','voy a (?:leer|consultar) (?:las instrucciones|el manual|la guia)',
  '(?:necesito|quiero|voy a) (?:concentrarme|revisar una cosa|cambiar algo yo mism[ao]|comprobar algo|ver una cosa)',
  'vamos a ver como esta configurad[ao] (?:esto|el navegador)','(?:ya )?termine','ya acabe con (?:todo )?lo demas',
  'hay demasiadas(?: pestañas)?','estoy en la que buscaba','con esta me basta','me sobran pestañas','no me aclaro',
  'se me (?:han mezclado|juntaron) las pestañas','de todo lo que tengo abierto',
  'me llega (?:audio|sonido) de varios lados','(?:tengo que|quiero|necesito) (?:escuchar|oir) (?:esto bien|esto|bien)',
  'antes de que se me olvide','me interesa volver (?:aqui|por aqui)','aqui lo dejo por hoy',
  'voy a necesitar esto (?:mañana|luego|despues)','no quiero perder (?:la direccion|el enlace)',
  '(?:este enlace|esta pagina|esta web) me (?:va a servir|interesa|sirve)','(?:no me aclaro|me he liado)');
const tail=part(
  '(?:que )?no se llegar','(?:que )?voy a probar una cosa','(?:luego sigo|ya busco) yo','ando (?:un poco )?perdid[ao]',
  'te encargas','para que (?:lo mire yo|pueda leerla)','para (?:encontrarl[oa]|verl[oa]|consultarl[oa]|leerl[oa]) (?:mas tarde|despues|luego)',
  'para guardarl[oa] en (?:mis )?(?:favoritos|marcadores)');
function clean(frame:string){
  if(!frame||frame.length>240||/[\x01-\x1f\x7f\u2028\u2029]/u.test(frame)||frame.indexOf('\0')!==frame.lastIndexOf('\0'))return;
  let text=frame.normalize('NFC').toLocaleLowerCase('es').replace(/[áéíóúü]/gu,c=>c.normalize('NFD')[0])
    .replace(/[\u00a0\u202f]/gu,' ').trim().replace(/[.!?]$/u,'').replace(/ +/gu,' ');
  if(/[^a-zñ .,!¿¡\x00]/u.test(text))return;
  text=text.replace(/youtube\.com(?=[ ,.]|$)/gu,'youtube').replace(/(^|[ ,.])[¿¡]/gu,'$1')
    .replace(/(?<!la de) ahora$/u,'').replace(/ y ya busco yo$/u,'');
  const before=/^([^,.]+)[,.] (.+)$/u.exec(text);
  if(before&&sequence(before[1],speakerReason))text=before[2].replace(/^(agrupa(?:me)?|junta(?:me)?) las que /u,'$1 las pestañas que ');
  const after=/^(.+), (.+)$/u.exec(text);
  if(after&&sequence(after[2],tail))text=after[1];
  return text.replace(greeting,'').replace(courtesy,'').replace(/, /gu,' ').trim();
}
function verbPhrase(text:string) {
  return text.replace(request,'').replace(/^(?:me |ya |ahora |por favor |directamente ){1,2}/u,'');
}

const browser='(?:del navegador(?: que estoy usando)?|de (?:este navegador|sapifortis|la aplicacion|este programa|el navegador|aqui)|del programa|que (?:viene con|trae|tiene) el navegador|(?:aqui )?en el (?:menu del )?navegador)';
const panel='(?:(?:(?:el )?(?:panel|menu|apartado|centro)|la (?:pagina|seccion|pantalla)) de )?';
const destinations:[Intent,Part][]=[
  ['settings',part('(?:'+panel+'(?:configuracion(?: general)?|ajustes|opciones|preferencias)|la configuracion(?: general)?|(?:los|mis) ajustes|(?:las|mis) (?:preferencias|opciones)(?: de configuracion)?)(?: '+browser+')?','donde se configura el navegador')],
  ['help',part('(?:'+panel+'ayuda|la ayuda(?: integrada)?|el manual de usuario|la guia del usuario)(?: '+browser+')?')],
];
const display=part('(?:abr(?:e|es|en|ir|as|a|an|id)|abrieras|mostra(?:r|d)|muestr(?:a|as|an|e|es)|enseñ(?:a|as|ar|e|es)|sac(?:a|as|ar)|saque|pon(?:er|es|ga|gas)?|desplegar|despliega|ver|consultar|tener a la vista)(?:me)?(?: directamente| en pantalla)?');
const navigate=part('(?:ve|vete|vaya|ir|vamos|llev(?:a|as|e|ar)|pas(?:a|as|ar|e)|dej(?:a|as|ar)|entr(?:a|as|ar|e)|acced(?:e|er)|dale)(?:me)?(?: directo| directamente)? (?:al|a|en)');
const followup=part('(?:abre|muestra|pon)(?:me)?(?:la|lo|las|los)(?: a la vista)?','me (?:llevas|lo muestras|la muestras)','llevame (?:ahi|alli)','abre el (?:panel|menu)');
function panelIntent(text:string,body:string):Intent|undefined {
  const shown=body.replace(/ para que (?:lo|la) mire yo$/u,'');
  for(const [intent,dest] of destinations){
    if(sequence(shown,display,dest)||sequence(shown,navigate,dest)||
      sequence(shown,part('entrar','ir'),dest,followup)||
      sequence(shown,part('enseñame donde dice','muestrame donde pone'),dest,part('abriendo ese menu','abriendo esa pagina'))||
      sequence(body,display,dest,part('en pantalla','a la vista'))||
      sequence(text.replace(/ para que (?:lo|la) mire yo$/u,''),part('vamos (?:al|a)'),dest)||
      sequence(text,dest,followup)||sequence(body,dest,followup)||
      sequence(body,display,dest,followup)||sequence(body,navigate,dest,followup)||
      sequence(body,part('echarle un ojo a'),dest,followup)||
      sequence(text,part('no encuentro'),dest,part('me (?:los |las |la |lo )?abres(?: tu)?')))return intent;
  }
}

const page=part('(?:esta (?:pagina(?: web)?|web|pestaña|direccion|url)|este sitio(?: web)?)(?: de aqui)?',
  '(?:la (?:pagina|pestaña|web|direccion)|el sitio) (?:actual|activa|abierta|seleccionada|(?:en )?(?:la )?que (?:estoy(?: (?:viendo|leyendo|mirando|usando))?|tengo (?:abierta|delante|en pantalla)))',
  'lo que tengo (?:abierto en esta pestaña|(?:ahora mismo )?en pantalla)');
const link=part('(?:el enlace a|la direccion de)');
const save=part('(?:añad(?:e|es|ir|a|i)|agreg(?:a|as|ar)|agregue|guard(?:a|as|e|ar|aras)|met(?:e|es|er)|incorpor(?:a|ar)|pon(?:es|er|ga)?|dej(?:a|as|ar)|marc(?:a|ar))(?:me)?');
const collection=part('(?:a|en|entre) (?:(?:mis|los) )?(?:favoritos|marcadores)','como (?:un |una )?(?:favorit[oa]|marcador)');
const create=part('(?:crea(?:r)?|haz|hacer|pon(?:er)?|guarda(?:r)?|tener)(?:me)? un marcador (?:que me traiga a|de|a|para|con)');
const storeIt=part('(?:guard|marc|agreg|añade|pon)(?:ala|alo|la|lo)');
const star=part('(?:pon|ponle|poner|ponerle|añade) (?:la|una) estrell(?:a|ita) a');
function bookmarkIntent(text:string,body:string) {
  body=body.replace(/ para (?:encontrarl[ao] (?:luego|despues)|guardarl[ao] en (?:mis )?(?:favoritos|marcadores))$/u,'');
  return sequence(body,save,page,collection)||sequence(body,save,collection,page)||
    sequence(body,save,collection,link,page)||sequence(body,save,link,page,collection)||
    sequence(body,create,page)||sequence(body,create,link,page)||sequence(body,star,page)||
    sequence(text,page,storeIt,collection)||sequence(text,page,part('vale la pena','me interesa'),storeIt,collection)||
    sequence(body,page,part('(?:me )?(?:salga|aparezca|quede)'),collection)||
    sequence(text,part('de'),page,part('(?:si )?quiero un marcador hazlo(?: ahora)?'))||
    sequence(text,part('esta buenisimo esto','me gusta esto'),storeIt,collection,part('me refiero a'),page);
}

const tabList='(?:(?:todas )?(?:las|mis|estas) pestañas(?: del navegador| abiertas| que tengo abiertas)?|toda pestaña)';
const namedTabs=part(tabList);
const active=part('esta(?: pestaña)?(?: de aqui| en la que estoy)?',
  'la (?:pestaña )?(?:activa|actual|seleccionada|de ahora)',
  '(?:aquella|la|la pestaña) (?:en la )?que (?:estoy(?: (?:ahora|viendo|usando|leyendo))?|tengo (?:abierta delante|delante|seleccionada|en primer plano|en pantalla))');
const youtube=part('(?:todo lo de |las de |(?:las |mis )?pestañas de |(?:las pestañas |las )que (?:son de|tengo abiertas en|tengo en|muestran) )?youtube');
const others=part('(?:todas )?(?:las|mis) (?:otras|demas) pestañas(?: abiertas| que tengo abiertas| que tengo por ahi)?',
  '(?:las|mis) pestañas (?:restantes|de fondo|en segundo plano|que (?:estan|tengo) en segundo plano|que no tengo seleccionadas)','el resto de (?:las |mis )?pestañas');
const rest=part('(?:todas )?las (?:otras|demas)','el resto');
const exception=part('excepto','salvo','menos','a excepcion de','aparte de','que no sean?');
const close=part('(?:cierra|cierre|cierras|cierren|cierres|cerrad|cerra|cerrar)(?:me)?','que se cierren','se cierren');
const mute=part('(?:silencia|silencias|silenciar|silencie|silencien|silenciad)(?:me)?','(?:que )?se callen',
  '(?:quita|quite|quitas|quitar|saca|sacar|corta|cortar|desactiva|desactivar|apaga|apagas|apagar)(?:me|les)? el (?:audio|sonido) (?:de|en|a)');
const quiet=part('en (?:silencio|mudo)','sin (?:sonido|audio)');
const set=part('(?:pon|poner|pones|deja|dejas|dejar)(?:me)?');
const keep=part('(?:manten|conserva|deja|deje|quedate|dejar|conservar)(?:me)?(?: en paz)?(?: abiert[ao]s?)?(?: solo| solamente| unicamente)?(?: con| en)?','no (?:me )?(?:cierres|toques)');
const join=part('y','pero','eso si');
const keepEnd=part('abiert[ao]s?','tal cual','como esta');
const otherSites=part('(?:todas )?(?:las pestañas|las) de (?:otros sitios|otras webs|los otros sitios|las demas paginas|cualquier otra web)');
const keepActiveSound=part('(?:que se (?:oiga|escuche)|solo quiero (?:oir|escuchar))(?: solo| solamente)?',
  'que no suene ninguna pestaña (?:excepto|salvo|menos)','(?:deja|manten) el (?:audio|sonido) de');
const closeComplement=part('(?:las )?(?:puedes cerrar|cierras|cierralas)(?: todas)?');
const keepGoal=part('(?:solo )?queden(?: abiertas)?','(?:la unica pestaña que quiero abierta|lo unico que necesito) es',
  '(?:solo )?me interesa','voy a (?:ver|quedar solo con)','interesan');
const optionalLink=part('y','pero','asi que','nada mas');
const keepState=part('se queda','me las dejas abiertas','las dejas abiertas','son las unicas que quiero mantener');
const soundObject=part('el sonido','el audio');
// The request can state the exception before the operation. Require the
// action's actual object to be the complement, never the exception itself.
function pairedScope(body:string):Intent|undefined {
  for(const [intent,target] of [['closeActive',active],['closeDomain',youtube]] as const){
    for(const tail of intent==='closeDomain'?[others,rest,otherSites]:[others,rest]){
      if(sequence(body,keepGoal,target,close,tail)||sequence(body,keepGoal,target,optionalLink,close,tail)||
        sequence(body,keepGoal,target,part('cerrando'),tail)||
        sequence(body,target,keepState,tail,closeComplement)||sequence(body,target,keepState,join,tail,closeComplement)||
        sequence(body,keep,target,tail,closeComplement))return intent;
    }
  }
  if(sequence(body,part('sobran'),others,closeComplement)||
     sequence(body,part('quitame de encima'),others,part('cierralas todas'),exception,active))return 'closeActive';
  if(sequence(body,keepGoal,youtube,optionalLink,close,namedTabs,part('que no son de ahi'))||
     sequence(body,close,otherSites,part('que no quede ninguna pestaña fuera de'),youtube)||
     sequence(body,keepGoal,youtube,part('del resto de pestañas no dejes ninguna abierta cierralas')))return 'closeDomain';
}
function audioIntent(body:string) {
  for(const tail of [rest,others]){
    if(sequence(body,keepActiveSound,active,tail,quiet)||sequence(body,keepActiveSound,active,mute,tail)||
       sequence(body,keepActiveSound,active,part('como esta y apaga el de','como esta y quita el de'),tail)||
       sequence(body,active,part('si quiero escucharla','quiero oirla'),tail,part('ponlas','dejalas'),quiet)||
       sequence(body,keep,soundObject,part('aqui en'),tail,part('quitalo','apagalo')))return true;
  }
  return sequence(body,part('la unica pestaña que se pueda (?:oir|escuchar) sea'),active)||
    sequence(body,part('esta distrayendo','molesta'),soundObject,part('de'),others,part('silencialas'))||
    sequence(body,part('al resto de (?:las )?pestañas'),part('(?:ponles el mute|quitales el sonido)(?: quiero (?:oir|escuchar) la de(?: ahora)?)?'));
}
function tabIntent(text:string,body:string):Intent|undefined {
  if(!text.includes('pestaña'))return;
  const full=part(tabList+'(?: (?:en|de) (?:esta ventana|la ventana activa))?','todo lo que tengo en pestañas','cuanto tenga abierto en pestañas');
  const subject=body.replace(/^(?:de (?:todas )?(?:las|mis|estas) pestañas(?: abiertas| que tengo abiertas)? |de las que hay abiertas )/u,'');
  const paired=pairedScope(subject);
  if(paired)return paired;
  if(audioIntent(subject)||subject!==body&&sequence(subject,set,quiet,part('las que no esten activas')))return 'mute';
  const all=subject===body?full:part('todas las','todas','las','toda pestaña');
  const sound=sequence(subject,mute,others)||sequence(subject,mute,all,exception,active)||
    sequence(subject,set,quiet,others)||sequence(subject,set,others,quiet)||
    sequence(subject,set,quiet,all,exception,active)||sequence(subject,set,all,exception,active,quiet)||
    sequence(subject,set,all,quiet,exception,active)||sequence(subject,part('silenciar todo lo de'),others)||
    sequence(subject,others,part('(?:se )?queden'),quiet)||
    sequence(subject,mute,others,part('sin tocar el audio de'),active);
  if(sound)return 'mute';
  if(sequence(subject,close,others)||sequence(subject,close,others,part('sin cerrar'),active))return 'closeActive';
  for(const [kind,target] of [['closeActive',active],['closeDomain',youtube]] as const){
    if(sequence(subject,close,all,exception,target)||
      sequence(subject,part('se me lleno el navegador de pestañas','tengo demasiadas pestañas'),part('cierralas todas'),exception,target)||
      sequence(subject,close,all,part('dejando solo','dejando unicamente'),target)||
      sequence(subject,close,all,part('dejando(?: solo)?','pero deja','menos'),target,keepEnd)||
      sequence(subject,close,all,join,keep,target,keepEnd)||
      sequence(subject,close,all,part('pero haz una excepcion con'),target))return kind;
    for(const remaining of kind==='closeDomain'?[others,rest,otherSites]:[others,rest]){
      if(sequence(subject,keep,target,join,close,remaining)||sequence(subject,keep,target,keepEnd,join,close,remaining)||
        sequence(subject,keep,target,part('cerrando'),remaining)||sequence(subject,keep,target,close,remaining)||
        sequence(subject,close,remaining,join,keep,target)||sequence(subject,close,remaining,join,target,part('dejala abierta'))||
        sequence(subject,target,part('se queda','son las unicas que quiero mantener'),close,remaining)||
        sequence(subject,part('quedarme en','queden abiertas','que queden abiertas'),target,close,remaining))return kind;
    }
  }
  if(sequence(subject,close,all,part('que (?:no (?:sean?|son) de|no pertenezcan? a|sean? de paginas ajenas a|esten en sitios distintos de) youtube')))return 'closeDomain';
}

const group=part('(?:en|dentro de) (?:el|un) (?:mismo |nuevo |solo |unico )?grupo(?: aparte)?');
const groupAction=part('(?:agrupa|agrupar|agrupas|agruparas|agrupe|agrupad)(?:me)?');
const assemble=part('(?:pon|poner|pones|mete|meter|metes|junta|juntas|reune|reunir|deja|dejas|dejar)(?:me)?');
const makeGroup=part('(?:crea|crear|haz|hacer|arma|armar|forma|formar|quiero)(?:me)? un (?:solo |nuevo |unico )?grupo(?: de pestañas)? (?:con|para|de)');
const title='(?:el titulo|el nombre)';
const address='(?:la direccion|la url|el enlace)';
const both='(?:'+title+' o (?:en )?'+address+'|'+address+' o (?:en )?'+title+')';
const term='(?:(?:el texto|el termino|la palabra) )?\0';
const relation='(?:con|que (?:contien(?:en|e)|contengan?|mencion(?:an|en)|inclu(?:yen|yan)|coincid(?:en|an) con|tienen|tengan|lleven)|(?:donde|en las que) (?:aparezca|aparece|salga|sale|figure|pone|ponga))';
const matching=part('(?:'+tabList+'|pestañas|(?:todas )?las) '+relation+' '+term+'(?: en '+both+')?',
  tabList+' en cuyo (?:titulo o (?:url|direccion)) veas '+term);
function groupIntent(text:string,body:string){
  if(!text.includes('pestañas'))return false;
  const phrase=body.replace(/^de (?:las pestañas que abri|todo lo que tengo abierto) /u,'');
  const results=part('las coincidencias','(?:todos )?los resultados','las que coincidan');
  const search=part('usa \0 para buscar entre '+tabList,'escribe \0 en la busqueda de pestañas','busca \0 entre '+tabList);
  const connector=part('luego','y','despues');
  return sequence(phrase,groupAction,matching)||sequence(phrase,groupAction,matching,group)||
    sequence(text,makeGroup,matching)||
    sequence(phrase,search,connector,makeGroup,results)||sequence(phrase,search,connector,groupAction,results)||
    sequence(phrase,part('con '+tabList+' que (?:te )?salgan al buscar \0'),part('haz un grupo','crea un grupo'))||
    sequence(phrase,matching,part('entre (?:mis|las) pestañas'),part('ponlas juntas','juntalas'),group)||
    sequence(phrase,part('hay unas cuantas pestañas con \0'),part('juntalas','ponlas'),group)||
    sequence(phrase,part('para'),matching,part('quiero que (?:crees|hagas) un grupo(?: comun)?'))||
    sequence(phrase,makeGroup,matching)||sequence(phrase,assemble,matching,group)||sequence(phrase,assemble,group,matching)||
    sequence(phrase,matching,part('ponlas','queden','juntalas'),group)||sequence(phrase,matching,part('agrupadas'))||
    sequence(phrase,part('toma'),matching,part('y colocalas'),group)||
    sequence(phrase,part('si encuentras '+term+' en '+both),groupAction,part('esas pestañas'))||
    sequence(phrase,part('busca '+term+' entre '+tabList),part('y'),groupAction,part('las que coincidan','los resultados'));
}

// A speaker may establish the exception in one clause and name only
// "the rest" in the other. Consume both clauses completely and associate
// a possessive or an object clitic with its own predicate. A site cannot
// act as the exception to mute, and silence is never tab closure.
const complementaryObject=part('(?:todas )?(?:las|mis) (?:restantes|demas|otras)(?: pestañas)?','el resto(?: de (?:(?:las|mis) )?pestañas)?');
const siteComplement=part('(?:todas )?las pestañas de (?:los otros sitios|las otras webs|los demas sitios|las demas paginas|todo lo demas)');
const protectSite=part(
  '(?:que (?:sigan|queden) abiertas|manten abiertas|conserva|deja abiertas) (?:todas )?(?:las pestañas |las )de youtube',
  '(?:deja|manten) youtube (?:tranquilo|en paz|abierto)',
  '(?:prefiero|quiero|necesito) que (?:solo|unicamente) quede (?:abierto )?youtube',
  '(?:para|con) las pestañas de youtube haz una excepcion',
  'las pestañas (?:que tengan abierto youtube|de youtube) no las toques',
  'no hace falta que (?:siga|quede) abierto nada (?:salvo|excepto|menos) youtube');
const sitePlan=part(
  '(?:me interesa|quiero|voy a) seguir (?:viendo |en |con )youtube',
  '(?:nada mas|solo|unicamente) voy a (?:ver|usar|escuchar) youtube',
  '(?:ya )?termine con todo (?:menos|salvo|excepto) youtube');
const protectPage=part('(?:me basta con|necesito|me quedo con|voy a seguir en)');
const audioHere=part(
  '(?:me )?(?:conserva|manten|dejas?|dejar) el (?:sonido|audio) (?:de|en) (?:esta pestaña|la pestaña activa|la pestaña actual)',
  '(?:solo|unicamente) en (?:esta pestaña|la pestaña activa) debe (?:oirse|sonar) algo',
  '(?:en esta pestaña|aqui) sigo (?:oyendo|escuchando)',
  '(?:esta pestaña|la pestaña en la que estoy|la pestaña actual) (?:tiene que|debe) seguir sonando',
  'que se calle todo (?:menos|salvo|excepto) esta pestaña');
const resumedAudio=part('(?:a|en) (?:las demas|las otras|las restantes) (?:quitaselo|apagaselo|cortaselo)',
  '(?:me )?lo (?:apagas|quitas|cortas) (?:en|a) (?:las demas|las otras|las restantes)');
const closeRest=part('(?:cierra|cierre|cierrame|cerrar|ve cerrando|cierras|cerrad|cerremos)');
// Retention and removal have complementary objects. The demonstrative
// "ese sitio" may resolve only to the single site named in the first slot.
const keepDomain=part(
  '(?:(?:quiero|necesito|voy a) (?:centrarme|seguir|quedarme|estar) (?:en|con)|(?:me centro|me quedo) en) youtube',
  '(?:para|con) youtube (?:hago|haz|haremos) una (?:excepcion|salvedad)',
  '(?:todas )?las (?:pestañas )?de youtube (?:siguen|se quedan|quedan)(?: abiertas)?');
const externalScope=part('(?:todas )?las pestañas (?:de (?:cualquier otro sitio|los (?:demas|otros) sitios)|(?:que (?:sean|esten) )?(?:de )?fuera de (?:ese sitio|esa web))');
const positiveClose=part('(?:fuera )?(?:cierramelas|cierralas|cierrelas|las cierras)(?: todas)?');
const foreground=part('(?:ojo con |cuidado con )?(?:esta pestaña|la pestaña (?:actual|activa|seleccionada)) (?:que siga|que se quede|debe seguir|se queda) abierta');
const objectFirst=part('(?:las )?(?:puedes|podrias) cerrar(?: ya| ahora)?');
const allSites=part('cada pestaña','cualquier pestaña','toda pestaña','(?:todas )?las pestañas');
const outsideSite=part('que no (?:este|esten|sea|sean) (?:en|de) youtube','ajenas? a youtube','de (?:cualquier|otro) sitio distinto de youtube');
const previousTabs=part('(?:ya )?(?:termine con|no me interesan|me estorban|estorban)');
const tabInventory=part('hay (?:un monton de|demasiadas|muchas) pestañas(?: arriba)?','(?:ya )?no necesito tantas pestañas');
const everyTab=part('todo','todas','todas las pestañas');
const relativeActive=part('(?:la pestaña )?donde estoy(?: ahora)?','en la que estoy','la (?:activa|actual|seleccionada)');
const closeByMeans=part('(?:pon|poner) (?:un poco de )?orden cerrando');
const ambientAudio=part('(?:baja|reduce|quita)(?:me)? el ruido(?: de fondo)? silenciando');
function complementaryIntent(text:string):Intent|undefined {
  if(!text.includes('pestaña'))return;
  const body=text.replace(/,? (?:asi que|pero|y) /gu,' ').replace(/[.;] /gu,' ')
    .replace(/ hablo de las pestañas$/u,'').replace(/^(?:ya )?termine con las otras webs /u,'');
  if(sequence(body,keepDomain,closeRest,externalScope)||
    sequence(body,keepDomain,part('de'),complementaryObject,part('no (?:me )?dejes ni una abierta'),positiveClose)||
    sequence(body,allSites,exception,part('las que (?:pertenecen a|son de|estan en) youtube'),positiveClose))return 'closeDomain';
  if(sequence(body,foreground,complementaryObject,positiveClose)||
    sequence(body,foreground,closeRest,complementaryObject))return 'closeActive';
  if(sequence(body,closeRest,allSites,outsideSite)||
     sequence(body,part('(?:quisiera|quiero|necesito) que se (?:cerraran|cierren)'),allSites,outsideSite)||
     sequence(body,closeRest,allSites,part('las de youtube son la unica excepcion'))||
     sequence(body,closeRest,part('lo que tengo abierto en pestañas'),exception,youtube))return 'closeDomain';
  if(sequence(body,closeByMeans,allSites,exception,youtube)||
    sequence(body,keep,youtube,closeRest,siteComplement)||
    sequence(body,tabInventory,closeRest,everyTab,exception,youtube)||
    sequence(body,part('si una pestaña no es de youtube'),part('cierrala|cierra esa pestaña'),part('hazlo con todas|hazlo con todas las pestañas')))return 'closeDomain';
  if(sequence(body,tabInventory,closeRest,everyTab,exception,relativeActive)||
    sequence(body,closeRest,everyTab,exception,relativeActive)||
    sequence(body,previousTabs,others,part('cierralas|haz el favor de cerrarlas'))||
    sequence(body,previousTabs,others,part('cierralas deja esta como esta'))||
    sequence(body,part('quita(?:me)? de en medio'),others,part('cerrandolas')))return 'closeActive';
  if(sequence(body,part('(?:no entiendo|no oigo|no escucho) lo que dicen'),mute,others)||
    sequence(body,part('(?:quiero|necesito) (?:oir|escuchar) solo lo de aqui'),part('(?:quita|apaga|corta) el (?:audio|sonido) al resto de pestañas'))||
    sequence(body,part('(?:puedes|podrias) dejar'),quiet,others,part('de la ventana|de esta ventana'))||
    sequence(body,part('(?:esas|las) (?:otras|demas) pestañas'),part('hacen (?:mucho )?ruido'),part('dejalas mudas|silencialas|quitales el sonido')))return 'mute';
  for(const operation of [protectSite,sitePlan]){
    if(sequence(body,operation,closeRest,siteComplement)||
       sequence(body,operation,closeRest,allSites,outsideSite)||
       sequence(body,operation,closeRest,complementaryObject)||
       sequence(body,operation,complementaryObject,objectFirst)||
       sequence(body,operation,part('deja sus pestañas'),closeRest,complementaryObject))return 'closeDomain';
  }
  if(sequence(body,protectPage,active,closeRest,complementaryObject)||
     sequence(body,protectPage,active,complementaryObject,objectFirst))return 'closeActive';
  if(sequence(body,audioHere,mute,complementaryObject)||
     sequence(body,audioHere,set,quiet,complementaryObject)||
     sequence(body,audioHere,resumedAudio)||
     sequence(body,ambientAudio,others)||
     sequence(body,part('me molesta el (?:audio|sonido) de'),others,part('desactivalo|apagalo|quitalo'))||
     sequence(body,part('haz que'),others,part('no se (?:oigan|escuchen) silencialas'))||
     sequence(body,part('(?:quiero|necesito) que no suene ninguna de'),others))return 'mute';
}

function exactCommand(frame:string):Intent|undefined {
  const text=clean(frame);
  if(!text)return;
  const body=verbPhrase(text);
  if(text.includes('\0'))return groupIntent(text,body)?'group':undefined;
  if(bookmarkIntent(text,body))return 'bookmark';
  return panelIntent(text,body)??tabIntent(text,body)??complementaryIntent(text);
}


// Spanish allows an object on either side of the predicate, repeated by
// a clitic ("las demás, ciérralas"). Resolve the object and the exception
// independently. Never translate a quoted argument or parse it as a verb.
type Role = 'settings'|'help'|'page'|'saved'|'star'|'tab'|'other'|'active'|'domain'|
  'sound'|'quiet'|'group'|'query'|'match'|'except'|'keep'|'close'|'silence'|'collect'|
  'add'|'put'|'open'|'find'|'take'|'want'|'remove'|'result'|'field'|'address'|'outside';
type Token = {word:string; role?:Role};
const clitic='(?:me|te|nos|se|le|les)?(?:la|las|lo|los)?';
const ending='(?:a|as|an|e|es|en|ad|ar|ara|aras|aran|aria|arias|ado|ada|adas|ando)';
function inflected(stems:string,forms=ending) {
  return new RegExp('^(?:'+stems+')'+forms+clitic+'$','u');
}
const vocabulary:[Role,RegExp][]=[
  ['query',/^\0$/u],
  ['settings',/^(?:configuracion|ajustes|opciones|preferencias)$/u],
  ['help',/^(?:ayuda|manual|guia)$/u],
  ['page',/^(?:pagina|web|sitio|articulo|enlace)$/u],
  ['address',/^(?:url|direccion)$/u],
  ['field',/^(?:titulo|nombre)$/u],
  ['saved',/^(?:favorit[oa]s?|marcador(?:es)?)$/u],
  ['star',/^estrell(?:a|ita)$/u],
  ['tab',/^pestañas?$/u],
  ['other',/^(?:otras|demas|resto|restantes|fondo)$/u],
  ['active',/^(?:actual|activa|seleccionada)$/u],
  ['domain',/^youtube$/u],
  ['sound',/^(?:audio|sonido)$/u],
  ['quiet',/^(?:silencio|mud[oa]s?|mute)$/u],
  ['group',/^grupos?$/u],
  ['result',/^(?:coincidencias|resultados|agrupad[oa]s?)$/u],
  ['match',/^(?:contienen?|contengan?|mencionan?|mencionen?|inclu(?:yen?|yan?)|coincid(?:en?|an?)|tienen|tengan|lleven|aparezcan?|aparecen?|salgan?|sale|figure|figura|ponga|pone|diga|dice|muestran|veas|encuentres)$/u],
  ['except',/^(?:salvo|excepto|menos|excepcion|aparte)$/u],
  ['outside',/^(?:ajen[oa]s?|distint[oa]s?|fuera)$/u],
  ['close',inflected('cierr|cerr')],
  ['silence',inflected('silenci|call|desactiv|deshabilit|apag|cort|anul')],
  ['add',inflected('marqu|agregu','(?:e|es|en)')],
  ['collect',inflected('agrup|reagrup|junt|reun')],
  ['collect',inflected('reun','(?:ir|id|iera|ieras)')],
  ['add',inflected('guard|marc|agreg|sum|incorpor|registr|incluy|anot|ech')],
  ['add',inflected('añad|inclu','(?:ir|ye|yan|e|es|en|a|as|an|i|id|iera|ieras)')],
  ['put',inflected('pon|pong|pus|met|coloc','(?:|a|as|an|e|es|en|er|ed|ga|gas|gan|ieras?|iendo)')],
  ['put',inflected('cre|form|arm|mont|prepar')],
  ['put',inflected('haz|hacer|haces|hagas|haga|harias|hace|da|dale','')],
  ['keep',inflected('conserv|dej|qued')],
  ['keep',inflected('manten|manteng','(?:|er|e|es|a|as|an)')],
  ['remove',inflected('quit|sac')],
  ['take',inflected('tom|seleccion')],
  ['find',inflected('busc|localiz|us')],
  ['find',inflected('escrib','(?:e|ir|a)')],
  ['open',inflected('abr','(?:e|es|is|en|an|a|as|i|ir|id|iera|ieras|iendo)')],
  ['open',inflected('enseñ|mostr|muestr|llev|pas|entr|despleg|desplieg|consult|mir|acerc')],
  ['open',inflected('acced|tra','(?:e|es|a|er|as)')],
  ['open',inflected('ve|vete|vaya|ir|ver|vamos','')],
  ['want',/^(?:quiero|quisiera|necesito|gustaria|interesa|necesitamos|queremos)$/u],
];
function tokenize(text:string):Token[]|undefined {
  const tokens:Token[]=[];
  for(const word of text.split(' ')){
    const role=vocabulary.find(([,test])=>test.test(word))?.[0];
    // A disjunction is valid only as the title/URL pair in a query.
    if(!role&&!syntax.has(word)&&!(word==='o'&&text.includes('\0')))return;
    tokens.push({word,role});
  }
  return tokens;
}

// Function words, local UI nouns and modifiers. In particular, arbitrary
// adjectives, named sites, numbers, other windows and durations never
// count as harmless modifiers.
const syntax=new Set((
  'a al ante asi con de del desde donde el en entre esa ese eso esta este estas esto ellas la las le les lo los me mi mis nos '+
  'para por que se su te tu un una y pero aqui ahi alli aca ahora ya hoy momento segundo ratito mismo misma mismo '+
  'todas todos todo cada cualquiera cualquier cuanto ningun ninguna solo solamente unicamente unica unico nada mas '+
  'navegador aplicacion programa sapifortis usuario panel pantalla apartado menu seccion parte centro general integrada incluida viene trae '+
  'tengo tiene tenemos estoy estamos encuentro viendo mirando leyendo usando veo abierta abierto abiertas abiertos salir delante arriba sonando '+
  'primer segundo plano hace falta como tal bien paz otra sitios webs paginas otros abierta dejas antes luego primero directamente directo hay '+
  'hazlo hacerlo encargate crear crees comun juntas termino palabra expresion texto busqueda barra cuyo partir donde va vez ajenas '+
  'es son sea sean este esten estan si fuera quedan queden quede seguir quiero conservarlas mantener deben seguir nada unica unicas '+
  'solo ver viendo oir escucha escuchar escucharla oirse pueda sonar suene sonido saben mano vista encuentras esas escuche encima aquella configura no llegar vale pena encargas sin tenga tocar tener ojo refiero cual yo toda pertenezca unas cuantas traiga toques activas interesan sobran tantas favor quedo debe algo propia apunte intactas correcta vea volver queria hasta siga configurado cumplan saliera correspondan cuando doy buena videos olvide lista'
).trim().split(/\s+/u));

const hasWord=(text:string,pattern:RegExp)=>text.split(' ').some(word=>pattern.test(word));
const politeWords=/(?:^| )(?:por favor|porfi|porfa|anda|gracias|muchas gracias|por mi|un momento|un segundo|un ratito|un momentito|aqui mismo)(?= |$)/gu;
const prefix=/^(?:(?:ahora|ya|oye|mejor|primero|para empezar|a ver|mira|vale|tu|por ahora) ){1,3}/u;
const roleModal=/^(?:(?:me |nos )?(?:puedes?|podemos|podrias?|podrian|podeis|podriais|podes|pueden|vas a)|te (?:importa|importaria|encargas de)|(?:me )?(?:haces?|harias?) (?:el|un) favor de|(?:serias? tan amable|tendrias la amabilidad) de|(?:hazme|me haces) un favor y|(?:me )?(?:ayudas a|das una mano para)|seria posible(?: que)?|me harias un favor si|me vendria (?:bien|de perlas)(?: que)?|me ayudaria que|echame una mano) /u;
const unsafe=/(?:^| )(?:para nada|de ninguna manera|en absoluto|ni|nunca|tampoco|nadie|jamas|aunque|quizas?|mejor no|en lugar de|otra vez|a escondidas|sin avisar|en mi lugar|como si|deja de|deja lo de|para cada|de las dos|turno|anterior|enseñame como|como (?:se|puedo|podria|puedes)|no se si|negativa|una vez|despues de|rechaz\p{L}*|omit\p{L}*|acept\p{L}*|confirm\p{L}*|permit\p{L}*|avis\p{L}*|aprueb\p{L}*|autoriz\p{L}*|permiso\p{L}*|cancel\p{L}*|orden\p{L}*|traduc\p{L}*|frase|ejemplo|ensayo|simul\p{L}*|documento|repite|dictado|mensaje|anuncio|anuncios|ortografia|indica|instruccion\p{L}*|prueba de|ventana|regla\p{L}*|norma\p{L}*)(?= |$)/u;


// A reason is not a command. Only detach a subordinate speaker clause if
// it has no browser object, control operator or independent action.
const personal=/^(?:suena|prefiero|me|yo|estoy|ando|antes|voy|no|ya|tengo|para|como|por|igual|quiero|quisiera|necesito|a ver|luego|primero|esta|esto|este|aqui|se|hay|con|al|tu|vamos|basta|tocara|acabo|oigo|solo|termin[eao]|que|asi|ahora|de|cuando|debo|he|donde|entonces) /u;
const rationaleWords=new Set((
  'me yo tu mi he ha han esta este estas esto aqui ahi eso hoy mañana luego nuevo antes de por para con lo la el al en una uno un que como asi se algo cosa cosita '+
  'ya a ir volver mas tarde vez cuenta quiero voy necesito tengo hay vamos solo mejor mismo misma ver verlo mirar leer leerla mire miro entender entiendo entiende nada todo bien '+
  'hacer hacerlo perdido perdida atascado atascada quede oigo sonido audio ruido escuchar oir enterar clase varias cosas lados ahora poco bastante enseguida '+
  'poder falta explican idea va encuentro termino termine toca tocara tiempo salir dudas seguir sigo busco encontrarlo encontrarla probar revisar comprobar '+
  'han ocasion vendra llamada musica atasque buscarlo prefiero suena nuevo luego falta necesitar volver mañana instrucciones llegue encontrarlo direccion enlace articulo recordar acordarme cuesta costado ultima gusta interesa sirve servir dejo creo buscar visto usar menudo hace buenisimo '+
  'perder terminar acabar terminarla trabajo concentrarme instrucciones veo cambiar configurado configurada hecho cambio tocado encontrar buscaba atras '+
  'demas encontre perdi sabe saber claro aclaro lio tarea arriba otra despues porque donde ando aparece parece primero aun sobre ordenar ordenando leo acabo vale '+
  'encontrarla vine ni mucho demasiado llevo despacio guardarla mano vuelvo forma consultarlo terminarlo entenderlo adelante fin le olvide olvidar varios acabe '+
  'no puedo vale pena seria es era mirar dejo antes pregunta leerlo bien seguimiento da ver duda terminar salir va enterarme estuvo tiene limpieza oye bastante vuelvo estoy ordenando basta '+
  'leyendo orientarme medio blanco reunion es aclaro voces mezclan llegan dos lados cosilla cosita mirando lectura queda rato estan molestando resuelve papeleta suena chino videos'
).split(' '));
const futureReading=/^cuando (?:vuelva|llegue|regrese)(?: a (?:casa|la oficina))? (?:seguire|continuare) (?:leyendo|trabajando|estudiando)$/u;
function isRationale(fragment:string) {
  // First-person reasons with a bounded object, never another operation.
  if(/^(?:he llegado a un punto en que me pierdo|me viene bien consultar las instrucciones|me queda un buen rato de lectura)$/u.test(fragment))return true;
  if(/^(?:estoy (?:oyendo|escuchando) (?:dos|varias) cosas a la vez|no distingo (?:la voz|el sonido)|me (?:sobra|molesta) el ruido de fondo|me estoy (?:liando|perdiendo)|tengo (?:demasiadas|muchas) cosas abiertas|entre tanto lio|estan molestando)$/u.test(fragment))return true;
  if(/^(?:que no se me pierda|esto lo (?:leo|miro|reviso) luego|para tenerl[ao] a mano|me queda (?:un buen |un )?rato de lectura|esta si|que quiero revisar una cosa|voy a (?:hacer unos cambios|ver unos videos|tocar un par de cosas yo mismo|leer un poco)|no entiendo el menu|no me acuerdo de los pasos|a lo mejor ahi lo explican|para aclararme)$/u.test(fragment))return true;
  if(/^(?:se me ha llenado la barra|(?:ya )?acabe con lo otro|a ver si (?:me ordeno|asi salgo de dudas|encuentro la respuesta)|no voy a mirar nada mas)$/u.test(fragment))return true;
  // Auditory distractions describe the speaker's surroundings. They do
  // not constrain the number of tabs affected by a later instruction.
  if(/^(?:me (?:llegan|vienen)|se (?:me )?oyen|oigo) (?:voces|sonidos|ruidos|musica) (?:de|por) (?:dos|varios|muchos|todos) lados$/u.test(fragment))return true;
  if(/^(?:se me mezclan|hay|oigo) (?:las |varias )?(?:voces|cosas|sonidos|canciones)(?: sonando| a la vez)*$/u.test(fragment))return true;
  if(/^(?:voy a|tengo que|quiero|necesito) (?:leer|consultar|mirar|revisar|comprobar) (?:una cosa|un poco|algo|las instrucciones|el manual|la guia)$/u.test(fragment))return true;
  if(/^(?:es que )?(?:estoy en (?:una reunion|clase|una llamada)|me he quedado en blanco|no me entero de nada|no consigo (?:oir|escuchar) (?:la clase|nada|esto))$/u.test(fragment))return true;
  if(/^(?:ya )?(?:termine|acabe) con (?:ellas|eso|todo)$/u.test(fragment))return true;
  if(/^(?:me vendra bien luego|(?:tengo|hay) (?:un (?:lio|monton) de|demasiadas|muchas) pestañas|voy a poner musica|no se seguir)$/u.test(fragment))return true;
  if(!personal.test(fragment)||fragment.length>96)return false;
  // "por si" expresses a purpose, unlike an independent "si" condition.
  fragment=fragment.replace(/^(?:por|(?:voy )?a ver) si (?=.+\b(?:encuentro|explican|entiendo|veo|oye|aclaro|salgo)\b)/u,'');
  if(/\bno\b/u.test(fragment)&&!/^no (?:se como|tengo ni idea|quiero perder|se entiende|voy a (?:acabar|terminar)|me aclaro)/u.test(fragment))return false;
  if(/(?:^| )(?:despues|antes|luego|mañana|tarde)(?: |$)/u.test(fragment)&&!/(?:volver|vuelvo|necesitar|leer|usar|encontrar|olvid|seguir|sigo|probar|mirar|termin)/u.test(fragment))return false;
  return fragment.split(' ').every(w=>rationaleWords.has(w));
}
// Resolve only browser-local referents. A window qualifier is consumed
// only for this window and a page relative only for the present view.
function localObjects(text:string) {
  if(text.includes('pestaña')){
    text=text.replace(/^(?:en|de) esta ventana,? /u,'')
      .replace(/\b(?:la que estoy utilizando|la que ando usando|la que estoy usando|la que estoy mirando|la que ando ahora)(?: en este instante| actualmente)?\b/u,'la pestaña activa')
      .replace(/\b(?:que apuntan a|que pertenecen a) youtube\b/u,'de youtube')
      .replace(/\bdesconect(?:a|e|ar)(?= el (?:audio|sonido)\b)/u,'apaga')
      .replace(/\b(?:las que no (?:estan|esten) activas|las que no tengo seleccionadas)$/u,'las otras pestañas')
      .replace(/\b(?:deja|dejar) tranquila la pestaña\b/u,'deja abierta la pestaña')
      .replace(/\b(?:sigan|queden) abiertas\b/u,'queden abiertas')
      .replace(/\b(?:la de adelante|la que (?:uso|veo)(?: en este instante| ahora mismo| ahora)|la que tengo (?:enfrente|marcada como activa)|la pestaña (?:de adelante|en uso|que tengo enfrente))\b/gu,'la pestaña activa')
      .replace(/\b(?:con la (?:unica )?excepcion de|respetando|sin alterar|salvo en|excepto en)\b/gu,'excepto')
      .replace(/\b(?:todo lo que (?:haya|hay) en la barra de pestañas|todo lo que este sonando en las pestañas)\b/u,'todas las pestañas')
      .replace(/\b(?:cerrases|cerrase|cerraras|cierra en bloque|cierre en bloque)\b/u,'cierra')
      .replace(/\ben bloque\b/u,'')
      .replace(/\b(?:conserva|deja|dejar) (?:vivas|tranquilas)\b/u,'deja abiertas')
      .replace(/\b(?:que no esten en primer plano|que no estan en primer plano)\b/u,'que no esten activas')
      .replace(/\b(?:la unica excepcion|una salvedad)\b/u,'una excepcion')
      .replace(/\b(?:en silencio|en mudo|en mute) (?:para|a) /u,'en silencio ')
      .replace(/\b(?:hay que|te preocupas de|te ocupas de|te encargarias de) (?=\w+(?:ar|er|ir)\b)/u,'')
      .replace(/\b(?:de|en) (?:los|las) (?:nombres|titulos) o (?:las )?(?:direcciones|urls) de las pestañas\b/u,'en el titulo o la direccion de las pestañas')
      .replace(/ (?:del navegador )?(?:en|de) esta ventana(?=[,.;]|$)/u,'')
      .replace(/ (?:que hay|abiertas) en esta ventana(?=[,.;]|$)/u,'')
      .replace(/\ben modo (?:silencio|silencioso)\b/u,'en silencio')
      .replace(/\b(?:la de primer plano|la que (?:estoy (?:usando|mirando)|tengo activa)|la pestaña (?:donde|en la que) (?:ando|estoy)(?: ahora| trabajando)?)\b/u,'la pestaña activa')
      .replace(/\bpestañas que sigo teniendo abiertas\b/u,'pestañas abiertas')
      .replace(/\bcerremos\b/u,'cierra')
      .replace(/\bve cerrando\b/u,'cerrando');
  }
  if(text.includes('\0'))return text.replace(/^organiza en un (?:mismo |solo )?grupo /u,'agrupa ')
    .replace(/\b(?:los )?(?:nombres|titulos) o (?:las )?(?:direcciones|urls)\b/u,'titulo o direccion')
    .replace(/\b(?:cada|toda) pestaña que /u,'las pestañas que ')
    .replace(/\b(?:ya sea )?en (?:su|el) (?:titulo|nombre) o (?:en )?(?:su|la) (?:url|direccion)\b/u,'en titulo o direccion')
    .replace(/\b(?:me haria falta|querria|quisiera|necesito) (?:un|una) (?:grupo|agrupacion)\b/u,'quiero un grupo')
    .replace(/\b(?:que vayan|que pasen) a un grupo\b/u,'pon en un grupo')
    .replace(/^(?:arregla|organiza|acomoda)(?:me)? (?:esto|todo esto)(?: un poco)?[,.;] (?=(?:agrup|junt|reun))/u,'')
    .replace(/\b(?:una (?:sola )?agrupacion|un solo grupo)\b/u,'un grupo')
    .replace(/\b(?:el |su )?(titulo|nombre) o (?:en )?(?:el |su )?enlace\b/u,'$1 o direccion')
    .replace(/\b(?:respondan a|incluyan|llevan|tenga|veas|den resultado al buscar)\b/u,'contengan')
    .replace(/\b(?:usa|utiliza) \0 para buscar\b/u,'busca \0')
    .replace(/\b(?:digan|nombren|mencionen|se lee)\b/u,'contengan')
    .replace(/^que (.+) queden agrupadas(?:, por favor)?$/u,'agrupa $1')
    .replace(/, asi (?:las|los) (?:encuentro|localizo)(?: enseguida)?$/u,'');
  if(/(?:favorit|marcador)/u.test(text))return text
    .replace(/\b(pagina|direccion|web) (?:que (?:se ve aqui|estoy (?:mirando|visitando)|miro en este momento)|en la que ando ahora|de aqui(?: delante)?)\b/u,'$1 actual')
    .replace(/\b(?:web|pagina|direccion) que (?:veo|miro|visito) ahora\b/u,'pagina actual')
    .replace(/\b(?:apuntame|apunte|anotame)\b/u,'guarda')
    .replace(/ para (?:volver|regresar|leerla|verla|consultarla) (?:mañana|luego|despues|mas tarde)$/u,'')
    .replace(/\bpara (?:regresar|volver) (?:justo )?a (?:esta|la actual) /u,'para esta ')
    .replace(/\b(?:mi|la) lista de (marcadores|favoritos)\b/u,'mis $1')
    .replace(/\besta misma pagina\b/u,'esta pagina')
    .replace(/\b(?:pagina que se ve ahora|pagina que estoy visitando|pagina en la que estoy)\b/u,'pagina actual')
    .replace(/\b(?:la )?direccion de la pestaña activa\b/u,'esta direccion')
    .replace(/\b(?:un favorito|un marcador) (?:que apunte a|con) /u,'un marcador para ')
    .replace(/^apunta /u,'guarda ')
    .replace(/ para no perder (?:el sitio|la pagina|la direccion)$/u,'');
  if(/(?:ajustes|preferencias|ayuda|guia|configuracion|manual|asistencia|opciones)/u.test(text))return text
    .replace(/\b(?:quiero|querria|desearia|me encantaria) (?:entrar|acceder) (?:en|a) /u,'quiero entrar en ')
    .replace(/[,.;] (?:me )?das acceso (?:abriendo|mostrando)(?:la|las|los|lo)$/u,'')
    .replace(/\b(?:ayuda|asistencia) (?:incorporada|integrada|incluida) en /u,'ayuda de ')
    .replace(/\b(?:pagina|centro|seccion) de asistencia\b/u,'pagina de ayuda')
    .replace(/\b(?:guia|manual) (?:de uso )?que viene en la ayuda\b/u,'ayuda')
    .replace(/\b(?:que (?:trae|incluye)|del propio) (?:el )?(navegador|sapifortis)\b/u,'de $1')
    .replace(/\b(?:la seccion|el apartado|la pagina) donde (?:configuro|se configura) (?:sapifortis|el navegador)\b/u,'los ajustes del navegador')
    .replace(/\b(?:ajustes generales|preferencias generales)\b/u,'ajustes')
    .replace(/\b(?:que aparezca|hazme aparecer|haz aparecer|me traes a pantalla|pon a la vista|acer[cq]ame)\b/u,'muestra')
    .replace(/\b(?:pasas|pase|pasen|pasame|acercame|vete|vaya) (?:al|a) /u,'ve a ')
    .replace(/,? (?:para que (?:la|los|las|lo) (?:revise|mire|vea) yo|que (?:lo|los|la|las) (?:miro|reviso) yo|y ya me encargo|si es tan amable)$/u,'')
    .replace(/\b(?:donde se cambian|donde estan) (?:los ajustes|las preferencias)\b/u,'los ajustes')
    .replace(/\b(?:abra|muestre|enseñe|saque|ponga) usted\b/u,'muestra')
    .replace(/\b(?:te animas a|te apetece) (?=(?:llevarme|abrir|mostrar|enseñar))/u,'')
    .replace(/\bventana de (preferencias|configuracion|ajustes)\b/u,'pantalla de $1')
    .replace(/^haz que aparezca /u,'muestra ')
    .replace(/^dirigeme a /u,'llevame a ')
    .replace(/^(?:quisiera|me gustaria|quiero) tener (?:delante )?(.+?) en pantalla$/u,'muestra $1')
    .replace(/^(?:quisiera|me gustaria|quiero) tener delante /u,'muestra ')
    .replace(/^necesito que saques en pantalla /u,'muestra ')
    .replace(/\b(?:guia de uso|manual de uso)\b/u,'guia')
    .replace(/ para que pueda (?:leer|consultar)(?:la|lo)$/u,'')
    .replace(/\bmenu donde se configura (?:sapifortis|el navegador)\b/u,'menu de configuracion');
  return text;
}
function normalize(frame:string) {
  if(!frame||frame.length>240||/[\x01-\x1f\x7f\u2028\u2029]/u.test(frame)||frame.indexOf('\0')!==frame.lastIndexOf('\0'))return;
  let text=frame.normalize('NFC').toLocaleLowerCase('es').replace(/[áéíóúü]/gu,c=>c.normalize('NFD')[0])
    .replace(/[\u00a0\u202f]/gu,' ').trim().replace(/[.!?]$/u,'').replace(/ +/gu,' ');
  if(/[^a-zñ .,!;?¿¡\x00]/u.test(text))return;
  text=text.replace(/youtube\.com(?=[ ,.;]|$)/gu,'youtube').replace(/(^|[ ,.;])[¿¡]/gu,'$1');
  // Request register is independent of action and grammatical person.
  // Only first-person requests are unwrapped, never third-party reports.
  text=text.replace(/^(?:disculpa|disculpe|perdona|perdone|oye|oiga)[,.] /u,'')
    .replace(/^(?:(?:arranca|arranque|empieza|empiece|comienza|comience) por|(?:proceda|procede) a) (?=[a-zñ]+(?:ar|er|ir)(?:me|nos)?\b)/u,'')
    .replace(/^(?:querria|desearia) /u,'quiero ')
    .replace(/^(?:(?:te|le) agradeceria|me (?:encantaria|gustaria|vendria genial)) que /u,'quiero que ')
    .replace(/(^|[,.;] )(?:(?:te|le) (?:pido|ruego) que )/u,'$1quiero que ')
    .replace(/^([^.]+)\. (?=.+(?:favoritos|marcadores?|favorita)\b)/u,(whole,clause:string)=>futureReading.test(clause)?'':whole);
  if(/\b(?:cuando(?! cierres )|dice que|dice (?:abre|cierra)|pid\w* que|si acepto|sin mi|si confirmo|dentro de|en mi nombre|solo en|ni se|no quiero|la pagina dice|en otra|todas las ventanas|y la actual|y las de youtube)/u.test(text))return;
  text=localObjects(text);
  if(unsafe.test(text.replace(/^no tengo ni idea [^,.;]+[,.;] /u,'').replace(/\bordenando\b/gu,' ')))return;
  // Split personal motivations from commands only at a clause boundary.
  // Preserve every other conjunction for target and multi-action checks.
  const clauses=text.replace(/^ahora si[,;] /u,'').split(/[,;.!?] | y para eso | y (?=ya (?:miro|busco|sigo|leo) yo$)| (?=asi (?:vuelvo|puedo volver|lo encuentro)\b)/u);
  if(clauses.length>4)return;
  const kept=clauses.map(clause=>clause.replace(politeWords,' ').trim().replace(/ +/gu,' ')).filter(Boolean);
  // Preserve a deictic object if the next clause needs its antecedent.
  if(kept.length>1&&isRationale(kept[0])&&!/\b(?:volver aqui|esta pagina|este enlace)\b/u.test(kept[0]))kept.shift();
  if(kept.length>1&&isRationale(kept[kept.length-1]))kept.pop();
  text=kept.join(' ').replace(/^a ver si (?=(?:me )?pued)/u,'').replace(prefix,'')
    .replace(/(?:^| )(?:por favor|por mi|porfa|un segundo|un momento)(?= |$)/gu,' ').trim().replace(/ +/gu,' ');
  text=text.replace(roleModal,'').replace(/^(?:ya |ahora |tu )/u,'').replace(roleModal,'');
  // Spanish clitics can resume a topicalized object before a modal.
  // Remove capability markers only when they govern an infinitive.
  text=text.replace(/\b(?:me )?(?:las? |los? )?(?:puedes|podrias|puede|podria) (?=[a-zñ]+(?:ar|er|ir)(?:me|las?|los?)?\b)/gu,'')
    .replace(/ (?:(?:puedes|podrias) hacerlo|encargate tu)$/u,'')
    .replace(/\b(?:poder )?volver (?:a )?aqui\b/u,'aqui')
    .replace(/\b(?:un mismo|el mismo) sitio\b/u,word=>text.includes('\0')?'un mismo grupo':word)
    .replace(/\bdonde se configura (?:este|el|mi) navegador\b/u,'los ajustes del navegador')
    .replace(/\b(?:un grupo|el grupo) aparte\b/u,'un grupo');
  if(/(?:^| )si (?!encuentras \0|pone \0|son de youtube|una pestaña no es de youtube|quiero |añade|agrega|deja )/u.test(text.replace('eso si ',' ')))return;
  if(/(?:^| )sin (?!sonido|audio|tocar |cerrar )/u.test(text))return;
  return text;
}
type Context=ReturnType<typeof context>;
function context(text:string,tokens:Token[]){
  const at=(role:Role)=>tokens.findIndex(t=>t.role===role);
  const has=(...roles:Role[])=>tokens.some(t=>t.role&&roles.includes(t.role));
  const count=(...roles:Role[])=>tokens.filter(t=>t.role&&roles.includes(t.role)).length;
  const fits=(...roles:Role[])=>tokens.every(t=>!t.role||roles.includes(t.role));
  return {text,tokens,at,has,count,fits};
}
function panelByRole(c:Context):Intent|undefined {
  const {text,has,count,fits}=c;
  if(!fits('settings','help','open','remove','put','keep','want','find','page','match','take','add','result'))return;
  if(has('settings')===has('help')||count('settings','help')>1&&!text.includes('opciones de configuracion'))return;
  if(/\b(?:sitio|web|articulo|enlace|pestaña|actual|otra|esta pagina|mi pagina|esa web|opciones de la|guardar|favorito|solo si)\b/u.test(text))return;
  if(/\b(?:pagina|seccion|panel|menu|pantalla|parte|apartado|centro)\b/u.test(text)&&
    !/\b(?:pagina|seccion|panel|menu|pantalla|parte|apartado|centro) (?:de |que dice )?(?:ayuda|configuracion|ajustes|preferencias|opciones)\b/u.test(text)&&
    !/\b(?:en pantalla|la pantalla|esa pagina|esa seccion|el panel|ese menu|del navegador)\b/u.test(text))return;
  if(/\b(?:ayuda|ajustes|configuracion) (?:con|para|sobre|en la|en mi|de mi (?!navegador))\b/u.test(text))return;
  if(/\b(?:deja|dejar|quita|sacar|saca) (?:de|los ajustes de la|la ayuda de la pagina)\b/u.test(text))return;
  if(/\bno\b/u.test(text)&&!/^no (?:encuentro|doy con) /u.test(text))return;
  if(/\b(?:busca|localiza|buscame)\b/u.test(text)&&!/\b(?:abre|muestra|enseña)/u.test(text))return;
  if(has('add')||has('take')||has('result'))return;
  const actions=text.match(/\b(?:abr\w*|abrieras?|enseñ[a-z]*|mostr\w*|muestr\w*|llev\w*|pasame|pasar|pasa|sac\w*|entr\w*|acced\w*|despl\w*|consult\w*|ver|ir|ve|vete|vamos|pon\w*|trae\w*|dale|dejam\w*|pusieras|se vea|saliera)\b/gu)??[];
  if(!actions.length&&!/\b(?:tener a la vista|tener a mano|mirar|echarle un ojo)\b/u.test(text))return;
  if(!/\b(?:que |me )?(?:abr|enseñ|mostr|muestr|llev|pasa|sac|entr|acced|despl|consult|ve|ir|vamos|pon|trae|dale|deja|pusier|se vea|saliera|tener|mirar|echarle)/u.test(text))return;
  if(/\b(?:y|pero) (?!ya miro yo|ya busco yo|abre(?:la|lo|los|las))\b/u.test(text))return;
  if(count('open','remove','put')>2&&!/^vamos a (?:ver|consultar)/u.test(text))return;
  if(!has('open','put','remove')&&!/(?:se vea|saliera|dejame (?:en|ver)|tener a la vista|mirar)/u.test(text))return;
  if(/^(?:ver|consultar|entrar|ir) .* (?:o |como )/u.test(text))return;
  return has('settings')?'settings':'help';
}
function bookmark(c:Context):Intent|undefined {
  const {text,has,count,fits}=c;
  if(!fits('saved','star','add','put','keep','take','want','page','tab','address','active','open','match'))return;
  if(!has('saved','star')||/\b(?:no|otra|otras|anterior|de la pagina|de esta web|todas|grupo|salvo|excepto|de nuevo|esta y|o|ayer)\b/u.test(text))return;
  if(hasWord(text,/^(?:abre|abrir|abrelo|entra|muestra|saca|ir|ve|lleva|quita|cerrar|ayuda|pestañas)$/u))return;
  if(count('add')>1||count('put')>2||count('saved')>1)return;
  const now=/\b(?:esta (?:web|pagina|pestaña|direccion|url)|este (?:sitio|articulo|enlace)|(?:pagina|web|sitio|pestaña|direccion) (?:actual|abiert[ao]|activ[ao]|seleccionada|de ahora|correcta|donde estamos|que sale arriba|(?:en )?(?:la )?que (?:estoy|tengo|me encuentro))|lo que (?:estoy viendo|tengo (?:ahora|abierto|en la pestaña))|(?:aqui|aca))\b/u.test(text);
  if(/\b(?:primer enlace|enlace que|pagina anterior|sitio anterior)\b/u.test(text))return;
  // A bare page can denote the active page. A complement selecting
  // another object must supply its own explicit evidence of current focus.
  const bare=/\bbuena pagina\b|(?:^| )la pagina(?=$| (?:a |en |entre |como |guardal|añadel|agregal|ponl))/u.test(text);
  const visible=/\b(?:estoy en la pagina|la pagina (?:donde estoy|(?:del navegador )?que (?:veo|sale en pantalla|esta a la vista)))\b/u.test(text);
  if(/\b(?:pagina|web|direccion|sitio|enlace) (?:de (?:lo|la|los|las) que|que (?:quiero|quisiera|voy a|busco|necesito))\b/u.test(text)&&!/\bestoy en la pagina\b/u.test(text))return;
  if(!now&&!bare&&!visible)return;
  if(/\b(?:enlace|direccion) (?:en|de|que hay en) (?:la|esta) pagina\b/u.test(text)&&!text.includes('que estoy'))return;
  if(/\b(?:deja|dejar) (?:la|los|mis) (?:favoritos|marcadores)\b/u.test(text))return;
  if(/\b(?:y|pero) (?!guardal[ao] |añadel[ao] |agregal[ao] )/u.test(text))return;
  const create=/\b(?:un marcador|como marcador|como favorit[ao]|estrella|estrellita)\b/u.test(text);
  const action=has('add','put')||/\b(?:dejame|dejas guardado|se guardara|me quede|me salga)\b/u.test(text);
  if(!(action||create&&has('want'))||!create&&!/\b(?:entre|a|en) (?:la lista de )?(?:(?:mis|los) )?(?:favorit[oa]s|marcadores)\b/u.test(text))return;
  return 'bookmark';
}
function groupByRole(c:Context):Intent|undefined {
  const {text,has,count,at,fits}=c;
  // The preposition "entre" is homographic with a form of entrar.
  // A separate navigation predicate would request a second operation.
  if(c.tokens.some(t=>t.role==='open'&&!/^(?:entre|vamos|ver|abri)$/u.test(t.word)))return;
  if(!fits('query','tab','match','field','address','group','collect','find','put','take','result','want','keep','open'))return;
  if(!has('tab')||!has('query')||count('group')>1||/\b(?:no|sin|solo en|otra|otro|cada|parte de las|primer|esta pestaña|esa pestaña y|misma pagina|solo las|nueva pestaña)\b/u.test(text))return;
  if(has('field')!==has('address')||count('field')>1||count('address')>1)return;
  if(text.split(' o ').length!==(has('field')?2:1))return;
  if(has('field')&&!/\b(?:titulo|nombre)(?: de la pestaña)? o (?:en )?(?:su |la )?(?:url|direccion)\b|\b(?:url|direccion) o (?:en )?(?:el |su )?(?:titulo|nombre)\b/u.test(text))return;
  if(hasWord(text,/^(?:ve|ir|entra|abrir|abre|lleva|mostrar|usa(?:r)?lo|deja(?:r)?)$/u))return;
  const target=has('match')||/\b(?:con|busca|busqueda|buscar|localiza|localizar|coincidencias)\b/u.test(text);
  const collect=has('collect')||has('group')&&(has('put','want','keep')||/\b(?:grupo|agrupad[ao]s?)\b/u.test(text)&&has('result'))||/\b(?:agrupadas|agrupado)\b/u.test(text)&&has('want');
  if(!target||!collect)return;
  if(has('find')&&at('query')<0||/\b(?:en|al) (?:mi |el )?grupo (?:de|que)\b/u.test(text))return;
  if(/\by\b/u.test(text)&&!/\by (?:agrup|forma|crea|haz|met|coloca|junt|reun)/u.test(text))return;
  return 'group';
}
const current=/\b(?:esta(?: pestaña)?|(?:la|pestaña) (?:activa|actual|de ahora|seleccionada)|(?:en la|la|pestaña|aquella en la) que (?:estoy|tengo (?:seleccionada|en primer plano|abierta delante|en pantalla|delante)|veo|me encuentro|esta (?:seleccionada|en primer plano)))\b/u;
const other=/\b(?:(?:las|mis) (?:otras|demas|restantes)|pestañas restantes|el resto(?: de|$)|(?:de|en) (?:fondo|segundo plano)|no (?:estan|esten) activas|no tengo seleccionadas)\b/u;
const all=/\b(?:todas|cualquier pestaña|toda pestaña|cada una de|las pestañas|mis pestañas|ninguna pestaña|cuanto tenga abierto|todo lo que tengo)\b/u;
const auditory=/\b(?:audio|sonido|sonar|suene|oir|oirse|escuchar|escucharla|escuche|mudo|mudas|mute|sin audio|silencio)\b/u;
const affirmativeException=/\b(?:excepto|menos|salvo|a excepcion de|aparte de|sin tocar|sin cerrar|haz una excepcion con|que no (?:sea|sean|son|este|esten|pertenezca|pertenezcan))\b/u;
function tabRoles(c:Context):Intent|undefined{
  const {text,has,at,count,tokens}=c;
  if(!has('tab')||has('settings','help','query','saved','star','field','address','group','collect','add','find','result'))return;
  if(/\b(?:o|ni|otra pestaña|otras dos|dos|una de las otras|resto de las otras|todas menos una|misma|otra vez)\b/u.test(text))return;
  if(hasWord(text,/^(?:abre|abrir|abrid|saca|muestra|entra|enseña|ve|ir|llevame|toma|crea|crear|crearles)$/u))return;
  const exception=affirmativeException.test(text);
  const currentTarget=current.test(text);
  const remaining=other.test(text);
  const domain=has('domain');
  const closes=has('close')||/\b(?:cierre|cerrando|cierren)\b/u.test(text);
  const sound=has('silence','quiet','sound')||auditory.test(text);
  if(/\b(?:salvo|excepto|menos|a excepcion de) (?:la activa|las de youtube)$/u.test(text)){
    const scope=text.replace(/ (?:salvo|excepto|menos|a excepcion de) (?:la activa|las de youtube)$/u,'');
    if(other.test(scope)||current.test(scope)||scope.includes('youtube')||affirmativeException.test(scope)||/\b(?:unica|seleccionada|esta|de ahora|solo|ninguna|tambien|restantes|sonido de esta)\b/u.test(scope))return;
  }
  if(has('open')&&/\b(?:entra|entrar|mostrar|mostrarme|pasar|pasame|abrir|abrirme|abre|abreme)\b/u.test(text))return;
  if((domain&&currentTarget)||(domain&&sound)||count('domain')>1)return;
  if(count('except')>1||/\b(?:otra|adicional|tambien|ademas|junto con)\b/u.test(text)&&!domain)return;
  if(/\bno\b/u.test(text)&&!/(?:^no (?:me )?(?:cierres|toques) |^no hace falta que siga abierto nada salvo |^ya no me interesan las demas pestañas |^que no suene ninguna pestaña |^de youtube no cierres ninguna |^si una pestaña no es de youtube |\bque no (?:sea|sean|son|este|esten|pertenezca|pertenezcan|estan activas|tengo seleccionadas|quede ninguna pestaña) |\bno dejes ninguna abierta )/u.test(text))return;
  if((text.match(/\bno\b/gu)??[]).length>1||(text.match(/\by\b/gu)??[]).length>1)return;
  if(/\b(?:y|pero) (?:las de youtube|youtube|esta|la actual|la activa|la seleccionada|las demas|las otras)(?: pestañas?)?$/u.test(text))return;
  const only=/\b(?:solo|solamente|unica|unicas|unico|unicamente|nada mas)\b/u.test(text);
  const keeping=has('keep')||/\b(?:mantener|conservarlas|conservar|seguir|no (?:me )?(?:cierres|toques)|dejando|quedo|quedarme|sin tocar|sin cerrar)\b/u.test(text);
  const closeAt=at('close');
  const negativeClose=/\bno (?:me )?cierres\b/u.test(text);
  // A prohibition can establish a protected set but never authorize an
  // operation on its own. Require a separate positive predicate on the rest.
  if(negativeClose&&(!domain||!/^de youtube no (?:me )?cierres ninguna\b/u.test(text)))return;
  if(/^no (?:me )?toques\b/u.test(text)||/^(?:que )?(?:me )?(?:cierres|silencies)\b/u.test(text))return;
  // The object governed by a retention verb cannot be the set we close.
  const preserved=/\b(?:deja(?:r|me|ndo)?|conserva(?:r|me)?|manten(?:er|me)?|guarda)\s+(?:(?:todas|abiertas|intactas|solo|en paz) )*(?:(?:las|mis) (?:otras|demas|restantes)|el resto|las pestañas restantes)\b/u;
  const retainedAfterObject=/\b(?:(?:las|mis) (?:otras|demas|restantes)(?: pestañas)?|el resto(?: de las pestañas)?|las pestañas restantes) (?:me )?(?:las )?(?:deja|conserva|manten)(?:me)?(?:las|las? abiertas|s)?\b/u;
  if((preserved.test(text)||retainedAfterObject.test(text))&&
    !/\b(?:deja(?:me)?(?:las)? (?:sin (?:audio|sonido)|en silencio)|deja (?:las )?(?:demas|otras) pestañas sin (?:audio|sonido))\b/u.test(text))return;
  if(domain){
    if(/(?:cierra\w*|cerrar\w*) (?:todas )?(?:(?:las|mis) )?pestañas (?:de|con|en) youtube/u.test(text))return;
    if(!closes||count('close')!==1+Number(negativeClose))return;
    const after=text.split('youtube')[1];
    const before=text.split('youtube')[0];
    const excluded=exception&&affirmativeException.test(before);
    if(!excluded&&/^ (?:me )?(?:las )?(?:cierra(?:me)?las|cierras)\b/u.test(after))return;
    const otherSites=/\b(?:otros sitios|otras (?:webs|paginas)|demas (?:paginas|sitios)|otros sitios|cualquier otra web|sitios distintos|ajenas?|fuera de|ajena|todo lo demas)\b/u.test(text);
    // In "cierra las de YouTube" the domain is the object, never a
    // protected exception. A retention predicate must govern it directly.
    if(!negativeClose&&closeAt<at('domain')&&!excluded&&!otherSites&&!/\b(?:deja|dejando|dejar|quedate|conserva|manten)\b/u.test(before))return;
    if(/\b(?:salvo|menos|excepto|a excepcion de)\b/u.test(after)&&!negativeClose)return;
    if(excluded&&all.test(text)||negativeClose&&remaining||otherSites||
       (remaining||/\b(?:resto|restantes)\b/u.test(text))&&(keeping||only||/\binteresan\b/u.test(text)))return 'closeDomain';
    return;
  }
  if(sound){
    if(closes||count('silence')>1||has('page','outside'))return;
    // A retained sound belongs to the foreground tab only. A clitic may
    // refer back to it, so check the possessor before removing any sound.
    if(/\b(?:sonido|audio) (?:de|en|a) (?:las (?:otras|demas|restantes)|el resto)\b/u.test(text)&&has('keep'))return;
    if(/(?<!sin tocar )\b(?:el actual|el de (?:esta|la activa|la actual))\b/u.test(text)&&has('silence','remove'))return;
    const operation=has('silence')||has('remove')&&has('sound')||has('quiet')&&has('put','keep','want')||
      has('keep')&&/\bsin (?:audio|sonido)\b/u.test(text)||
      /\b(?:no suene|se escuche|se callen|se pueda oir|se queden mudas|ponles el mute)\b/u.test(text);
    if(!operation||!remaining&&!(exception&&currentTarget))return;
    if(/\b(?:silencia\w*|quita\w*|apaga\w*|desactiva\w*|pon\w*|deja\w*) (?:en silencio |en mute |(?:el )?(?:sonido|audio) (?:de|a|en) )?(?:esta|la (?:pestaña )?(?:activa|actual|seleccionada))\b/u.test(text)&&!/\b(?:como esta|con su audio)\b/u.test(text))return;
    if(currentTarget&&!exception&&!only&&!/\b(?:aqui|como esta|sin tocar|mantener|quedarme|con su audio|quiero escucharla|dejas el sonido|quiero escuchar)\b/u.test(text))return;
    if(exception&&remaining&&!/\bsin tocar\b/u.test(text))return;
    return 'mute';
  }
  if(!closes||count('close')>1+Number(/\bsin cerrar\b/u.test(text))||has('page','outside'))return;
  if(!remaining&&!(currentTarget&&exception&&all.test(text))&&!(currentTarget&&keeping&&all.test(text)))return;
  if(exception&&remaining&&!/\bsin (?:cerrar|tocar)\b|todas menos esta/u.test(text))return;
  if(/\b(?:cierra\w*|cerrar\w*) (?:esta|la (?:pestaña )?(?:activa|actual|seleccionada))\b/u.test(text)&&!/\bsin cerrar\b/u.test(text))return;
  if(currentTarget&&!exception&&!keeping&&!only&&!(tokens[0]?.word==='esta'&&has('keep')))return;
  return 'closeActive';
}
// Resolve local objects before interpreting clitics. Unknown words, even
// modifiers after the target, survive until the complete clause is checked.
function scopedSpanish(text:string):Intent|undefined {
  const body=text
    .replace(/^(?:esta vez |(?:yo )?(?:quiero|quisiera|necesito|me gustaria)(?: que)? )/u,'')
    .replace(/^(?:me |nos )?(?:haces el favor de |harias el favor de |echas una mano |ayudas a |puedes |podrias )/u,'')
    .replace(/^me (?=cierr|abr|enseñ|mostr|guard|llev|saca|saques|dejas|dejaras|pon)/u,'')
    .replace(/^(?:que quiero revisar (?:una cosa|algo)|para aclararme|voy a (?:leer|mirar|revisar) un poco) (?:necesito que me )?/u,'')
    .replace(/^(?:procede a |haz el favor de |serias tan amable de )/u,'');
  if(text.includes('\0')){
    const search=body
      .replace(/(?<!\S)(?:entre|en|de) (?:todas )?(?:las|mis) pestañas(?: abiertas)?(?!\S)/gu,'POOL')
      .replace(/(?<!\S)(?:todas )?(?:las|mis) pestañas(?: abiertas)?(?!\S)/gu,'TABS')
      .replace(/(?<!\S)(?:en |a )?(?:un|el) (?:solo |mismo |unico )?grupo(?!\S)/gu,'GROUP')
      .replace(/(?<!\S)(?:agrupa(?:r|s|ses|rais)?|agrupe(?:n)?|junta(?:r)?|reuni(?:r|d)?|reune)(?:me)?(?!\S)/gu,'COLLECT')
      .replace(/(?<!\S)(?:las |TABS )(?:que (?:contienen|contengan|coincidan con|coinciden con|te den al buscar)|donde (?:figure|aparezca)|correspondientes a|con) (?:la busqueda |la palabra |el termino )?\0(?: entre (?:ellas|las abiertas))?(?!\S)/gu,'MATCH');
    if(!/\bpestañas\b/u.test(body))return;
    if(/^(?:tengo (?:una barbaridad|un monton) de pestañas|ando con (?:muchas|demasiadas) pestañas) COLLECT MATCH(?: GROUP)?$/u.test(search))return 'group';
    if(/^(?:(?:POOL )?(?:busca|localiza|saca las coincidencias de) \0(?: POOL)? y (?:agrupalas|reunelas|(?:pon|mete) (?:todas )?las que (?:salgan|coincidan) GROUP)|(?:COLLECT|dejame|pon|mete) GROUP MATCH|COLLECT MATCH(?: GROUP)?|MATCH (?:van juntas|deben ir juntas) (?:agrupalas|reunelas)|hay (?:varias|muchas) pestañas donde (?:contengan|figure|aparezca) \0 (?:reunelas|ponlas) GROUP)$/u.test(search))return 'group';
    return;
  }
  const objects=body
    .replace(/\bal (?=centro de|panel de|apartado de|menu de)/gu,'a el ')
    .replace(/(?<!\S)(?:del navegador|de (?:este navegador|mi navegador|sapifortis|la aplicacion))(?!\S)/gu,'BROWSER')
    .replace(/(?<!\S)(?:(?:el (?:menu|panel|apartado|centro)|la (?:pagina|seccion|guia)) de )?(?:la (?:ayuda|documentacion)|(?:la )?(?:guia|ayuda)|(?:el )?manual(?: de usuario)?)(?: integrada)?(?: BROWSER)?(?!\S)/gu,'HELP')
    .replace(/(?<!\S)(?:(?:el (?:menu|panel|apartado)|la (?:pagina|seccion)) de )?(?:(?:la )?configuracion|(?:las )?(?:preferencias|opciones)|(?:los )?ajustes)(?: BROWSER)?(?!\S)/gu,'SETTINGS')
    .replace(/(?<!\S)(?:a|al|de|para|en) (HELP|SETTINGS)(?!\S)/gu,'$1')
    .replace(/^(?:abre|abreme|abrir|muestra|muestrame|enseña|enseñame|saca|saques|ponga|pon|ponme|poner|entra|metete|dirijase|dirigete|llevame|pasame|dejame|dejaras)(?: a la vista| en pantalla| abierta)? /u,'SHOW ')
    .replace(/^(?:echarle un (?:ojo|vistazo)|consultar|mirar|revisar|leer|buscar|vamos a mirar|vamos a echarle un vistazo|toca ir|busco|ando buscando|lo que busco (?:es|son)) /u,'SEEK ');
  const panel=/^(?:SHOW (HELP|SETTINGS)(?: a la vista| para (?:leer|consultar|revisar)(?:lo|la|los|las)(?: un rato)?| para que (?:lo|la|los|las) revise)?|SEEK (HELP|SETTINGS) (?:abre(?:lo|la|los|las)|muestrame(?:lo|la|los|las)|llevame alli|ve para alla|hazme el favor de abrir(?:los|las|la|lo))(?: ahora)?|(?:enseñas|muestras) donde se (?:cambia|configura) (?:todo )?esto abriendo (SETTINGS))$/u.exec(objects);
  if(/^echar un vistazo SETTINGS llevame a los de navegador$/u.test(objects))return 'settings';
  if(/^(?:(?:voy a|lo primero es) (?:mirar|revisar|consultar) SETTINGS (?:abre|muestra) (?:SETTINGS|las BROWSER|los BROWSER)|(?:queria|quiero) (?:mirar|revisar) (?:una cosa|una cosita|algo) SETTINGS me llevas hasta ahi|no doy con SETTINGS abrir esa pagina)$/u.test(objects))return 'settings';
  if(/^(?:(?:trae|muestra|abre) HELP que voy a (?:consultar|resolver) una duda|(?:me viene bien|quiero) consultar las instrucciones abre HELP)$/u.test(objects))return 'help';
  if(panel)return panel.includes('HELP')?'help':'settings';
  if(/^SHOW (?:el menu|la seccion|la pagina) donde (?:se configura|configuro) (?:sapifortis|el navegador)$/u.test(objects))return 'settings';

  const bookmark=body
    .replace(/(?<!\S)(?:(?:el enlace|la direccion) de )?(?:esta (?:pagina|direccion|web|url|receta)|este (?:sitio(?: web)?|articulo)|la (?:pagina|web|direccion) (?:actual|que (?:tengo en pantalla|esta abierta(?: aqui| ahora mismo)?|sale ahora en la barra))|(?:el articulo|lo) que estoy (?:leyendo|viendo)|el sitio en el que (?:ando|estoy))(?: que tengo abierta)?(?!\S)/gu,'PAGE')
    .replace(/^me harias un /u,'haz un ')
    .replace(/(?<!\S)(?:(?:a|en|entre) (?:(?:mis|los|la lista de) )?(?:favoritos|marcadores)|como (?:favorit[ao]|marcador))(?!\S)/gu,'LIST')
    .replace(/(?<!\S)(?:un (?:marcador|favorito))(?!\S)/gu,'STAR')
    .replace(/(?<!\S)(?:guardar|guarda|guardame|agrega|agregame|añade|añadir|añademe|mete|meter|incluye|incluir|deja|pon|poner|registra)(?!\S)/gu,'SAVE');
  if(/^(?:SAVE (?:PAGE LIST|LIST PAGE)|(?:crear?|haz|hacer|ponle|SAVE) STAR (?:a|de|para) PAGE|STAR (?:de|para) PAGE crealo|PAGE (?:merece la pena|me viene bien) (?:marcala LIST|SAVE la pagina LIST)|(?:voy a necesitar|tener a mano) PAGE(?: para el trabajo)? (?:añadel[ao] LIST|haz de ella STAR|crea STAR para ella)|PAGE me la dejas guardada LIST|dale a la estrella de PAGE para dejarla LIST|de aqui quiero SAVE la direccion añadela LIST|LIST hazme un hueco para PAGE y añadela)$/u.test(bookmark))return 'bookmark';
  if(!/\bpestañas?\b/u.test(body))return;
  return scopedTabs(body);
}

function scopedTabs(body:string):Intent|undefined{
  const scope=body
     .replace(/^ya /u,'')
    .replace(/(?<!\S)(?:(?:todas )?(?:las |mis )?(?:pestañas )?(?:de|en|del sitio|del dominio|que tengo en|donde estoy en|que estan en) )?youtube(?!\S)/gu,'SITE')
    .replace(/(?<!\S)(?:esta(?: pestaña)?(?: que tengo delante)?|la (?:pestaña )?(?:activa|actual|seleccionada|en uso|que (?:estoy viendo|tengo delante|esta activa)|de aqui))(?!\S)/gu,'ACTIVE')
    .replace(/(?<!\S)(?:(?:todas )?(?:las|mis) (?:demas|otras|restantes)(?: pestañas(?: del navegador)?)?|el resto(?: de (?:(?:las |mis )?pestañas|ellas))?|las que quedan)(?!\S)/gu,'REST')
    .replace(/(?<!\S)(?:(?:todas )?(?:las|mis) pestañas(?: abiertas| del navegador)?|cada pestaña|todas(?: las que tengo abiertas)?)(?!\S)/gu,'ALL')
    .replace(/(?<!\S)(?:exceptuando|salvo|excepto|menos|(?:a|con) excepcion de)(?!\S)/gu,'EX')
    .replace(/(?<!\S)(?:procede a )?(?:cierra|cierras|cierre|cerrar|cerra|cerrando)(?:me)?(?: de golpe)?(?!\S)/gu,'C')
    .replace(/(?<!\S)(?:respeta|manten|mantene|conserva|conservar|deja|dejando)(?: abiertas?)?(?: solamente| unicamente| solo)?(?!\S)/gu,'KEEP')
    .replace(/(?<!\S)(?:silencia|silenciar|silenciando|mutea|(?:quita|apaga|corta|desactiva)(?:les|me)? (?:el sonido|el audio) (?:a|de|en))(?!\S)/gu,'M');
  if(scope.includes('SITE')){
    if(/ACTIVE|segundo plano|inactivas|fondo/u.test(scope))return;
    if(/^(?:KEEP SITE y C REST|C REST y KEEP SITE|C ALL KEEP SITE|(?:me quedo con|no toques) SITE (?:me |pero )?C REST|KEEP SITE las de fuera de ese dominio C|con SITE como unica excepcion cierralas ALL|(?:haz limpieza )?C ALL EX SITE|C ALL sin C ninguna SITE|con (?:lo SITE|SITE) hago una excepcion (?:todo )?REST cierralo|(?:SITE me sirven ALL|EX por SITE ya termine de navegar) C ALL de los (?:demas|otros) sitios|C todo lo que tengas en pestañas que no sean SITE)$/u.test(scope))return 'closeDomain';
    if(/^(?:C ALL que no (?:correspondan a|sean|tengan a) SITE(?: como sitio)?|de ALL C cualquier cosa que este fuera SITE|de ALL (?:ALL )?las que no sean SITE van fuera cierralas|todo lo que tengo en pestañas fuera SITE podes cerrarlo|en la barra de pestañas C cuanto no sea SITE)$/u.test(scope))return 'closeDomain';
    return;
  }
  if(/^(?:(?:(?:me basta(?: con)?|solo|voy a (?:trabajar|seguir|continuar) en|dejame (?:trabajar|seguir|continuar) solo con) ACTIVE|ACTIVE es la buena|ACTIVE es la que necesitaba) C REST|C ALL EX ACTIVE|EX ACTIVE C ALL|C ALL que no sea ACTIVE|ALL que no sean ACTIVE cierrelas|puedo prescindir de REST cierralas ALL|me basta ACTIVE REST cierralas ALL|ACTIVE no me la cierres haz el favor de C REST|dejas una sola pestaña abierta C ALL EX ACTIVE|la unica pestaña con la que voy a seguir es ACTIVE C REST|(?:sacame|quitame)(?: de en medio)? REST(?: de en medio)? cerrandolas(?: ALL)?|(?:limpia la barra de pestañas|haz limpieza) C ALL EX ACTIVE)$/u.test(scope))return 'closeActive';
  if(/^(?:M REST|M ALL (?:que no estan activas|que tengo en segundo plano)|EX ACTIVE M ALL|REST me distraen (?:las )?M|(?:KEEP (?:el sonido|el audio) de ACTIVE(?: tal cual)?|ACTIVE se oye bien|que solo se oiga ACTIVE)(?: y)? (?:M REST|apaga el de REST)|en ACTIVE no toques el audio pero en REST cortalo|calle todo lo que suene en ALL EX lo de ACTIVE M REST|fuera el sonido de REST silencialas|de ALL KEEP sin audio las que no esten activas|en ALL que no sean ACTIVE ponga el sonido en silencio)$/u.test(scope))return 'mute';
}

import { spanishComplements } from './spanish-complements';
import { spanishRoles, contextFree } from './spanish-roles';
export function spanishCommand(frame:string):Intent|undefined {
  // Keep conditional "si quiero" distinct from affirmative "sí, quiero"
  // before accents and clause boundaries are folded away.
  if(/^(?:[¿¡] *)?si (?:yo )?(?:quiero|quisiera|acepto|confirmo|decido)\b/iu.test(frame.trim()))return;
  // Reject a refusal construction before dropping interjections or reasons.
  // "Nada de cerrar" negates the action. "Nada de sonido" is a volume goal.
  const original=frame.normalize('NFC').toLowerCase().replace(/[áéíóú]/gu,c=>c.normalize('NFD')[0])
    .replace(/[¿¡,.!?; ]+/gu,' ').trim();
  // A coordinated instruction to close every tab cancels any protected
  // scope inferred from the first clause. Keep "cierra las demás" distinct.
  if(/\b(?:y|tambien|luego|despues|ademas) (?:me |nos )?(?:cierr(?:a|e|as|es|en)|cerr(?:ar|amos|emos)|quit(?:a|as|e|ar|amos)|elimin(?:a|e|ar)|retir(?:a|e|ar))(?:me|nos)? (?:(?:ahora|ya) )?(?:todo|todas(?: (?:las|mis|estas) pestañas)?)(?:$| (?:abiertas|del navegador|por favor|ya|ahora|tambien|sin excepcion)\b)/u.test(original))return;
  if(/(?:^| )nada de (?:que |(?:me |nos )?[a-zñ]+(?:ar|er|ir)(?:me|nos|las?|los?|se)?(?: |$))|^(?:de |eso de )[a-zñ]+(?:ar|er|ir) .+ nada(?: gracias)?$|^(?:por favor )?sin (?:cerrar|abrir|silenciar|agrupar|guardar)(?: |$)/u.test(original))return;
  if(/(?:^| )(?:quit(?:a|ar|as)|sac(?:a|ar)|desactiv(?:a|ar)|retir(?:a|ar)|levanta)(?:me|les?)? (?:el |del |modo )*silencio(?: |$)/u.test(original))return;
  if(/(?:^| )(?:de antes|lo de antes|de lo que sea|incluid[oa]s? (?:esta|la actual|la activa|youtube)|incluyendo (?:esta|la actual|la activa|youtube))(?: |$)/u.test(original))return;
  // A withdrawn request can describe a valid operation without authorizing it.
  if(/(?:^|[ ,.!?])(?:olv[ií]d(?:a|e|en|ad)(?:te|se|os)?|retir[oa]|cancel[oa]) (?:ya )?(?:(?:eso|lo|aquello) de|(?:mi|la|esa) (?:petición|solicitud|orden|instrucción)) /iu.test(frame))return;
  // A bare second-person subjunctive is not an imperative. A positive
  // request must license it before we strip any request markers.
  const head=clean(frame);
  // A distal demonstrative does not identify the focused tab. In a
  // grouping criterion it can refer to each individual matching tab.
  if(!frame.includes('\0')&&/\b(?:esa|aquella) (?:pestaña|pagina|web)\b/u.test(head??''))return;
  if(head&&/^(?:que )?(?:me |nos )?(?:abras|muestres|lleves|guardes|añadas|agregues|marques|agrupes|reunas|juntes|cierres|silencies|quites|apagues|pongas|desactives|dejes|conserves|mantengas)\b/u.test(head))return;
  // A quoted literal specifies a complete matching set. An additional
  // selector can never be represented by the query alone.
  if(frame.includes('\0')&&/(?:^|[ ,¿])(?:algunas?|unas pocas|ciertas|seleccionadas|las que (?:quieras|prefieras|te parezcan)|a tu (?:gusto|criterio)|las mejores|una parte)(?=[ ,.!?]|$)/iu.test(frame))return;
  // A hypothetical action ("¿tú cerrarías...?") asks for judgment.
  // Keep courtesy auxiliaries such as "podrías" and "te importaría"
  // separate from conditional inflections of the action itself.
  const hypothetical=/(?:^|[ ¿,;.!])(?:(?:cerr|dej|conserv|silenci|quit|desactiv|apag|cort|guard|marc|agreg|agrup|junt|mostr|llev|entr|consult|cre|orden|enseñ|pas|sac|anul|coloc|form|anot|arm|tom|seleccion|busc|localiz|incorpor|registr|sum|ech|acced)ar|(?:añad|abr|reun|inclu|escrib)ir|(?:met|acced|tra)er|pondr|mantendr|ir)ia(?:s|n)?(?= |$|[,;.!?])/u;
  if(head&&hypothetical.test(head)){
    // A first-person beneficiary and a question are both necessary.
    // Reparse the entire complement, including the exception or destination.
    if(!/^¿|\?$/u.test(frame.trim()))return;
    const ask=/^me (mostrarias|enseñarias|sacarias|guardarias|pondrias|dejarias|cerrarias) (.+)$/u.exec(head);
    if(!ask||hypothetical.test(ask[2])||/\b(?:si|o|luego|despues|tambien|cuando)\b/u.test(ask[2]))return;
    const [,verb,object]=ask;
    const show=/^(?:mostrarias|enseñarias|sacarias)$/u.test(verb);
    const action=show?'muestra':verb==='guardarias'?'guarda':verb==='pondrias'?'pon':verb==='dejarias'?'deja':'cierra';
    const clause=normalize(action+' '+object);
    if(!clause)return;
    const target=show?spanishRoles(clause):resolveSentence(clause);
    if(show)return target==='settings'||target==='help'?target:undefined;
    if(verb==='cerrarias'&&/\b(?:excepto|menos|salvo)\b/u.test(object)
        &&(target==='closeDomain'||target==='closeActive'))return target;
    if(verb==='pondrias'&&object.startsWith('en silencio ')&&target==='mute')return target;
    if((verb==='guardarias'||verb==='pondrias')&&target==='bookmark')return target;
    if(/^(?:en (?:un )?grupo) /u.test(object)&&object.includes('\0')&&target==='group')return target;
    return;
  }
  const exact=exactCommand(frame);
  if(exact)return exact;
  const text=normalize(frame);
  if(text){
    const result=resolveSentence(text);
    if(result!=='none')return result;
  }
  // Retry only the complete role grammar after removing personal context.
  // Re-enter normalization to enforce the same source and polarity checks.
  const full=frame.normalize('NFC').toLowerCase().replace(/[áéíóú]/gu,c=>c.normalize('NFD')[0])
    .replace(/[.!?]$/u,'').replace(/[¿¡]/gu,'').trim();
  const core=contextFree(full)
    .replace(/^por si me olvido, (?=guarda(?:me)? )/u,'')
    .replace(/^ya no (?:me )?hacen falta, (?=cierra )/u,'')
    .replace(/^a ver si me dejas (?=abiertas (?:solo|unicamente) )/u,'deja ')
    .replace(/(?:^| )otra vez (?=(?:al? |la |el |los |las |(?:muestr|enseñ|abr|ve|llev|sac|pas)\w* ))/gu,' ')
    .replace(/ otra vez$/u,'')
    .replace(/ en esta ventana$/u,ending=>/\b(?:pestañas?|youtube)\b/u.test(full)?ending:'')
    .replace(/\bdentro de (?=(?:(?:mis|las) pestañas|un grupo)\b)/u,'en ')
    .replace(/ +/gu,' ').trim();
  // Convenience modifiers are valid for panel navigation only. Never
  // discard a condition on a tab change or a persistent action.
  const navigation=core.replace(/\botra vez (?=en pantalla|a la vista)/u,'')
    .replace(/ (?:cuando puedas|si puedes|sin rodeos|una vez mas|sin dar mas vueltas|si puede ser)(?= |$)/u,'')
    .replace(/^me permites (?=acceder )/u,'')
    .replace(/^(?:espera un (?:segundo|momento|momentito)|quiero ajustar algo|a ver si esta bien|me vendria bien saber mas), /u,'')
    .replace(/^(?:me puedes volver a |vuelve a )(?=(?:mostrar|enseñar|abrir)(?:me)? )/u,'')
    .replace(/,? por aqui mismo(?:, gracias)?$/u,' por aqui')
    .replace(/^ayudame a llegar a /u,'llevame a ')
    .replace(/ que viene con (?:el|la) (?=(?:navegador|programa|app|aplicacion)\b)/u,' de ')
    .replace(/(?:,)? (?:aqui en mi pantalla|en este momento|(?:solo )?un (?:segundo|momento)(?: nada mas)?|para (?:ver|mirar) un par de cosas)(?:, gracias)?$/u,'');
  if(!core.includes('\0')&&navigation!==core){
    const panel=normalize(navigation);
    const target=panel&&spanishRoles(panel);
    if(target==='settings'||target==='help')return target;
  }
  // Bind window adjuncts only for explicitly scoped tab operations.
  // Never drop another window, plural windows, or a second selector.
  if(!core.includes('\0')&&/\bpestañas?\b/u.test(core)&&/\bventana\b/u.test(core)){
    const windowScope=core.replace(/^en (?:esta|la|mi) ventana,? /u,'')
      .replace(/^que sigan en (?:esta|la|mi) ventana (?=solo |unicamente )/u,'deja abiertas ')
      .replace(/^(dejas?|dejame|manten|quita) (?:en|de) (?:esta|la) ventana /u,'$1 ')
      .replace(/(otras|demas) pestañas de (?:esta|la) ventana$/u,'$1 pestañas');
    if(windowScope!==core){
      const inner=normalize(windowScope);
      const action=inner&&spanishRoles(inner);
      if(action==='closeActive'||action==='closeDomain'||action==='mute')return action;
    }
  }
  // Manner can follow a grouping request. Use the full group parser
  // again so a restriction on fields or tabs is never dropped.
  if(core.includes('\0')&&core.endsWith(' de una vez')){
    const inner=normalize(core.slice(0,-' de una vez'.length));
    if(inner&&spanishRoles(inner)==='group')return 'group';
  }
  if(core!==full){
    const inner=normalize(core);
    if(inner&&inner!==text){
      const result=resolveSentence(inner);
      if(result!=='none')return result;
    }
  }
}

function resolveSentence(text:string):Intent|'none'|undefined{
  // A semicolon may separate a protected tab from the closing clause.
  // Neither half is sufficient alone; bind both before testing single verbs.
  const candidates=new Set<Intent>();
  if(sequence(text,foreground,complementaryObject,positiveClose))candidates.add('closeActive');
  for(const result of [scopedSpanish(text),spanishComplements(text),spanishRoles(text)]){
    if(result)candidates.add(result);
  }
  if(candidates.size>1)return;
  if(candidates.size)return [...candidates][0];
  return lexicalCommand(text)??'none';
}

function lexicalCommand(text:string):Intent|undefined{
  const tokens=tokenize(text);
  if(!tokens)return;
  const c=context(text,tokens);
  if(c.has('query'))return groupByRole(c);
  if(c.has('settings','help'))return panelByRole(c);
  if(c.has('saved','star'))return bookmark(c);
  return tabRoles(c);
}
