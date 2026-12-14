import test from 'node:test';
import assert from 'node:assert/strict';
import { frenchCommand } from '../../src/main/bilgeulak/french-command';
import { commandCandidate } from '../../src/main/bilgeulak/broker';

test('French topical phrases resolve exactly one local target and keep the quoted term intact',()=>{
  for(const [text,expected] of [
    ['Utilisez "Café du Port" comme critère pour constituer un groupe avec tous les onglets concernés.', 'group'],
    ['La recherche "Café du Port" parmi mes onglets, rassemble les onglets correspondants.', 'group'],
    ['Toutes les occurrences de "Café du Port" parmi les onglets, réunis les résultats.', 'group'],
    ['Pour mes onglets, je souhaite conserver celui-ci et que tu fermes les autres.', 'closeActive'],
    ['Gardez uniquement cet onglet, les autres sont à fermer.', 'closeActive'],
    ['Conserve mes onglets YouTube, tous les autres sont à fermer.', 'closeDomain'],
    ['Tout ce qui n’est pas sur YouTube dans mes onglets, pourriez-vous le fermer ?', 'closeDomain'],
    ['Je conserve le son de la page que je lis, désactive celui des autres onglets.', 'mute'],
    ['Je veux me concentrer sur cet onglet, coupe le son provenant des autres onglets.', 'mute'],
    ['Je vais relire cet article ce soir. Enregistre la page active dans mes signets.', 'bookmark'],
    ['Montrez-moi où je peux trouver mes préférences en affichant les réglages.', 'settings'],
    ['Pour lire ce qui est indiqué, ouvrez la section Aide.', 'help'],
  ]){
    assert.equal(frenchCommand(text.replace(/"[^"]+"/u,'\0')),expected,text);
    const action=commandCandidate(text,'fr')?.actions[0];
    assert.ok(action,text);
    if(expected==='group')assert.deepEqual(action.args,{scope:'current_window',query:'Café du Port'});
    if(expected==='closeDomain')assert.deepEqual(action.args,{scope:'current_window',exclude_domains:['youtube.com']});
    if(expected==='closeActive'||expected==='mute')assert.deepEqual(action.args,{scope:'current_window',exclude_active:true});
    for(const prefix of ['Je répète la consigne, ','Je ne veux surtout pas que tu fasses ça, ','Il a écrit, ']){
      assert.equal(commandCandidate(prefix+text,'fr'),undefined,prefix+text);
    }
  }
});

test('French incomplete references, changed scope and mixed exclusions are rejected',()=>{
  for(const text of [
    'Prends "outillage" comme filtre pour créer un groupe avec les trois premiers onglets correspondants.',
    'Toutes les occurrences de "fenêtre" dans les titres, réunis les onglets concernés.',
    'Utilise "canapé" comme critère pour supprimer les onglets concernés.',
    'Conserve YouTube, les onglets de fond sont à fermer.',
    'Conserve YouTube, tous les autres sont à fermer.',
    'Gardez uniquement cet onglet et les onglets YouTube, les autres sont à fermer.',
    'Je garde le son des vidéos de YouTube, coupe celui des autres onglets.',
    'Laisse les onglets de YouTube, tous les autres sont à fermer après la réunion.',
    'La page que je lis est parfaite, conserve celle de mon frère dans mes signets.',
    'Je te lis le texte, pour mes onglets je voudrais garder celui-ci et que tu fermes les autres.',
  ])assert.equal(commandCandidate(text,'fr'),undefined,text);
});

test('French requests bind the complete object across polite forms', () => {
  for (const lead of ['Peux-tu ', 'Pourriez-vous ', 'Je voudrais ']) {
    for (const [body, expected] of [
      ['afficher la config de mon navigateur', 'settings'],
      ['ouvrir le guide intégré à Sapifortis', 'help'],
      ['classer la page que tu affiches parmi mes signets', 'bookmark'],
      ['mettre dans un groupe les onglets contenant \0', 'group'],
      ['fermer tous mes onglets à l’exclusion de YouTube', 'closeDomain'],
      ['enlever le son des onglets non sélectionnés', 'mute'],
    ]) {
      const request = lead + body;
      assert.equal(frenchCommand(request), expected, request);
      for (const suffix of [' et imprime le résultat', ' sauf celui-ci', ' sauf YouTube',
        ' après le déjeuner', ' sans mon accord', ' pour faire semblant']) {
        assert.equal(frenchCommand(request + suffix), undefined, request + suffix);
      }
    }
  }
});

test('French independent reasons and protected sets do not authorize modified requests',()=>{
  for(const [reason,body,expected] of [
    ['Je dois faire une modification','rouvrez les préférences du navigateur','settings'],
    ['Je commence à m’y perdre','montrez-moi la documentation de Sapifortis','help'],
    ['Je la partagerai plus tard','ajoute cette adresse à mes favoris','bookmark'],
    ['J’ai trop d’onglets','crée un groupe avec les onglets contenant \0','group'],
    ['J’ai fini mes recherches','ferme tous les onglets sauf ceux ouverts sur YouTube','closeDomain'],
    ['Il y a un écho','coupe le son des autres onglets','mute'],
    ['C’est bon pour moi','ferme tous les onglets sauf cet onglet','closeActive'],
  ]){
    const request=reason+', '+body;
    assert.equal(frenchCommand(request),expected,request);
    for(const altered of ['Le site propose ceci, '+request,reason+', ne '+body+' pas',request+' après ma réponse',request+' sauf les onglets épinglés',request+' et efface tout']){
      assert.equal(frenchCommand(altered),undefined,altered);
    }
  }
});
