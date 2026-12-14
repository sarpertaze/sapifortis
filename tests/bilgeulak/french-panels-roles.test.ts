import test from 'node:test';
import assert from 'node:assert/strict';
import {frenchPanels} from '../../src/main/bilgeulak/french-panels';

test('French local actions bind the object independently of placement and register',()=>{
  for(const [intent,clause] of [
    ['settings',"vous seriez d'accord pour me montrer le volet des options de sapifortis"],
    ['settings',"pour revoir mes choix, faites-moi passer aux préférences de ce navigateur"],
    ['help',"je vais lire le guide, faites-moi apparaître la rubrique aide du navigateur"],
    ['help',"affiche la section de cette application qui porte le nom de aide"],
    ['bookmark',"je continuerai demain, place parmi mes signets le site visible"],
    ['bookmark',"l'adresse de la page visible est à conserver, faites-en un favori"],
    ['bookmark',"il faudrait que tu mettes cette page dans mes favoris"],
  ] as const){
    assert.equal(frenchPanels(clause),intent,clause);
    for(const prefix of ["on me dit que ","si je le demande plus tard, ","n'exécute pas ceci, "]){
      assert.equal(frenchPanels(prefix+clause),undefined,prefix+clause);
    }
    for(const suffix of [" après mon départ"," et épingle ça"," si possible"," ou plutôt non"]){
      assert.equal(frenchPanels(clause+suffix),undefined,clause+suffix);
    }
  }
});

test('French detached context must agree with target and referent',()=>{
  for(const input of [
    "je vais lire le guide, montre les réglages du navigateur",
    "pour vérifier mes choix, mets cette page dans les favoris",
    "je voudrais avoir accès au manuel du téléphone, affiche son aide",
    "le site que je consultais donne une adresse, crée un signet pour sa page actuelle",
    "je continuerai demain, mets la page visible dans les favoris de ma fille",
    "on peut ouvrir la page de configuration du navigateur",
  ])assert.equal(frenchPanels(input),undefined,input);
});
