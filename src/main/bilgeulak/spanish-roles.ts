// Spanish predicate/argument analysis. A rule consumes whole constituents
// only. Unrecognized qualifiers, a second predicate or competing selectors
// survive until the final full-span check and prevent a proposal.
type Intent='settings'|'help'|'group'|'bookmark'|'mute'|'closeActive'|'closeDomain';
type Rule=readonly [RegExp,string];
function part(words:string,label:string):Rule {
  return [new RegExp('(?<!\\S)(?:'+words+')(?!\\S)','gu'),label];
}
function reduce(s:string,rules:Rule[]){
  for(const [pattern,label] of rules)s=s.replace(pattern,label);
  return s.trim().replace(/ +/gu,' ');
}
// Extract an instruction from personal context. Unlike a keyword filter, every
// discarded clause must itself be a bounded, complete speaker statement.
const aside=[
  /^(?:yo )?(?:(?:ya )?(?:he )?(?:termin[eoa]|terminado|acabe|acabado)(?: (?:la|el|mi|esta|este) \w+)?|emp(?:iezo|ezamos) (?:el|la) \w+|voy a revisar una opcion|voy a (?:grabar|informarme|hablar|leer|escuchar|trabajar|estudiar|presentar)(?: (?:el|la|mi|esta|este|una?) \w+)?)$/u,
  /^(?:estoy (?:practicando|en pleno directo|grabando|oyendo esto|configurando esto|revisando el navegador|hablando|list[oa]|aprendiendo(?: a usar esto)?|empezando|en (?:clase|reunion|una llamada))|tengo (?:un minuto|una duda|un problema|una videollamada)|me (?:pierdo|distraigo|molesta el ruido|entra ruido|hago un lio|sera util|ha gustado|llaman)|(?:quiero|voy a) aprender|no (?:caigo|lo entiendo)|necesito (?:oir|escuchar) (?:la voz|el audio)|soy nuev[oa] aqui|hay (?:eco|dos audios)|busco una explicacion|acabo de instalarlo|necesito (?:una|alguna) pista|(?:lo |la )?(?:necesito mañana|miro con calma luego)|es lo que buscaba|es (?:mi |la )primera vez(?: que lo uso)?|me surge una duda|no (?:escucho bien|entiendo (?:esto|una cosa)|encuentro la respuesta)|se (?:mezclan|cruzan|oyen) (?:las |los |varias |varios )?(?:voces|sonidos|audios)|me quedo con la musica)$/u,
  /^(?:que (?:buena?|util|interesante) (?:pagina|articulo|web|sitio)|(?:lo |la )?(?:miro|repasare|leere|leo|reviso|vere|consultare) (?:luego|mañana|despues|otro dia)|no quiero (?:olvidar|perder)l[oa]|(?:ya (?:tengo el video|acabe con el resto)|me lo quedo|necesito espacio|estoy (?:escuchando aqui|con los cascos)|tengo el video|antes de (?:empezar|salir|irme|terminar)))$/u,
];
const goal=/^(?:para (?:una duda|hacer un cambio|comprobarlo|que pueda leer|empezar|echar un vistazo|ver la charla|no (?:perder|olvidar)(?:l[oa]| el enlace| la pagina)|(?:poder )?(?:leer|leerla|leerlo|volver|encontrarl[ao]|tenerl[oa] a mano|consultarl[ao]|revisarl[ao])(?: aqui| luego| mañana| despues| otro dia| mas tarde| de nuevo)?|la proxima(?: vez)?|otra ocasion|dejarlo a mi gusto|(?:escuchar|revisar|ver|consultar|comprobar|resolver|aprender) (?:la lista|mis opciones|una duda|como esta(?: todo)?|como funciona|que tengo puesto|los primeros pasos|a usarlo|algo|una cosa|un detalle)))$/u;
export function contextFree(s:string){
  const pieces=s.split(/[,;.!?] +/u);
  if(pieces.length>3)return s;
  const personal=(t:string)=>/^(?:si (?:puedes|podes|puede|podeis)|en fin|lo quiero conservar|es buena idea|sigo leyendo aqui|listo|muy bien|bien|ah|por cierto|otra cosa|una consulta rapida|un detalle mas|(?:dejame|tengo que) comprobarlo|me tengo que fijar)$/u.test(t)||goal.test(t)||aside.some(p=>p.test(t));
  // Only a complete introduction can be detached. Never consume a target,
  // a condition on the action or arbitrary text up to the first comma.
  const intro=/^(?:adelante|por si acaso|una cosa (?:mas|antes)|vamos paso a paso|a ver un detalle|soy nuev[ao]|no me entero|no se usar esto|quiero aprender(?: esto)?|tengo (?:visita|clase|una reunion)|veo un video|ahora hablo yo|hace ruido)$/u;
  const reading=/^(?:por si (?:vuelvo|l[oa] necesito)|para conservarl[oa]|(?:despues|luego|mañana) l[oa] (?:leo|miro|reviso))$/u;
  if(pieces.length>1&&(personal(pieces[0])||intro.test(pieces[0])||
    (reading.test(pieces[0])&&/\b(?:favoritos|marcadores?)\b/u.test(pieces[1]))))pieces.shift();
  if(pieces.length>1&&(personal(pieces[pieces.length-1])||
    /^que (?:voy a (?:comprobar|revisar|ver|mirar) (?:un detalle|algo|una cosa)|soy nuev[oa] en esto)$/u.test(pieces[pieces.length-1])))pieces.pop();
  return pieces.join(', ')
    .replace(/^(?:de nuevo|de momento|antes de nada) /u,'')
    .replace(/^((?:me )?(?:muestr[ae]s?|enseñ[ae]s?|abre[sn]?|pon(?:es)?|saca[sn]?|lleva[sn]?|silencia[sn]?|agrupa[sn]?|cierra[sn]?|junta[sn]?|vamos)(?:me|nos)?) (?:de una vez|de una|primero) /u,'$1 ')
    .replace(/ (?:antes de (?:nada|empezar)|como primer paso|ahora que estamos aqui|mientras estoy aqui|(?:otra vez|una vez mas)(?: por aqui)?)(?=,? (?:gracias|por favor)$|$)/u,'');
}
const please=/^(?:(?:ahora |ya )?(?:yo )?(?:quiero|queria|quisiera|necesito|me gustaria|me interesa|prefiero|preciso|deseo|me hace falta)(?: que)?|(?:me )?(?:queres|podras?|puedes?|podes|podrias?|podriamos|podemos|quieres)|vamos a|vuelve a(?= (?:abrir|mostrar|enseñar))|a ver si|hazme el favor de|haz el favor de|ten la amabilidad de|te pido que|hagamos que|haz que|que) /u;

// Never strip arbitrary speech. Reasons must be complete personal clauses
// without a second action, a selection, or a third-party source.
const motivation=[
  /^(?:para (?:la clase|el trabajo|mi viaje|mi curso|el viaje|leer|estudiar|trabajar|ver si lo entiendo)|me (?:pregunto como va esto|perdi|he perdido)|estoy (?:empezando|perdido|perdida|escuchando esto|en una llamada|en clase|en una reunion)|tengo una duda) /u,
  /^(?:sigue sonando otra cosa|hay (?:mucho|demasiado) ruido|lo demas me sobra|voy a (?:escuchar (?:una lista|musica)|ver (?:un video|una pelicula)|atender)|empezamos el video|por hoy (?:termine|termina aqui)|ya (?:he )?termin(?:e|ado)|haz sitio|hace falta espacio) /u,
];
const purpose=/ (?:para (?:que (?:mire algo|lo (?:vea|revise)|se (?:oiga|escuche) bien)|(?:poder )?(?:mirar|ver|consultar|leer|revisar|escuchar)(?: algo| una cosa| un detalle| un poco| bien| que hay)?|mi)|(?:que )?(?:me perdi|estoy perdid[oa]|tengo una duda|voy a (?:atender|ver un detalle|revisar algo)|necesito consultarla)|un instante|directamente|de nuevo|otra vez|si puedes)$/u;
const subject=[
  part("(?:(?:de|del|en|para) )?(?:el |la |mi |este |esta )?(?:navegador|sapifortis|aplicacion|app|programa(?: de navegacion)?)","APP"),
  part("(?:el |la |al |en el |en la )?(?:centro|menu|pantalla|pagina|apartado|panel|seccion|parte)(?: de)?","VIEW"),
  part("(?:(?:la|las|los|mis) )?(?:configuracion|ajustes|preferencias|opciones)(?: general(?:es)?)?(?: APP| de aqui)?","S"),
  part("(?:(?:el|la) )?(?:guia|manual|ayuda|documentacion|asistencia|soporte)(?: integrad[oa]| de uso| de usuario| de ayuda)?(?: que (?:trae|incluye|tiene))?(?: APP)?","H"),
  part("(?:a |hasta |en |al )?(?:VIEW )?([SH])","$1"),
  part("(?:llegar|tener a mano|llevar|volver|volver a|ver|a ver|deja(?:me|s)? (?:volver|ver|mirar|consultar|revisar)|(?:abr|acced|volv)(?:imos|emos)|(?:muestr|enseñ|sac|llev|pas)(?:as|amos|es)|pones)(?:me|nos)?","SHOW"),
  part("(?:devolver|devuelves?|acompañas|acompaña|regresamos|vemos|abris|(?:volv|acced|pas|entr)(?:emos|amos)|vuelves?|vuelva|regresa|regresar|pasar|pasa|ir|ve|vayamos|vamos|accede|acceder|entrar|entra|lleva|abre|abrir|abres|abra|enseña|enseñar|muestra|mostrar|traes?|saca|sacar|dar acceso|da|das|pon|poner|deja|dejas)(?:me|nos)?","SHOW"),
  part("ante mi|a mano|aqui delante|por aqui|por aca|delante|a la vista|en pantalla|en VIEW","SCREEN"),
];
function destination(s:string):Intent|undefined {
  const t=reduce(s.replace(/ (?:un rato|mientras tanto|para ir mirando|en cuanto puedas|como primer paso|para ir empezando|ahora que estamos aqui)$/u,'')
    .replace(/^(?:me )?apetece /u,'').replace(/^voy a necesitar /u,'').replace(/^(?:vamos )?de vuelta /u,'regresa ')
    .replace(/^(?:volvamos a |(?:me )?toca |voy a necesitar )(?=(?:ver|abrir|ir|revisar|consultar|mostrar|leer) )/u,'')
    .replace(/^(ver|consultar|revisar|mirar|leer) junt[oa]s /u,'$1 ')
    .replace(/^(?:vuelve|regresa) conmigo /u,'vuelve ')
    .replace(/^deja(?:me)? a la vista /u,'muestra ')
    .replace(/ para (?:empezar de cero|echar un ojo|ver como se usa)$/u,'')
    .replace(/^(?:me )?vuelves? a (?=[a-zñ]+(?:ir|ar|er))/u,'')
    .replace(/^(?:urge |(?:voy a|tengo que|puedo) (?=volver |consultar |mirar |ver |echar un vistazo ))/u,'')
    .replace(/\ben pantalla (?=(?:el|la|los|las) )/u,''),subject)
    .replace(/^tengo que consultar ([SH]) (?:abrelo|abrela|abrelos|abrelas)$/u,'SHOW $1')
    .replace(/^SHOW (?:por|conmigo|un rato|un instante|en primer plano|de vuelta|de nuevo|aqui|ya|a mano|un segundito|rapido|enseguida|ahora|directamente|donde pueda leer) /u,'SHOW ')
    .replace(/^SHOW (?:SHOW|SCREEN) /u,'SHOW ')
    .replace(/^para (?:comprobar|consultar|revisar) ([SH]) SHOW \1$/u,'SHOW $1')
    .replace(/^(?:SHOW (?:a )?)?(?:leer|ver|mirar|repasar|revisar|consultar|echar un vistazo) ([SH])$/u,'SHOW $1')
    .replace(/^(?:(?:voy a|quiero) )?(?:ver|mirar|ojear|consultar|leer) ([SH]) /u,'$1 ')
    .replace(/^SHOW VIEW para configurar APP$/u,'SHOW S');
  if(/^(?:a |al |vamos a |hasta )/u.test(s)&&/^[SH]$/u.test(t))return t==='H'?'help':'settings';
  if(/^[SH]$/u.test(t)&&/\b(?:sapifortis|navegador|app|programa|aplicacion|documentacion|guia integrada|manual de uso|centro|apartado|menu|pantalla|pagina de|panel|seccion)\b/u.test(s))return t==='H'?'help':'settings';
  const m=/^(?:SHOW ([SH])(?: SCREEN| si)?|([SH]) (?:aqui|SCREEN(?: un rato)?|SHOW (?:alli|la APP)|ponla delante|abrelo|abrela|abrelos|abrelas))$/u.exec(t);
  if(m)return m.includes('S')?'settings':'help';
}

const focus="(?:actual|activa|seleccionada|elegida|visible|abierta aqui|de primer plano|de delante|de ahora|de aqui(?: delante)?|en (?:curso|pantalla|primer plano|uso)|donde (?:estoy|sigo|leo)(?: ahora| leyendo)?|en (?:la )?que (?:estoy(?: trabajando)?|trabajo|leo|sigo)|con la que (?:trabajo|sigo|estoy trabajando)|que (?:aparece en pantalla|(?:miro|leo|veo|uso|consulto)(?: ahora| delante| en pantalla)?|acabo de (?:seleccionar|abrir)|se ve|tengo (?:(?:ahora )?en uso|a la vista|ahora|aqui|delante|abierta|seleccionada|activa|en pantalla)|estoy (?:mirando|viendo|leyendo|usando)(?: aqui| ahora)?|esta (?:seleccionada|activa|delante|en pantalla|en primer plano)))";
const current="(?:(?:esta|la) (?:pestaña|web|pagina|direccion) "+focus+"|esta(?: misma)? (?:pagina|web|pestaña|direccion)(?: web| abierta| actual| de aqui)?|(?:el enlace|el sitio|el articulo) "+focus+"|la (?:web|pagina) de la pestaña activa|lo que (?:estoy (?:consultando|leyendo|viendo)|consulto aqui|leo|veo aqui))";
const stored=[
  // Resolve the URL through a current tab or an explicitly identified
  // article. A remembered article or a link inside the page is not its URL.
  part("(?:la pagina|la direccion) de la pestaña "+focus+"|el enlace de la (?:web|pagina) actual","PAGE"),
  part("la (?:noticia|receta) (?:de esta pagina|que estoy leyendo)|esta (?:web|pagina) que he abierto|este sitio web","PAGE"),
  part("la (?:noticia|ficha) "+focus+"|la noticia de esta pestaña|la direccion de la pagina que veo|lo que tengo abierto|el articulo de esta pagina|el sitio de la pestaña actual|la pagina abierta|la direccion del sitio actual|la pagina de la pestaña actual|la web abierta|(?:el (?:articulo|enlace|sitio)|la (?:pagina|direccion|web)) de esta pestaña|(?:esta (?:pagina|web|pestaña|receta|noticia)|este (?:sitio|enlace|articulo))(?: que me (?:interesa|gusta)| que acabo de (?:ver|encontrar)| que tengo abierto| "+focus+"| del navegador| tan util)?|el (?:sitio|articulo|enlace) (?:que tengo abierto|que veo ahora|que estoy consultando|"+focus+")|"+current,'PAGE'),
  part("(?:(?:a|en|entre|a los|en los) )?(?:mis |los )?(?:marcadores|favoritos)|(?:de|como) favorit[ao]",'LIST'),
  part("(?:un )?(?:favorito|marcador)",'MARK'),
  part("(?:manda|guardas|tener|da(?:s|me)?(?= MARK)|llev(?:a|as|amos)|incluye|pas(?:a|ar|amos|as)|pon|pones|ponemos|poner|met(?:e|er)|conserv(?:a|ar)|guard(?:a|ar|e|amos|emos)|agreg(?:a|as|ar|amos)|añad(?:e|i|es|ir|imos)|dej(?:a|as|ar|amos)|crea|creas|creamos|crear|haz|hacer|haces|hacemos|marc(?:a|ar))(?:me)?",'SAVE'),
];
function save(s:string) {
  const t=reduce(s.replace(/\b(marcador|favorito) del /u,'$1 de el ').replace(/\bque lleve al /u,'que lleve a el '),stored)
    .replace(/^PAGE me (?:lo|la) SAVE LIST$/u,'SAVE PAGE LIST')
    .replace(/^PAGE quiero guardarl[ao] LIST$/u,'SAVE PAGE LIST')
    .replace(/^SAVE PAGE como MARK(?: del navegador| para (?:mañana|luego|despues))?$/u,'SAVE PAGE LIST')
    .replace(/^SAVE (?:ahora|aqui|ya) /u,'SAVE ')
    .replace(/^SAVE MARK aqui /u,'SAVE MARK ');
  return /^(?:SAVE (?:PAGE (?:marcada )?LIST|LIST PAGE|MARK (?:en|de|para|que lleve a) PAGE)|MARK (?:de|para) PAGE|LIST con PAGE|PAGE LIST|PAGE (?:guardal[ao]|añadel[oa]|marcal[ao]|dejal[ao]|ponl[ao]) LIST)$/u.test(t);
}
const plural="(?:(?:todas )?(?:las|mis|estas) pestañas(?: abiertas| del navegador| que tengo abiertas)?|cualquier pestaña|cada pestaña|toda pestaña)";
const groupRoles=[
  part("(?:el (?:termino|texto)|la (?:palabra|expresion|mencion))? ?\\x00","Q"),
  part(plural+"|(?:todas )?las que","T"),
  part("T (?:en (?:T |que )(?:leas|hay|haya|se (?:vea|nombra|menciona)|aparece|sale|diga|pone|contengan)|que correspondan a|que coincidan con|donde contengan|que hacen referencia a|con|de temas de|de|sobre|(?:que )?(?:(?:dic|trat|nombr|pon|pong|traig|tien|incluy|contien|conteng|teng|cit|muestr|tra|se refier|indic|indiqu|mencion|llev|habl)(?:en|an|e|a)(?: escrito| de| sobre| a)?|(?:en (?:las )?que|donde) (?:diga|salga|dice|sale|hay|haya|se vea|vea|leas|ves|se lea|aparece|aparezca|figura|ponga|pone|figure))) Q","MATCH"),
  part("(?:(?:a|al|en|dentro de) )?(?:(?:un|el) )?(?:(?:mismo|solo|unico|nuevo) )?grupo(?: de pestañas| nuevo| comun| unico| solo)?","G"),
  part("(?:agrup(?:a|ar|e|as|en|amos|emos|arlas)|junt(?:a|ar|e|as|amos)|reun(?:i|a|e|es|ir)|agrupalas|juntalas|juntarlas|unes)(?:me)?","GROUP"),
  part("(?:ponerlas|ponlas|ponemos|pones|poner|dejar|dejas|dejamos|metemos|colocas?|tener|organizar|manda|pasemos|pon|organiza|met(?:e|er)|deja|juntas|lleva|pasa|mete)(?:me)?","PUT"),
  part("(?:abre|prepara|preparas|creemos|formamos|haces|hacemos|forma|crea|creas|crear|haz|hacer|hagamos|arma|organiza)(?:me)?","MAKE"),
];
function groups(s:string){
  const t=reduce(s.replace(/^voy a necesitar /u,'').replace(/^querrias (?=(?:agrupar|juntar|reunir) )/u,'')
    .replace(/^unimos /u,'agrupamos ')
    .replace(/\b(hablan|hablen) sobre /u,'$1 de '),groupRoles)
    .replace(/^MATCH (?:que )?(?:esten|queden|dejalas|esas van) (?:(?:juntas|PUT|GROUP) )?G$/u,'MATCH G')
    .replace(/^MATCH GROUP todas( G)?$/u,'MATCH GROUP$1')
    .replace(/^MATCH quiero que las (?:agrupes|juntes|reunas)$/u,'MATCH GROUP')
    .replace(/^(?:solo |nos |dale )?GROUP (?:ahora |aqui |ya |por aqui )?/u,'GROUP ')
    .replace(/^T agrupadas MATCH$/u,'GROUP MATCH')
    .replace(/^MATCH GROUP aqui$/u,'MATCH GROUP')
    .replace(/^(?:entre|en|de) T GROUP T (?:hacen referencia a|mencionan|contienen|traen) Q$/u,'GROUP MATCH')
    .replace(/^(?:MAKE que )?MATCH (?:esten|queden|vayan) (?:agrupadas|GROUP)(?: G)?$/u,'GROUP MATCH')
    .replace(/^MATCH (?:se GROUP|MAKE G)$/u,'GROUP MATCH')
    .replace(/^PUT (?:GROUP|PUT) MATCH$/u,'GROUP MATCH')
    .replace(/^(?:entre|en|de) T (?=(?:GROUP|PUT) MATCH)/u,'')
    .replace(/^MATCH (?:me )?las (GROUP|PUT)(?: aqui)?/u,'MATCH $1')
    .replace(/^MATCH (?:junta|agrupa|reune)(?:me)?las(?: todas)?$/u,'MATCH GROUP')
    .replace(/^MATCH (?:(?:quiero|me gustaria) )?(?:tenerlas|verlas) (?:GROUP|agrupadas)$/u,'MATCH GROUP')
    .replace(/^PUT agrupadas MATCH$/u,'GROUP MATCH')
    .replace(/^(?:entre|en|de) T (GROUP|PUT) las (?:de|con) Q$/u,'$1 MATCH')
    .replace(/^con MATCH (?:MAKE|PUT) G$/u,'MAKE G con MATCH').replace(/^vayan GROUP MATCH$/u,'GROUP MATCH');
  return /^(?:(?:GROUP|agrupadas) (?:MATCH(?: todas)?(?: G)?|G MATCH)|G (?:(?:para|con|de) )?MATCH|MATCH (?:todas )?G(?: para todas)?|PUT (?:G (?:de |con )?MATCH|MATCH (?:todas )?G|G para MATCH)|G PUT MATCH|MAKE (?:con MATCH G|G (?:para|con|de) MATCH)|MATCH (?:(?:podemos )?PUT (?:esas )?G|GROUP G|formen G|(?:las )?(?:quiero |necesito |podemos |me interesa |dejamelas |dejalas |tenerlas |PUT )?(?:GROUP|agrupadas|juntas)|(?:las )?PUT G|vayan G)|(?:que )?vayan juntas MATCH)$/u.test(t);
}

// Reduce reference and voice before the scope grammar. Only a referenced
// singular tab can absorb a focus modifier. Keep plural relative clauses
// attached to the affected set, including the polarity of their predicate.
function tabReferences(text:string) {
  return text
    .replace(/\bpestañas abiertas (?:en|de) youtube\b/u,'pestañas de youtube')
    .replace(/\bque (?:estoy consultando|se muestra|se ve)(?: ahora)?\b/gu,'que veo')
    .replace(/\bque tengo (?:delante de mi|en primer plano)\b/gu,'que tengo delante')
    .replace(/\bque (uso|leo|miro|veo) en este momento\b/gu,'que $1')
    .replace(/\b(?:en silencio|en mudo) (?:a )?excepcion de /u,'en silencio a excepcion de ')
    .replace(/^(?:sigo aqui|me quedo aqui) (?=(?:cierr[ae]|quit[ae])(?:me)? )/u,'')
    .replace(/^(?:es hora de|hazme sitio y) (?=(?:cerrar|cierra|quita|quitar) )/u,'')
    .replace(/^de (?:todas )?(?:mis|las) pestañas ((?:cierr[ae]|cerrar|quit[ae]|quitar|silenci[ae]|silenciar)(?:me|nos)?) las que /u,'$1 las pestañas que ');
}

const tabParts=[
  part("(?:(?:el|al|del|todo el) resto de (?:las |mis )?|(?:todas )?(?:las |mis )?(?:otras|demas) )pestañas(?: de aqui| abiertas| que tengo abiertas| del navegador)?","OTHERS"),
  part(current+"|la "+focus+"|esta(?: misma| de aqui| que veo| que estoy usando)?|donde estoy(?: leyendo)?","A"),
  part("(?:(?:todas )?(?:mis|las) (?:pestañas abiertas |pestañas |paginas )?(?:que (?:estan |esten |vienen |vengan |son |sean |tengo abiertas |pertenecen al sitio |tengo ))?)?(?:del (?:sitio|dominio|portal) (?:de )?|de la web de |de |con |en )?youtube","Y"),
  part("sin (?:sonido|audio)","QUIET"),
  part("(?:en |entre |de )?(?:la )?barra de pestañas|en (?:las|mis) pestañas$","BAR"),
  part(plural+"|todo lo de las pestañas|todas|todo","ALL"),
  part("ALL (?:de (?:fondo|atras)|(?:de|en) segundo plano|que (?:(?:tengo|estan) en segundo plano|no estoy (?:mirando|usando|viendo)|no esten activas|no estan activas|estan detras|no sean A|no teng[oa] delante)|ajenas a A)|las de atras","BG"),
  part("ALL (?:que (?:pertenecen|pertenezcan) a sitios distintos Y|que (?:estan|esten) fuera Y|que no (?:esten|estan) abiertas Y|que no vengan Y|que no pertenezcan a Y|ajenas al dominio Y|ajenas a Y|que no (?:sean?|esten?) Y|fuera Y|de fuera Y|que no (?:sean?|esten?) (?:de|en) Y)","OUT"),
  part("ALL (?:de otros sitios|de otro sitio|del resto de sitios|de fuera|de los demas sitios)","SITES"),
  part("(?:ALL )?las (?:otras|demas)|el resto|todo lo demas|las restantes","REST"),
  part("(?:a )?(?:cerr(?:a|as|ar|amos|emos|ando)|cierr(?:a|as|e|es|en)|quit(?:a|as|amos|e|ar)|retir(?:a|as|ar)|sac(?:a|as|ar)|elimin(?:a|ar)|fuera)(?:me|nos|las|lo|les)?","C"),
  part("(?:deja|dejas|dejamos|dejar|mantener|manten|ten|conservas?|conservar|salva|quedate|nos quedamos|me quedo|sigue|sigo|mantenga|quede|queden|se quede|se queden|se mantenga|dejando)(?:me|te)?","K"),
  part("exceptuando|salvo|a excepcion de|excepto|menos|sin (?:afectar|tocar)","EX"),
  part("(?:(?:ALL |todo |el )?(?:sonido|audio)|la musica)","SOUND"),
  part("(?:(?:a|en) (?:modo )?(?:mudo|mute|silencioso|silencio)|sin (?:audio|sonido))","QUIET"),
  part("(?:silenci(?:a|ar|e|as|es|en|amos|emos)|call(?:a|as|ar|amos|emos))(?:me|las)?","MUTE"),
  part("(?:pas(?:a|ar)|pon(?:er|emos|es)?|mete|K)(?:me|le)? (?:QUIET|silencio)(?! excepcion de)","MUTE"),
  part("(?:(?:(?:cort|apag|desactiv|quit)(?:a|as|ar|amos)|C)(?:me|les)? SOUND|C el audio)(?: de| en| a)?","MUTE"),
  part("(?:solamente|unicamente|solo|nada mas(?: que)?)","ONLY"),
];
// Normalize case, voice and topicalization independently. Keep the side
// of each argument explicit so "cierra YouTube" never protects YouTube.
function tabStructure(reduced:string):Intent|undefined {
  const s=reduced
    .replace(/^(?:vamos|basta con) C /u,'C ')
    .replace(/^K como unicas? abiertas? ([AY])$/u,'K ONLY $1')
    .replace(/^ALL (?:C|cerrad[ao]s?|se C) EX /u,'C ALL EX ')
    .replace(/^(?:quedemonos|mantenemos|se mantengan) /u,'K ')
    .replace(/^ONLY (?:hace falta|me interesa) K /u,'K ONLY ')
    .replace(/^ALL cerradas EX /u,'C ALL EX ')
    .replace(/^K (?:mudas|calladas) ALL EX A$/u,'MUTE ALL EX A')
    .replace(/^ONLY C ALL EX /u,'C ALL EX ')
    .replace(/^(C|K|MUTE) (?:ya|aqui|ahora) /u,'$1 ')
    .replace(/^(C|MUTE) ALL (?:aqui|ya) EX /u,'$1 ALL EX ')
    .replace(/^(?:ver|este) (abiertas? ONLY [AY])$/u,'K $1')
    .replace(/^K (?:ALL cerrad[oa]s?|cerrad[oa]s? ALL) EX /u,'C ALL EX ')
    .replace(/^(?:ALL QUIET|K ALL mud[oa]s?) EX A$/u,'MUTE ALL EX A')
    .replace(/^(?:voy a seguir (?:en|con|viendo)|K (?:en|viendo)|vale|basta|sirve) ([AY]) /u,'K $1 ')
    .replace(/(?:^| )(?:en la barra|de la barra|de aqui|en la ventana|BAR)(?= |$)/gu,' ').trim().replace(/ +/gu,' ')
    .replace(/\b(?:siga[n]?|sigui(?:era|eran)|seguir|seguir[an]+|seguirian|qued(?:ar|ara|aria|en?)|quedarme|quedarnos|conservando|manteniendo|respetando|dejando|respet[ae]|guarda(?:me)?|quedando)\b/gu,'K')
    .replace(/\b(?:debe[ns]?|ha[n]? de|tiene[n]? que|quiero que|quiero|necesito(?: que)?|me interesa que) K\b/gu,'K')
    .replace(/\bK K\b/gu,'K')
    .replace(/\b(?:sin C|sin tocar|salvo|a excepcion de|menos|exceptuando|excepto)\b/gu,'EX')
    .replace(/\b(?:SITES EX Y|ALL EX Y)\b/gu,'OUT')
    .replace(/\b(?:BG|REST)\b/gu,'OTHERS');
  // A resumed demonstrative needs an explicit antecedent; "esa" alone
  // cannot designate the active tab.
  if(/^(?:A (?:K |dejala )?(?:ONLY esa|esa sola|sola|ONLY) abierta|A C (?:OTHERS|REST)|(?:abierta ONLY|ONLY abierta) A)$/u.test(s))return 'closeActive';
  if(/^(?:ONLY (?:esten )?abiertas Y|abiertas ONLY Y)$/u.test(s))return 'closeDomain';
  if(/^(?:K abierto Y|(?:con )?Y basta|cuento Y) C OTHERS$/u.test(s))return 'closeDomain';
  const keep=s.replace(/^K (?:abiertas? )?([AY]) OTHERS C$/u,'K $1 C OTHERS')
    .replace(/^yo K /u,'K ')
    .replace(/^(?:Y abierto|pongo Y|voy a seguir viendo Y|Y me sirve) C OTHERS$/u,'K Y C OTHERS')
    .replace(/^basta con A /u,'K A ')
    .replace(/^no (?:C|quites) ([AY]) C OTHERS$/u,'K $1 C OTHERS')
    .replace(/^estoy en ([AY]) /u,'K $1 ')
    .replace(/^bastan Y /u,'K Y ')
    .replace(/^K ONLY con /u,'K ONLY ')
    .replace(/\b(?:necesito|me interesa|me bastan|estoy en|voy a seguir con|voy a usar|sigo con) ([AY]) (?=C |MUTE |pon |K OTHERS)/gu,'K $1 ')
    .replace(/\bK con ([AY])\b/gu,'K $1')
    .replace(/\b(K|ONLY) abiertas? (ONLY )?([AY])\b/gu,'$1 $2$3')
    .replace(/\b([AY]) abiertas?\b/gu,'$1')
    .replace(/\b(?:ONLY K|K ONLY)\b/gu,'ONLY')
    .replace(/^ONLY (?:necesito|quiero)(?: abiertas?)? /u,'ONLY ')
    .replace(/^([AY]) (?:K|se K) ONLY$/u,'ONLY $1')
    .replace(/^K ([AY]) ONLY$/u,'ONLY $1')
    .replace(/^C OTHERS (?:y |pero )?(?:K|ONLY) A$/u,'K A C OTHERS')
    .replace(/^C ALL (?:y |pero )?(?:EX|K|ONLY) ([AY])$/u,'K $1 C OTHERS');
  if(/^C ALL EX A$/u.test(s))return 'closeActive';
  if(/^C OUT$/u.test(keep))return 'closeDomain';
  const open=/^(?:ONLY ([AY])|(?:K|ONLY) ([AY]) (?:y |pero )?C OTHERS)$/u.exec(keep);
  if(open&&(open[2]||/(?:^| )K |^ONLY (?:quiero|necesito) /u.test(s)))return open.includes('Y')?'closeDomain':'closeActive';
  if(/^C OTHERS$/u.test(keep)&&!reduced.includes('REST'))return 'closeActive';
  const audio=s.replace(/^(?:hablan a la vez|estoy grabando|tengo una (?:charla|reunion|llamada)) (?=MUTE )/u,'')
    .replace(/^les MUTE /u,'MUTE ')
    .replace(/^(?:K )?SOUND ONLY en A$/u,'ONLY AUDIBLE A')
    .replace(/^ONLY quiero (?:oir|escuchar) /u,'ONLY AUDIBLE ')
    .replace(/^no (?:suene nada EX|se (?:oiga|escuche) otra que) A$/u,'ONLY AUDIBLE A')
    .replace(/^ONLY debe tener SOUND /u,'ONLY AUDIBLE ')
    .replace(/^(?:corta|apaga|desactiva|C) ALL SOUND EX /u,'MUTE ALL EX ')
    .replace(/^(?:yo )?escucho ONLY A /u,'AUDIBLE A ')
    .replace(/^haz callar /u,'MUTE ')
    .replace(/^(?:ONLY )?(?:me interesa |necesito )?(?:SOUND de )?A (?=(?:K|pon) OTHERS QUIET|MUTE )/u,'AUDIBLE A ')
    .replace(/\b(?:pon|poner|ponme|K|dejas|dejarlo) (ALL|OTHERS) QUIET\b/gu,'MUTE $1')
    .replace(/\bMUTE (?:a |de |en )?/gu,'MUTE ')
    .replace(/^no (?:se )?(?:oiga|escuche|suene) mas que /u,'ONLY suene ')
    .replace(/^(?:K que |que )/u,'')
    .replace(/\b(?:(?:se )?(?:oiga|escuche|suene|escuchar|oir|pueda oir|(?:debe|tiene que) (?:escucharse|oirse|sonar))|(?:tenga|con) SOUND)\b/gu,'AUDIBLE')
    .replace(/^(?:yo )?(?:escucho|oir|escuchar|quiero|necesito|me interesa) (?:SOUND de )?A /u,'AUDIBLE A ')
    .replace(/^(?:K |sigo |voy a usar )(?:con )?(?:AUDIBLE )?A (?:con SOUND )?(?=MUTE )/u,'AUDIBLE A ')
    .replace(/^(?:ONLY K (?:que )?AUDIBLE|K AUDIBLE ONLY|K ONLY AUDIBLE) /u,'ONLY AUDIBLE ')
    .replace(/^AUDIBLE ONLY /u,'ONLY AUDIBLE ');
  if(/^(?:ONLY AUDIBLE A|AUDIBLE A (?:y )?MUTE OTHERS|MUTE ALL EX A)$/u.test(audio))return 'mute';
  if(/^MUTE OTHERS$/u.test(audio)&&!reduced.includes('REST'))return 'mute';
}

function scope(s:string):Intent|undefined {
  if(!s.includes('pestaña')&&!/(?:^| )paginas de youtube$/u.test(s))return;
  // Require the protected object to follow its own retention verb or
  // exception marker. Targets of a closing verb never count as exclusions.
  const roles=reduce(tabReferences(s),tabParts)
    .replace(/^pestañas QUIET EX /u,'ALL QUIET EX ')
    .replace(/^A que K /u,'A K ');
  if(/\b(?:OTHERS|REST|BG) (?:EX|salvo|menos|excepto)\b/u.test(roles))return;
  // "Background" is relative to the active tab. It cannot be the
  // complement of a site, even after both reduce to "the others".
  if(/\bBG\b/u.test(roles)&&/\b(?:Y|OUT|SITES)\b/u.test(roles))return;
  const parsed=tabStructure(roles);
  if(parsed)return parsed;
  const t=roles
    .replace(/^(?:de|entre) ALL (?:que )?/u,'')
    .replace(/^BAR (?:que )?/u,'')
    .replace(/^al C ALL (?:pero )?K /u,'C ALL EX ')
    .replace(/^C ALL(?: BAR)? (?:y |pero )?K (?:ONLY )?/u,'C ALL EX ')
    .replace(/^C (ALL|OTHERS) con ([AY]) como excepcion$/u,'C $1 EX $2')
    .replace(/^K abierta ONLY A$/u,'K ONLY A')
    .replace(/^K ONLY Y entre ALL$/u,'K ONLY Y')
    .replace(/^C ALL Y como excepcion$/u,'C ALL EX Y')
    .replace(/^no hacen falta SITES C ALL EX Y$/u,'C ALL EX Y')
    .replace(/^guardas Y abierto y C OTHERS si$/u,'KEEP Y C OTHERS')
    .replace(/^(?:K |ONLY K |K ONLY )(?:en |con )?(?:abiert[ao]s? )?(?:ONLY )?([AY])(?: abiert[ao]s?| BAR)?(?: y| mientras)? /u,'KEEP $1 ')
    .replace(/^([AY]) (?:se queda|K abiert[ao]s?|sigue abiert[ao]s?) /u,'KEEP $1 ')
    .replace(/^C (OTHERS|REST) y K ([AY])$/u,'KEEP $2 C $1')
    .replace(/^C (OTHERS|REST) K ([AY])$/u,'KEEP $2 C $1');
  if(/\b(?:Y|OUT|SITES)\b/u.test(t)){
    if(/\b(?:A|BG)\b/u.test(t))return;
    if(/^(?:C (?:OUT|ALL EX Y)|EX Y C ALL|KEEP Y (?:C (?:REST|OTHERS|SITES)|(?:OTHERS|REST) C)|(?:estoy viendo|ONLY) Y (?:se queda )?C SITES|Y abiertas y OTHERS cerradas)$/u.test(t))return 'closeDomain';
    // An exclusive open state must name ALL tabs of the domain.
    if(/^(?:(?:K ONLY|ONLY K) (?:abiertas )?Y(?: abiertas| BAR)?|K Y como unicas pestañas abiertas|(?:la unica web|el unico sitio) que (?:quiero abierta|debe quedar) BAR es Y)$/u.test(t))return 'closeDomain';
    return;
  }
  if(/^(?:C (?:OTHERS|BG|ALL EX A)|KEEP A (?:C (?:OTHERS|REST)|(?:OTHERS|REST) C)|(?:OTHERS|REST) C A se queda|no uso OTHERS C|con A sola me basta C REST|no me C A al C (?:REST|OTHERS))$/u.test(t))return 'closeActive';
  if(/^(?:KEEP A nada mas|K (?:abierta )?A (?:ONLY|nada mas|como unica abierta)|K ONLY A(?: abierta)?|A sea la unica pestaña abierta|A sola|no K ninguna otra pestaña abierta aparte de A)$/u.test(t))return 'closeActive';
  const sound=t.replaceAll('BG','OTHERS')
    .replace(/^(?:(?:K|quedo) con SOUND de A|A K sonando) /u,'KEEP-AUDIO ')
    .replace(/^MUTE EX el de A$/u,'MUTE ALL EX A')
    .replace(/^MUTE lo que suene en /u,'MUTE ')
    .replace(/^MUTE (?:en |de )?/u,'MUTE ')
    .replace(/^pon(?:me)? ALL QUIET /u,'MUTE ALL ');
  if(/^(?:MUTE (?:OTHERS|ALL EX A)|KEEP-AUDIO (?:MUTE OTHERS|REST ponlas QUIET)|(?:QUIET|silencio en) (?:ALL EX A|OTHERS)|(?:ALL EX A|OTHERS) (?:que )?no (?:tengan SOUND|suenen)|no (?:sonaran|suenen) OTHERS|(?:(?:K ONLY|KEEP) A con SOUND|A es la unica pestaña que debe sonar|hacemos que ONLY suene A)|MUTE salvo el de A|OTHERS QUIET guardo SOUND en A|MUTE OTHERS poniendolas QUIET)$/u.test(sound))return 'mute';
}

export function spanishRoles(text:string):Intent|undefined {
  if(/[A-Z]/u.test(text))return;
  const tail=text.lastIndexOf(' para ');
  let s=(tail>=0&&goal.test(text.slice(tail+1))?text.slice(0,tail):text).replace(purpose,'')
    .replace(/ (?:un segundito|cuanto antes|por|para mi|que no entiendo (?:esto|una cosa))$/u,'');
  for(const reason of motivation)s=s.replace(reason,'');
  const panel=/^(?:quiero|necesito|quisiera) que me abras (.+)$/u.exec(s);
  if(panel)return destination('abre '+panel[1]);
  if(/^(?:necesito|quiero) (?:solo|unicamente) (?:las|mis) pestañas (?:que tengo )?abiertas /u.test(s)){
    return scope(s.replace(/^(?:necesito|quiero) /u,'deja '));
  }
  if(/^(?:necesito|me interesa) la pestaña /u.test(s)){
    const retained=scope(s);
    if(retained)return retained;
  }
  // Preserve deictic complements (de ahora) when stripping request adverbs.
  s=s.replace(/^(?:venga|toca|vamos(?= (?:cierra|quita|abre|silencia|agrupa) )) /u,'').replace(please,'').replace(please,'').replace(/^me (?!quedo )/u,'').replace(/(?<! de) (?:ya|ahora(?: mismo)?)$/u,'');
  if(s.includes('\0'))return s.includes('pestaña')&&groups(s)?'group':undefined;
  if(save(s))return 'bookmark';
  return destination(s)??scope(s);
}
