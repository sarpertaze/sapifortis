type Intent='settings'|'help'|'bookmark';
type Production=readonly [RegExp,string];

// Symbols are internal only. A production must consume an entire constituent,
// including any owner. An unrecognized modifier survives the final full match.
function phrase(source:string,symbol:string):Production {
  return [new RegExp('(?<!\\S)(?:'+source+')(?!\\S)','gu'),symbol];
}
function reduce(text:string,grammar:readonly Production[]){
  for(const [pattern,symbol] of grammar)text=text.replace(pattern,symbol);
  return text;
}

const owner="(?:du navigateur|de (?:mon|ce|notre) navigateur(?:-ci|-là)?|de sapifortis|de (?:l'|cette )appli(?:cation)?(?: de navigation)?)";
const location="(?:sapifortis|(?:mon|ce|le) navigateur|(?:l'|cette )appli(?:cation)?)";
const shell="(?:(?:la|à la) (?:page|section|rubrique|partie|fenêtre)|(?:le|au) (?:centre|menu|panneau|volet|coin)|(?:à )?l'écran)";
const place="(?: "+owner+"(?: que j'utilise(?: là)?)?| dans "+location+")?";
const configure="(?:régler|configurer|modifier|choisir|ajuster)";
const destinations:Production[]=[
  phrase(shell+"(?: "+owner+")? (?:qui (?:porte le nom de|s'appelle)|intitulée?) (?:aide|assistance)"+place,'H'),
  phrase(shell+"(?: "+owner+")? (?:où (?:on|je) (?:fait|fais|modifie|choisit) (?:les|ses|mes)|consacré[e]? (?:aux|à la)) (?:préférences|paramètres|réglages|configuration)"+place,'S'),
  phrase("(?:la doc(?:umentation)?|le guide|le manuel) (?:accessible|disponible) (?:sous|dans) aide"+place,'H'),
  phrase("(?:"+shell+"|(?:à )?l'endroit)(?: "+owner+")? (?:pour |où (?:je peux|on peut) )"+configure+" (?:"+location+"|(?:mes|les) (?:options|préférences|réglages|paramètres))",'S'),
  phrase("(?:"+shell+"|(?:à )?l'endroit) où (?:on|je) (?:règle|configure) (?:"+location+"|le fonctionnement "+owner+")",'S'),
  phrase("(?:(?:"+shell+") (?:des? |de la )?|(?:les|mes|aux|des) |la |à la )(?:options de configuration|options|réglages?|paramètres|préférences|configuration)(?: actuel(?:le)?s?| généra(?:ux|les)| de navigation)?"+place,'S'),
  phrase("(?:"+shell+" (?:d'|de l')?|l')(?:aide|assistance)(?: intégrée?| interne| propre)?(?: (?:(?:fournie avec|qui (?:va avec|est (?:incluse )?dans)) "+location+"|(?:dans|à) "+location+"|qui fait partie "+owner+"|au navigateur(?: qu\x27on (?:a ici|utilise))?|à sapifortis|"+owner+"(?: que j'utilise(?: là)?)?))?",'H'),
  phrase("(?:(?:le|au) (?:guide(?: d'aide| utilisateur| d'utilisation)?|manuel(?: d'utilisation)?|mode d'emploi)|(?:la|à la) (?:documentation(?: d'aide)?|doc|notice))(?: (?:intégrée?|fournie?|incluse?)(?: (?:avec|dans|à) "+location+"| au navigateur)?)?(?: "+owner+")?",'H')
];
const movement="(?:r?entre|r?entrer|r?entrez|alliez|accède|accéder|accédez|rends-toi|rendez-vous|m[èe]n(?:e|er|ez)|va|allez|aller|passe|passes|passer|passez|am[èe]n(?:e|er|es|ez)|emm[èe]n(?:e|er|es|ez)|conduis|conduisez|conduire|conduises|mets|mettre|remets|remettre|ram[èe]n(?:e|es|ez|er)|reviens|revenir|revenez|retourne|retourner)";
const display="(?:lanc(?:e|er|ez)|donn(?:e|er|ez)|ouvr(?:e|es|ez|ir|iez)|affich(?:e|es|ez|er|iez)|montr(?:e|es|ez|er|iez)|sors|sortir|sortez|faire apparaître|fais(?:-moi)? (?:apparaître|monter)|faites(?:-moi)? (?:apparaître|monter)|fais(?:-moi)? voir|faites(?:-moi)? voir|fais venir|faites venir|va (?:me )?chercher)";
const action:Production[]=[
  phrase("(?:donne|donner|donnez)(?:-moi)? accès|(?:fais|faites|faire)(?:-moi)? (?:arriver|un (?:tour|saut))",'GO'),
  phrase("(?:fais|faites|faire)(?:-moi)? (?:entrer|passer|accéder|aller|que je (?:me retrouve|sois))",'GO'),
  phrase("l'"+display,'RESUME'),
  phrase(display+"(?:-moi|-nous)?",'SHOW'),
  phrase(movement+"(?:-moi|-nous)?",'GO'),
  phrase("(?:lance|lancez|ouvre|ouvrez|montre|montrez|affiche|affichez|sors|sortez)-(?:la|le|les)(?:-moi)?|(?:ouvre|montre|affiche)-moi-(?:la|le|les)",'RESUME'),
  phrase("(?:pour moi|à présent|directement|un peu|donc|juste|vite|maintenant|tout de suite|ici|à l'écran)",'ADV')
];
const pleasantry="(?:s'il (?:te|vous) pla[iî]t|stp|svp|merci(?: bien| beaucoup| d'avance)?|tu veux bien|vous voulez bien|pour moi|je (?:vous|t'en) prie|un instant|dis|dites)";
const opening=new RegExp("^(?:"+pleasantry+"|dis-moi|allez hop|avant toute chose|pour (?:le moment|l'instant)|vas-y|à présent|bon|allez(?! (?:hop|dans|sur|à|au|aux))|pour la suite|pour commencer|un instant|alors|au fait) ","u");
const ending=new RegExp(" (?:"+pleasantry+")$","u");
const auxiliary=/^(?:(?:est-ce que )?(?:tu (?:peux|veux bien|pourrais|voudrais)|vous (?:pouvez|voulez bien|pourriez|voudriez))|(?:peux|pourrais|voudrais)-tu|(?:pouvez|pourriez|voudriez)-vous|(?:je (?:veux|voudrais|souhaite)|j'aimerais)(?: bien)? que (?:tu|vous)|(?:ce serait|c'est) (?:gentil|sympa|possible|bien) de|ça me rendrait service que (?:tu|vous)|(?:tu as|vous avez) (?:juste )?à|merci de|veuillez|tu|vous) /u;
function request(text:string){
  return text
    .replace(/^(?:(?:je (?:te|vous) demande|merci|(?:fais|faites) en sorte) (?:juste )?(?:de |d')|(?:fais|faites) le nécessaire pour |je (?:te|vous) laisse |(?:tu serais|vous seriez) d'accord pour |commenc(?:e|ez) par )/u,'')
    .replace(/^(?:il (?:faut|faudrait)|je souhaiterais|j'aimerais bien) que (?:tu|vous) /u,'')
    .replace(/^(?:auriez-vous|aurais-tu) (?:la gentillesse|l'amabilité) (?:de |d')/u,'').replace(auxiliary,'').replace(/^(?:bien |juste )/u,'')
    .replace(/^(?:me |nous |m'(?=[aoéui]))/u,'');
}

// A detached reason may describe the speaker's task, never quoted speech,
// a condition on execution or a second independent instruction.
const intention="(?:je (?:souhaite|veux|voudrais|vais|dois|compte)|j'aimerais)";
const detail="(?:(?:une|la) (?:chose|vérification|modification)|(?:un|le) (?:point|détail|réglage|truc))";
const inquiry="(?:me (?:documenter|renseigner)|(?:voir|comprendre) comment (?:ils expliquent ça|ça fonctionne|ça marche)|y voir plus clair)";
const before=[
  /^(?:là )?(?:je suis (?:largué|perdu|bloqué|coincé)e?|ça commence à (?:être compliqué|se compliquer)|c'est pas (?:très )?clair pour moi|il doit (?:bien )?y avoir une explication)$/u,
  /^j'ai (?:dû )?(?:raté|sauté|loupé|rater|sauter|louper) (?:une étape|quelque chose|un truc)(?: ou quoi)?$/u,
  /^j'ai (?:besoin (?:de (?:quelques )?(?:indications|précisions|explications)|d'un coup de (?:pouce|main))|un doute sur (?:ma config(?:uration)?|mes réglages|ce que j'ai coché)|(?:deux|quelques) (?:bricoles|choses|trucs) à (?:régler|vérifier)(?: moi-même)?)$/u,
  /^(?:je (?:veux|voudrais|vais|dois)|on va|j'aimerais) (?:(?:voir|regarder) comment (?:ça marche|c'est (?:réglé|configuré)(?: chez moi)?)|faire (?:le réglage|la modification) moi-même|consulter la documentation intégrée)$/u,
  /^(?:il (?:faut|faudrait) que je (?:vérifie|regarde) (?:deux|quelques) (?:trucs|choses)|je m'occuperai de la suite)$/u,
];
// Detached context has its own target. Do not let a reason about one
// destination authorize a command about another, or guess an unknown tail.
const reasons:Record<Intent,RegExp[]> = {
  settings:[
    /^(?:pour (?:que je puisse )?|je (?:vais|voudrais|veux|dois) )(?:vérifier|revoir|comparer|régler|contrôler) (?:ça(?: à ma façon)?|mes (?:choix|réglages|préférences)|avec (?:mon|un) autre (?:ordi|ordinateur|navigateur))$/u,
    /^j'ai (?:pas mal de|plusieurs|quelques|deux) (?:choses|points|détails|trucs) à (?:vérifier|revoir|régler|modifier)$/u,
    /^(?:j'ai une idée|on (?:regardera|verra) ça (?:après|plus tard))$/u,
    new RegExp("^"+intention+" (?:revoir|voir|vérifier|modifier) (?:les choix faits dans "+location+"|les options que propose "+location+"|ça (?:moi-même|sans aide))$","u"),
    new RegExp("^(?:(?:il )?y a "+detail+" que je dois "+configure+"|c'est à moi de faire "+detail+")$","u"),
    /^(?:avant de (?:partir|repartir|continuer)|on a fini ici)$/u,
  ],
  help:[
    /^(?:je (?:vais (?:finir par )?|voudrais |veux )?(?:chercher|lire|consulter|avoir besoin de) |je vais d'abord (?:lire|consulter) |passons )(?:la |le |au |à la )(?:notice|guide|doc(?:umentation)?|mode d'emploi|manuel)$/u,
    /^(?:je cherche (?:le|la) (?:guide|notice|doc|manuel)|je (?:comprendrai|comprendrais) mieux avec (?:les|des) (?:explications|instructions)|je (?:regarderai|verrai) ce qu'ils (?:préconisent|recommandent))$/u,
    /^(?:(?:j'ai )?besoin d'|j'ai )un peu de (?:lecture|documentation)(?: en vue)?$/u,
    /^(?:là )?je (?:ne )?sais (?:plus|pas) (?:par où (?:commencer|le prendre)|quoi faire|comment faire)$/u,
    /^que je me (?:renseigne|documente)$/u,
    new RegExp("^(?:"+intention+" |j'ai besoin de )"+inquiry+"$","u"),
    /^(?:j'ai besoin d'y voir plus clair|je n'avance plus|(?:il )?y a (?:un truc|une chose) que je (?:ne )?(?:pige|comprends) pas)$/u,
    /^(?:il doit (?:bien )?y avoir (?:une notice|un guide|une explication)(?: quelque part)?|c'est le moment de lire (?:le guide|la notice|le mode d'emploi))$/u,
  ],
  bookmark:[
    /^(?:je (?:reprendrai|continuerai|reviendrai)|je m'arrête)(?: là| ici| plus tard| à la pause| demain| ce soir)(?: dans ma lecture)?$/u,
    /^(?:je viens de (?:re)?trouver (?:un|une) (?:site|page|article)(?: utile| intéressant[e]?| génial[e]?)?|(?:celle|celui) que je viens de (?:re)?trouver ici)$/u,
    /^(?:j'ai (?:galéré|eu du mal) pour (?:tomber là-dessus|retrouver ça|arriver ici)|je (?:ne )?suis pas près de (?:retenir|mémoriser) (?:l'adresse|ce lien))$/u,
    /^(?:retenons (?:ce lien|cette adresse|cette page)|là où j'en suis(?: sur le web)?|pour (?:celle|celui)-là je me décide)$/u,
    /^(?:j'aimerais|je voudrais) (?:qu'on puisse |pouvoir )?(?:revenir|retourner) (?:directement )?ici$/u,
    /^j'en parlerai à (?:mon|ma|mes) (?:amis|collègues|frère|sœur|famille|parents)$/u,
    /^(?:pour (?:être sûr[e]? de )?|j'(?:ai|aurai) besoin de )(?:repasser par|revenir|retomber) ici$/u,
    /^(?:pour que je retrouve (?:ça|la suite)|je (?:veux|voudrais|compte) retrouver (?:cet article|cette page|ce site))(?: demain| ce (?:soir|week-end)| plus tard)?$/u,
    /^(?:je suis sur la bonne (?:fiche|page)|une bonne adresse à retenir|j'ai (?:enfin )?l'adresse qu'il me fallait|pour une fois que je tombe dessus)$/u,
    /^(?:ça m'évitera de (?:tout retaper|chercher)|je vais garder (?:ça|cette référence)|j'ai pas tout lu)$/u,
  ]
};
const after=[
  /^(?:je (?:vais faire|ferai) (?:le reste|la suite)|j'ai (?:un|deux|quelques) (?:mots?|points?|détails?) à (?:vérifier|voir)|c'est ce que je cherchais(?: tout à l'heure)?)$/u,
  /^je (?:prends|prendrai) (?:la suite|le relais)$/u,
  /^je (?:regarderai|chercherai|vais (?:chercher|regarder)) (?:par moi-même|moi-même|dedans)$/u,
  /^(?:je lirai les explications|j'ai (?:un trou de mémoire|encore un détail à voir|un doute sur ce que j'ai coché))$/u
];
const purpose=/ (?:pour que je puisse y (?:chercher|trouver) (?:une réponse|des explications)|que je (?:vérifie|regarde) (?:un point|une chose|un détail)|que (?:je (?:voie ça|regarde comment ça se passe|puisse y faire un tour)|j'y jette un coup d'(?:œil|oeil))|pour (?:regarder|voir|vérifier) moi-même)$/u;
function panel(text:string):Intent|undefined {
  const core=text.replace(/^j'ai besoin d'(?=ouvrir |afficher )/u,'')
    .replace(/^(?:est-ce que je peux|je souhaite|je veux) (?:regarder|voir) /u,'montre ')
    .replace(/^(.*(?:affiche|afficher|voir|montre|ouvre|ouvrir) .+) là$/u,'$1').replace(/ rapidement$/u,'')
    .replace(/^(?:on passe |on peut passer )(?=(?:aux|à la|au) )/u,"passe ")
    .replace(/^(?:donne|donnez)(?:-moi)? à voir (?:la liste des |les )(?:préférences|options|réglages|paramètres) en ouvrant (?=(?:les|mes) (?:réglages|paramètres|options|préférences))/u,"ouvre ")
    .replace(/ (?:donc|maintenant)$/u,'')
    .replace(purpose,'')
    .replace(/^(?:où )?(?:je (?:voudrais|souhaite)|j'aimerais) que (?:tu|vous) m'(?:emmènes|amènes|emmeniez|ameniez) c'est /u,'va ')
    .replace(/^(?:ce dont j'ai besoin|ce que je cherche)(?: là)? c'est /u,'')
    .replace(/^(?:je veux|je voudrais|j'aimerais) (.+) (?:sur mon écran|à l'écran|sous mes yeux)$/u,'affiche $1')
    .replace(/^mets(?:-moi)? (?:sous mes yeux|devant moi) (?:le contenu de )?/u,'affiche ')
    .replace(/ (?:du côté de|face(?= (?:aux|à))) /u,' ')
    .replace(/ (?:que je fasse (?:une vérification|un contrôle)|pour qu'on y voie plus clair|pour que je voie ça)$/u,'').replace(/jusqu'au /u,'au ')
    .replace(/^prends la direction du /u,'direction le ')
    .replace(/^j'ai besoin de (la |ce |cette )/u,"j'ai besoin $1");
  const tagged=reduce(core,destinations);
  const target=tagged.match(/(?<!\S)[SH](?!\S)/gu);
  if(target?.length!==1)return;
  const intent=target[0]==='S'?'settings':'help';
  const t=tagged.replace(/(?<!\S)[SH](?!\S)/u,'P');
  // An explicit reading goal can refer to exactly one local panel.
  if(/^(?:je dois|il me (?:faut|faudrait)|j'ai besoin de|tu me laisses|laisse-moi|laissez-moi) (?:lire|voir|consulter|regarder|examiner) P(?: de plus près| (?:ouvre|montre|affiche)(?:-moi)? ça)?$/u.test(t))return intent;
  if(/^(?:je (?:veux|voudrais|souhaite)|j'aimerais) (?:avoir|voir) P (?:devant moi|sous les yeux|sur mon écran|de plus près)$/u.test(t))return intent;
  const predicate=(s:string)=>reduce(request(s),action).replace(/(?<!\S)ADV(?!\S)/gu,' ').replace(/ +/gu,' ').trim();
  if(/^(?:SHOW|GO) P (?:devant moi|sur (?:mon écran|l'écran)|(?:pour )?que je (?:regarde|consulte|lise))$/u.test(predicate(t)))return intent;
  if(/^(?:(?:SHOW|GO|fais(?:-moi)? (?:entrer|accéder|GO)|donne-moi accès) (?:dans |vers |sur |devant |à |jusqu'|jusqu'à |jusqu'à la )?P(?: (?:et )?RESUME| et laisse-(?:le|la|les) affichée?s?| en (?:les |l')ouvrant)?|GO P sous mes yeux|SHOW ce qu'il y a dans P|GO voir du côté P RESUME|(?:je veux|je souhaite|j'aimerais) que P s'affiche)$/u.test(predicate(t)))return intent;
  if(/^(?:retrouve|retrouves|retrouvez|trouve|trouves|trouvez) P et (?:tu |vous )?(?:me |m')?(?:RESUME|les SHOW)$/u.test(predicate(t)))return intent;
  const topic=t
    .replace(/^(?:(?:pas moyen de|je (?:ne )?(?:trouve|retrouve) (?:pas|plus)) (?:trouver )?|je suis censée? aller dans |j'ai (?:quelque chose|un truc|une chose) à (?:regarder|vérifier|voir) dans )P /u,'P ')
    .replace(/^c'est (?:dans )?P (?:qu'il faut que je (?:lise|consulte)|que je vais (?:faire ça|vérifier)) /u,'P ')
    .replace(/^P en face de moi /u,'P ')
    .replace(/^c'est par P que je vais (?:commencer|passer) /u,'P ')
    .replace(/^j'ai (?:fait une (?:erreur|bêtise)|un doute) dans P (?=(?:ouvre|affiche|montre) ceux )/u,'P ');
  const topical=/^(?:(?:ce que je cherche c'est|un (?:petit )?(?:tour|saut) dans|direction|ça se règle dans|c'est dans|il me faut|allons dans|pour la marche à suivre je vais lire|je crois qu'il est temps d'aller voir|pour la marche à suivre je vais regarder dans|je vais (?:me renseigner dans|vérifier dans|me débrouiller avec)|j'ai besoin|j'ai besoin (?:de retrouver|de voir)|j'ai perdu le chemin|(?:je veux|je voudrais|j'aimerais|je souhaite)(?: bien)? (?:avoir|voir|consulter|lire|mettre le nez dans|accéder(?: directement)?(?: à)?)) )?P (?:me serait utile |sous les yeux |en face de moi |que je veux aller )?(.+)$/u.exec(topic);
  if(!topical)return;
  const tail=predicate(topical[1]);
  if(/^(?:(?:le |la |les |l')SHOW|RESUME|les GO sous mes yeux(?: un moment)?|GO dans (?:ce menu|cette rubrique)|SHOW (?:ça|la page|la rubrique)|(?:m'y |y )?GO (?:dedans|dessus|là-bas|là|jusque-là)|(?:m'y |y )GO)$/u.test(tail))return intent;
  if(intent==='settings'&&/^(?:SHOW|GO) (?:dans )?(?:à )?(?:ceux|celles) (?:du navigateur|de sapifortis)$/u.test(tail))return intent;
  if(intent==='help'&&/^(?:SHOW|GO) (?:celle|celui) (?:du navigateur|de sapifortis)$/u.test(tail))return intent;
}

const focus="(?:l'url que j'ai en haut de la page|ce que (?:je vois ici|j'ai à l'écran|je lis en ce moment)|le site sur lequel je me trouve|cette (?:page(?: web| que je (?:lis|regarde)(?: là)?)?|adresse|web|recette)(?:-ci|-là)?|ce site|cet (?:article|onglet)|(?:la page|l'adresse|le site|l'article|l'onglet) (?:visible ici|devant moi|qui est à l'écran|que j'ai ouverte?|courante?|actuel(?:le)?|acti(?:f|ve)|en cours(?: de lecture)?|au premier plan|à l'écran|(?:qui est |actuellement )?affichée?(?: ici| dans cet onglet| dans l'onglet actif)?|qui est en train de s'afficher ici|ouverte?(?: ici| dans cet onglet| au premier plan)?|de cet onglet|de l'onglet (?:sélectionné|actif|courant)|où je (?:suis|me trouve)|(?:sur|dans) laquelle (?:je suis|je me trouve|on se trouve)(?: en ce moment)?|que je (?:lis|consulte|visite|regarde)(?: en ce moment)?|que j'ai (?:sous les yeux|devant les yeux|à l'écran)|qui est devant moi))";
const save="(?:plac(?:e|er|ez)|prends|prendre|conserv(?:e|er|ez)|gardons|gardez|ajout(?:e|es|er|ez)|enregistr(?:e|es|er|ez)|gard(?:e|es|er|ez)|class(?:e|es|er|ez)|rang(?:e|es|er|ez)|mets|mettes|mettre|mettez|glisse|glisser|inscris|inscrivez|inscrire|marqu(?:e|es|ez|er)|sauvegard(?:e|er|ez))";
const bookmarkRules:Production[]=[
  phrase("(?:l'adresse de |le lien vers )?(?:la page|le site) visible(?: ici)?",'PAGE'),
  phrase("(?:l'adresse|l'url|la page|le site|l'onglet) (?:visible(?: ici)?|que j'ai devant moi|qui s'affiche ici|à laquelle je viens d'accéder ici|que je suis en train de (?:lire|regarder|consulter)|de l'onglet en cours|que j'ai (?:en ce moment )?dans la barre du navigateur)",'PAGE'),
  phrase("(?:(?:le lien vers|l'adresse de) )?(?:la page (?:que je vois|visible)|ce que j'ai à l'écran dans mon onglet actif|cette page précise)",'PAGE'),
  phrase("(?:l'adresse|le lien) (?:du site|de la page) que je (?:consulte|visite|regarde)(?: en ce moment)?",'PAGE'),
  phrase("(?:(?:l'adresse|le lien|celui) de )?"+focus,'PAGE'),
  phrase("(?:un (?:favori|marque-page|signet)|l'un de mes (?:favoris|marque-pages|signets))",'MARK'),
  phrase("(?:(?:dans|à|parmi|en|aux|comme|en tant que) )?(?:(?:nouveau|les|mes|ma liste de|la liste (?:de mes|des)) )?(?:favoris?|favorite|marque-pages?|signets?)(?: du navigateur)?",'LIST'),
  phrase("(?:fais|faire|faites|laiss(?:e|er|ez)|cré(?:e|es|er|ez)|pos(?:e|es|er|ez))(?:-moi)?",'MAKE'),
  phrase(save+"(?:-moi)?",'SAVE'),
  phrase("(?:prends|ajoute|mets|garde|enregistre|classe|range)-(?:la|le)",'IT'),
];
const saveContext=[
  /^(?:pour (?:y revenir|la retrouver|le retrouver)(?: plus facilement| ce soir)?|je reviendrai pour la suite|je sens que je vais en avoir besoin|j'oublie toujours le lien|ce lien vaut le coup|ça c'est à conserver|celle-là je la relirai)$/u,
  /^(?:(?:je vais|je compte) montrer ça|ça je le montrerai) (?:aux enfants|à mes amis|à mes collègues)$/u,
  /^(?:j'ai (?:enfin )?mis la main sur (?:l'article|la page|le site)|on tient la bonne adresse)$/u
];
function bookmark(text:string){
  const body=request(text).replace(/^pense à (?:me )?/u,'').replace(/ (?:pour que je puisse y revenir|ça m'évitera de (?:la|le) chercher|je (?:la|le) lirai(?: en entier)? (?:ce soir|demain|plus tard))$/u,'');
  const b=reduce(body.replace(/^j'ai besoin d'un /u,'il me faut un ').replace(/ (?:elle me plaît|il me plaît|fais-le (?:maintenant|tout de suite))$/u,''),bookmarkRules).replace(/^SAVE donc /u,'SAVE ')
    .replace(/^SAVE PAGE de côté LIST$/u,'SAVE PAGE LIST')
    .replace(/ pour la prochaine fois$/u,'').replace(/^LIST (SAVE PAGE)$/u,'$1 LIST');
  if(/^MAKE que je puisse y revenir depuis LIST en y ajoutant PAGE$/u.test(b))return true;
  if(/^(?:je (?:veux|voudrais|souhaite)|j'aimerais) (?:avoir|retrouver|garder|SAVE) PAGE LIST$/u.test(b))return true;
  if(/^il me (?:faudrait|faut) MARK (?:vers|pour) PAGE$/u.test(b))return true;
  if(/^MAKE en sorte que PAGE (?:figure|apparaisse) LIST$/u.test(b))return true;
  if(/^SAVE PAGE d'une étoile LIST$/u.test(b))return true;
  if(/^je ne veux pas perdre PAGE SAVE (?:ça|cette adresse) LIST$/u.test(b))return true;
  if(/^on va SAVE PAGE LIST$/u.test(b))return true;
  if(/^on va SAVE de côté PAGE en l'ajoutant LIST$/u.test(b))return true;
  if(/^(?:il faudrait|je voudrais|j'aimerais) (?:conserver|SAVE) PAGE LIST occupe-toi de l'ajouter$/u.test(b))return true;
  if(/^(?:je voudrais|j'aimerais|je veux) retrouver (?:ce lien|cette adresse|cette page|PAGE) LIST SAVE PAGE$/u.test(b))return true;
  if(/^(?:SAVE (?:une trace de )?PAGE (?:pour qu'elle soit )?LIST|SAVE LIST PAGE|MAKE une entrée LIST pour PAGE|SAVE MARK LIST pour PAGE|SAVE une étoile sur PAGE je la veux LIST|(?:MAKE|SAVE) MARK (?:à partir de|avec|à|de|vers|sur|pour|qui ouvre|qui pointe vers|pour accéder à|pour revenir sur|qui (?:me )?ramène à) PAGE|(?:je voudrais|je veux|j'aimerais) MARK (?:pour|vers|qui (?:me )?ramène à) PAGE|MAKE de PAGE MARK(?: du navigateur)?|SAVE une étoile (?:sur|à) PAGE pour en MAKE MARK|SAVE d'une étoile PAGE je veux (?:la|le) retrouver LIST|il me faut MARK qui ramène ici (?:SAVE|MAKE) la page)$/u.test(b))return true;
  if(/^(?:là où je (?:suis|suis arrivé[e]?)|ici) /u.test(body)&&/^MAKE MARK$/u.test(reduce(request(body.replace(/^(?:là où je (?:suis|suis arrivé[e]?)|ici) /u,'')),bookmarkRules)))return true;
  if(/^(?:il me faudrait|je (?:veux|voudrais)|j'aimerais) (?:MARK (?:qui (?:me )?ramène à|vers|pour) PAGE (?:crée|faites|fais|créez)-le(?: pour moi)?|un lien vers PAGE LIST MAKE ça|MAKE de PAGE MARK (?:tu t'en occupes|vous vous en occupez))$/u.test(b))return true;
  if(/^(?:c'est à PAGE que je dois revenir|ce serait (?:bien|chouette|utile) de retrouver PAGE(?: sans tout retaper)?) IT LIST$/u.test(b))return true;
  const topic=/^(?:PAGE(?: me plaît| est à (?:conserver|garder|SAVE))?|MARK (?:vers|pour) PAGE|j'aimerais retrouver PAGE(?: facilement)?|je reviendrai à PAGE(?: le week-end prochain| demain| plus tard)?|c'est (?:pile |exactement )?le bon (?:site|article)|cette fois c'est le bon site) (.+)$/u.exec(b);
  if(!topic)return false;
  if(/^MARK (?:vers|pour) PAGE /u.test(b))return /^MAKE ça$/u.test(request(topic[1]));
  return /^(?:IT LIST|(?:la |le |l')SAVE LIST|(?:fais|faites)-en MARK|SAVE la page LIST)$/u.test(request(topic[1]).replace(new RegExp("^l'"+save+" LIST$","u"),'IT LIST'));
}

export function frenchPanels(text:string):Intent|undefined {
  if(!text||text.length>320||/[^a-zàâäçéèêëîïôœùûüÿ' ,.!?-]/u.test(text))return;
  if(ending.test(text)&&/^MARK (?:pour|vers) PAGE$/u.test(reduce(text.replace(ending,'').replace(/,$/u,''),bookmarkRules)))return 'bookmark';
  const input=text.replace(/ +/gu,' ').trim().replace(opening,'').replace(ending,'').replace(/,$/u,'');
  const parts=input.split(/ *[?,.!] +/u);
  if(parts.length>1&&/^(?:bon|allez|alors|dis|dites)$/u.test(parts[0]))parts.shift();
  if(parts.length>4)return;
  if(parts.length>1&&before.some(p=>p.test(parts[0])))parts.shift();
  if(parts.length>1&&after.some(p=>p.test(parts[parts.length-1])))parts.pop();
  const clause=parts.join(' ').replace(opening,'').replace(ending,'');
  const destination=panel(clause);
  if(parts.length===2){
    const [head,tail]=parts;
    // Bind possessive pronouns to the local browser or the foreground tab.
    // A competing owner, attribute or instruction leaves the full match invalid.
    if(/^(?:je (?:veux|voudrais|souhaite)|j'aimerais) (?:avoir accès (?:au|à la) (?:mode d'emploi|guide|documentation|manuel)|voir ce que recommande|lire les explications) (?:du|le) navigateur$/u.test(head)
      &&panel(tail.replace(/ son (?:menu aide|aide)$/u," l'aide du navigateur"))==='help')return 'help';
    if(/^(?:l'onglet|le site) que je (?:consulte|regarde|lis) (?:contient|donne) (?:une|un) (?:bonne? )?(?:référence|lien|exemple|adresse)$/u.test(head)
      &&bookmark(tail.replace(/ sa page (?:actuelle|active)$/u,' cette page')))return 'bookmark';
    if(/^celle qui s'appelle aide$/u.test(tail)&&panel(head.replace(/(la (?:partie|section|rubrique)) (du navigateur|de sapifortis) où (?:il y a|on trouve) les (?:explications|instructions)$/u,"$1 d'aide $2"))==='help')return 'help';
    if(/^je suis prêt[e]?$/u.test(head))return panel(tail.replace(/^on peut /u,''));
    if(/^celle du (?:menu|volet) aide$/u.test(tail)&&panel(head)==='help')return 'help';
    if(/^(?:elle|il) mérite que j'y (?:repasse|revienne)(?: à tête reposée| demain| plus tard)?$/u.test(tail)&&bookmark(head))return 'bookmark';
  }
  if(destination)return destination;
  if(parts.length>1){
    const core=parts.slice(1).join(' ').replace(opening,'').replace(ending,'');
    const local=panel(core)??(bookmark(core)?'bookmark':undefined);
    if(local&&reasons[local].some(p=>p.test(parts[0])))return local;
    if(new RegExp("^j'ai "+detail+" à faire$","u").test(parts.at(-1)!)&&panel(parts.slice(0,-1).join(' '))==='settings')return 'settings';
  }
  if(parts.length>1&&saveContext.some(p=>p.test(parts[0])))parts.shift();
  if(parts.length===3&&saveContext.some(p=>p.test(parts.slice(0,2).join(' '))))parts.splice(0,2);
  return bookmark(parts.join(' '))?'bookmark':undefined;
}
