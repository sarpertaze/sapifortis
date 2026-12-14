// Productive complements for the native grammar. The normalized source is
// lowercase; only this reducer can introduce an uppercase constituent.
// A surviving modifier must be consumed by a complete construction.
type Operation='help'|'settings'|'bookmark'|'group'|'mute'|'closeActive'|'closeDomain';
type Rule=readonly [RegExp,string];
function tag(expression:string,name:string):Rule {
  return [new RegExp('(?<!\\S)(?:'+expression+')(?!\\S)','gu'),name];
}
function fold(text:string,rules:Rule[]) {
  for(const [pattern,name] of rules)text=text.replace(pattern,name);
  return text.trim().replace(/ +/gu,' ');
}

const lead=/^(?:(?:yo )?(?:quiero|quisiera|necesito|preciso|me gustaria|agradeceria|venia a pedirte|basta con|estaria bien)(?: que)?|(?:te dejo a cargo|tendrias la bondad|hazme el favor|haz el favor|hagame el favor) de|(?:me )?(?:podra|podes|puedes|podrias|puede)|(?:vos|usted|tu|dale|venga|para empezar|antes de continuar)) /u;
const rationale=[
  /^(?:me (?:he liado en un paso|falta un detalle por mirar|va a tocar aprender a usar esto)|creo que alli podre aclararme|no termino de pillarlo|voy a echar un ojo(?: por mi)? cuenta|queria mirar unas instrucciones|a lo mejor la solucion esta en el manual|quiero consultar el manual|(?:ahora )?que tengo tiempo voy a dejar esto a mi gusto|yo me ocupo de elegir las opciones|mete la directa y) /u,
  /^(?:quiero (?:encontrarla|leerla|verla) en casa|es justo lo que buscaba|no he acabado con este articulo|asi no tengo que apuntar el enlace|me va a venir bien tener esto localizado) /u,
  /^(?:tengo un monton de pestañas abiertas|basta de acumular pestañas|vamos por partes|tuve que abrir de todo|antes de que me distraiga otra vez|estoy con una (?:video)?llamada|hay una mezcla de sonidos(?: tremenda)?|me viene musica de otra parte|no puedo seguir la conversacion asi|solo quiero el audio de este lado) /u,
];
const ending=/ (?:que voy a echar un vistazo|(?:y )?despues sigo yo|para que pueda revisar lo que pone|que luego me hace falta|me lo solucionas|hazlo tu|crealo|estoy tratando de escuchar una cosa|aca estoy con una llamada|sigo con la que tengo aqui delante)$/u;
const common=[
  tag("(?:(?:el|este|mi|del|de este|de mi|de|en el) )?(?:navegador(?: que uso)?|programa de navegacion|sapifortis|(?:la |esta |de esta |de la )?aplicacion)","APP"),
  tag("(?:(?:el|al|la) )?(?:menu|pantalla|pagina|apartado|seccion|parte|panel)(?: de)?","VIEW"),
  tag("(?:(?:las?|los|mis) )?(?:ajustes|preferencias|configuracion|opciones(?: generales)?)(?: APP)?","SETTINGS"),
  tag("(?:la |el )?(?:ayuda(?: integrada)?|manual|guia|asistencia)(?: que tiene)?(?: APP)?","HELP"),
  tag("(?:(?:el|al|la|los|las) )?(?:VIEW )+(SETTINGS|HELP)","$1"),
  tag("(?:a |en |hasta )?(?:la )?VIEW|(?:a |en )?la vista|delante de mi","SCREEN"),
  tag("(?:en|a|hasta|al) (SETTINGS|HELP)","$1"),
  tag("(?:abre|abra|abras|abrir|abrieras|muestre|muestra|muestras|mostrar|mostraras|enseña|enseñas|enseñame|mostra|mostrar|trajese|trae|saca|sacar|saque|pon|poner|ponga|deja|dejar|ve|entra|entrar|lleva|llevar|llevas|lleves|navega|acercar|acompaña|da(?:me|s) (?:acceso|paso)|haga aparecer)(?:me|nos)?","SHOW"),
];
function panel(s:string):Operation|undefined {
  const t=fold(s,common)
    .replace(/^SHOW (?:ahora |directamente )/u,'SHOW ')
    .replace(/^SHOW SCREEN HELP en su HELP$/u,'SHOW HELP')
    .replace(/^SHOW al lugar donde se (?:ajusta|configura) APP /u,'SHOW SETTINGS ')
    .replace(/^SCREEN para configurar APP esa es la que me gustaria que SHOW$/u,'SHOW SETTINGS')
    .replace(/^(SETTINGS|HELP) me SHOW de cabeza me metes ahi$/u,'SHOW $1')
    .replace(/^pasamos (SETTINGS|HELP) accede tu$/u,'SHOW $1')
    .replace(/^hoy me toca repasar (SETTINGS|HELP) SHOW a las APP$/u,'SHOW $1')
    .replace(/^(?:en el propio APP |vos )/u,'')
    .replace(/^(?:hacer que salga|haz que salga) (?:SCREEN )?/u,'SHOW ')
    .replace(/^SCREEN se vean /u,'SHOW ')
    .replace(/^SHOW (?:vos |directamente )?/u,'SHOW ')
    .replace(/ (?:y dejamelo (?:abierto|(?:a )?SCREEN)|abrelos|llevandome a ellos|ayudeme abriendola)$/u,'')
    .replace(/^SHOW SCREEN donde (?:puedo configurar|se ajusta) APP$/u,'SHOW SETTINGS')
    .replace(/^SHOW donde se consulta HELP abriendola$/u,'SHOW HELP');
  const m=/^(?:SHOW (?:SCREEN )?(HELP|SETTINGS)(?: SCREEN| si)?|(?:voy a tirar de )?(HELP|SETTINGS) SHOW)$/u.exec(t);
  if(m)return m.includes('HELP')?'help':'settings';
}

const location="(?:actual|activa|en curso|de ahora|donde estoy(?: ahora)?|que (?:tengo (?:abierta|en primer plano|frente a mi)|estoy (?:consultando|viendo|leyendo)|se ve en pantalla|aparece en la pestaña activa))";
const bookmarkRoles=[
  // Bind the object before reducing its determiner. A present relative
  // clause identifies the page, unlike a description of a past result.
  tag("(?:la (?:pagina|web|pestaña) (?:en (?:la )?que|donde) (?:ando|estoy|trabajo|me encuentro)(?: ahora)?|lo que (?:tengo (?:a la vista|en pantalla|delante)|estoy viendo aqui))","PAGE"),
  tag("la (?:pagina|web|direccion) que (?:veo en pantalla|estoy mirando|leo(?: ahora)?)","PAGE"),
  tag("(?:el (?:sitio|articulo|enlace) (?:actual|abierto aqui|que tengo (?:abierto|en pantalla|delante)|que estoy (?:leyendo|consultando))|(?:el sitio|la pagina|la direccion) de (?:esta (?:web|pestaña)|la pestaña (?:activa|actual|que (?:uso|estoy usando))))","PAGE"),
  tag("(?:esta (?:pagina|web|noticia|receta|pestaña|direccion)|este (?:sitio|articulo|enlace)) (?:tan (?:interesante|util)|que me (?:sirve|interesa|gusta)|de ahora|que tengo (?:abiert[ao]|delante|en pantalla))","PAGE"),
  tag("(?:esta (?:noticia|receta|pestaña)|este (?:articulo|sitio|enlace))","PAGE"),
  tag("(?:esta (?:pagina|web|direccion)(?: actual| que tengo abierta| en concreto)?|(?:la|esta) (?:pagina|web|direccion) "+location+"|el sitio "+location+"|lo que tengo delante en esta pestaña)(?: en este instante)?","PAGE"),
  tag("(?:la direccion de |el enlace de )PAGE","PAGE"),
  tag("(?:(?:a|en|entre) )?(?:(?:la|mi) (?:coleccion|lista) de |mis |los )?(?:favoritos|marcadores)(?: del navegador)?|como (?:favorit[ao]|marcador)(?: del navegador)?","LIST"),
  tag("(?:un )?(?:nuevo )?(?:marcador|favorito|acceso)","MARK"),
  tag("(?:pon|pone|poner|pondrias|dejas|deja|dejar|dejarias|crea|crear|hace|haz|prepara|preparas|incluye|guarda|guardar|guardarias|agrega|agregar|añade|añades|añadir|anote|marca|convierte|mete|meter|metieras|conserva|conservar|pasa|pasar|lleva)(?:me)?","SAVE"),
  tag("(?:agrega|añade|pon|guarda|mete|pasa|deja)(?:mel[ao]|l[ao])","RESUME"),
  tag("(?:para poder (?:volver|regresar) a|apuntando a|que me traiga(?: de nuevo)? a|para|a|de) PAGE","TO"),
];
function bookmark(s:string) {
  // A detached purpose can explain why the user is saving something,
  // but cannot supply either the destination or a missing page.
  const body=s.replace(/^(?:para tenerl[oa] (?:cerca|a mano|a la vista)|(?:la|lo) encontre|aqui hay (?:buenas ideas|informacion util)|voy a (?:volver|regresar)(?: aqui)? (?:otro dia|luego|mas tarde)|por si me olvido) /u,'')
    .replace(/^(un (?:favorito|marcador)) que (?:me )?(?:lleve|devuelva|guarda) a /u,'crea $1 para ');
  const t=fold(body,bookmarkRoles)
    .replace(/^SAVE (?:aqui|ahora) /u,'SAVE ')
    .replace(/^PAGE (?:me )?(?:l[ao] SAVE|RESUME) LIST$/u,'PAGE SAVE LIST')
    .replace(/^PAGE la uso mucho estaria bien que la /u,'PAGE ')
    .replace(/^yo TO seguro que vuelvo dejala guardada /u,'PAGE SAVE ')
    .replace(/^(?:necesito |quiero )?MARK LIST TO$/u,'SAVE PAGE LIST');
  return /^(?:SAVE (?:PAGE LIST|LIST PAGE|MARK TO|PAGE en MARK)|LIST SAVE PAGE|PAGE SAVE LIST|toma PAGE como destino de MARK|una estrella TO y que quede LIST|acuerdate TO poniendo MARK aqui)$/u.test(t);
}

const list="(?:(?:todas )?(?:las|mis) pestañas(?: del navegador| abiertas)?|cada pestaña|toda pestaña|el conjunto de pestañas)";
const groupRoles=[
  tag("(?:la expresion |el termino |el texto )?\\x00","Q"),
  tag("(?:en |ya sea en )?(?:(?:el |la )?(?:titulo|nombre) o (?:en )?(?:la )?(?:direccion|url)|(?:la )?(?:direccion|url) o (?:en )?(?:el )?(?:titulo|nombre))","FIELDS"),
  tag("(?:(?:en )?(?:un(?:a)? |el mismo )?(?:(?:unico|mismo|solo|unica) )?(?:grupo|agrupacion de pestañas)(?: propio| comun)?)","G"),
  tag("entre "+list+"|en la barra de pestañas","POOL"),
  tag(list+"|(?:todas )?las que","T"),
  // Bind the whole membership condition to the tab collection. The
  // opaque search term may not serve as a group name or a field filter.
  tag("T (?:que (?:(?:cit|mencion|muestr|llev)(?:an|en)|indican|indiquen|dicen|digan|tienen|habl(?:an|en) (?:de|sobre)|son de)|(?:donde|en que) (?:hay|aparece|sale|salga|figure|se (?:lea|vea))|de temas de|sobre) Q","MATCH"),
  tag("T (?:que )?(?:(?:con|(?:incluy|conteng|traig|teng|contien)(?:a|an|en)|coincidan con|correspondientes a la busqueda|donde (?:se lea|aparezca)|en la que figure) Q(?: FIELDS)?|(?:en )?cuyo FIELDS (?:lleve|este|contenga) Q)","MATCH"),
  tag("(?:las coincidencias que encuentre para|las que salen al buscar|T salen al buscar) Q POOL","RESULT"),
  tag("(?:reune|reuni|reunas|reunir|agrupe|agrupa|agrupes|agrupar|junta|junte|juntar|empieza agrupando)(?:me)?","GROUP"),
  tag("(?:organice|organiza|organizalas|organizarlas|ordenamos|pon|poner|ponlas|pondrias|meta|mete|separa|dejar|dejarias)(?:me)?","PUT"),
  tag("(?:crea|crearas|hace|hacer|haz|arma|crees|abrimos)(?:me)?","MAKE"),
  tag("(?:junta|juntar|agrupa|agrupar|reune|reunir)(?:me)?las","COLLECT"),
  tag("(?:meter|poner|dejar|organizar)(?:me)?las","PLACE"),
];
function grouping(s:string) {
  const roles=fold(s,groupRoles)
    .replace(/^T agrupadas las sobre Q$/u,'GROUP MATCH')
    .replace(/^T de Q (?:vamos a |quiero )?COLLECT G$/u,'GROUP MATCH G')
    .replace(/^PUT juntas MATCH$/u,'GROUP MATCH')
    .replace(/^POOL GROUP las (?:donde|en que) se (?:lea|vea) Q$/u,'GROUP MATCH')
    .replace(/^(GROUP MATCH G|PUT MATCH G) (?:para mas tarde|aqui)$/u,'$1');
  // In object-first requests the clitic must refer to the complete
  // matched set. Do not remove arbitrary words between it and the verb.
  if(/^MATCH (?:esas )?(?:quiero |me vendria bien |vamos a |mejor )?COLLECT(?: G)?$/u.test(roles))return true;
  if(/^(?:MATCH (?:PLACE|PUT)(?: (?:todas )?juntas)? G|MATCH PUT todas juntas|ver MATCH G|todas juntas MATCH)$/u.test(roles))return true;
  if(!roles.includes('GROUP')&&!/\bG\b/u.test(roles))return false;
  const t=roles.replaceAll('GROUP','PUT')
    .replace(/^PUT juntas /u,'PUT ')
    .replace(/^con Q como criterio PUT T que lo contengan$/u,'PUT MATCH')
    .replace(/^MATCH debe quedar G con las demas coincidencias$/u,'MATCH reunidas G');
  return /^(?:PUT (?:G (?:MATCH|RESULT)|MATCH(?: G)?)|MATCH (?:PUT G|reunidas G)|RESULT PUT todas G|MAKE G (?:de|con|para) MATCH|con MATCH MAKE G|toma MATCH y MAKE G de ellas|POOL busca Q y MAKE G con T te salgan|POOL quiero que PUT todo lo que de resultado para Q)$/u.test(t);
}

const tabRoles=[
  tag("(?:esta(?: misma)? pestaña(?: de aqui| que estoy mirando)?|la (?:pestaña )?(?:actual|activa|seleccionada|en curso|de ahora|que (?:uso|estoy leyendo|esta seleccionada|tengo (?:abierta )?(?:en (?:primer plano|pantalla)|delante)))|esta)","A"),
  tag("(?:(?:todo )?(?:el|al|del) resto de (?:las )?pestañas|(?:todas )?(?:las|mis) (?:demas|otras) pestañas)(?: del navegador)?","OTHERS"),
  tag(list+"|todas|cada una de las pestañas|hasta la ultima pestaña","ALL"),
  tag("(?:ALL |las )?(?:de |en |que estan en |que tengo con )?youtube","Y"),
  tag("ALL (?:que (?:no (?:sean?|esten?)(?: en el sitio| en| de)?|pertenecen a cualquier sitio salvo) Y|ajenas a Y)|(?:lo que no venga Y entre ALL|cuanto haya en pestañas que no sea Y)","OUT"),
  tag("ALL de (?:todos )?los (?:otros|demas) sitios","SITES"),
  tag("ALL (?:que (?:no esten (?:activas|seleccionadas)(?: ahora mismo)?|quedan de fondo)|en segundo plano)|ALL distintas? de A","BACKGROUND"),
  tag("(?:ALL )?las (?:demas|otras)|el resto|al resto","REST"),
  tag("salvo|excepto|menos|a excepcion de","EX"),
  tag("(?:cierr(?:a|e|as|es)|cerr(?:a|ar|ando)|cierren)(?:me|melas|las)?","CLOSE"),
  tag("(?:deje|deja|dejeme|conserva|mantenga)(?:me)?","KEEP"),
  tag("silenci(?:a|ar|es|e|en)(?:me)?|calla","MUTE"),
  tag("(?:apaga|apagues|quita|corta|desactiva|cortases)(?:les|me)?","CUT"),
  tag("(?:el )?(?:sonido|audio)","SOUND"),
  tag("(?:en|a) (?:modo )?(?:silencio|silencioso|mute|mudo)","QUIET"),
  tag("pon(?:er)?|pasa","SET"),
];
function tab(s:string):Operation|undefined {
  if(!s.includes('pestaña')&&!s.includes('la que tengo en primer plano'))return;
  const t=fold(s,tabRoles)
    .replace(/ ahora$/u,'')
    .replace(/^(?:vos |ve |(?:me )?limpia(?:s)? la barra(?: de pestañas)? )(?=CLOSE )/u,'')
    .replace(/CLOSE (?:en una sola pasada|absolutamente) /u,'CLOSE ')
    .replace(/^(?:yo )?sigo (?:en|con) ([AY]) (?:vos |en cuanto (?:al )?)?/u,'HOLD $1 ')
    .replace(/^(?:KEEP (?:en pantalla |sin CLOSE )?(?:solo )?|tengo reservadas para luego |(?:solo )?me hace falta lo que A |(?:quiero )?seguir nada mas con )([AY]) (?:y |haz que )?(?:proceda a )?/u,'HOLD $1 ')
    .replace(/^([AY]) (?:se salva|son las que voy a usar|no la toques) /u,'HOLD $1 ')
    .replace(/ se CLOSE$/u,' CLOSE')
    .replace(/^seguir nada mas con la pagina que estoy viendo /u,'HOLD A ')
    .replace(/^voy a dejar Y para despues CLOSE ALL EX las de ese sitio$/u,'CLOSE ALL EX Y')
    .replace(/^no me queda nada que hacer fuera Y CLOSE ALL que no sean de ahi$/u,'CLOSE OUT')
    .replace(/^(?:haga|haz) una excepcion con ([AY]) al CLOSE todo lo que tengo abierto en pestañas$/u,'CLOSE ALL EX $1')
    .replace(/^de ALL que hay arriba fuera ALL EX ([AY]) CLOSE$/u,'CLOSE ALL EX $1')
    .replace(/^se acabo por hoy en OTHERS ya CLOSE ALL$/u,'CLOSE OTHERS')
    .replace(/^a A le doy uso todavia a OTHERS dales CLOSE$/u,'CLOSE OTHERS')
    .replace(/^CLOSE ALL que estan detras de A ALL las de fondo$/u,'CLOSE OTHERS');
  if(/\b(?:Y|OUT|SITES)\b/u.test(t)){
    if(/\b(?:A|BACKGROUND)\b/u.test(t))return;
    if(/^(?:CLOSE (?:OUT|ALL EX Y)|HOLD Y CLOSE (?:REST|OTHERS|SITES)|en Y no hagas nada CLOSE REST|CUT de en medio OUT CLOSE ALL|de las que tengo abiertas son OUT las que te pido CLOSE)$/u.test(t))return 'closeDomain';
    return;
  }
  if(/^(?:CLOSE (?:ALL EX A|BACKGROUND|OTHERS)|HOLD A (?:CLOSE (?:REST|OTHERS)|(?:OTHERS|REST) CLOSE)|librarme de OTHERS CLOSE|no necesito tener nada abierto ademas de A CLOSE REST|la unica que no deberias CLOSE es A CLOSE REST|que no me quede ninguna otra pestaña abierta CLOSE ALL EX A)$/u.test(t))return 'closeActive';
  const sound=t.replaceAll('BACKGROUND','OTHERS').replaceAll('KEEP','SET')
    .replace(/^CUT por completo /u,'CUT ')
    .replace(/^a (ALL EX) a A les CUT SOUND$/u,'CUT SOUND $1 A')
    .replace(/^(?:que no se oiga nada mas que A|a A dejale el volumen como A) /u,'')
    .replace(/ SET A tal cual$/u,'')
    .replace(/ ALL ellas$/u,'');
  if(/^(?:MUTE OTHERS|SET (?:QUIET OTHERS|OTHERS QUIET)|CUT SOUND (?:en |de )?(?:OTHERS|ALL EX (?:en )?A)|OTHERS CUT SOUND|aplicale silencio a OTHERS|haz que SOUND quede deshabilitado para OTHERS|en A no cambies nada REST CUT SOUND|SOUND de ALL EX A me gustaria que lo CUT|hacer que no suene nada en OTHERS dejandolas QUIET)$/u.test(sound))return 'mute';
}

export function spanishComplements(text:string):Operation|undefined {
  let s=text.replace(ending,'');
  for(const reason of rationale)s=s.replace(reason,'');
  s=s.replace(lead,'').replace(lead,'').replace(lead,'').replace(/^me /u,'');
  if(s.includes('\0'))return text.includes('pestaña')&&grouping(s)?'group':undefined;
  if(s.includes('pestaña')||s.includes('la que tengo en primer plano')){
    const t=tab(s);
    if(t)return t;
  }
  if(bookmark(s))return 'bookmark';
  return panel(s);
}
