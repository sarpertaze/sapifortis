import assert from 'node:assert/strict';
import test from 'node:test';
import { frenchTabs } from '../../src/main/bilgeulak/french-tabs';

test('Search objects and passive exceptions bind to a single operation',()=>{
  for(const [request,intent] of [
    ["vérifie si mes onglets contiennent \0 et rassemble les résultats",'group'],
    ["crée un groupe contenant mes onglets dont le lien ou le nom contient \0",'group'],
    ["classe dans un groupe commun les onglets où on trouve \0",'group'],
    ["faites en sorte que tous les onglets sauf cet onglet soient fermés",'closeActive'],
    ["à part la page actuelle tous mes onglets sont à fermer",'closeActive'],
    ["les onglets hors youtube doivent être fermés",'closeDomain'],
    ["que ceux de youtube restent ouverts, ferme les autres onglets",'closeDomain'],
    ["couperiez-vous le son de chaque onglet sauf celui où je suis",'mute'],
    ["assourdis les autres onglets",'mute'],
  ] as const){
    assert.equal(frenchTabs(request),intent,request);
    for(const tail of [' quand je serai prêt',' ou garde tout',' sauf le dernier',' et ouvre les paramètres']){
      assert.equal(frenchTabs(request+tail),undefined,request+tail);
    }
  }
  for(const request of [
    "vérifie si mes onglets contiennent \0 dans leur nom et rassemble les résultats",
    "crée un groupe contenant mes onglets dont le lien contient \0",
    "assourdis cet onglet", "les onglets hors youtube sauf cet onglet doivent être fermés",
    "les onglets sauf celui de ma banque sont à fermer",
    "que ceux de youtube restent ouverts, ferme les onglets en arrière-plan",
  ])assert.equal(frenchTabs(request),undefined,request);
});

test('French tab roles keep the exception bound to the operation', () => {
  for(const lead of ['tu peux ', 'pourriez-vous ', "j'aimerais bien que tu "]) {
    for(const [body, expected] of [
      ['fermer tous mes onglets hormis celui qui est actif', 'closeActive'],
      ['refermer les onglets en dehors de ceux du site youtube.com', 'closeDomain'],
      ["couper l'audio de tous les onglets à part celui que je regarde", 'mute'],
      ['constituer un groupe avec les onglets qui mentionnent \0', 'group'],
    ]){
      const command=lead+body;
      assert.equal(frenchTabs(command),expected,command);
      for(const modified of [
        'le courriel dit que '+command, 'je demande si '+command,
        lead+'ne pas '+body, command+' sauf ceux de youtube',
        command+' et celui-ci', command+' après mon appel',
        command+' uniquement à droite', command+' sans confirmation',
      ])assert.equal(frenchTabs(modified),undefined,modified);
    }
  }
});

test('French tab requests reject reversed scopes and partial criteria', () => {
  for (const text of [
    'ferme le reste des onglets',
    'ranger les onglets contenant \0 dans le groupe',
    'mets les onglets avec \0 dans mon groupe',
    'regroupe les onglets dont le titre ou le nom contient \0',
    'ferme les onglets de youtube et conserve les autres',
    'garde les onglets youtube et celui-ci, ferme les autres',
    'ferme les autres onglets et les onglets de youtube',
    'ferme des onglets hors de youtube',
    'coupe le son de cet onglet et laisse les autres tels quels',
    'mets les autres onglets en sourdine sauf celui de gauche',
    'conserve youtube et ferme les onglets en arrière-plan',
    'regroupe les onglets contenant \0 dans leur titre',
    'regroupe les onglets avec \0 et \0',
    'regroupe les onglets contenant \0 mais pas ceux du travail',
    'en fermant les autres onglets',
    'les onglets ouverts sauf celui que je regarde',
    'ferme tous les onglets sauf youtube.com.fr',
    'je ne veux plus que tu fermes les autres onglets',
  ])assert.equal(frenchTabs(text),undefined,text);
});

test('French role expansion composes with requests and rejects extra constraints',()=>{
  for(const lead of ['je souhaite que vous ', "j'aimerais que vous "]){
    for(const [body,expected] of [
      ['rendiez les onglets qui tournent en fond silencieux','mute'],
      ['réunissiez les onglets correspondant à \0 dans un même groupe','group'],
      ['formiez un groupe avec les onglets dont le titre ou le lien mentionne \0','group'],
    ]){
      assert.equal(frenchTabs(lead+body),expected);
      for(const extra of [' pour cinq minutes',' sauf ceux du bureau',' mais pas le troisième',' sans confirmation']){
        assert.equal(frenchTabs(lead+body+extra),undefined);
      }
    }
  }
});
