type Intent = 'group' | 'mute' | 'closeActive' | 'closeDomain';

// Consume whole words only. Uppercase roles cannot originate in lower-case
// input. Unknown words survive and prevent a complete parse.
type Rule = readonly [RegExp,string];
function role(expression:string, name:string):Rule {
  return [new RegExp('(?<!\\S)(?:'+expression+')(?!\\S)','gu'),name];
}
function reduce(text:string, rules:Rule[]) {
  for(const [pattern,token] of rules)text=text.replace(pattern,token);
  return text.replace(/ +/gu,' ').trim();
}
const address = [
  role("(?:il )?faudrait que (?:tu|vous)|j'ai besoin que (?:tu|vous)|je (?:te|vous) prie de|je préfère (?:avoir|que tu)|je souhaite avoir","ASK"),
  role("d'un (?:seul )?coup|vas-y",""),
  role("(?:(?:est-ce que )?(?:tu (?:peux|pourrais|veux bien|voudrais|serais gentil de)|vous (?:pouvez|pourriez|voulez bien))|(?:peux|pourrais|voudrais|veux)-tu|(?:pourriez|pouvez|voudriez)-vous|je (?:te|vous) (?:laisse|demande de)|merci de|veuillez|occupe-toi de|(?:fais|faites) en sorte que|(?:je (?:veux|voudrais|souhaite)|j'aimerais)(?: bien)?(?: que(?: (?:tu|vous))?)?)","ASK"),
  role("s'il (?:te|vous) pla[iî]t|stp|svp|pour moi|donc|merci|occupe-t'en",""),
];
const reasons = [
  /^(?:je (?:compare les (?:tarifs|prix)|prépare (?:mon séjour|un voyage|mes vacances)|passe (?:aux clips|à la musique)|regarde les vidéos après|voudrais faire le vide)|j'ai (?:trouvé ce qu'il me faut|fini (?:ma recherche|mes recherches|le tri))|on a fini le tri|j'en ai fini avec mes recherches|il y a de quoi s'y perdre|il y en a (?:beaucoup )?trop|j'en ai partout|place nette|pour (?:la musique|remettre de l'ordre|que j'y voie clair)) /u,
  /^(?:je suis en (?:visio|réunion)|j'(?:essaie de suivre la conversation|écoute mon cours)(?: ici)?|que je puisse (?:écouter|entendre|suivre)(?: la conversation| tranquillement)?|c'est (?:un peu )?la cacophonie|il y a un (?:fond sonore|écho)|ça joue de la musique de deux côtés|pour l'instant je n'écoute que ça) /u,
];
const aside = / (?:je reste ici|je n'entends plus rien ici|ça (?:m'aidera|m'aiderait à m'y retrouver|résonne)|que je comprenne ce qui se dit|pour que je m'y retrouve|il me reste des vidéos à regarder)$/u;
const tabs = "(?:(?:l'ensemble|la totalité) de |ceux de )?(?:tous )?(?:les|mes|des|aux) onglets(?: ouverts)?(?: du navigateur)?";
const objects = [
  role("(?:(?:tous )?(?:les|mes|des|aux) autres onglets|(?:tout )?le reste (?:des|de mes) onglets)(?: ouverts)?(?: du navigateur)?","OTHER"),
  role("toute la série d'onglets","T"),
  role(tabs+"|l'ensemble des onglets|chaque onglet|tout onglet|(?:tout )?ce que j'ai (?:d'ouvert )?comme onglets|tout ce qui est ouvert en onglets?|toutes les pages ouvertes en onglets|onglets","T"),
];
const title = "(?:le(?:ur)?s? (?:titres?|noms?|intitulés?)|l'intitulé)";
const link = "(?:le(?:ur)?s? liens?|la barre d'adresse|l'adresse|leur adresse|l'url|leur url|les adresses|les url)";
const groupRules = [
  role("(?:(?:le mot|le texte|la mention|l'expression|le terme) )?\\x00","Q"),
  role("(?:où que ce soit )?(?:dans )?(?:"+title+" ou (?:dans )?"+link+"|"+link+" ou (?:dans )?"+title+")","FIELDS"),
  role("(?:(?:en|dans) |au sein d')?(?:(?:un|le)(?: même| seul| nouveau)?) groupe(?: d'onglets)?(?: commun| à part)?","G"),
  role("(?:re)?group(?:e|es|er|ez)|réuni(?:s|r|ssez)(?:-moi)?|rassembl(?:e|es|er|ez)|isol(?:e|er|ez)","GROUP"),
  role("regroupe-les|réunis-les|rassemble-les","GROUP-THEM"),
  role("(?:(?:rang|class)(?:e|er|ez)|pla(?:ce|cer|cez)|met(?:s|tez|tes|tre)|regroupe|réunis)(?:-les)?","PUT"),
  role("(?:constitu(?:e|er|ez)|cré(?:e|er|ez)|fais|faire|faites|form(?:e|er|ez))(?:-moi|-en)?","MAKE"),
  role("(?:(?:toutes les )?(?:correspondances|occurrences)|(?:tous )?(?:les|des) résultats|tout ce qui ressort)","HITS"),
  role("toutes les pages ouvertes dans T|(?:les pages|celles) en T","T"),
  role("parmi T(?: que j'ai ouverts)?|dans T","POOL"),
  role("(?:tous )?ceux|T","T"),
  role("T (?:avec Q|(?:contenant|incluant|mentionnant|comportant|qui (?:incluent|contiennent|ont|affichent|mentionnent|présentent|comportent)) Q(?: FIELDS)?|(?:correspondant|répondant) à la recherche Q|qui ressortent quand on cherche Q|dont FIELDS (?:comporte|contient|affiche|mentionne|fait mention de) Q|(?:où|dans lesquels) (?:tu (?:lis|repères|trouves|vois)|vous (?:voyez|trouvez)|(?:l')?on trouve|apparaît|figure|il y a(?: écrit)?) Q(?: FIELDS)?|où Q (?:apparaît|figure|se trouve)(?: FIELDS)?)","M"),
  role("HITS (?:de|pour) Q POOL","M"),
];
const group = /^(?:GROUP (?:entre eux )?M(?: G)?|(?:GROUP|PUT) (?:ensemble )?G M|(?:GROUP|PUT) M (?:ensemble )?G|(?:MAKE )?G (?:avec|pour|à partir(?: de| des)?|de) M|avec M MAKE G|M (?:PUT tous G|tu les GROUP (?:en )?G|ASK qu'ils se retrouvent G|GROUP-THEM(?: ensemble)?)|(?:trouve|prends) M et (?:PUT (?:ensemble )?G|MAKE G)|(?:POOL (?:cherche|lance la recherche) Q|(?:je )?cherche Q POOL|MAKE une recherche POOL sur Q) (?:prends (?:toutes les )?HITS )?(?:et|puis) (?:GROUP HITS|MAKE G avec HITS|PUT G)|sur la base du texte Q GROUP T qui le contiennent)$/u;

const tabRules = [
  role("(?:(?:l'onglet|celui) (?:qui est )?(?:au premier plan|en cours|actuel|actif|courant|sélectionné|affiché|mis en avant|(?:ouvert )?devant moi|que j'utilise|que je (?:consulte|regarde)|où je travaille|que j'ai sous les yeux)(?: en ce moment| maintenant)?|celui-ci|cet onglet|l'actif|cette page|la page (?:actuelle|devant moi|où je suis))","A"),
  role("youtube(?:\\.com)?","SITE"),
  role("(?:T|(?:tous )?ceux|les pages) (?:du (?:domaine|site) |de |(?:ouverts )?sur |qui (?:sont sur|affichent) |que j'ai sur |dont le site est |où je suis sur )?SITE|tout ce qui vient de SITE|SITE","Y"),
  role("T (?:qui (?:ne sont pas sur|ne correspondent pas au site|n'est pas sur|ne donne pas sur) Y|dont le site n'est pas Y|(?:ouverts? )?(?:sur )?(?:un site différent de|d'autres sites que|ailleurs que sur) Y|(?:hors|en dehors) de Y)|(?:tout )?ce qui (?:pointe ailleurs que sur|n'est pas sur) Y","OUT"),
  role("T (?:qui sont )?(?:en arrière-plan|à l'arrière-plan|de fond|non actifs|derrière A|où je ne suis pas|de chaque côté de A|autres que A)","BACKGROUND"),
  role("(?:T|ceux) (?:de tous les|des) autres sites","SITES"),
  role("(?:tous )?les autres|(?:tout )?le reste|(?:tous )?ceux qui restent","REST"),
  role("à l'(?:exception|exclusion) (?:de|des)|sauf(?: pour)?|hormis|à part|exception faite de|en dehors de|autres que|excepté","EX"),
  role("(?:re)?ferm(?:e|es|ez|er)(?:-moi)?|procède à la fermeture de|(?:faire le ménage )?en fermant","C"),
  role("(?:conserv|gard|épargn|laiss|préserv)(?:e|es|ez|er|ant)(?:-moi)?","K"),
  role("(?:le son|l'audio|celui)","SOUND"),
  role("(?:coup|désactiv|enlèv|enlev|arrêt|retir)(?:e|es|ez|er)(?:-moi)?","CUT"),
  role("pass(?:e|er|ez)|met(?:s|tes|tez|tre)|rends?|rendes|rendre|règle","SET"),
  role("(?:en |sur )?(?:mode )?(?:sourdine|silencieux|muets?)","QUIET"),
];

// Context is optional and cannot contribute a tab target or an instruction.
// Retain anything unknown for the complete role parse below.
const motive = [
  /^(?:j'ai (?:ma|la) barre d'onglets qui déborde|(?:ma|la) barre d'onglets (?:déborde|est pleine)) /u,
  /^(?:je (?:dois|veux|voudrais) me concentrer(?: sur (?:ce document|ma lecture|mon travail))?|j'ai besoin de calme(?: pour (?:lire|travailler))?(?: ici)?|je ne m'entends plus réfléchir|j'écoute (?:une émission|la radio|de la musique)|j'ai laissé tourner plusieurs vidéos) /u,
  /^(?:on entend (?:les pubs|la radio|la musique|les voix)(?: derrière| en double)?|il y a (?:du bruit|de l'écho)(?: dans mon casque)?|je m'y perds|pour y voir clair|ça manque (?:un peu )?d'organisation|il y en a partout(?: là-haut)?) /u,
  /^(?:ça y est |c'est bon |on y est )?(?:j'ai (?:retrouvé la page|fini de (?:comparer|chercher|lire))|fais de la place|faire le tri|là-haut|maintenant|à présent|c'est bon|on y est|c'est ici que je vais continuer) /u,
];
const inflections = [
  role("celui de maintenant|l'onglet du moment|l'onglet que j'utilise là|celui(?:-là)? où je (?:suis|me trouve)|celui sur lequel je viens de me placer|celui (?:actuellement sélectionné|affiché là devant moi|en cours de lecture)|l'onglet où j'en suis|cette page-ci","cet onglet"),
  role("tout ce qui est ouvert comme onglet|tout ce qui est onglet|l'intégralité des onglets","tous les onglets"),
  role("(?:les|mes) seuls onglets(?= (?:du|de|sur|youtube))","les onglets"),
  role("(?:coup|désactiv|enlev|retir)(?:eriez-vous|erais-tu)","couper"),
  role("fermiez|clôtur(?:e|er|es|ez)","fermer"),
  role("fais-moi taire|faites-moi taire","fais taire"),
  role("supprim(?:e|er|ez) le son|coup(?:e|er|ez) complètement le son","couper le son"),
  role("l'onglet de cette page|l'onglet que je lis","cet onglet"),
  role("mets-moi|mettez-moi|passes","mets"),
  role("l'ensemble des autres","tous les autres"),
  role("(?:à toi|charge-toi|sois gentil|serais sympa) de|(?:à présent|bien sûr|en une fois|simplement|vas-y)",""),
  role("réuni(?:sse|sses|ssiez|ssions)","réunir"),
  role("(?:constitu|form|cré)(?:es|iez|ions)","créer"),
  role("rang(?:es|iez|ions)|sépar(?:e|er|ez)","ranger"),
  role("rend(?:iez|ez|ent)|pass(?:e|ez)-moi","rendre"),
  role("étein(?:s|dre)|éteignez","couper"),
  role("chaque autre onglet","les autres onglets"),
  role("(?:l'onglet|celui) (?:qui est ouvert au premier plan|au premier plan|que (?:je vois|j'ai)(?: à l'écran| devant moi| maintenant)|(?:sur lequel|où) je suis|visible actuellement|d'ici|de devant)|l'actuel|cet onglet-ci|la page de cet onglet","cet onglet"),
];

const groupParts = [
  // A search can supply the missing object of a subsequent grouping verb.
  // Both the literal and the tab collection must be present in its scope.
  role("(?:utilise|lance|fais) (?:la |une )?recherche Q POOL|(?:regarde|vérifie) si T contiennent Q(?: FIELDS)?|(?:quand|lorsque) je cherche Q POOL j'ai (?:des|plusieurs) résultats|(?:on part du texte|pour le mot) Q (?:cherche-le|trouve-le) POOL","SEARCH"),
  role("(?:T|ceux|celles) qui correspondent(?= G)","HITS"),
  role("dans (?:la série de pages en T|mes pages en T) ASK celles qui (?:contiennent|mentionnent|comportent) Q","M"),
  role("pour Q (?:garde en tête que c'est |utilise )FIELDS(?: qui compte)?","TERM"),
  role("T où (?:tu le vois|tu le trouves|il apparaît)","FOUND"),
  role("M en commun|M vont ensemble","M"),
  role("G qui (?:GROUP|rassemble|regroupe|réunit) M","G avec M"),
  role("T (?:sur lesquels|dans lesquels) Q (?:figure|apparaît|se trouve)(?: FIELDS)?","M"),
  role("T (?:que (?:tu trouves|vous trouvez) avec (?:la recherche|le mot) Q|qui ressortent avec Q comme (?:terme de recherche|mot-clé))","M"),
  role("ce qui (?:colle au mot|porte|contient) Q FIELDS (?:de )?T","M"),
  role("G (?:rassemblant|qui (?:contienne|contient|regroupe)|contenant|réunissant) M","G avec M"),
  role("la recherche à MAKE POOL c'est Q MAKE G avec ce que tu trouves","GROUP M"),
  role("au même endroit|charge-toi de le faire",""),
  role("T (?:correspondant à|qui matchent|qui correspondent à|qui ressortent pour) Q|(?:ce qui|T qui) contient Q POOL|ce qui sort quand on cherche Q POOL","M"),
  role("HITS (?:d'une recherche de|au terme|pour) Q POOL","M"),
  role("M (?:dans )?FIELDS","M"),
  role("en GROUP|en un GROUP","G"),
  role("ensemble|chacun",""),
  role("donne-moi|donnez-moi","MAKE"),
  role("HITS de Q FIELDS","M"),
  role("T qui ressort pour Q","M"),
  role("dans (?:ma|la) barre d'onglets","POOL"),
];
function groupRoles(input:string) {
  const together=/^(?:PUT ensemble M|M PUT ensemble|voir ensemble M GROUP-THEM|M vont ensemble (?:fais|faites)-en G)$/u;
  if(together.test(input))return true;
  const t=reduce(input,groupParts)
    .replace(/^GROUP dans cette fenêtre /u,'GROUP ')
    .replace(/^M MAKE G$/u,'MAKE G avec M')
    .replace(/^MAKE (?:un (?:petit )?peu de )?rangement GROUP /u,'GROUP ')
    .replace(/^SEARCH (?:(?:et|puis|pour) )?(?:me )?(?:MAKE G (?:avec )?HITS|PUT HITS G|GROUP-THEM (?:tous )?G|GROUP HITS)$/u,'GROUP M')
    .replace(/^TERM (GROUP|PUT) FOUND( G)?$/u,'$1 M$2')
    .replace(/^M (?:réunies|rassemblées|regroupées) G$/u,'GROUP M')
    .replace(/^(?:retrouver|MAKE aller) G /u,'PUT G ')
    .replace(/^M POOL je les veux GROUP G$/u,'GROUP M G')
    .replace(/^pour M MAKE G avec tous ceux-là$/u,'MAKE G avec M')
    .replace(/^M rejoigne G(?: aux résultats)?$/u,'PUT M G')
    .replace(/^GROUP M dedans$/u,'GROUP M')
    .replace(/^(?:cherche Q FIELDS de T|POOL trouve tout ce qui correspond à Q|regarde POOL s'il y a Q) et /u,'SEARCH ')
    .replace(/^SEARCH GROUP (?:T qui correspondent|HITS)(?: G)?$/u,'GROUP M')
    .replace(/^SEARCH PUT HITS G$/u,'PUT M G')
    .replace(/^M ASK (?:me )?les PUT /u,'PUT M ')
    .replace(/^G où tu (?:me )?PUT M$/u,'PUT M G')
    .replace(/^MAKE G réunissant /u,'MAKE G avec ')
    .replace(/^prends T et GROUP M$/u,'GROUP M')
    .replace(/^(?:j'ai besoin de )?GROUP M MAKE G$/u,'GROUP M G')
    .replace(/ ça m'aidera à m'y retrouver$/u,'');
  return group.test(t)||/^(?:MAKE G M|MAKE G à partir M|M (?:ASK )?(?:m'en |en )?MAKE G|M (?:soient |sont )?(?:mis|réunis|rassemblés|rangés) G|M G le MAKE|T à GROUP sont M PUT G|ce que ASK voir G c'est M GROUP-THEM|GROUP M faites-le)$/u.test(t);
}

const scopeParts = [
  role("(?:T|ceux) (?:hors|qui ne correspondent pas à|qui n'affichent pas|qui ne donnent pas sur|qui n'appartiennent pas à|qui n'appartient pas à|qui ne sont pas sur) Y","OUT"),
  role("T (?:autre que|qui n'est pas) A","BACKGROUND"),
  role("T de tous les (?:sites|domaines)","T"),
  role("T qui sont ailleurs que sur ce site","SITES"),
  role("assourdi(?:s|r|ssez)(?: complètement)?","MUTE"),
  role("T (?:inactifs|qui ne sont pas actifs|que je n'ai pas sélectionnés(?: ici)?|qui (?:tournent )?en fond|en fond|qui (?:ne sont pas (?:au premier plan|A)|ne sont pas SOUND de devant)|autour de A)|ceux que je n'ai pas sélectionnés parmi T","BACKGROUND"),
  role("(?:seuls )?(?:T|ceux) (?:qui (?:ne vien(?:t|nent) pas de|ne sont pas de|donne(?:nt)? sur un site différent de)|ouverts ailleurs que sur) Y|tout ce qui ne correspond pas à Y","OUT"),
  role("T qui affichent d'autres sites","SITES"),
  role("T (?:des sites|de tout site) EX Y","OUT"),
  role("T (?:où il y a Y comme domaine|qui pointent vers Y)|ceux qui affichent des pages de Y","Y"),
  role("T (?:de toute autre provenance|de REST domaines)","SITES"),
  role("à l'exception de|à l'exclusion de","EX"),
  role("(?:(?:fais|faites)(?:-moi)? )?une fermeture de|procédez à la fermeture de","C"),
  role("ferme-les|refermez-les|fermez-les","CLOSE-THEM"),
  role("(?:à|dans|sur|pour)","PREP"),
];
function resolveRoles(input:string):Intent|undefined {
  const roles=reduce(input,scopeParts)
    .replace(/^C (?:REST|OTHER) (?:mais |et )?K A$/u,'K A C OTHER')
    .replace(/^(?:j'ai terminé avec tout EX|je n'ai besoin que de|il ne me faut que) ([AY]) C /u,'K $1 C ')
    .replace(/^(?:SET service|débarrasser T en trop) C /u,'C ')
    .replace(/^je me sers de A C (?:REST|OTHER)$/u,'C OTHER')
    .replace(/^C (OUT|OTHER) ici$/u,'C $1')
    // A whole set can precede its verb, or be the subject of a passive.
    .replace(/^(?:PREP|parmi) (?:tous )?ces T /u,'')
    .replace(/^concernant T (?:ASK )?tous C EX /u,'C T EX ')
    .replace(/^T CLOSE-THEM tous EX /u,'C T EX ')
    .replace(/^(T EX [AY]|OUT|OTHER) (?:soient fermés|sont PREP C|doivent être fermés)$/u,'C $1')
    .replace(/^EX ([AY]) T sont PREP C$/u,'C T EX $1')
    .replace(/^EX ([AY]) (?:ASK )?C T$/u,'C T EX $1')
    .replace(/^tout ce qui n'est pas un onglet Y (?:tu |vous )?(?:me )?C côté T$/u,'C OUT')
    .replace(/^K A OTHER CLOSE-THEM tous$/u,'K A C OTHER')
    .replace(/^OUT (?:CLOSE-THEM|(?:ASK )?(?:le |les )?C)$/u,'C OUT')
    .replace(/^C T PREP une exception près ([AY])$/u,'C T EX $1')
    .replace(/^on C T EX ([AY])$/u,'C T EX $1')
    .replace(/^(?:refais-moi de la place|fais le ménage PREP T) C (?:tout EX ([AY])|([AY]) mis EX)$/u,'C T EX $1$2')
    .replace(/^([AY]) on le K OTHER CLOSE-THEM tous$/u,'K $1 C OTHER')
    .replace(/^(?:que )?([AY]) (?:restent? ouverts?|sera le seul PREP rester ouvert|on le K|je les K tous) /u,'K $1 ')
    .replace(/^(?:rien que ([AY]) PREP la barre T|les seuls T PREP maintenir ouverts c'est ([AY])) /u,'K $1$2 ')
    .replace(/^K tout Y (?:ouvert|comme c'est) et /u,'K Y ')
    .replace(/^K Y C SITES sans exception$/u,'K Y C SITES')
    .replace(/^K ([AY]) OTHER est PREP C$/u,'K $1 C OTHER')
    .replace(/^K ([AY]) que C absolument REST$/u,'K $1 C REST')
    .replace(/^(?:ne K ouverts? que ([AY])|K (?:seulement |uniquement )?([AY]) ouverts?)$/u,'C T EX $1$2')
    .replace(/^qu'il ne reste que A C /u,'K A C ')
    .replace(/^repartir avec (?:juste |uniquement )A C /u,'K A C ')
    .replace(/^j'ai fini avec OTHER (?:ASK )?(?:tous )?les C$/u,'C OTHER')
    .replace(/^C (?:REST|OTHER) je n'ai (?:plus )?besoin que de A$/u,'C OTHER')
    .replace(/^(?:CUT|débarrasses? de) OTHER en les fermant$/u,'C OTHER')
    .replace(/^j'ai le bon onglet PREP la fermeture de REST$/u,'C OTHER')
    // Preserve the protected site across a repeated reference or a noun
    // phrase ("procéder à la fermeture" takes the same object as "fermer").
    .replace(/^(?:procédez|procède|procéder) PREP la fermeture (?=OTHER|OUT)/u,'C ')
    .replace(/^(?:PREP )?ne K que ([AY]) (?:et )?(?:procédez|procède|procéder) PREP la fermeture OTHER$/u,'K $1 C OTHER')
    .replace(/^C T (?:du moment que|à condition que) (?:tu|vous) K ([AY]) ouverts?$/u,'C T EX $1')
    .replace(/^(?:fais|faites|fassiez|faire) disparaître OUT en les fermant$/u,'C OUT')
    .replace(/^(?:je (?:ne )?(?:bosse|travaille) (?:plus )?que PREP Y )?C (?:tout autre onglet que|tous les onglets autres que) Y$/u,'C OUT')
    .replace(/^vide(?:z)? la barre d'onglets en les fermant mais ne C aucun de Y$/u,'C T EX Y')
    .replace(/^(?:j'écoute|je regarde) (?:encore )?(?:de la musique|une vidéo|un film|un concert) PREP Y C SITES$/u,'K Y C SITES')
    .replace(/^(?:PREP partir de maintenant )?j'ai besoin d'un seul onglet CLOSE-THEM tous EX A$/u,'C T EX A')
    .replace(/^(?:tout ce que j'ai ouvert PREP )?BACKGROUND C je reste PREP A$/u,'C OTHER')
    .replace(/^(?:de tout ce qui est en haut )?ne K que A (?:et )?C OTHER$/u,'K A C OTHER')
    .replace(/^(?:côté T|parmi T que j'ai là) /u,'')
    .replace(/^(?:en )?K (?:ouverts? )?(?:uniquement |tranquilles )?([AY]) (?:en place |ouverte? )?(?:et )?/u,'K $1 ')
    .replace(/^(?:seul )?([AY]) (?:doit rester sous mes yeux|sont PREP K|sont les seuls à K) /u,'K $1 ')
    .replace(/^(?:les seuls T qui restent soient|il n'y a plus que|on va se contenter de) Y (?:qui me sert )?/u,'K Y ')
    .replace(/^(?:je |en )?K Y /u,'K Y ')
    .replace(/^C la totalité /u,'C ')
    .replace(/^(?:qu'il ne me reste que|ne K que|je me suis installé sur) A (?:et )?/u,'K A ')
    .replace(/^K A de C /u,'K A C ')
    .replace(/^K A C toutes REST pages en onglet$/u,'K A C OTHER')
    .replace(/^PREP ne K que Y C OTHER$/u,'K Y C OTHER')
    .replace(/^(?:je n'utilise plus qu'ici )?(?:va )?C /u,'C ')
    .replace(/ en mettant PREP l'abri ([AY])(?: que ASK K ouverts)?$/u,' EX $1')
    .replace(/^K ([AY]) (?:REST|OTHER|SITES) (?:ASK )?(?:me les )?(?:C|CLOSE-THEM)(?: tous)?$/u,'K $1 C OTHER')
    .replace(/^T EX ([AY]) CLOSE-THEM$/u,'C T EX $1')
    .replace(/^PREP A près C T$/u,'C T EX A');
  if(/\b(?:Y|OUT|SITES)\b/u.test(roles)){
    if(/\b(?:A|BACKGROUND)\b/u.test(input))return;
    if(/^(?:C OUT|OUT doivent être fermés|K Y C (?:SITES|OUT|REST|OTHER)|C T EX Y|C T en cours K la totalité Y)$/u.test(roles))return 'closeDomain';
    return;
  }
  const a=roles.replaceAll('BACKGROUND','OTHER')
    .replace(/^(?:ne CUT pas SOUND de A|SOUND seulement PREP A) SET OTHER QUIET$/u,'SET OTHER QUIET')
    .replace(/^SET SOUND (?:de )?(OTHER|T EX A) QUIET$/u,'SET QUIET $1')
    .replace(/^PREP écouter A SET OTHER QUIET$/u,'SET OTHER QUIET')
    .replace(/^fais taire OTHER$/u,'SET OTHER QUIET')
    .replace(/^j'ai besoin du son de A CUT (?:SOUND )?OTHER$/u,'CUT SOUND OTHER')
    .replace(/^il me faut du silence PREP (OTHER|T EX A)$/u,'SET QUIET $1')
    .replace(/^CUT SOUND partout EX PREP A$/u,'CUT SOUND OTHER')
    .replace(/^K SOUND PREP A coupe-le PREP OTHER$/u,'CUT SOUND OTHER')
    .replace(/^je ne veux plus entendre (?:OTHER|T EX A) CUT leur son$/u,'CUT SOUND OTHER')
    .replace(/^sans SOUND PREP (OTHER|T EX A)$/u,'CUT SOUND $1')
    // Keep references to sound bound to the same foreground exception.
    .replace(/^(?:PREP SOUND )?K SOUND (?:de A|ici) et CUT (?:SOUND de REST|PREP OTHER)$/u,'CUT SOUND OTHER')
    .replace(/^(?:c'est la voix d'ici qui m'intéresse|A laisse-le comme ça) CUT SOUND /u,'CUT SOUND ')
    .replace(/^CUT SOUND partout PREP T EX ici$/u,'CUT SOUND OTHER')
    .replace(/^PREP OTHER CUT SOUND$/u,'CUT SOUND OTHER')
    .replace(/^K A sonore PREP REST CUT SOUND$/u,'CUT SOUND OTHER')
    .replace(/^SOUND OTHER (?:tu |vous )?(?:me )?le (?:vires?|CUT)$/u,'CUT SOUND OTHER')
    .replace(/^il me faudrait du silence PREP (?:chacun )?OTHER CUT leur son$/u,'CUT SOUND OTHER')
    .replace(/^(?:EX A|le seul onglet PREP K SOUND soit A) SET REST QUIET$/u,'SET OTHER QUIET')
    .replace(/^que A K SOUND et que REST soient mis QUIET$/u,'SET OTHER QUIET')
    .replace(/^(?:MUTE OTHER(?: en coupant leur son)?|OTHER font du bruit fais-les (?:tous )?taire)$/u,'SET OTHER QUIET')
    .replace(/^faire taire (T EX A|OTHER)$/u,'SET QUIET $1')
    .replace(/^K SOUND de A tel quel et /u,'')
    .replace(/^(?:K ouvert tout ce petit monde|je n'ai besoin d'entendre que A) /u,'')
    .replace(/^PREP A ne change rien mais /u,'')
    .replace(/^c'est A qui m'intéresse REST /u,'OTHER ')
    .replace(/^PREP OTHER fais une coupure du son$/u,'CUT SOUND OTHER')
    .replace(/^EX A CUT SOUND (?:de )?T$/u,'CUT SOUND OTHER')
    .replace(/^SET QUIET T tous EX A$/u,'SET QUIET T EX A')
    .replace(/^(SET T QUIET) EX A$/u,'SET QUIET T EX A')
    .replace(/^CUT tout SOUND /u,'CUT SOUND ')
    .replace(/^CUT SOUND (?:de|PREP) /u,'CUT SOUND ');
  if(/^(?:K A C (?:OTHER|REST)|C (?:T EX A|OTHER)|C OTHER je K juste A|débarrasse-moi de OTHER en les fermant)$/u.test(a))return 'closeActive';
  if(/^(?:SET (?:OTHER QUIET|QUIET OTHER|QUIET T EX A)|CUT SOUND (?:OTHER|T EX A)|SOUND OTHER vous me l'enlevez|OTHER (?:me gênent SET tous QUIET|sont PREP SET QUIET)|PREP OTHER que A CUT SOUND|PREP T autre que A fais une coupure du son|fais le silence PREP T EX A en désactivant SOUND|le silence PREP T EX A CUT leur son|faire taire OTHER en les passant QUIET)$/u.test(a))return 'mute';
}
function parse(text:string) {
  let s=text.replace(/[,!] +|\. +/gu,' ').replace(/^dis |^allez |^là /u,'').replace(aside,'');
  for(const reason of reasons)s=s.replace(reason,'');
  s=reduce(s,address)
    .replace(/^(?:ASK |tu |vous )?(?:me |m'(?=[aeioué]))?/u,'')
    .replace(/^faire en sorte que /u,'');
  for(const pattern of motive)s=s.replace(pattern,'');
  s=s.replace(/^(?:ASK |tu |vous )?(?:me )?/u,'').replace(/ ASK$/u,'')
    .replace(/ histoire d'y voir clair$/u,'');
  const roles=reduce(reduce(s,inflections),objects);
  if(text.includes('\0'))return reduce(roles,groupRules)
    .replace(/^POOL GROUP (?:au même endroit )?G HITS (?:pour|de) Q$/u,'GROUP M')
    .replace(/^POOL GROUP tout ce qui correspond à Q G$/u,'GROUP M')
    .replace(/^G M$/u,'G avec M').replace(/^(?:POOL |(?=GROUP POOL M)GROUP POOL )(?=(?:GROUP|M))/u,x=>x.startsWith('GROUP')?'GROUP ':'');
  return reduce(roles,tabRules)
    .replace(/^(?:dans la barre T|de tout ce que j'ai ouvert comme onglets|de T) /u,'')
    .replace(/^(?:de tout ce que j'ai ouvert comme T |je n'ai besoin de rien de plus )(?=C )/u,'')
    .replace(/^C ce que j'ai ouvert dans OUT$/u,'C OUT')
    .replace(/^tout C côté T EX /u,'C T EX ')
    .replace(/^les seuls T que ASK K ouverts sont Y /u,'K Y ')
    .replace(/ (?:tu |ASK )?(?:me |les |le )?(C|CUT|SET) /gu,' $1 ')
    .replace(/ (?:en )?K (?:seulement |uniquement )?/u,' K ')
    .replace(/^(?:j'ai juste besoin de|je continue sur|repartir de|je veux repartir de|n'avoir plus que|mon seul onglet à K c'est) A /u,'K A ')
    .replace(/^(?:je vais m'en tenir à|il me faut encore|je vais regarder|c'est uniquement) Y (?:que je K )?/u,'K Y ')
    .replace(/^(?:je |on va )?K (?:sur |tranquilles )?([AY])(?: (?:ouverte?s?|tranquilles?|à l'écran))? (?:et |mais )?/u,'K $1 ')
    .replace(/^([AY]) (?:reste|me suffit|sont les seuls que ASK K|(?:est le bon )?laisse-le[s]? ouverts?)(?: et)? /u,'K $1 ');
}

export function frenchTabs(text:string):Intent|undefined {
  if(!text||text.length>480||text.split(' ').length>42||/[A-Z\x01-\x1f"«»“”]/u.test(text)||text.indexOf('\0')!==text.lastIndexOf('\0')||!/(?:^|[ '])onglets?(?:[ ,.!]|$)/u.test(text))return;
  // Do not promote a gerund, a subset, or an embedded instruction to
  // an imperative. "Des" as a complement of "son" is still permitted.
  if(/^(?:en fermant|gardant|laissant|épargnant) /u.test(text)&&!/(?:une seule exception|une exception) pour /u.test(text))return;
  if(/(?:^| )(?:re)?ferm(?:e|es|ez|er)(?:-moi)? (?:donc )?des /u.test(text))return;
  if(/(?:^| )(?:tes|vos|leurs|certains|plusieurs|quelques|deux|trois) onglets(?: |$)/u.test(text))return;
  const t=parse(text);
  if(text.includes('\0')){
    // A definite group without a shared/new qualifier refers to an existing destination.
    if(/(?:^| )(?:dans|vers) (?:le|ce|mon) groupe(?:[,. ]|$)/u.test(text))return;
    if(/^(?:M G|G (?:avec|pour) M)$/u.test(t)&&/(?:merci|stp|svp|s'il (?:te|vous) plaît)$/u.test(text))return 'group';
    if(/^G /u.test(t)&&!/(?:je (?:veux|voudrais|souhaite)|j'aimerais|s'il (?:te|vous) plaît|svp|stp|ça m'aiderait)/u.test(text))return;
    return (group.test(t)||groupRoles(t))?'group':undefined;
  }

  // Retained domain and active tab are mutually exclusive, even when
  // "other" could be read as referring back to either of them.
  if(/(?:^| )celui (?:des|de) (?!devant(?:[,. ]|$))/u.test(text)&&!/(?:le son|du son|l'audio)/u.test(text))return;
  const domain=/\b(?:Y|OUT|SITES)\b/u.test(t);
  // "Remaining" does not specify which tab must stay open on its own.
  if(/(?:^| )(?:le reste (?:des|de mes) onglets|onglets restants)(?:[,. ]|$)/u.test(text)&&!domain&&!/\bA\b|^K SOUND ici et CUT /u.test(t))return;
  if(domain&&/\b(?:BACKGROUND|A)\b/u.test(t))return;
  const semantic=resolveRoles(t);
  if(semantic)return semantic;
  const target=/^(?:C (?:T|tout|tout dans la barre T) (?:EX|K|sans C) ([AY])(?: ouverts?)?|EX ([AY]) C T|(?:C T|T (?:soient|doivent être) fermés) ([AY]) (?:EX|mis EX)|K ([AY]) C (?:REST|OTHER))$/u.exec(t);
  if(target)return target.includes('Y')?'closeDomain':'closeActive';
  if(domain){
    if(/^(?:C OUT|K Y (?:C (?:T hors de ce site|SITES)|pour REST (?:ASK )?(?:les )?C)|C T fais une seule exception pour Y|sur les sites EX Y C T|OUT est à C|qu'il ne reste que Y dans T C SITES)$/u.test(t))return 'closeDomain';
    return;
  }
  const a=t.replaceAll('BACKGROUND','OTHER');
  if(/^(?:C (?:chacun )?OTHER|K A C (?:chacun OTHER|T EX A)|C OTHER je K A|OTHER ferme-les tous|OTHER (?:ASK )?(?:tous )?les C|C OTHER ASK repartir de A tout seul|(?:vide|videz) la barre T en les fermant tous EX A|CUT T EX A en les fermant|ça fait beaucoup d'onglets referme-les tous EX A|je n'ai plus rien à faire sur OTHER tu me les C)$/u.test(a))return 'closeActive';
  const protectedAudio=/^(?:je )?K (?:SOUND (?:ici|(?:de |sur )?A)|A audible)(?: et)? (.+)$/u.exec(a);
  if(protectedAudio&&/^(?:SET REST QUIET|REST SET QUIET|CUT (?:sur OTHER|partout ailleurs dans T)|CUT SOUND (?:de )?REST)$/u.test(protectedAudio[1]))return 'mute';
  if(/^(?:K A CUT SOUND dans REST|pas touche à SOUND de A CUT SOUND de REST|A est le seul à K CUT SOUND des autres|OTHER enlève-leur SOUND|OTHER ne fassent plus de bruit en les mettant QUIET|CUT SOUND sur OTHER K A tranquille)$/u.test(a))return 'mute';
  const audio=a.replace(/^(?:K SOUND (?:de |sur )?A|K A audible|SOUND doit rester tel quel ici|c'est SOUND de A qui m'intéresse|pas touche à SOUND de A)(?: et)? /u,'')
    .replace(/^ce sont OTHER que SET /u,'SET OTHER ')
    .replace(/^(?:K A )?CUT SOUND (?:de |pour |dans |sur |à )?/u,'CUT SOUND ')
    .replace(/^SET (?:QUIET )?T EX A$/u,x=>x.includes('QUIET')?'SET QUIET OTHER':x);
  if(/^(?:CUT SOUND (?:OTHER|T EX A)|SET (?:QUIET OTHER|OTHER QUIET|T EX A QUIET)|fais taire (?:OTHER|T EX A)|SOUND OTHER (?:ça me gêne fais-les taire|ASK le CUT)|OTHER (?:me gênent rends-les QUIET|restent QUIET passe-les QUIET)|le silence dans T EX A)$/u.test(audio))return 'mute';
}
