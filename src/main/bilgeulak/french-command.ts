import { frenchPanels } from './french-panels';
import { frenchTabs } from './french-tabs';

type Intent = 'settings' | 'help' | 'bookmark' | 'mute' | 'closeActive' | 'closeDomain' | 'group';

// Markers are introduced only after lowercasing the source. A role must cover
// whole words. In particular, a domain in a URL or part of another word cannot
// become an exception, and an unknown modifier survives until the final match.
type Production = readonly [RegExp, string];
function role(expression:string, replacement:string):Production {
  return [new RegExp('(?<!\\S)(?:'+expression+')(?!\\S)','gu'),replacement];
}
function reduce(text:string, rules:Production[]) {
  for(const [pattern,token] of rules)text=text.replace(pattern,token);
  return text;
}

const politeness = "(?:s'il (?:te|vous) pla[iî]t|stp|svp|merci(?: beaucoup| bien)?|je (?:t'en|vous en) prie)";
const start = new RegExp('^(?:(?:'+politeness+"(?! de | d')|allez(?! dans | sur | à )|hop|bon|dis(?: donc)?|tiens|alors|maintenant|pour commencer|d'abord|ensuite|cette fois|au fait|pour la suite|côté navigateur|au passage|tout d'abord|un instant|et maintenant|finalement|vite|ok|hé) )","u");
const end = new RegExp(" (?:"+politeness+"|pour moi|maintenant|tout de suite|un instant|un moment|rapidement|directement|d'un coup|en une fois|vas-y|allez|tu t'en charges|tu peux faire ça|ce serait possible|c'est possible|tu peux faire ça pour moi|occupe-t'en|occupe-toi de ça)$","u");
const ask = "(?:(?:est-ce que )?(?:tu (?:peux|pourrais|voudrais|veux bien|saurais)|vous (?:pouvez|pourriez|voudriez|voulez bien))|(?:peux|pourrais|voudrais|veux|saurais)-tu|(?:pouvez|pourriez|voudriez|voulez|sauriez)-vous|(?:ce serait (?:bien|sympa)|serait-il possible|est-il possible|merci) de|pense à|veuillez|essaie de|essayez de|je (?:te|vous) (?:demande de|laisse|prie de)|ça te dit de|il (?:faut|faudrait)(?: que (?:tu|vous))?|fais en sorte que|ce serait (?:bien|sympa) que (?:tu|vous)|(?:je (?:veux|voudrais|souhaite)|j'aimerais)(?: bien)?(?: que(?: (?:tu|vous))?)?|tu|vous)";
const request = new RegExp('^'+ask+' (?:(?:bien|juste|simplement|donc|vite|directement|maintenant|absolument|plutôt) )*','u');
// The shared grammar may already have consumed the question mark. "On ferme…"
// and "on peut…" are collective decisions, not a request directed to the
// assistant. Only a separate imperative can complete a first-person preface.
function directive(text:string) {
  return text.replace(/^(merci|serait-il possible|est-il possible|ce serait (?:bien|sympa)) d'(?=[aeioué])/u,'$1 de ').replace(request,'')
    .replace(/^(?:(?:me|nous) |m'(?=[aeioué]))/u,'')
    .replace(/^(?:bien |juste |donc |directement )/u,'');
}

const determiner = "(?:du navigateur|de (?:ce|mon|notre|votre) navigateur(?: web)?|de (?:cette |mon |notre |votre |l')appli(?:cation)?(?: de navigation)?|de sapifortis|de la navigation|du logiciel|du programme)";
const owner = '(?: '+determiner+')?';
const panels:Production[] = [
  role("(?:l'écran de réglage|le menu qui permet de régler le navigateur|l'écran qui sert à paramétrer (?:sapifortis|le navigateur))"+owner,'S'),
  role("l'espace d'aide"+owner,'H'),
  role("la documentation(?: intégrée)?"+owner,'H'),
  role("l'aide qui est fournie avec (?:ce|le) navigateur",'H'),
  role("(?:du|le) panneau des paramètres"+owner,'S'),
  role("(?:la config|la page (?:qui sert à|pour) configurer (?:sapifortis|le navigateur))"+owner,'S'),
  role("(?:(?:le|au) (?:guide|manuel)(?: d'utilisation)?|l'aide|(?:le|au) centre d'(?:assistance|aide)) (?:intégrée?|fournie?)(?: (?:au navigateur|à (?:sapifortis|l'appli(?:cation)?)|avec le navigateur|dans le navigateur))?",'H'),
  role("(?:les|mes|aux) (?:paramètres|réglages|préférences|options)(?: généraux| générales)?"+owner,'S'),
  role("(?:la |à la )configuration"+owner,'S'),
  role("(?:(?:la|à la) (?:page|rubrique|section|partie|fenêtre)|(?:le|au) (?:menu|panneau|volet|centre)|(?:à )?l'écran) (?:des? |de la )?(?:paramètres|réglages|préférences|options|configuration)"+owner,'S'),
  role("(?:la page|l'endroit) où (?:je (?:règle|configure)|on (?:règle|configure)) (?:tout ce qui concerne )?(?:(?:ce|mon|le) navigateur|sapifortis)",'S'),
  role("(?:(?:(?:le|au|du) (?:menu|panneau|volet|centre|guide)|(?:la|à la) (?:page|rubrique|section|partie|fenêtre)|l'écran) (?:d'|de l')?|l')(?:aide|assistance)(?: intégrée?(?: (?:à (?:ce|mon)|au) navigateur)?| interne| en ligne)?"+owner,'H'),
  role("(?:la (?:doc|documentation|notice) intégrée|(?:le|au) (?:guide|manuel|mode d'emploi)(?: (?:utilisateur|d'utilisation))?)"+owner,'H'),
];
const show = "(?:rouvr(?:e|ez|ir)|fais passer|fais accéder|ressortir|te rendre|aller m'ouvrir|montriez|ouvr(?:e|es|ez|ir|ons)|affich(?:e|es|ez|er|ons)|montr(?:e|es|ez|er|ons)|sort(?:ir|ez|es)|sors|présent(?:e|ez|er)|lanc(?:e|ez|er)|trouv(?:e|ez|er)|fai(?:s|tes|re)(?:-moi)? (?:voir|venir|apparaître|un saut)|donn(?:e|ez|er)(?:-moi)? accès|va (?:me )?chercher|voir|consulter|avoir|jeter un (?:œil|oeil) à|faire venir)";
const move = "(?:va|aller|allez|allons|emm[èe]n(?:e|es|ez|er)|am[èe]n(?:e|es|ez|er)|ram[èe]n(?:e|es|ez|er)|conduis|conduire|conduisez|acc[èé]d(?:e|es|ez|er|ons)|rends-toi|rendez-vous|pass(?:e|ez|ons|er)|entr(?:e|ez|ons|er)|mets|mettre|mettez|dirig(?:e|ez|er)|redirig(?:e|ez|er))";
const opening = new RegExp("^(?:(?:"+show+"|"+move+")(?:-moi|-nous)?|fais?-moi passer|faire (?:passer|entrer)|direction|un (?:petit )?tour|il me (?:faut|faudrait)|j'ai besoin (?:de voir|d'avoir|d'accéder)) (?:(?:un peu|donc|directement|juste|vite|simplement|maintenant|bien|dans|sur|à|vers|tout de suite|à l'écran|sous les yeux) )*([SH])(?: (?:ici|dans sapifortis|que propose sapifortis|à l'écran|sous les yeux|dans le navigateur|en l'ouvrant|qui va avec le navigateur|pour que je (?:cherche|regarde) dedans|pour (?:voir|vérifier|regarder|consulter)|je lirai moi-même|je voudrais comprendre comment ça marche))?$",'u');
const panelPronoun = /^(?:(?:l'|les |la |le |y |m'y )(?:ouvrir|ouvres?|afficher|affiches?|mettre à l'écran|emmènes?|emmener|montrer|montres?)|(?:ouvre|affiche|montre)(?:-moi)?(?:-les|-la|-le|-ça| ça)(?:-moi)?|(?:amène|emmène|conduis)-moi (?:là-bas|là|dessus)|(?:affiche|ouvre|montre)(?:-moi)? la (?:page|rubrique|section)|fais-la venir à l'écran)(?: (?:à l'écran|dans le navigateur|pour moi))?$/u;

// Resolve a single local destination. UI container names and relative
// clauses can decorate the destination but cannot supply an action.
function resolvePanel(roles:string):Intent|undefined {
  const target=roles.match(/\b[SH]\b/gu);
  if(target?.length!==1)return;
  const body=roles
    // Fronted access goals and negative statements about finding the
    // destination still need their own explicit navigation predicate.
    .replace(/^(?:j'arrive pas à|je n'arrive pas à|je n'ai pas pu|j'ai du mal à|je ne peux pas) (?:trouver|retrouver|mettre la main sur|accéder à) ([SH]) /u,'$1 ')
    .replace(/^(?:il me (?:faut|faudrait) un accès|(?:faire|effectuer) (?:une|deux|quelques) vérifications? dans) ([SH]) /u,'$1 ')
    .replace(/^(?:va|aller) voir du côté (?:des|de la|de l') ?(?:options|préférences|réglages|paramètres) (?:du navigateur|de sapifortis) ouvre-les$/u,'ouvre S')
    .replace(/ ([SH]) que je puisse (?:y faire un tour|regarder par moi-même|voir les détails)$/u,' $1')
    .replace(/^(?:moi |vas-y |dites |à toi de |dans le navigateur |prends-moi par la main et |je compte me débrouiller avec |je passe |on va voir ça dans )/u,'')
    .replace(/(?:l'espace consacré|la partie consacrée|le volet avec tous|le panneau avec|l'écran où se trouve) ([SH])\b/u,'$1')
    .replace(/ H (?:d'aide )?(?:qui (?:est fournie|vient) avec|incluse? dans|intégrée? dans|dans) (?:le navigateur|sapifortis)\b/u,' H')
    .replace(/\b([SH]) (?:de ce navigateur-là|du navigateur|celle du navigateur|qu'on utilise|ici même)(?= |$)/u,'$1')
    .replace(/^(?:amène|emmène|conduis)-moi là où on consulte ([SH])$/u,'ouvre $1')
    .replace(/^(?:va voir du côté des|je cherche les) (options|préférences|paramètres|réglages) (?:de sapifortis|du navigateur) ouvre-les$/u,'ouvre S')
    .replace(/ (?:en (?:les|la|le) ouvrant|que je (?:lise|voie|regarde) (?:un peu|ce qu'ils en disent)|pour que je puisse (?:la |les |le )?(?:consulter|lire|voir)|après je me débrouille|je vais fouiller un peu|ouverte? sous les yeux|au premier plan en l'ouvrant)$/u,'')
    .replace(/^(?:pourrais-je |vous seriez (?:gentil|gentille) de |seriez (?:gentil|gentille) de |pas évident tout ça )/u,'');
  const core=directive(body).replace(/^(?:remets|jette|mets)-moi sur /u,'ouvre ')
    .replace(/^(?:fassiez|faire|faites) (?:apparaître|venir) /u,'affiche ')
    .replace(/^(?:entres|entriez) dans /u,'ouvre ');
  const focus=/^(?:(?:voir|reprendre la main sur|avoir sous la main|ce qu'il me faudrait c'est|c'est bien|c'est|accéder à) )?([SH]) (?:que je cherche |qui m'intéresse )?(.+)$/u.exec(core);
  if(!opening.test(core)){
    if(!focus)return;
    const resume=directive(focus[2]);
    if(!panelPronoun.test(resume)&&!/^(?:m'y (?:amener|conduire|emmener)|les (?:ouvriez|affichiez)|(?:montre|affiche|ouvre|sors)-(?:le|la|les)-moi|(?:mets|place)-la à l'écran|(?:ouvrir|affiche|passe dans|emmène-moi dans) (?:ceux|celles) (?:du navigateur|de sapifortis)|ouvre(?:-moi)? la page qui va bien)$/u.test(resume))return;
  }
  return target[0]==='S'?'settings':'help';
}
function panel(text:string):Intent|undefined {
  const roles=reduce(text,panels)
    .replace(/ H celle H$/u,' H')
    .replace(/(?: que je regarde ça(?: de plus près)?| que j'ai sous les yeux)$/u,'')
    .replace(/^(?:affiche|montre|présente)(?:-moi)? (?:les instructions d'utilisation|le mode d'emploi|la notice) en (?:ouvrant|affichant) H$/u,'affiche H')
    .replace(/^j'aurais (?:bien )?besoin du (?:guide|manuel|mode d'emploi) /u,'H ')
    .replace(/^voir ce que j'ai comme (?:réglages|paramètres) dans sapifortis /u,'S ');
  const focus=/^(?:(?:je (?:cherche|voulais consulter|vais vérifier|vais chercher la solution dans)|on (?:regarde dans|passe|fait un détour par|va faire un tour dans)|j'ai (?:besoin|une vérification à faire dans)|il me faut|ça doit être dans|pour une fois je vais lire|consulter) )?([SH]) (.+)$/u.exec(roles);
  if(focus){
    const action=directive(focus[2]).replace(/ donc$/u,'');
    if(panelPronoun.test(action)||/^(?:(?:me )?(?:la |le |les |l')(?:ressortir|ouvres?|afficher)|m'y amènes|lance-(?:le|la)|(?:ouvre|affiche|montre)(?:-moi)? (?:le menu|celui du navigateur|celui de sapifortis)|voilà ce que je veux que tu affiches)$/u.test(action)||action==='affiche '+focus[1]||action==='va sur '+focus[1])return focus[1]==='S'?'settings':'help';
  }
  const s=roles
    .replace(/^(?:montre|montrez)(?:-moi)? où je (?:peux|dois) (?:faire|voir|trouver|modifier) S en (?:ouvrant|affichant) S$/u,'ouvrir S')
    .replace(/^(?:un (?:petit )?tour dans|direction) S (.+) ceux du navigateur$/u,(_,action:string)=>directive(action)+' S')
    .replace(/^on peut (?:passer|aller|accéder) (?:dans )?([SH]) *\? /u,'$1 ')
    .replace(/^(?:je cherche|je voudrais retrouver) ([SH]) (?:depuis tout à l'heure )?(ouvre|affiche|montre) \1$/u,'$2 $1')
    .replace(/^((?:fais|faites|faire)(?:-moi)?) (?:entrer|accéder) (?:dans )?([SH])$/u,'ouvrir $2')
    .replace(/^il (?:doit|peut) y avoir une explication dans H (?:affiche|ouvre|montre)-la$/u,'ouvrir H')
    .replace(/^((?:je vais )?(?:essayer de )?comprendre avec) H (?:ouvre|affiche)-le dans le navigateur$/u,'ouvrir H')
    .replace(/ ([SH]) (?:qu'on utilise|ici dans sapifortis|sous mes yeux|je prends la suite|je regarderai (?:dedans|là-dedans)|j'ai un doute)$/u,' $1')
    .replace(/^(?:ce sont|c'est) ([SH]) que (?:je veux|je voudrais|j'aimerais) que tu (ouvres|affiches|montres)$/u,'$2 $1')
    .replace(/^([SH]) (?:c'est là|c'est ici) que je (?:veux|dois) aller /u,'$1 ')
    .replace(/^(?:c'est dans |direction |on va |je vais |voyons ce que dit |je préfère |j'ai besoin de )(?:(?:me débrouiller avec|lire|regarder|consulter|retrouver|avoir accès à|voir) )?([SH]) (?:ensemble |que je dois aller )?/u,'$1 ')
    .replace(/^(?:retrouver|consulter|avoir accès à|jeter un œil) ([SH]) /u,'$1 ')
    .replace(/^(?:montre|montrez)(?:-moi)? où se (?:règlent|trouvent) S en ouvrant S$/u,'ouvrir S')
    .replace(/ S celle des (?:paramètres|options|réglages|préférences)$/u,' S')
    .replace(/^(?:c'est )?([SH]) que je (?:veux|voudrais) (?:consulter|voir) /u,'$1 ')
    .replace(/ ([SH]) (?:je m'occupe du reste|je vais (?:chercher|regarder) dedans|que je (?:le |la |les )?(?:parcoure|lise|consulte|voie ce qu'ils en disent)|que je puisse (?:vérifier|regarder) (?:ma configuration|mes options|mes choix))$/u,' $1')
    .replace(/^ce que dit H en l'ouvrant$/u,'H')
    .replace(/ ce que dit H en l'ouvrant$/u,' H')
    .replace(/ H celle(?: du)? H$/u,' H')
    .replace(/ H (?:et )?(?:affiche-la|ouvre-la|ouvre-le|montre-la|montre-le)(?: je (?:lirai|regarderai|chercherai) moi-même)?$/u,' H')
    .replace(/ S que je (?:regarde|vérifie|voie) (?:mes choix|les options|les réglages)$/u,' S')
    .replace(/^j'ai besoin d'accéder S (?:ouvre|affiche|montre) S$/u,'ouvrir S');
  const typed = (x:string) => x==='S'?'settings':'help';
  const localPanel=resolvePanel(roles);
  if(localPanel)return localPanel;
  const m=opening.exec(s);
  if(m)return typed(m[1]);
  // A dislocated panel needs a matching navigation predicate or a
  // resumptive pronoun. A destination or an unexplained topic alone is inert.
  const destination=/^(?:(?:aller|accéder|passer|consulter|ouvrir|voir|je dois jeter un œil à|il (?:doit|peut) y avoir une explication dans) (?:dans |à |sur )?)?([SH]) (.+)$/u.exec(s);
  if(destination){
    const resume=directive(destination[2]);
    if(panelPronoun.test(resume)||/^(?:m'y (?:conduire|amener)|fais-l[ae] apparaître|(?:ouvrir|afficher|montrer) ce(?:ux|lle) du navigateur|(?:conduis|amène|emmène)-moi à celle du navigateur)$/u.test(resume))return typed(destination[1]);
  }
  const local=/^(?:va |vais |fais-moi |fais-nous )?(?:ouvrir|afficher|entrer|accéder|mettre|mets|conduire|passer|montrer|lancer|affiche|fais apparaître)(?:-moi)? (?:dans |devant |sur |l'écran où se trouve )?([SH])(?: sous (?:mes|nos) yeux| qu'on utilise| ici dans sapifortis| dans le navigateur)?$/u.exec(s);
  if(local)return typed(local[1]);
  const front=/^(?:(?:plus moyen de retrouver|jeter un œil à|voir|je voudrais jeter un œil à|j'ai (?:un truc|quelque chose) à vérifier dans|j'ai besoin d'avoir|on va voir|un (?:petit )?tour dans|ce qui m'intéresse (?:pour l'instant )?c'est|c'est) )?([SH])(?: (?:sous les yeux|qu'il me faut|que je veux (?:voir|accéder)))? (.+)$/u.exec(s);
  if(front&&panelPronoun.test(directive(front[2])))return typed(front[1]);
}

const pageObject="(?:cette (?:page|adresse|url|recette)(?: web|-ci| du site)?|ce (?:site|blog)(?: web|-ci)?|cet article|cet onglet(?:-ci)?|(?:la page|l'adresse|l'url|le site|l'article|l'onglet)(?: (?:actuelle?|active|actif|ouverte?|en cours|courante?|sélectionné|affichée?|ouverte? devant moi|de cet onglet|de l'onglet actif|sur (?:lequel|laquelle) je (?:suis|me trouve)|que je (?:consulte|lis|regarde|vois|visite)|que j'ai (?:sous les yeux|à l'écran)|où je (?:suis|me trouve)))|ce que j'ai (?:sous les yeux|à l'écran)|ce que je (?:regarde|lis|consulte)(?: en ce moment)?)";
const book:Production[] = [
  role("(?:la page|l'adresse(?: web)?) (?:devant moi|que je suis en train de (?:consulter|lire)|sur laquelle j'ai atterri ici|de l'onglet (?:que j'ai sélectionné|en cours)|où on est|en cours de lecture)",'P'),
  role("(?:le lien de la page où on est|cette adresse-là dans la barre|l'adresse (?:web )?de l'onglet en cours)",'P'),
  role("la page sur laquelle on est|l'adresse de l'onglet que j'utilise|la page qui s'affiche en ce moment",'P'),
  role("(?:(?:l'adresse|le lien) de )?(?:la page (?:que j'ai devant moi|que tu affiches|de (?:cet onglet|l'onglet (?:actif|courant|sélectionné)))|l'adresse (?:d'ici|qui est dans la barre)|le contenu (?:ouvert|affiché) dans (?:mon|l') ?onglet actif|ce que je suis en train de (?:lire|consulter|regarder))(?: en ce moment)?",'P'),
  role("(?:inscri(?:s|re|vez)|class(?:e|es|er|ez))(?:-moi)?",'SAVE'),
  role("(?:(?:l'adresse|l'url|le lien) (?:de |vers ))?"+pageObject,'P'),
  role("(?:d'|(?:(?:dans|parmi|à|sur|aux|en|comme) ))?(?:(?:(?:la|ma) liste de|les|mes|un|un de mes) )?(?:favoris?|favorite|marque-pages?|signets?)(?: du navigateur)?",'B'),
  role("(?:ajout(?:e|es|ez|er)|enregistr(?:e|es|ez|er)|mets?|mettez|mettre|plac(?:e|es|ez|er)|sauvegard(?:e|es|ez|er)|gard(?:e|es|ez|er)|mémoris(?:e|ez|er)|marqu(?:e|es|ez|er)|fais passer|conserv(?:e|ez|er)|rang(?:e|ez|er)|gliss(?:e|ez|er)|ins[èé]r(?:e|ez|er))(?:-moi)?",'SAVE'),
  role("(?:crée|crées|créez|créer|ajoute|ajouter|mets|pose|posez|poser|place|fais|faire|faites|avoir|mettre|rajouter|rajoute)(?:-moi)?",'MAKE')
];
function bookmark(s:string, wanted:boolean) {
  const object=reduce(s,book)
    .replace(/^(?:retrouver|revoir) cet endroit(?: facilement)? MAKE B qui (?:mène|renvoie) ici$/u,'MAKE B P')
    .replace(/^(?:ça vaut le coup de |je tiens à |je veux )?SAVE P (?:ouverte devant moi |sous la main )?(?:en mémoire )?(?:ajoute|mets|garde)-(?:la|le) B$/u,'SAVE P B')
    .replace(/\b(?:le lien|l'adresse) de P\b/u,'P')
    .replace(/ B pour que je n'aie pas à (?:refaire la recherche|chercher de nouveau)$/u,' B')
    .replace(/^pour P SAVE B qui pointe vers (?:la page|cette page)$/u,'SAVE P B')
    .replace(/^(?:pour plus tard |je la SAVE |je le SAVE |sur P |à SAVE celle-là ! |on va SAVE une trace de ça )/u,'')
    .replace(/ P (?:de lecture|là|ouverte devant moi|dans P)$/u,' P')
    .replace(/ B (?:à partir de|de|pour) P$/u,' B P')
    .replace(/^P (.+)$/u,(_,rest:string)=>'P '+directive(rest));
  if(/^(?:SAVE (?:P B|B P)|MAKE B P|MAKE (?:entrer P B|en sorte que P figure B)|P (?:mets-la avec|la SAVE|le SAVE) B|P mérite bien B crée-le|P soit B charge-toi de l'y SAVE|prends P comme destination d'un nouveau B|SAVE d'une étoile P pour la SAVE B)$/u.test(object))return true;
  const roles=reduce(s,book)
    .replace(/^(?:j'ai envie de |P vaut le coup |je me sers souvent de )(?=SAVE P B$)/u,'')
    .replace(/^(MAKE|SAVE) (?:donc|déjà) /u,'$1 ')
    .replace(/^SAVE P ici B$/u,'SAVE P B');
  if(/^(?:(?:MAKE|SAVE) B (?:qui (?:pointe sur|mène à|renvoie à)|vers|pour|sur) P|(?:j'ai peur de perdre|je tiens à SAVE|prends|retrouver) P(?: d'un clic| et)? (?:ajoute|enregistre|garde)-l[ae] B|je me sers souvent de P SAVE B pour y revenir|B (?:sur|pour) P (?:peux-tu|tu peux) (?:me )?le MAKE(?: ici)?|SAVE B ce que j'ai ouvert dans P)$/u.test(roles))return true;
  const t=roles
    .replace(/ (?:à|dans) (?:la|ma) liste de B$/u,' B')
    .replace(/^(?:je SAVE (?:celle-là|celle-ci|celui-ci)|(?:il|elle) est (?:bien|utile|intéressant|intéressante|pratique) P|je vais (?:MAKE besoin de|relire|revoir|consulter) P(?: demain| plus tard| ce soir)?) (?=(?:MAKE|SAVE) )/u,'')
    .replace(/^((?:MAKE|SAVE) B) (?:avec |pour )?P(?: devant moi| en ce moment)?$/u,'$1 P')
    .replace(/^SAVE P (?:à (?:ma|la) liste de|avec|en tant que|pour que je (?:la|le) retrouve) B$/u,'SAVE P B')
    .replace(/^SAVE (?:une étoile sur P pour l'ajouter|ça de côté en ajoutant P) B$/u,'SAVE P B')
    .replace(/^(?:prends|je tiens à SAVE|retrouver) P (?:et |en un clic )?(?:fais-en|marque-la|marque-le) B$/u,'SAVE P B')
    .replace(/^B pour P(?: devant moi)? (.+)$/u,(whole,tail:string)=>/^MAKE (?:ça|cela)$/u.test(directive(tail))?'MAKE P B':whole)
    .replace(/^B SAVE P$/u,'SAVE P B')
    .replace(/^SAVE donc /u,'SAVE ')
    .replace(/^(?:MAKE|SAVE) B qui (?:renvoie à|pointe vers) /u,'MAKE B pour ')
    .replace(/ d'B$/u,' B')
    .replace(/ B (?:dans le navigateur|pour que je (?:la|le) retrouve(?: vite)?)$/u,' B')
    .replace(/^P (?:là |est (?:utile|pratique|intéressante?) |me plaît )?(.+)$/u,(_,tail:string)=>'P '+directive(tail))
    .replace(/^P (?:la SAVE|le SAVE|(?:ajoute|mets|enregistre|marque|garde)-(?:le|la)) B$/u,'SAVE P B')
    .replace(/^(?:pouvoir retrouver|retrouver) P fais-en B$/u,'MAKE P B')
    .replace(/^(?:un petit |il me faut )?B pour P (?:crée-le|ajoute-le|tu m'en MAKE un)$/u,'MAKE B pour P')
    .replace(/^on va SAVE B sur P fais-le$/u,'SAVE P B')
    .replace(/^P (?:figure|apparaisse) B ajoute-la$/u,'SAVE P B')
    .replace(/\bP devant moi(?= |$)/u,'P');
  if(wanted&&/^P B$/u.test(t))return true;
  return /^(?:(?:SAVE|MAKE) P B|(?:SAVE|MAKE) B P|(?:SAVE|MAKE) B (?:(?:pour|sur|vers|à|qui pointe vers) P|ici|pour revenir ici)|(?:SAVE|MAKE) un raccourci B vers P|(?:SAVE|MAKE) de P B|SAVE (?:P|ici) d'une étoile|(?:SAVE|MAKE) une étoile (?:sur|à) P|SAVE (?:une trace de P en créant B|de côté P en l'ajoutant B)|(?:un (?:petit )?clic|clique) sur l'étoile pour SAVE P B|que P (?:figure |apparaisse |soit )B|P (?:tu |vous )?(?:me )?la SAVE B)$/u.test(t);
}

const groupRules:Production[] = [
  role("mettiez|placiez|rangiez",'PUT'),
  role("(?:toutes )?(?:les|mes) pages ouvertes en onglet",'T'),
  role("(?:dans )?(?:(?:le|leur|son|un) |l')?(?:titre|intitulé|nom) ou (?:dans )?(?:l'|une |sa |leur )?(?:adresse|barre d'adresse|url|lien)(?: de l'onglet| d'un onglet| des onglets)?",'FIELDS'),
  role("(?:chaque onglet|ceux de mes onglets)",'T'),
  role("(?:(?:le (?:mot|texte|terme|mot-clé)|la (?:mention|phrase)|l'expression) )?\0",'Q'),
  role("(?:(?:où|dans lesquels) (?:on peut lire|il y a écrit)|qui (?:affiche|contient|mentionne)|pour lesquels tu trouves) Q",'MATCH'),
  role("(?:dans )?(?:un |le |leur |les |leurs )?(?:nom|titre)s? ou (?:dans )?(?:une |le |les |leur |leurs |l')?(?:liens?|url|adresses?)(?: de l'onglet| d'un onglet| des onglets)?",'FIELDS'),
  role("(?:(?:tous )?(?:les |mes )?onglets(?: ouverts)?|ceux)","T"),
  role("(?:avec|contenant|comprenant|comportant|mentionnant|portant|(?:correspondant|qui (?:correspondent|répondent)) (?:à la recherche|à|au mot)|qui (?:contiennent|ont|mentionnent|affichent|comportent|comprennent|présentent|incluent|ressortent quand on y cherche)|(?:où|dans lesquels) (?:il est écrit|figure|apparaît|se trouve|il y a|on (?:lit|voit|trouve)|tu (?:trouves|vois))) Q(?: FIELDS)?",'MATCH'),
  role("T dont (?:le |l')?FIELDS (?:contient|comporte|affiche) Q|T MATCH|tout ce qui (?:contient|affiche) Q (?:parmi T|dans T|FIELDS)|toutes les occurrences de Q FIELDS",'M'),
  role("(?:(?:au sein d'|dans |en |à |avec )?(?:un |le )?(?:(?:seul|même|nouveau) )?groupe(?: d'onglets)?(?: à part| commun)?)",'G'),
  role("(?:regroup(?:er|e|es|ez|ons)|group(?:er|e|es|ez|ons)|associ(?:er|e|ez)|réuni(?:r|s|ssez)|rassembl(?:er|e|ez|ons))(?:-moi)?",'GROUP'),
  role("(?:ouvre|ouvrir|crée|créez|créer|fais|faites|faire|forme|former|constituer|constitue|prépare|préparer)(?:-moi)?",'MAKE'),
  role("(?:mets|mettez|mettre|place|placer|range|ranges|ranger|réunis|rassemble)(?:-moi)?",'PUT')
];
function grouping(s:string, explicit:boolean) {
  if(/(?:^| )(?:dans|vers) le groupe(?: |$)/u.test(s))return false;
  // Carry the sole query through a topical construction only when its
  // complement explicitly refers back to the same word.
  const input=s.replace(/^(?:trie|range|organise)(?:-moi)? ça en (re)?groupant /u,'regroupe ')
    .replace(/^groupe /u,'regroupe ').replace(/ (et|puis) groupe /u,' $1 regroupe ')
    .replace(/^pour \0 (.+) ce (?:mot|terme)$/u,'$1 \0');
  const roles=reduce(input,groupRules)
    .replace(/^(?:pour |parmi )?T (?:sur lesquels on lit|où on trouve|où on voit) Q FIELDS MAKE G qui les GROUP tous$/u,'MAKE G avec M')
    .replace(/^(?:à chaque fois que|quand|si) Q (?:figure|apparaît) FIELDS PUT cet onglet G que les autres résultats$/u,'PUT M G')
    .replace(/^(?:prenez|prends) comme critère Q et GROUP T qui y répondent$/u,'GROUP M')
    .replace(/^sers-toi de Q pour filtrer T et GROUP T qui correspondent$/u,'GROUP M')
    .replace(/^j'ai besoin d'un regroupement des M fais-le$/u,'GROUP M')
    .replace(/ T (?:qui (?:matchent|renvoient un résultat pour|ressortent pour la recherche) Q|où Q (?:apparaît|figure))(?= |$)/u,' M')
    .replace(/\bM (?:quelque part )?FIELDS\b/u,'M')
    .replace(/\btous M\b/u,'M')
    .replace(/^(?:parmi T |dans T |j'ai trop d'onglets éparpillés )(?=(?:M |MAKE G de M|GROUP |PUT ))/u,'')
    .replace(/^M (?:doivent être|soient) (?:rassemblés|GROUP|réunis) G$/u,'GROUP M G')
    .replace(/^M (.+)$/u,(whole,tail:string)=>/^(?:les GROUP|(?:range|mets|place|réunis)-les (?:ensemble )?G)$/u.test(directive(tail))?'GROUP M':whole)
    .replace(/^GROUP M (?:G à eux|fais-en G)$/u,'GROUP M G')
    .replace(/^MAKE G à partir des M$/u,'MAKE G avec M')
    .replace(/^(?:cherche|recherche) Q (?:parmi|dans) T et PUT T (?:trouvés|correspondants) G$/u,'MAKE G avec M')
    .replace(/^GROUP tout ce qui (?:correspond à|contient) Q dans la barre des T$/u,'GROUP M')
    .replace(/^repère FIELDS Q et GROUP tous les résultats$/u,'GROUP M')
    .replace(/^prends M et (?:groupe|regroupe|rassemble)-les$/u,'GROUP M')
    .replace(/^G avec (?:toutes )?les (?:correspondances|occurrences) pour Q parmi T MAKE ça$/u,'MAKE G avec M');
  const selection=roles
    .replace(/T (?:où (?:Q apparaît FIELDS|il est marqué Q|je peux lire Q)|sur lesquels tu trouves Q)/u,'M')
    .replace(/(?:tous les )?résultats de la recherche Q parmi T|toutes les pages ouvertes dans des M/u,'M')
    .replace(/^(?:réunisses|rassembles|regroupes|PUT de l'ordre en groupant) /u,'GROUP ')
    .replace(/^MAKE apparaître /u,'GROUP ')
    .replace(/^(?:GROUP T (?:où il est question de|qui parlent de) Q G (?:cherche|recherche) (?:ce terme|ces mots) exacts?|T (?:qui parlent de|où il est question de) Q GROUP (?:tous )?T qui contiennent ces mots)$/u,'GROUP M');
  if(/^(?:(?:en cherchant|cherche) Q parmi T (?:et )?MAKE G avec toutes les correspondances|(?:MAKE|avoir) G (?:avec|pour|de) M|GROUP (?:G M|M(?: comme texte)?)|(?:va chercher |pour )?M (?:et )?(?:réunis-les G|mets-les(?: tous)? G|MAKE G|j'aimerais que tu les mettes G)|prendre M et en MAKE G|G de M tu peux me MAKE ça|tout ce MATCH parmi T mets-le G)$/u.test(selection))return true;
  if(/^que M soient tous G$/u.test(selection))return true;
  if(explicit&&/^(?:G à partir des correspondances pour Q|retrouver M au sein du G|(?:que )?M soient tous G)$/u.test(selection))return true;
  const t=roles
    // Bind search topics to the result noun before interpreting its verb.
    // A lone field, exclusion or a second criterion cannot form a match.
    .replace(/^(?:à partir de |pour )?(?:la recherche|les résultats pour|toutes les occurrences de) Q (?:dans|parmi) T /u,'SEARCH ')
    .replace(/^(?:prends|prenez|utilise|utilisez) Q comme (?:critère|filtre|mot-clé) pour /u,'SEARCH ')
    .replace(/^SEARCH (GROUP|PUT) (?:tous )?(?:T (?:qui ressortent|concernés|correspondants|qui correspondent)|les (?:résultats|correspondances))( G)?$/u,'$1 M$2')
    .replace(/^SEARCH MAKE G (?:avec|pour) (?:tous )?T (?:concernés|correspondants|qui correspondent)$/u,'MAKE G pour M')
    .replace(/^(?:dès lors qu'il y a|si (?:on trouve|tu trouves|il y a)) Q FIELDS GROUP T (?:en question|concernés|correspondants)$/u,'GROUP M')
    .replace(/^si un onglet (?:contient|comporte|affiche) Q (?:rassemble|regroupe|groupe|réunis)-le avec (?:tous )?les autres qui (?:contiennent|affichent|comportent) ce (?:mot|terme|texte)( G)?$/u,'GROUP M$1')
    .replace(/^T qui (?:parlent de|évoquent|concernent) Q (?:groupe|regroupe|rassemble|réunis)-les en prenant ce (?:mot|terme|texte) comme (?:filtre|critère)$/u,'GROUP M')
    .replace(/^(?:dans|parmi) T MAKE G (?:de|avec|pour) tout ce qui (?:contient|comporte|inclut|affiche) Q$/u,'MAKE G pour M')
    .replace(/\btout ce MATCH (?:FIELDS|dans T|parmi T)\b/u,'M')
    .replace(/^T MATCH(?: FIELDS)? /u,'M ')
    .replace(/ T MATCH(?: FIELDS)?$/u,' M')
    .replace(/ M FIELDS$/u,' M')
    .replace(/^avec M (.+)$/u,(_,action:string)=>'avec M '+directive(action))
    .replace(/^(?:GROUP|PUT) G tous M$/u,'GROUP G M')
    .replace(/^GROUP M quelque part$/u,'GROUP M')
    .replace(/^MAKE G de M$/u,'MAKE G avec M')
    .replace(/^(?:isole|MAKE passer|voir rassemblés) G M$/u,'PUT G M')
    .replace(/^M (?:se retrouvent tous|GROUP|mets-les ensemble) G$/u,'GROUP M G')
    .replace(/^G pour M crée-le avec eux$/u,'MAKE G pour M')
    .replace(/^(?:cherche|recherche|trouve) Q (?:parmi|dans) T et MAKE G des (?:résultats|correspondances)$/u,'MAKE G pour M')
    .replace(/^(?:parmi|dans) T (?=(?:GROUP|PUT|MAKE) )/u,'')
    .replace(/^((?:GROUP|PUT) )ensemble /u,'$1')
    .replace(/^M (?:tu |vous |j'aimerais |je voudrais )?(?:me )?les GROUP( G)?$/u,'GROUP M$1')
    .replace(/^M (?:j'aimerais |je voudrais |je veux )les avoir G$/u,'PUT M G')
    .replace(/^M (?:doivent se retrouver|doivent être réunis|regroupés|groupés) (?:G|ensemble)$/u,'GROUP M')
    .replace(/^voir (?:regroupés|groupés|réunis) M$/u,'GROUP M')
    .replace(/^MAKE (?:une recherche sur|une recherche de) Q /u,'cherche Q ')
    .replace(/^c'est Q que je cherche dans T /u,'cherche Q dans T et ')
    .replace(/ puis GROUP /u,' et GROUP ')
    .replace(/ GROUP (les (?:résultats|correspondances)) G$/u,' GROUP $1')
    .replace(/^MAKE G à partir des (?:résultats|correspondances) pour Q$/u,'MAKE G pour M')
    .replace(/^MAKE une pile sous MAKE de G /u,'MAKE G ');
  if(!t.includes('Q')&&!t.includes('M'))return false;
  return /^(?:GROUP M(?: (?:ensemble|G|ensemble G))?|(?:GROUP|PUT) G M|PUT M (?:ensemble )?G|MAKE (?:une pile sous forme de )?G (?:avec|pour|à partir de|à partir des) M|(?:avec )?M (?:fais-en|MAKE) G|(?:repère|trouve|cherche|prends|sélectionne) M et (?:MAKE G|(?:GROUP|PUT)-les G|réunis-les G|regroupe-les)|M (?:tu )?(?:me )?les (?:PUT|GROUP) (?:ensemble )?G|(?:parmi T |dans T )?(?:cherche|recherche|trouve) Q(?: (?:dans|parmi) T)? et (?:GROUP (?:les (?:résultats|correspondances)|tout)|(?:PUT|GROUP) les (?:résultats|correspondances) G)|(?:que )?M (?:soient|doivent être|se retrouvent) (?:regroupés|groupés|réunis)(?: entre eux| G)?|M doit aller G|voir M (?:GROUP|groupés|regroupés) G|occupe-toi des M en les mettant G|si FIELDS (?:contient|inclut) Q mets-le (?:avec les autres résultats )?G|j'en ai plusieurs MATCH dans la barre (?:d'onglets|des T) regroupe-les tous)$/u.test(t) ||
    (explicit&&/^G pour M$/u.test(t));
}

// Keep the two possible exceptions disjoint throughout. No generic "others"
// is ever inferred to exclude a domain unless a retention clause binds it.
// An exception can precede its predicate. Only a full-set object accepts
// an exception, and a named site can never be inferred from background
// status. Keep a complementary clause separate from the action it scopes.
function fullScope(roles:string):Intent|undefined {
  if(/^la C /u.test(roles)&&!/(?:tu peux|vous pouvez) (?:t'en|vous en) charger$/u.test(roles))return;
  const words=roles.replaceAll('BACKGROUND','O')
    .replace(/^(?:fais|faites|faire) C /u,'C ')
    .replace(/^(?:ne |je ne )?(?:je n'ai plus besoin d'aucun T EX Y|je n'utilise que Y) (?:tu peux|vous pouvez) les C en KEEP Y$/u,'C NY')
    .replace(/^KEEP (?:ce que je lis|ce que je consulte) ouvert et C (?:bien )?O$/u,'KEEP A C O')
    .replace(/^T que (?:tu vas|vous allez) (?:me )?C c'est (?:tous )?ceux qui ne sont pas sur Y$/u,'C NY')
    .replace(/^CUT SOUND T qui sont derrière A (?:tous )?ceux qui sont en arrière-plan$/u,'CUT SOUND O')
    .replace(/^dans A SOUND (?:reste comme il est|ne change pas) (?:par contre )?coupe-le partout ailleurs dans T$/u,'CUT SOUND O')
    .replace(/^EX A là /u,'EX A ')
    .replace(/^(?:je ne me sers plus que de|il me suffit d'avoir|ne KEEP que) A (?:d'ouvert )?/u,'KEEP A ')
    .replace(/^ne KEEP d'ouverts que Y /u,'KEEP Y ')
    .replace(/^(?:je tiens à KEEP ce que j'écoute en ce moment|je ne veux que SOUND d'ici) CUT (?:celui de|SOUND) O$/u,'CUT SOUND O')
    .replace(/^KEEP ([AY]) (?:mais )?R (?:je voudrais que )?tu les C$/u,'KEEP $1 C R')
    .replace(/^KEEP ([AY]) mais R ferme-les$/u,'KEEP $1 C R')
    .replace(/^seuls Y m'intéressent(?: pour la suite)? C R$/u,'KEEP Y C R')
    .replace(/^(?:sur |dans )?(?:toute )?(?:ma|la) barre d'onglets C ce qui n'est pas (?:ouvert )?sur Y$/u,'C NY')
    .replace(/^tout ce qui ne vient pas de Y dans T est à C tu t'en occupes$/u,'C NY')
    .replace(/^parmi T il y en a de Y C tous ceux qui ne sont pas de ce site$/u,'C NY')
    .replace(/^faites? le ménage dans T fermez-les tous EX Y$/u,'C NY')
    .replace(/^(?:dis-moi |ouste |du balai |vas me |t'aurais moyen de |je vous demande de |procéder à la |fais le nécessaire pour |c'est bon |je tiens à |je voudrais que |je veux que )/u,'')
    .replace(/ (?:fais-le|je vous prie|tu t'en occupes|tu peux t'en charger|d'accord|c'est ce que je voudrais que tu fasses|que je puisse écouter ici)$/u,'')
    .replace(/(?:T|O) du navigateur\b/gu,object=>object[0])
    .replace(/\b(?:tout ce qui est ouvert dans|chacun de|la totalité de) T\b/u,'T')
    .replace(/\bA (?:là|en ce moment|en train de travailler)(?= |$)/u,'A')
    .replace(/\b(?:KEEP|C) (?:uniquement|bien|de côté) (?:tous )?(?=[AYORT]\b)/u,action=>action.split(' ')[0]+' ')
    .replace(/\bR de T\b/u,'O')
    .replace(/\b(?:par contre|et que vous|et que tu|et tu|mais|et) (?=(?:C|SET|KEEP|CUT) )/u,'')
    .replace(/\b(?:T qui n'est pas A|T EX A)\b/u,'O')
    .replace(/\bT (?:qui ne pointent pas vers|sur n'importe quel autre site que|EX|non) Y\b/u,'NY')
    .replace(/^EX ([AY]) (.+)$/u,(_,target:string,tail:string)=>directive(tail)+' EX '+target)
    .replace(/^(?:pour |aux |sur )?(O|NY) (.+)$/u,(_,object:string,tail:string)=>object+' '+directive(tail))
    .replace(/^(?:tu |vous )?(?:me )?débarrasses de O en les C$/u,'C O');
  if(/^(?:la )?(?:C O|C T (?:EX|en KEEP) A|O (?:les )?C(?: tous)?|T (?:soient|sont) tous fermés EX A|(?:débarrasses|débarrasse-moi|faire disparaître) (?:de )?O en les C)$/u.test(words))return 'closeActive';
  if(/^(?:la )?(?:C NY|NY (?:les )?C(?: tous)?|C T (?:à une exception près|EX) Y|C T KEEP Y ouverts|débarrasse-moi NY en les C)$/u.test(words))return 'closeDomain';
  const pair=/^(?:en |je )?KEEP ([AY])(?: comme il est| pour la suite| ouverts?)? (.+)$/u.exec(words);
  if(pair&&/^(?:C (?:O|R)|R ferme-les)$/u.test(directive(pair[2])))return pair[1]==='A'?'closeActive':'closeDomain';
  if(/^A (?:on le KEEP|reste ouvert) C O$/u.test(words))return 'closeActive';
  if(/^Y (?:pas touche|doivent rester|restent ouverts|sont à garder) (?:par contre )?(?:tu )?C (?:O|R)$/u.test(words))return 'closeDomain';
  const sound=words.replace(/^(?:fais |faire )SET /u,'SET ')
    .replace(/ complètement SILENT$/u,' SILENT')
    .replace(/^KEEP SOUND ici(?: tel quel)? /u,'')
    .replace(/^SET T SILENT EX A$/u,'SET O SILENT');
  if(/^(?:CUT SOUND O|O CUT SOUND|O passe-les tous SILENT|SET (?:SILENT O|O SILENT)|rends O SILENT|SOUND soit désactivé pour O|fais taire O en leur coupant SOUND|SOUND O me gêne désactive-le)$/u.test(sound))return 'mute';
}
const tabRules:Production[] = [
  role("mon onglet (?:actuel|courant|sélectionné)|celui (?:que j'ai en face de moi|qui est devant moi|de maintenant)|l'onglet où on se trouve",'A'),
  role("les onglets de fond|(?:tous )?(?:les |des )?onglets en fond",'BACKGROUND'),
  role("ceux du domaine youtube(?:\\.com)?|tout ce qui est sur youtube(?:\\.com)?",'Y'),
  role("éteins|éteignez|éteindre",'CUT'),
  role("laissiez|gardiez|conserviez",'KEEP'),
  role("fermiez|refermiez",'C'),
  role("mettiez|passiez",'SET'),
  role("celui (?:d'ici|qui est à l'écran|que j'ai ouvert devant moi)|mon (?:seul )?onglet actif",'A'),
  role("(?:les|mes|des|tous les) onglets (?:non sélectionnés|en fond|que je n'ai pas au premier plan)",'BACKGROUND'),
  role("tout onglet|l'ensemble des onglets",'T'),
  role("à l'exclusion de|en faisant une exception pour|hors(?: de)?",'EX'),
  role("ôte(?:r|z)?",'CUT'),
  role("rédui(?:s|re|sez) au silence",'CUT SOUND'),
  role("mettes|mettiez",'SET'),
  role("en silence",'SILENT'),
  role("(?:l'onglet|celui) (?:où je (?:suis|me trouve)|sur lequel je (?:travaille|suis|me trouve)|que (?:je (?:regarde|consulte|lis|vois)|j'utilise|j'ai (?:sélectionné|devant moi|sous les yeux|à l'écran))|(?:qui est )?(?:actif|en cours|courant|actuel|du moment|affiché|sélectionné|au premier plan|de devant))|cet onglet(?:-ci)?|celui-ci|l'actuel|l'actif|le mien ici|la page (?:active|actuelle|que je (?:consulte|regarde|lis))",'A'),
  role("(?:(?:tous )?(?:(?:les|mes) )?(?:onglets|pages) (?:de |sur |du site )?|ceux (?:de |sur |du site |qui (?:pointent vers|sont sur|affichent) |où je suis sur )|tout ce que j'ai sur |ce qui vient de )?youtube(?:\\.com)?",'Y'),
  role("(?:les|mes|tous les|tous mes|l'intégralité des|la totalité des) onglets(?: ouverts)? (?:qui ne (?:sont pas (?:sur|de)|viennent pas de)|qui affichent un autre site que|(?:ouverts )?ailleurs que sur|des sites autres que|non) Y",'NY'),
  role("(?:(?:tous )?(?:les |mes |des ))?onglets restants|(?:tous |chacun )?(?:les |mes |des |aux )?autres onglets(?: ouverts)?|(?:tout )?(?:le |du )reste des onglets",'O'),
  role("(?:(?:tous )?(?:les |mes |des ))?onglets (?:inactifs|(?:ouverts )?(?:en arrière-plan|à l'arrière-plan|d'arrière-plan|à l'arrière|au second plan|derrière A)|qui (?:sont en arrière-plan|ne sont pas (?:actifs|au premier plan)))",'BACKGROUND'),
  role("chaque onglet|(?:l'ensemble de mes|la totalité des|l'intégralité des|(?:tous )?(?:les|mes|des)) onglets(?: (?:actuellement )?ouverts)?|tout ce que j'ai en onglets|toutes les pages dans les onglets",'T'),
  role("(?:hors de|sauf|à part|excepté|hormis|à l'exception des?|en excluant|en dehors de|autres? que|sans toucher à)",'EX'),
  role("ceux des autres sites|chaque onglet qui n'en fait pas partie",'DIFFERENT'),
  role("(?:tous )?les autres|(?:tout )?le reste|(?:chacun |tous )?des autres",'R'),
  role("(?:(?:re)?ferm(?:e|es|ez|er|ons|ant)|fermeture de)(?:-moi)?(?: (?:donc|absolument|maintenant|juste))?",'C'),
  role("(?:gard(?:e|es|ez|er|ant)|laiss(?:e|es|ez|er|ant)|conserv(?:e|es|ez|er|ant)|épargn(?:e|es|ez|er|ant)|ne touche pas à)(?:-moi)?(?: seulement| uniquement| juste)?(?: ouverts?| tranquilles?)?",'KEEP'),
  role("(?:coupe|coupes|coupez|couper|désactive|désactives|désactiver|désactivez|enlève|enlèves|enlevez|enlever)(?:-moi)?",'CUT'),
  role("(?:tout le son|tout son|le son|l'audio|les sons)(?: (?:venant|provenant)| qui (?:vient|provient|viennent|proviennent))?(?: (?:de|dans|sur|à))?|ce qui s'entend dans",'SOUND'),
  role("(?:mets|mettez|mettre|passe|passez|passer|bascule|basculez|basculer)(?:-moi)?",'SET'),
  role("(?:en sourdine|en mode (?:muet|silencieux)|sur muet|sur silencieux|en silencieux|en muet|muets?|silencieux)",'SILENT'),
];
const mute = /^(?:CUT SOUND O|(?:fais|faire|faites) taire O|(?:SET|rends|rendez|rendre) (?:O SILENT|SILENT O)|(?:que )?O (?:doivent être|soient|sont à mettre) SILENT|SOUND O (?:les )?CUT|O CUT leur son|O tu CUT leur son|O CUT leur SOUND)$/u;
// Match the role of the protected set independently of the predicate.
// Crucially, "other tabs" by itself can refer back to a domain, whereas
// background tabs are a separate constraint and must not be reinterpreted.
function coordinatedTabs(roles:string):Intent|undefined {
  const t=roles.replace(/^dans (?:cette|la) fenêtre(?: actuelle)? /u,'')
    .replace(/^(?:faire en sorte que|fais en sorte que|que) (?:tout soit fermé dans T|T soient (?:tous )?fermés) EX /u,'C T EX ')
    .replace(/^(?:on n'a plus besoin R|à présent) (?:tu peux |je veux que tu )?C /u,'C ')
    .replace(/T à l'exception du site Y$/u,'T EX Y')
    .replace(/T sur R sites$/u,'DIFFERENT')
    .replace(/procède à la fermeture /u,'C ')
    .replace(/^(?:il me suffit de|je vais juste|je veux juste) KEEP /u,'KEEP ')
    .replace(/(?:cet onglet-là|cette page active|celui qu'on voit là|la page où je suis)/gu,'A')
    .replace(/(?:tout ce qu'il y a dans la barre d'onglets|ce que j'ai ouvert comme onglets|tout ce qui est ouvert comme onglet)/u,'T')
    .replace(/T qui (?:restent|sont au second plan)/u,x=>x.endsWith('plan')?'BACKGROUND':'T')
    .replace(/T (?:ouverts )?sur (?:d'autres sites que|R sites que) Y|T qui ne sont pas des Y|T qui affiche autre chose que le site Y|T EX (?:du site )?Y/u,'NY')
    .replace(/(?:ceux ouverts sur|ceux qui donnent sur|du site) Y/u,'Y')
    .replace(/T R sites/u,'DIFFERENT')
    .replace(/ (?:de |dans )A$/u,' A')
    .replace(/(?:la totalité |l'ensemble )?O(?: ouverts| du navigateur)?$/u,'O')
    .replace(/^(?:prière de |fais un peu de place et )C /u,'C ')
    .replace(/ bien sûr /u,' ').replace(/(?:pour moi|ici)$/u,'').trim();
  if(/^(?:C T EX Y|C tout EX Y|évite de C Y mais C (?:bien )?O|C NY|NY (?:ne me servent plus )?ferme-les(?: tous)?|NY (?:soient|doivent être) fermés|C ce qui n'est pas sur Y dans T|C tout ce qui est ouvert en dehors des Y|C T mais ne C aucun de Y|C T en KEEP tous Y|EX Y C T qu'on a ouverts|Y mis EX C O)$/u.test(t))return 'closeDomain';
  if(/^(?:C (?:tout|T) EX A|C BACKGROUND|C O en KEEP A|BACKGROUND (?:soient|doivent être) fermés|(?:O|BACKGROUND) (?:ne me servent plus )?ferme-les(?: tous)?|O me gênent C tout EX A|débarrasser O en les C|A laisse-le ouvert et C O|j'en ai fini avec O (?:tu )?(?:me )?les C)$/u.test(t))return 'closeActive';
  const kept=t.replace(/^(?:je vais m'en tenir à|on va repartir de|ne KEEP que) A /u,'KEEP A ')
    .replace(/^A je le KEEP /u,'KEEP A ')
    .replace(/^(?:il me faut encore|je n'utilise plus que) Y /u,'KEEP Y ')
    .replace(/^il n'y a que sur Y que je vais rester /u,'KEEP Y ')
    .replace(/^c'est Y que je veux KEEP /u,'KEEP Y ')
    .replace(/^les seuls onglets à KEEP sont Y /u,'KEEP Y ')
    .replace(/^Y je veux les KEEP R tu peux les C$/u,'KEEP Y C O');
  const pair=/^KEEP (A|Y) (?:(?:maintenant|tel quel|dans cette fenêtre|seulement|fais le ménage|merci|en|et|de|procède à la) )*C (O|R|DIFFERENT)$/u.exec(kept);
  if(pair&&pair[1]==='Y')return 'closeDomain';
  if(pair&&pair[1]==='A'&&pair[2]!=='DIFFERENT')return 'closeActive';
  if(/^(?:Y|NY|DIFFERENT)(?: |$)| (?:Y|NY|DIFFERENT)(?: |$)/u.test(t))return;
  const audio=t.replaceAll('BACKGROUND','O')
    .replace(/^(?:KEEP A audible|KEEP SOUND A|n'entendre que A|A reste audible)(?: et)? /u,'')
    .replace(/^(?:cette page|cet onglet) (?:doit rester|reste) audible /u,'')
    .replace(/ pour voir$/u,'')
    .replace(/^fais SET /u,'SET ').replace(/^passes /u,'SET ')
    .replace(/^(?:CUT SOUND) partout dans /u,'CUT SOUND ')
    .replace(/^au niveau du son CUT tout dans /u,'CUT SOUND ')
    .replace(/^O font du bruit tu me les SET /u,'SET O ')
    .replace(/^sur O ouverts? CUT SOUND$/u,'CUT SOUND O')
    .replace(/ histoire que j'entende bien A$/u,'');
  if(mute.test(audio)||/^(?:CUT SOUND T (?:EX|en KEEP) A|O CUT leur audio|(?:que )?SOUND O soit coupé(?: tu t'en occupes)?|du son sur A et rien sur R mets-les SILENT|du son il m'en faut uniquement sur A rends R SILENT)$/u.test(audio))return 'mute';
  if(/^KEEP (?:A audible|SOUND A) et (?:CUT SOUND R|rends SILENT O)$/u.test(t))return 'mute';
}

function tabs(s:string):Intent|undefined {
  // "des onglets" after a close verb can mean some tabs rather than all.
  if(/(?:^| )(?:re)?ferm(?:e|es|ez|er|ons|ant)(?:-moi)? (?:donc |juste )?des /u.test(s))return;
  if(/(?:^| )youtube(?:\.com)?(?: |$)/u.test(s) &&
     /(?:^| )(?:arrière-plan|inactifs|en arrière|à l'arrière|premier plan|actifs?|sélectionné|cet onglet|celui-ci)(?: |$)/u.test(s))return;
  if(/^(?:fermant|gardant|laissant|conservant|épargnant) /u.test(s))return;
  if(/^(?:ferme|fermez|fermer|fermons|referme|refermez)(?:-moi)? (?:juste |donc )?(?:tout )?(?:le reste des onglets|(?:les|mes) onglets restants)$/u.test(s))return;
  // Keep exclusions typed until a complete clause binds the retained target.
  // A reversed order is valid for the current tab, but closing "other tabs"
  // before naming a site can instead imply two distinct exceptions.
  const scoped=s.replace(/(onglets(?: ouverts)?) (?:de|dans) (?:cette|la) fenêtre(?= |$)/gu,'$1')
    .replace(/^(?:dans (?:les|mes) onglets|côté onglets) /u,'')
    .replace(/^ce que je veux c'est que tu /u,'')
    .replace(/^(?:on va )?(garder|conserver|laisser) (.+) et fermer /u,'$1 $2 et fermer ');
  const roles=reduce(scoped,tabRules);
  // "Les autres" can refer back to a named site. Background status is an
  // independent constraint and must never be reinterpreted as that reference.
  if(roles.includes('BACKGROUND') && /\b(?:Y|NY)\b/u.test(roles))return;
  const alternate=fullScope(roles);
  if(alternate)return alternate;
  const coordinated=coordinatedTabs(roles);
  if(coordinated)return coordinated;
  const t=roles.replaceAll('BACKGROUND','O')
    // Normalize focus and exception order only when the surrounding clauses
    // supply an explicit retained object and a complementary closure.
    .replace(/^KEEP (?:uniquement|seulement|juste) ([AY]) /u,'KEEP $1 ')
    .replace(/^KEEP A *\? C O(?: du navigateur)?$/u,'KEEP A C O')
    .replace(/^KEEP ([AY]) et que tu C (O|R)$/u,'KEEP $1 C $2')
    .replace(/^KEEP ([AY]) R (?:sont à C|doivent être fermés)$/u,'KEEP $1 C R')
    .replace(/^KEEP Y(?: tranquille| ouvert)? (?:et )?C T qui sont (?:ailleurs|sur les autres sites)$/u,'KEEP Y C R')
    .replace(/^(?:que )?(?:T qui (?:affichent|montrent) )?Y restent (?:comme ils sont|tels quels|ouverts) /u,'KEEP Y ')
    .replace(/^(?:qu'il ne reste(?: plus)? que|repartir avec) A C (?:O|R)$/u,'KEEP A C R')
    .replace(/^tout ce qui n'est pas (?:sur )?Y (?:parmi|dans) T (.+)$/u,(_,verb:string)=>'NY '+directive(verb))
    .replace(/^NY (?:le|les) C$/u,'C NY')
    .replace(/^(?:ça fait|j'ai|il y a) (?:beaucoup|trop|plein) d'onglets (.+) EX ([AY])$/u,(source:string,action:string,target:string)=>directive(action)==='tous les C'?'C T EX '+target:source)
    .replace(/^fais (?:le vide|de la place|le ménage|du tri) en C /u,'C ')
    .replace(/^C O je reste sur (?:celui-là|A)$/u,'C O')
    .replace(/^(?:pour T |parmi T |de T |de toute la barre d'onglets |je compte |fais en sorte de |repartir avec (?=A C R))/u,'')
    .replace(/^(?:A me suffit fais |ailleurs |un peu de ménage |je SET à autre chose )C /u,'C ')
    .replace(/^C O (?:de façon à n'avoir plus que A|en KEEP intact A|du navigateur)$/u,'C O')
    .replace(/^C T en KEEP (?:intact )?A$/u,'C T EX A')
    .replace(/^(?:C tous ceux qui ne sont pas sélectionnés|T qui ne sont pas A ferme-les|O (?:tu veux bien |tu peux )?tous les C)$/u,'C O')
    .replace(/^T (?:soient|sont) fermés EX ([AY])$/u,'C T EX $1')
    .replace(/^tout C dans T EX ([AY])$/u,'C T EX $1')
    .replace(/^C T (?:R sites et KEEP Y|de tous les sites EX Y|qui n'est pas un onglet Y|extérieur à Y)$/u,'C NY')
    .replace(/^C ceux qui ne viennent pas de Y$/u,'C NY')
    .replace(/^KEEP T qui (?:sont sur|affichent) Y /u,'KEEP Y ')
    .replace(/^KEEP ([AY]) (?:uniquement |tranquille |comme il est |par contre |alors )/u,'KEEP $1 ')
    .replace(/^KEEP ([AY]) (?:et )?(?:procède à la C|C l'ensemble) (?:R|O)$/u,'KEEP $1 C R')
    .replace(/^KEEP ([AY]) (?:R|O) sont à C$/u,'KEEP $1 C R')
    .replace(/^([AY]) (?:reste|restent ouverts|sont les seuls à KEEP) (?:tu peux )?(?:O sont à C|C R)$/u,'KEEP $1 C R')
    .replace(/^je ne veux voir que Y C R$/u,'KEEP Y C R')
    .replace(/^j'écoute Y C NY$/u,'C NY')
    .replace(/^il ne me faut plus que Y C T EX Y$/u,'C NY')
    .replace(/^ne C aucun onglet de Y mais C R$/u,'KEEP Y C R')
    .replace(/^EX ([AY]) (?!ferme-les tous$)(.+)$/u,(_,target:string,tail:string)=>directive(tail)+' EX '+target)
    .replace(/^T (?:doivent être|sont à|sont à faire|peuvent être|doivent tous être) fermés EX ([AY])$/u,'C T EX $1')
    .replace(/^T EX ([AY]) (?:ça peut se C|sont à C|doivent être fermés|peuvent être fermés)$/u,'C T EX $1')
    .replace(/^KEEP ([AY]) (?:ouverte?s?|tranquilles?|tels? quels?) /u,'KEEP $1 ')
    .replace(/^tout (?:peut|doit) être fermé dans (?:la|cette) fenêtre EX ([AY])$/u,'C T EX $1')
    .replace(/^tout EX ([AY]) (.+) ça dans la barre T$/u,(_,target:string,action:string)=>directive(action)+' T EX '+target)
    .replace(/^onglets à C (?:: )?tous EX ([AY])$/u,'C T EX $1')
    .replace(/^C T de chaque côté de A(?: pour ne KEEP que A)?$/u,'C O')
    .replace(/^C T en KEEP ([AY])(?: ouverts?)?$/u,'C T EX $1')
    .replace(/^C (?:O|R) (?:et |en )?KEEP A(?: ouverts?)?$/u,'KEEP A C R')
    .replace(/^C R (?:je n'ai (?:plus )?besoin que de|je garde|je reste sur) A$/u,'KEEP A C R')
    .replace(/^C T EX Y je KEEP (?:la musique|la vidéo|le direct|le concert)$/u,'C T EX Y')
    .replace(/^C tout ce qui n'est pas Y dans T$/u,'C NY')
    .replace(/^je (?:vais (?:regarder|continuer sur|rester sur|écouter)|regarde|reste sur|consulte) Y (.+) T EX ceux de ce site$/u,(_,action:string)=>directive(action)+' T EX Y')
    .replace(/^Y je les KEEP /u,'KEEP Y ')
    .replace(/^KEEP ([AY]) pour R C tout$/u,'KEEP $1 C R')
    .replace(/^KEEP toutes Y(?: ouvertes)? /u,'KEEP Y ')
    .replace(/^(?:que )?seuls Y restent ouverts /u,'KEEP Y ')
    .replace(/^j'ai (?:uniquement|seulement) besoin (?:de |des )Y (?:donc )?/u,'KEEP Y ')
    .replace(/^en KEEP ([AY])(?: ouverts?)? /u,'KEEP $1 ')
    .replace(/^KEEP Y (?:et que tu |et |en )?C T (?:(?:de )?R sites|qui n'en fait pas partie)$/u,'KEEP Y C R')
    .replace(/^n'avoir que A d'ouvert /u,'KEEP A ')
    .replace(/^je (?:continue|reste) sur A /u,'KEEP A ')
    .replace(/^plus besoin O (?:tu peux )?tous les C$/u,'C O')
    .replace(/^(?:j'ai|il y a) (?:beaucoup )?trop d'onglets(?: ouverts)? (?:ferme|fermez|referme)-les tous EX /u,'C T EX ')
    .replace(/^(?:j'ai fini avec|plus besoin de|je n'utilise plus) O (?:ferme|fermez|referme)-les(?: tous)?(?: en KEEP A(?: ouvert)?)?$/u,'C O')
    .replace(/^dégage O en les C je KEEP A$/u,'C O')
    .replace(/^on KEEP ([AY]) (?=(?:(?:et |mais )?C |pour R sites C ))/u,'KEEP $1 ')
    .replace(/^on va se contenter de Y (?=(?:maintenant )?C )/u,'se contenter de Y ')
    .replace(/^(?:fais (?:de la place|le ménage)|(?:tu )?fais le tri) en C /u,'C ')
    .replace(/(?: dans| de) (?:cette fenêtre|la fenêtre active|la fenêtre actuelle)$/u,'')
    .replace(/^O (?:tu peux |j'aimerais que tu |tu )?(?:tous )?les C(?: tous)?$/u,'C O')
    .replace(/^NY (?:tu peux |tu )?(?:tous )?les C$/u,'C NY')
    .replace(/^CUT SOUND R$/u,'CUT SOUND O')
    .replace(/^C O ils ne me servent plus$/u,'C O')
    .replace(/^C T tous (?:à vrai dire |en fait )?EX /u,'C T EX ')
    .replace(/^C O EX A$/u,'C O')
    .replace(/ pour (?:que je puisse |pouvoir |mieux )?(?:me concentrer|écouter|entendre|travailler)$/u,'')
    .replace(/^qu'il ne reste(?: plus)? que ([AY]) dans T /u,'KEEP $1 ')
    .replace(/^(?:à la fin )?il ne doit rester que ([AY]) /u,'KEEP $1 ')
    .replace(/^n'en KEEP qu'un d'ouvert A /u,'KEEP A ')
    .replace(/^je n'ai besoin que de A /u,'KEEP A ')
    .replace(/^ne KEEP que ([AY]) /u,'KEEP $1 ')
    .replace(/^tant que tu KEEP ([AY]) /u,'KEEP $1 ')
    .replace(/^j'ai besoin de toutes Y ouvertes /u,'KEEP Y ')
    .replace(/^il n'y a que Y que je consulte encore /u,'KEEP Y ')
    .replace(/^A est le seul onglet à KEEP /u,'KEEP A ')
    .replace(/^Y est la seule exception /u,'KEEP Y ')
    .replace(/^([AY]) (?:reste(?:nt)?|doivent? rester|doit rester) (?:ouverts?|là) /u,'KEEP $1 ');
  if(/^(?:C O|C (?:T|tout) EX A|C T (?:en gardant|mais garde) A ouvert|EX A ferme-les tous|T EX A peuvent être fermés)$/u.test(t))return 'closeActive';
  if(/^(?:C NY|C (?:T|tout) EX Y|C T (?:en gardant|mais garde) Y ouverts)$/u.test(t))return 'closeDomain';
  if(/^(?:KEEP Y pour R sites C tout|se contenter de Y (?:maintenant )?C T du reste du web|les seuls onglets (?:épargnés par la fermeture|à garder ouverts) doivent être Y|au moment de C T SET uniquement Y de côté et laisse-les ouverts|s'il ne s'agit pas d'un onglet de Y ferme-le et ça vaut pour tous)$/u.test(t))return 'closeDomain';
  const kept=/^(?:KEEP |rester sur )([AY])(?: ouverts?)? (?:et |mais |en |quand )?(.+)$/u.exec(t);
  if(kept){
    const rest=directive(kept[2]).replace(/^(?:pourrais-tu|pourriez-vous|peux-tu|pouvez-vous) /u,'');
    if(kept[1]==='Y'&&rest==='C DIFFERENT')return 'closeDomain';
    if(/^(?:C (?:O|R)|(?:fais disparaître R|débarrasse-moi (?:de )?R) en les C|pour R tu peux (?:tous )?les C)$/u.test(rest))return kept[1]==='A'?'closeActive':'closeDomain';
  }
  const audio=t
    .replace(/^(?:je )?KEEP SOUND A (?:et )?CUT celui (?:de )?(?:O|R)$/u,'CUT SOUND O')
    .replace(/^(?:ne change rien|ne touche pas) au son (?:d'ici|de A) (?:et )?CUT celui (?:de )?O$/u,'CUT SOUND O')
    .replace(/^SET R de T SILENT je KEEP SOUND A$/u,'SET O SILENT')
    .replace(/^(?:(?:je (?:préfère|veux|souhaite) )?me )?concentrer sur A CUT SOUND O$/u,'CUT SOUND O')
    .replace(/^O (?:font du bruit )?mets-les (?:tous )?SILENT$/u,'SET O SILENT')
    .replace(/^aucun son sur O mets-les SILENT$/u,'SET O SILENT')
    .replace(/^O (?:tu )?(?:me )?les SET SILENT$/u,'SET O SILENT')
    .replace(/^pour O (?:tu peux )?leur CUT SOUND tous$/u,'CUT SOUND O')
    .replace(/^CUT SOUND (?:partout dans |pour (?:l'ensemble )?)?T (?:EX|qui ne sont pas) A$/u,'CUT SOUND O')
    .replace(/^SET SILENT T qui n'est pas A$/u,'SET SILENT O')
    .replace(/^entendre uniquement A CUT SOUND R$/u,'CUT SOUND O')
    .replace(/^A KEEP son réglage SET R SILENT$/u,'SET O SILENT')
    .replace(/^fais taire T en KEEP de côté A$/u,'fais taire O')
    .replace(/^(?:sur|dans|pour) O (.+)$/u,(_,action:string)=>directive(action)+' O')
    .replace(/^SET SOUND (?:SILENT O|O SILENT)$/u,'SET O SILENT')
    .replace(/^CUT SOUND partout dans T EX ici$/u,'CUT SOUND O')
    .replace(/^SOUND O (.+)$/u,(_,action:string)=>'SOUND O '+directive(action))
    .replace(/^SOUND O (?:le |les )?CUT$/u,'CUT SOUND O')
    .replace(/^((?:que )?O soient) tous SILENT$/u,'$1 SILENT')
    .replace(/^(?:KEEP A|il n'y a que A qui doit rester audible|je ne veux entendre que A) (?:et )?((?:SET|rends|rendez|rendre) )(?:O|R) SILENT$/u,'$1O SILENT')
    .replace(/^KEEP SOUND A (?:et )?(?:de )?CUT (?:celui de )?R$/u,'CUT SOUND O')
    .replace(/^((?:rends|SET) SILENT O) KEEP A tel quel$/u,'$1')
    .replace(/\b(?:T|chaque onglet) EX A/u,'O')
    .replace(/T SILENT EX A$/u,'O SILENT')
    .replace(/^SET O SILENT EX A$/u,'SET O SILENT')
    .replace(/^A mis EX CUT SOUND T$/u,'CUT SOUND O');
  if(mute.test(audio))return 'mute';
  if(/^(?:seul A doit pouvoir faire du bruit rends R SILENT|A KEEP SOUND pour R tu peux le CUT|SOUND A doit rester (?:tel quel|inchangé) CUT celui R|j'ai besoin de son sur A uniquement CUT SOUND O|plus un bruit dans O tu me CUT leur son|on n'entend rien à cause O (?:peux-tu|pourrais-tu|pourriez-vous) tous les rendre SILENT|n'entendre que ce qui se SET dans A fais taire R)$/u.test(t))return 'mute';
}

// Context is optional but never arbitrary. Only statements about the speaker's
// own task can be stripped; instructions, denials and quotations must survive.
const context = [
  /^(?:on fait (?:du tri|le ménage|de la place)|j'en ai fini avec le reste|pour (?:les|mes) onglets(?= (?:je |j'aimerais|tu |vous ))|j'ai (?:des |plein d')onglets (?:partout|dans tous les sens)) /u,
  /^(?:que je (?:voie|regarde|comprenne) ce qui est (?:expliqué|écrit|indiqué)|pour (?:voir|lire) ce qui est (?:expliqué|écrit|indiqué)) /u,
  /^(?:j'ai (?:perdu le fil|besoin d'un coup de main|(?:deux trois |des )?trucs? à (?:vérifier|régler)(?: moi-même)?)|je vais (?:m'en occuper|(?:lire|consulter) les (?:consignes|instructions)|vérifier un (?:réglage|paramètre))(?: directement| moi-même)?) /u,
  /^(?:je reviendrai (?:finir|terminer) (?:ma lecture|ça)|avant que j'oublie|ça vaut le coup de revenir ici|celle-ci me plaît|pour m'organiser|on va s'y retrouver) /u,
  /^(?:je vais (?:suivre|écouter) (?:ce|mon) (?:cours|appel)|il y a (?:du bruit|de la musique) ailleurs|ça parle de tous les côtés|je n'entends rien ici) /u,
  /^(?:je (?:suis (?:un peu )?(?:perdu|perdue|en réunion|en appel)|bloque à cette étape|ne m'en sors plus|cherche à régler un détail|vais faire une modification moi-même)|il faut que je vérifie (?:un truc|quelque chose)) /u,
  /^(?:(?:je préfère|j'ai besoin de|je veux|je voudrais|je vais) (?:lire|consulter|parcourir) (?:la doc|le guide|la notice|le manuel)|je (?:veux|voudrais|souhaite) (?:garder|avoir|conserver) cette (?:page|adresse|recette) sous la main|je reviendrai sur cet article|je lirai la suite (?:ce soir|demain)|ce serait dommage de la perdre|j'ai fini pour aujourd'hui) /u,
  /^(?:j'ai (?:du mal à m'y retrouver|besoin de calme|beaucoup trop de pages ouvertes)|j'aimerais faire de la place|je vais rester ici|il y en a (?:beaucoup )?trop|celui-ci me suffit|fais (?:du|le) ménage(?! en )|il me faut seulement cette page|il ne me reste que cette page à lire|je n'ai plus rien à faire sur les autres sites) /u,
  /^(?:je (?:regarde|suis|vais suivre|vais regarder) (?:une conférence|une vidéo|un cours|un direct|une réunion|un webinaire)|j'entends plusieurs (?:trucs|sons) à la fois|ça fait du bruit à côté|on entend mal (?:la vidéo|le son)|ce n'est pas ici que ça joue) /u,
  /^(?:je (?:sèche|patauge|bloque|m'y perds|suis (?:perdu|perdue|bloqué|bloquée)|ne sais plus où c'est)|ça me dépasse|je suis coincé)(?: complètement| un peu)?(?: là| tout ça)? /u,
  /^(?:j'ai (?:fini(?: ici| avec les autres)?(?! avec les autres onglets| onglets)|trouvé|dû rater quelque chose|encore (?:des vidéos à voir|une question à éclaircir))|ça y est j'ai trouvé|ça ira pour aujourd'hui|je passe à la musique|je prépare mes vacances|on va faire du tri|je veux régler ça moi-même|voyons comment c'est configuré|il doit bien y avoir une explication) /u,
  /^(?:(?:pour une fois )?je vais (?:lire|me débrouiller avec) (?:la doc|la notice|la documentation)|on va lire ce qui est prévu) /u,
  /^(?:je (?:compte|pense|vais) (?:revenir|repasser)(?: ici| par là| plus tard)?|j'y reviendrai(?: à tête reposée| plus tard)?|je vais montrer ça aux autres(?: demain)?|ça me servira(?: cet été| plus tard)?|je n'ai pas le temps de finir|ça vaut la peine de garder le lien|il faut (?:absolument )?que je retrouve ça|voilà (?:exactement )?ce que je cherchais|cette (?:recette|page) est (?:parfaite|utile|intéressante)|celle-ci est (?:vraiment )?pas mal|l'onglet sélectionné affiche le bon article|évite-moi de refaire toute la recherche) /u,
  /^(?:je veux rester sur cet onglet|plus besoin de cette (?:ribambelle|quantité) d'onglets|on en a beaucoup trop d'ouverts|c'est celui-ci que je cherchais|dans (?:la|ma) barre (?:des |d')onglets) /u,
  /^(?:on entend (?:encore )?quelque chose derrière|j'essaie d'écouter ici|j'écoute (?:ce cours|cette vidéo|de la musique)|j'ai une réunion dans cet onglet|ça résonne de partout|évite-moi la cacophonie|je garde l'audio ici) /u,
];
// Treat a reason as a complete independent clause. Never search for a
// trailing imperative after an open-ended introduction or reported speech.
const speakerIntros=[
  /^(?:ça (?:commence à se compliquer|me donne une idée)|là je coince|j'ai dû rater une étape|j'ai oublié où c'était|je commence à m'y perdre|je m'y perds un peu|je ne sais plus comment on fait|je ne comprends pas le fonctionnement|besoin d'un coup de main)$/u,
  /^(?:j'irai chercher (?:la réponse|l'explication) moi-même|je vais essayer de trouver seul|je (?:vais|dois) (?:faire une modification|régler ça moi-même|modifier quelque chose|ajuster (?:deux ou trois|quelques) trucs))$/u,
  /^(?:j'ai (?:plein|trop) d'onglets(?: en vrac)?|je prépare (?:un dossier|mes papiers)|j'ai fini mes recherches|je continue à travailler sur cette page|je n'ai besoin de rien d'autre|c'est bon pour moi|à présent)$/u,
  /^(?:on s'entend à peine|il y a un écho|je ne comprends pas ce qu'on me dit|j'ai plusieurs sons en parallèle|j'écoute (?:la radio|de la musique) ici|je vais (?:regarder|lancer) (?:la|une) vidéo|pour pouvoir (?:écouter|suivre) (?:ma réunion|la réunion))$/u,
  /^(?:ici|je vais arrêter là|il me faudra la suite (?:demain|plus tard)|je la partagerai plus tard|j'aurai besoin de relire ça|je risque d'oublier l'adresse|c'est ici que je reprendrai)$/u
];
const speakerEnds=/^(?:je (?:vais prendre la main|ferai la suite|regarderai la suite|reste sur cette page)|ça commence à faire beaucoup|que je regarde ça(?: de plus près)?|histoire que je lise un peu|pour voir)$/u;
// Treat a detached comment as context only when all its words belong to
// personal experience or a purpose. Never drop any unknown clause, including
// one introduced by a first-person pronoun.
const experience = new Set((
  "je j'ai j'avais suis risque dois vais voulais compte savais crois pense on va ça c'est il me faut "+
  "un une la le les ma mes de du des cette ce que qui à pour en et trop tout bien tout ça ici là devant moi "+
  "commence besoin pas encore déjà enfin plus peu deux faire avoir perdu perdre louper rater trouvé "+
  "vérifier regarder lire retrouver consulter chercher avancer finir place temps étape aide précision précisions "+
  "coup main fil notice doc réponse question piste pistes sonores son chevauchent musique parle bruit boucan "+
  "entends téléphone derrière écoute écouter vidéo cours réunion y m'y retrouve mal cale comprends dépasse dépasser "+
  "leçon c'est évident tout ça ailleurs recherches finies fini du j'arrive comprendre autre chose "+
  "ressortir resservirait revenir utile tard soir pourrai retrouver la paumer lien cet endroit facilement mémoire lecture "+
  "réponse application navigateur lui-même explications lui-même suive qu'ils disent explication pourrai enfin trouvé"
).split(' '));
function speakerAside(s:string) {
  if(/^(?:j'ai (?:enfin |tout juste )?trouvé|finissons-en avec (?:tout )?le reste|comme ça je (?:pourrai|vais) (?:le |la )?(?:retrouver|revoir|relire)(?: ce soir| demain| plus tard)?)$/u.test(s))return true;
  if(/^(?:ça (?:fait (?:un |du )(?:sacré )?(?:boucan|bruit)|joue de la musique derrière)|j'ai (?:deux|plusieurs) pistes sonores qui se chevauchent|je suis au téléphone|on va écouter cette vidéo|il faut que je suive ce qu'ils disent)$/u.test(s))return true;
  if(/^(?:là c'est bon pour moi|on en a beaucoup d'ouverts|mes recherches sont finies(?: ailleurs)?|je repars de celui-là seul|finissons-en avec le reste|c'est bon|je m'y retrouve plus|un peu de tri ne ferait pas de mal|je veux mettre un peu d'ordre)$/u.test(s))return true;
  if(/^(?:j'ai dû (?:louper|rater) une étape|ça commence à me dépasser|il me faut quelques précisions|passons aux explications|encore un truc que je comprends pas|je vais regarder si j'ai coché la bonne case)$/u.test(s))return true;
  if(!/^(?:je |j'ai |j'avais |ça |là je |il me faut |on va |comme ça je |pas évident |que je )/u.test(s))return false;
  if(!/\b(?:risque|besoin|temps|finir|retrouver|vérifier|lire|louper|rater|entends|écouter|suive|cale|dépasse|boucan|téléphone|fini|trouvé|ress[eé]rvirait|précisions|musique|évident|réponse)\b/u.test(s))return false;
  return s.split(' ').every(w=>experience.has(w));
}
function speakerRequest(input:string) {
  const clauses=input.replace(/^(?:hop|allez|dis donc|bon|alors), /u,'').split(/[,.] +/u);
  if(clauses.length>1&&(speakerIntros.some(pattern=>pattern.test(clauses[0]))||speakerAside(clauses[0])))clauses.shift();
  if(clauses.length>1&&speakerEnds.test(clauses.at(-1)!))clauses.pop();
  return clauses.join(' ');
}

// Resolve possessive determiners within a single sentence only when the
// antecedent is the local browser and the second clause names its own panel.
function browserPossessive(text:string) {
  const pair=/^([^,.]+)[,.] (.+)$/u.exec(text);
  if(!pair)return text;
  const [,reason,request]=pair;
  if(!/^(?:je (?:dois|veux|vais) (?:vérifier|regarder) comment j'ai (?:réglé|configuré)|je (?:veux|souhaite) accéder aux explications intégrées (?:à|au)|je vais chercher (?:la réponse|une solution) dans) (?:le )?(?:navigateur(?: lui-même)?|sapifortis)$/u.test(reason))return text;
  return request.replace(/\bses (paramètres|préférences|réglages|options)\b/u,'les $1 du navigateur')
    .replace(/\bsa (?:rubrique|section|page) (?:d')?aide\b/u,"l'aide du navigateur");
}

// A personal aside may explain a request without specifying its target.
// Strip at most one on either side. Never discard a second operation, a
// schedule for the browser, a quoted term or a condition on the action.
const personalContext = [
  /^(?:je (?:fais|vais faire) (?:du|le|un peu de) tri|j'ai (?:fait le tour|fini|terminé|un doute|une réunion)|ça (?:suffit|fait beaucoup|m'intéresse)|pour (?:finir|le moment|l'instant)|j'ai trop de pages ouvertes|je vais (?:prendre|passer) un appel|je veux du calme|j'entends trop de bruit|je n'entends pas bien|je n'en ai plus besoin)$/u,
  /^(?:je (?:dois|veux|voudrais|vais) (?:vérifier|regarder|consulter|régler) (?:un truc|une chose|un point|un détail|quelque chose)|je vais revenir|je (?:repasserai|reviendrai) (?:ici|plus tard)|pour (?:y revenir|la retrouver|le retrouver)(?: plus tard| demain| ce soir)?)$/u,
  /^(?:pour (?:suivre|écouter) (?:le cours|la conf(?:érence)?|la discussion|la réunion|la conversation)|j'écoute (?:ma musique|la radio|mes playlists|un podcast)|(?:on va|je vais) (?:faire de la place|faire le ménage|faire du tri)|c'est (?:le bazar|un peu le désordre|le fouillis)(?: en haut| dans les onglets)?|pas besoin du reste|j'ai ce qu'il (?:me )?faut)$/u,
  /^(?:bon|eh bien|allez hop|ça y est|tiens|voilà|à présent|enfin|du coup|j'ai une idée|un peu de calme|quel (?:bruit|vacarme)|pour (?:le son|éviter (?:le décalage|l'écho)))$/u,
  /^(?:je (?:dois|vais|veux|voudrais|souhaite)|j'aimerais) (?:d'abord |juste |simplement )?(?:lire|consulter|chercher|retrouver|parcourir|vérifier|suivre|écouter|regarder) (?:ça|le guide|la (?:notice|doc|documentation|vidéo|suite)|le (?:film|cours|mode d'emploi)|les (?:explications|instructions)|mes (?:choix|options))(?: tranquillement| tranquille| ici| un peu| moi-même)?$/u,
  /^(?:j'ai (?:déjà )?(?:commencé|lancé|démarré|fini|terminé)|on a (?:fini|terminé)|je viens de (?:terminer|finir|lancer|démarrer)) (?:ma|mon|mes|les|la|le|un|une) (?:boulot|travail|recherches?|comparaisons?|lecture|concert|film|musique|réunion|conversation|vidéo|conférence|appel|cours)$/u,
  /^(?:(?:j'ai |j'aurais )?besoin d'un peu de (?:lecture|calme|silence|place)|j'ai (?:un peu de (?:lecture|travail) en vue|trop de (?:trucs|sites|onglets) ouverts|(?:pas mal de|quelques) (?:trucs|choses|points) à (?:voir|revoir|vérifier))|je (?:cherche|consulte) (?:le guide|la doc|le mode d'emploi|la notice)|passons (?:au mode d'emploi|aux explications|à la suite)|on passe (?:à la musique|au travail|à la suite))$/u,
  /^(?:je (?:m'arrête|reprendrai|continuerai|reviendrai)(?: ici| là| à la pause| demain| ce soir| plus tard)(?: dans ma lecture)?|j'(?:aimerais|espère) (?:qu'on puisse |pouvoir )?revenir (?:directement )?ici|je (?:ne )?suis pas près de retenir (?:ce lien|cette adresse|l'adresse)|je viens de (?:re)?trouver (?:un site|une page|un article)(?: génial| intéressant| utile| pratique)?|j'en parlerai à (?:mon|ma) (?:frère|sœur|collègue|ami|amie))$/u,
  /^(?:je (?:ne )?comprends (?:pas|plus)(?: grand-chose| ce qui se passe)?|j'arrive pas à (?:suivre|comprendre)|j'ai (?:raté|loupé) (?:une étape|un truc)(?: ou quoi)?|je comprendrais mieux avec (?:la notice|les explications)|j'entends (?:deux|plusieurs) (?:sons|émissions|musiques|voix|vidéos) (?:à la fois|en même temps)|c'est (?:le son|la voix|la musique|l'audio) d'ici qui m'intéresse)$/u,
  /^(?:pour que je puisse (?:vérifier|voir|revoir|consulter) (?:mes choix|les options|mes réglages|mes préférences)|je voudrais comparer avec (?:mon autre (?:ordi|ordinateur)|ma tablette)|je vais (?:finir par avoir besoin de (?:la notice|la doc|l'aide)|régler ça à ma façon))$/u,
];
const personalEnd=/^(?:merci(?: d'avance| beaucoup)?|s'il (?:vous|te) pla[iî]t|tu veux bien|vous voulez bien|vas-y|(?:je vais|je compte) (?:chercher dedans|faire le reste|m'en occuper|regarder dedans|lire la suite)|j'ai (?:un|deux|quelques) (?:mots?|points?|trucs?) à vérifier|je (?:reviendrai|repasserai) (?:ici|plus tard)|je présente quelque chose|ça (?:fera de la place|m'aidera)|histoire d'y voir clair|c'est ce que je cherchais(?: tout à l'heure)?)$/u;

function contextualCore(text:string) {
  const parts=text.split(/(?:[,?.!]) +/u);
  if(parts.length<2||parts.length>4)return text;
  let left=0,right=parts.length;
  while(left<2&&left+1<right&&personalContext.some(pattern=>pattern.test(parts[left].trim())))left++;
  if(personalEnd.test(parts.at(-1)!.trim()))right--;
  if(left>=right||(!left&&right===parts.length))return text;
  // Slice the original so punctuation inside the operation remains intact.
  let head=text;
  for(let i=0;i<left;i++)head=head.slice(parts[i].length+1).trimStart();
  return right===parts.length?head:head.slice(0,head.lastIndexOf(parts.at(-1)!)).trimEnd().slice(0,-1).trimEnd();
}

// Reuse the complete-object grammars after resolving a boundary request.
function directCore(text:string) {
  const lead=/^(?:je (?:te|vous) (?:charge|laisse le soin) de|je peux (?:te|vous) demander de|tu (?:te charges|serais sympa) de|vous (?:vous chargez|seriez sympa) de|est-ce possible de|il est temps de|(?:je veux|je voudrais|j'aimerais) qu'on|(?:tu peux|vous pouvez) (?:déjà|en profiter pour)) /u;
  return text.replace(lead,'')
    .replace(/^pour (?:le moment|l'instant) (?=(?:garde|laisse|ferme))/u,'')
    .replace(/^je peux (?:te|vous) demander d'(?=ouvrir |afficher )/u,'')
    .replace(/^(?:et maintenant |il faut (?=couper |fermer ))/u,'')
    .replace(/(?:,? si (?:tu veux bien|vous voulez bien)| (?:en une seule fois|de suite|maintenant|dans cette fenêtre|pour faire (?:un peu )?de (?:la )?place|que je voie plus clair))$/u,'')
    .replace(/^pour faire (?:un peu )?(?:de la place|de place), /u,'')
    .replace(/ (onglets(?: ouverts)?) de cette fenêtre(?= |$)/u,' $1');
}

export function frenchCommand(frame:string):Intent|undefined {
  if(frame.length>480||/[\x01-\x1f\x7f"“”«»]/u.test(frame)||frame.indexOf('\0')!==frame.lastIndexOf('\0'))return;
  let text=frame.normalize('NFC').toLocaleLowerCase('fr').replaceAll('’',"'")
    .replace(/[\u00a0\u202f]/gu,' ').trim().replace(/[.!?]$/u,'').trim().replace(/ +/gu,' ');
  if(!text||text.split(' ').length>42)return;
  // Do not erase a denial, reported instructions, or a second protected
  // tab when removing a personal aside. The action can keep only one set.
  if(/(?:^| )(?:j'(?:ai|avais) (?:pas|plus|aucun) besoin|je n'(?:ai|avais) (?:pas|plus|aucun) besoin|(?:lire|lis|relire|réciter) (?:ce qu'ils|ce que|la (?:question|réponse) (?:du|de|à)|le (?:texte|message|conseil) de))/u.test(text))return;
  if(/\byoutube\b/u.test(text)&&/(?:^| )(?:je (?:reste|reste ici|continue (?:à|de) travailler|travaille|repars|reste toujours) (?:sur|dans|de) (?:cette (?:page|fenêtre)|cet onglet|celui-(?:ci|là)|l'onglet (?:actif|actuel))|je garde (?:cette page|cet onglet))(?=[., ]|$)/u.test(text))return;
  // Keep the complete utterance available to the role grammars. Disagreeing
  // parsers must not authorize two possible actions or protected sets.
  const decision=new Set([compactRequest(text),frenchTabs(text),frenchPanels(text)].filter(Boolean));
  if(!decision.size){
    const core=directCore(contextualCore(text.replace(/^on va (.+), vas-y$/u,'$1')));
    if(core!==text)for(const intent of [compactRequest(core),frenchTabs(core),frenchPanels(core)]){
      if(intent)decision.add(intent);
    }
  }
  if(decision.size===1)return decision.values().next().value;
}

function compactRequest(text:string):Intent|undefined {
  const original=text.replace(/[,.] +/gu,' ');
  text=speakerRequest(browserPossessive(text));
  const tabSubject=/(?:^| )(?:onglets?|onglet-ci|d'onglets?|de l'onglet|l'onglet)(?: |$)/u.test(original);
  const groupRequest=/(?:^| )(?:ce serait possible|c'est possible|tu peux faire ça|s'il (?:te|vous) plaît|svp|stp)$/u.test(text);
  text=text.replace(start,'').replace(end,'').replace(end,'')
    .replace(/ (?:vite fait|pour que je m'y retrouve)$/u,'');
  for(const re of context){
    const t=text.replace(re,'');
    if(t!==text){text=t;break;}
  }
  text=text.replace(/^(?:j'aurais (?:bien )?besoin que (?:tu|vous) |est-ce que je peux avoir (?=les paramètres|l'aide)|occupe-toi de m'|tu serais gentil de |tu serais gentille de )/u, x=>x.startsWith('est-ce')?'avoir ':'');
  const core=directive(text);
  const wanted=/^(?:je (?:veux|voudrais|souhaite)|j'aimerais|il (?:me )?(?:faut|faudrait)) /u.test(text);
  if(text.includes('\0'))return tabSubject&&grouping(core.replace(/^il me (?:faut|faudrait) /u,''),wanted||groupRequest)?'group':undefined;
  const opened=panel(core)??(text!==original?panel(directive(original)):undefined);
  if(opened)return opened;
  if((groupRequest&&reduce(core,book)==='P B')||bookmark(core,wanted))return 'bookmark';
  if(/^c'est bien ici que je veux revenir (?:mets|ajoute)(?:-moi)? l'adresse (?:dans les|dans mes|aux) favoris$/u.test(core))return 'bookmark';
  if(/^cette (?:recette|page) est (?:parfaite|utile|intéressante) /u.test(original)&&bookmark(core.replace(/ la page /u,' cette page '),wanted))return 'bookmark';
  if(/^(?:cette page |ce site |cet article )/u.test(original)&&bookmark('cette page '+core,wanted))return 'bookmark';
  if(/^(?:je (?:vais revenir ici|reviendrai sur cet article)) /u.test(original)&&bookmark(core.replace(/ la page /u,' cette page '),wanted))return 'bookmark';
  if(!tabSubject)return;
  if(wanted&&/^(?:(?:juste|uniquement|seulement) )?(?:les|mes) onglets (?:de |sur )?youtube(?:\.com)? /u.test(core))return tabs('garde '+core);
  if(/^(?:je veux rester sur cet onglet|c'est celui-ci que je cherchais) /u.test(original))return tabs('garde cet onglet '+core);
  return tabs(core.replace(/^(ferme(?:r|z)?) (?:le reste des onglets|les onglets restants) je (?:n'utiliserai|ne garderai|ne garde) que (?:celui-ci|cet onglet|l'onglet actif)$/u,'$1 les autres onglets'));
}
