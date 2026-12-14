import test from 'node:test';
import assert from 'node:assert/strict';
import {frenchPanels} from '../../src/main/bilgeulak/french-panels';

test('French action, local owner, target and reason must resolve together',()=>{
  for(const [input,intent] of [
    ["j'aimerais que vous lanciez le guide de mon téléphone",undefined],
    ["vous avez juste à me montrer le volet des préférences de cette application",'settings'],
    ["aurais-tu la gentillesse de me conduire jusqu'au menu des options",'settings'],
    ["je vais me renseigner, lance le guide utilisateur intégré à sapifortis",'help'],
    ["la documentation de cette appli, vous voulez bien me l'afficher",'help'],
    ["parmi mes signets, place le site que je visite en ce moment",'bookmark'],
    ["l'adresse de cette page web, tu peux me l'ajouter comme favori",'bookmark'],
    ["j'ai besoin d'y voir plus clair, affiche les options de ma messagerie",undefined],
    ["je vais me renseigner, ajoute cette page aux favoris",undefined],
    ["pense à me mettre le site actuellement affiché dans ses favoris",undefined],
    ["j'ai besoin de la page d'aide de mon téléphone, ouvre-la",undefined],
    ["il y a une chose que je dois régler si tu me le permets, ouvre les paramètres",undefined],
    ["j'aimerais que vous me montriez comment ouvrir les options",undefined],
    ["la fiche précédente, place son adresse dans mes signets",undefined],
    ["ajoute cette page à mes favoris pour la partager avec lui",undefined],
  ] as const){
    assert.equal(frenchPanels(input),intent,input);
    assert.equal(frenchPanels("il a dit que "+input),undefined);
    assert.equal(frenchPanels(input+" et change le reste"),undefined);
  }
});

test('Local French objects retain their intent across polite and topical word order',()=>{
  for(const [request,expected] of [
    ["j'ai dû rater une étape. conduisez-moi au centre d'aide de ce navigateur",'help'],
    ["le manuel de sapifortis me serait utile, pourrais-tu l'afficher",'help'],
    ["montrez-moi la documentation intégrée au navigateur, je chercherai moi-même",'help'],
    ["dans les paramètres, on va comment",undefined],
    ["j'aimerais que vous ouvriez les préférences du navigateur",'settings'],
    ["direction les réglages de sapifortis, conduis-moi là-bas",'settings'],
    ["tu me remets sur la page des options du navigateur",'settings'],
    ["je reviendrai pour la suite. classe ce site dans mes signets",'bookmark'],
    ["la page de cet onglet, tu veux bien la garder parmi mes favoris",'bookmark'],
    ["un marque-page vers la page au premier plan, tu peux me créer ça",'bookmark'],
    ["j'aimerais retrouver cette adresse dans mes favoris, ajoute la page active",'bookmark'],
  ] as const){
    assert.equal(frenchPanels(request),expected,request);
    for(const prefix of ["surtout ne fais pas ça, ","je te lis ce qui est écrit, ","imagine que je demande, "]){
      assert.equal(frenchPanels(prefix+request),undefined,prefix+request);
    }
    for(const suffix of [" si tu as le temps"," et ferme le reste"," sans mon autorisation"," ou plutôt laisse tomber"]){
      assert.equal(frenchPanels(request+suffix),undefined,request+suffix);
    }
  }
});

test('No French panel or bookmark is inferred from an external or missing target',()=>{
  for(const request of [
    "ouvre les options du site", "montre les paramètres de confidentialité",
    "conduis-moi à la page d'aide du module", "la notice du téléphone, ouvre-la",
    "je n'ai pas besoin de la doc, ouvre-la", "je vais lire la réponse du navigateur, affiche les réglages",
    "on peut afficher les préférences du navigateur", "efface le signet de cette page",
    "mets cette adresse dans les favoris de mon collègue", "crée un signet pour le lien de la photo",
    "le site précédent, garde-le dans mes favoris", "cette page, tu peux me créer ça",
    "ouvre les paramètres du navigateur et change mon moteur de recherche",
    "je voudrais enregistrer la page de l'autre onglet dans mes signets",
    "ajoute cette page aux favoris avec le nom \0", "tu serais d'avis d'ouvrir les paramètres",
  ])assert.equal(frenchPanels(request),undefined,request);
});
