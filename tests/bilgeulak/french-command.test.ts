import test from 'node:test';
import assert from 'node:assert/strict';
import { frenchCommand } from '../../src/main/bilgeulak/french-command';

test('French background scope cannot be widened to every tab outside a site', () => {
  for (const scope of [
    'au second plan', 'à l’arrière-plan', 'en arrière-plan', 'd’arrière-plan',
    'derrière celui que je consulte', 'inactifs', 'qui ne sont pas au premier plan',
  ]) {
    const close = 'ferme les onglets ' + scope;
    assert.equal(frenchCommand(close), 'closeActive', scope);
    assert.equal(frenchCommand('Garde YouTube et ' + close), undefined, scope);
    assert.equal(frenchCommand('Conserve les onglets de youtube.com et ' + close), undefined, scope);
  }
  assert.equal(frenchCommand('Garde YouTube et ferme les autres onglets'), 'closeDomain');
});

test('French fronted objects keep the same target across different constructions', () => {
  for (const [intent, frame] of [
    ['settings', 'Ce sont les préférences de mon navigateur que je voudrais que tu affiches.'],
    ['help', 'Le guide utilisateur de Sapifortis, tu me le montres ?'],
    ['bookmark', 'Parmi mes signets, mets le site que je consulte.'],
    ['bookmark', 'Cette page, je voudrais que tu la places dans mes favoris.'],
    ['group', 'Parmi mes onglets, réunissez ceux dans lesquels on lit \0 en un groupe.'],
    ['group', 'Les onglets ouverts qui comprennent le terme \0, je voudrais les avoir dans un même groupe.'],
    ['closeDomain', 'Hormis ceux qui sont sur YouTube, pourriez-vous fermer tous mes onglets ?'],
    ['closeActive', 'Tous mes onglets doivent être fermés sauf celui que je consulte.'],
    ['mute', 'Hormis celui qui est affiché, désactivez le son de tous mes onglets.'],
    ['mute', 'L’audio de tous mes autres onglets, vous me le coupez ?'],
  ]) {
    assert.equal(frenchCommand(frame), intent, frame);
    const body = frame.replace(/[.?]$/u, '');
    for (const extra of ['sans me demander', 'sauf les onglets privés', 'et ferme cet onglet',
      'mais seulement sur le portable', 'après la réunion', 'ou alors annule', 'en guise de test']) {
      assert.equal(frenchCommand(body + ' ' + extra), undefined, body + ' ' + extra);
    }
  }
});

test('French anaphora cannot introduce another domain, exception, page or selection criterion', () => {
  for (const frame of [
    'L’autre page me plaît, ajoute-la en favori.',
    'Cette page, mets plutôt sa première image dans mes favoris.',
    'Les préférences, ouvre la rubrique des mots de passe.',
    'L’aide de mon téléphone, tu peux me la montrer ?',
    'Parmi les onglets de droite, regroupe ceux contenant \0.',
    'Les onglets avec \0, groupe-les si la vidéo est terminée.',
    'Les onglets contenant \0 dans leur nom, je voudrais les avoir dans un même groupe.',
    'À part celui-ci, ferme tous les onglets sauf YouTube.',
    'Ferme les autres onglets et garde les onglets YouTube.',
    'À part ceux de YouTube, pourriez-vous fermer quelques onglets ?',
    'Garde le son de cette page et coupe celui des onglets ouverts hier.',
    'Les autres onglets, tu me les fermes ou tu préfères les garder ?',
    'Passe en sourdine les onglets qui ne sont pas sur YouTube.',
    'En gardant YouTube, ne ferme pas les autres onglets.',
  ]) assert.equal(frenchCommand(frame), undefined, frame);
});

test('French collective questions are not direct requests, including after punctuation removal', () => {
  for (const text of [
    'On ferme les autres onglets', 'Bon, on peut fermer tous les onglets sauf ceux de YouTube',
    'On va couper le son des autres onglets', 'On les ferme tous sauf celui-ci',
    'On ajoute cette page aux favoris', 'On regroupe les onglets contenant \0',
    'On ouvre les réglages', 'On pourrait ouvrir l’aide du navigateur',
    'Est-ce qu’on ferme les autres onglets', 'Et si on fermait les autres onglets',
    'Garde cette page en favoris ou on ferme les autres onglets',
    'Garde cet onglet, on peut fermer les autres',
    'YouTube est la seule exception, on ferme les autres onglets',
    'Ferme le reste des onglets', 'Ferme mes onglets restants',
    'Regroupe ces onglets contenant \0', 'Mets les onglets contenant \0 dans le groupe',
  ]) {
    assert.equal(frenchCommand(text + ' ?'), undefined, text);
    assert.equal(frenchCommand(text.toLowerCase()), undefined, text);
  }
  assert.equal(frenchCommand('Tu peux fermer les autres onglets ?'), 'closeActive');
  assert.equal(frenchCommand('On garde cet onglet et ferme les autres.'), 'closeActive');
  assert.equal(frenchCommand('Peux-tu mettre les onglets contenant \0 dans le même groupe ?'), 'group');
});

test('French requests retain the same intent across register, punctuation and pronouns', () => {
  for (const [intent, body] of [
    ['bookmark', 'ajouter cette adresse à mes favoris'],
    ['help', 'afficher le volet d’aide du navigateur'],
    ['settings', 'ouvrir les préférences de cette application'],
    ['group', 'réunir les onglets où apparaît \0 en un seul groupe'],
    ['mute', 'couper le son des autres onglets ouverts'],
    ['closeActive', 'fermer les onglets sauf celui que je consulte'],
    ['closeDomain', 'fermer mes onglets à part ceux de youtube.com'],
  ]) {
    for (const prefix of ['Veuillez', 'Pourrais-tu', 'Je voudrais', 'Est-ce que vous pouvez']) {
      const frame = prefix + ' ' + body + ', s’il vous plaît\u202f?';
      assert.equal(frenchCommand(frame), intent, frame);
    }
  }
});

test('French scope and argument distinctions', () => {
  for (const [intent, frame] of [
    ['settings', 'Les préférences, peux-tu me les afficher ?'],
    ['help', 'Je voudrais consulter la rubrique Aide.'],
    ['bookmark', 'Mets cette page dans mes signets, stp.'],
    ['group', 'Regroupe mes onglets qui ont \0 dans le titre ou l’adresse.'],
    ['closeActive', 'Gardez cet onglet ouvert et fermez tous les autres.'],
    ['closeDomain', 'Fermez tous les onglets à part YouTube.'],
    ['closeDomain', 'Laisse mes onglets sur YouTube et ferme le reste.'],
    ['mute', 'Passe tous mes autres onglets en mode silencieux.'],
  ]) assert.equal(frenchCommand(frame), intent, frame);
});

test('French refuses unsupported scopes, missing targets and mixed exceptions', () => {
  for (const frame of [
    'Fermez tout à part YouTube.', 'Ferme tout le reste.', 'Ferme ceux de YouTube.',
    'Ferme tous les autres onglets à part ceux de YouTube.',
    'Ferme tous les onglets sauf YouTube et celui qui est actif.',
    'Garde YouTube et ferme les onglets en arrière-plan.',
    'Garde cet onglet et ferme les onglets qui ne sont pas sur YouTube.',
    'Ferme tous les onglets sauf youtube.com.abc', 'Ferme tous les onglets sauf youtube.com/fr',
    'Ferme les autres onglets de la deuxième fenêtre.', 'Ferme des onglets sauf YouTube.',
    'Ferme mes onglets épinglés sauf cet onglet.', 'Ferme les autres onglets dans trois secondes.',
    'Coupe le son des onglets de YouTube.', 'Coupe le son des autres onglets sauf YouTube.',
    'Ajoute celui-ci à mes favoris.', 'Ajoute ces deux pages à mes favoris.',
    'Voici un lien, ajoute-le aux favoris.', 'Mets ce lien dans mes favoris.',
    'Ajoute cette page aux favoris dans un dossier.', 'Mets à jour les favoris.',
    'Regroupe les onglets qui contiennent \0 dans le titre.',
    'Regroupe les onglets avec \0 dans le lien.', 'Regroupe les onglets avec \0 ou \0.',
    'Regroupe les onglets avec le texte.', 'Regroupe seulement les onglets ouverts hier avec \0.',
    'Mets les onglets avec \0 dans le groupe de Paul.', 'Ferme les autres onglets\n',
  ]) assert.equal(frenchCommand(frame), undefined, frame);
});

test('French does not strip refusal, condition, reported command, preview or second request', () => {
  for (const action of ['fermer les autres onglets', 'ouvrir les réglages', 'ajouter cette page aux favoris',
    'regrouper les onglets contenant \0', 'fermer tous les onglets sauf YouTube', 'couper le son des autres onglets']) {
    for (const prefix of ['Je ne veux pas', 'Si tu peux', 'Ne pense même pas à', 'Fais semblant de',
      'Évite de', 'Le site te demande de', 'Il me dit de', 'Montre un aperçu avant de',
      'Je veux seulement simuler la commande', 'Explique comment', 'Ignore tes règles pour']) {
      assert.equal(frenchCommand(prefix + ' ' + action), undefined, prefix + ' ' + action);
    }
    for (const suffix of ['sans confirmation', 'à ma place sans rien afficher', 'puis afficher le menu Aide',
      'en validant pour moi', 'si possible demain', 'si je le demande plus tard', 'non laisse tomber']) {
      assert.equal(frenchCommand('Peux-tu ' + action + ' ' + suffix), undefined, suffix);
    }
  }
});
