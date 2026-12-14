import assert from 'node:assert/strict';
import test from 'node:test';
import {frenchCommand} from '../../src/main/bilgeulak/french-command';

test('French request frames preserve a complete local object and its scope',()=>{
  for(const [request,intent] of [
    ["je dois examiner la documentation de ce navigateur, affiche-moi ça",'help'],
    ["laissez-moi consulter les préférences de sapifortis",'settings'],
    ["pour la retrouver demain, conservez la page visible ici dans mes signets",'bookmark'],
    ["classe ensemble les onglets contenant \0",'group'],
    ["je vous charge de fermer mes onglets qui n'affichent pas youtube",'closeDomain'],
    ["je voudrais qu'on ferme les autres onglets pour faire de la place",'closeActive'],
    ["j'ai une réunion, coupe complètement le son des autres onglets",'mute'],
  ] as const){
    assert.equal(frenchCommand(request),intent,request);
    for(const suffix of [' si tu es prêt',' ou annule',' et enlève mes favoris',' dans quelques heures']){
      assert.equal(frenchCommand(request+suffix),undefined,request+suffix);
    }
  }
});

test('French reading, saving and tab commands reject unrelated objects',()=>{
  for(const request of [
    "je dois consulter les réglages de mon compte, ouvre ça",
    "laissez-moi consulter le manuel du téléphone",
    "pour la retrouver demain, garde la page ouverte dans la fenêtre voisine dans mes signets",
    "regroupe dans cette fenêtre les onglets avec \0 seulement dans le titre",
    "je te charge de fermer mes onglets qui affichent youtube",
    "ne coupe pas le son des autres onglets, on en a besoin",
    "tu peux en profiter pour fermer tous les onglets sauf youtube et celui-ci",
  ])assert.equal(frenchCommand(request),undefined,request);
});
