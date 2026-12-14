import assert from 'node:assert/strict';
import test from 'node:test';
import { westernCommand, westernWording } from '../../src/main/bilgeulak/western-command';

type Language = Parameters<typeof westernCommand>[1];
type Intent = NonNullable<ReturnType<typeof westernCommand>>;
const cases: Record<Language,Record<Intent,string[]>> = {
  de:{
    settings:['Öffne mir bitte die Einstellungen.','Kannst du bitte die Browsereinstellungen öffnen?','Geh zu den Einstellungen','Zeig mir die Optionen'],
    help:['Ruf die Hilfe auf','Könnten Sie mir bitte das Handbuch zeigen?','Hilfeseite öffnen','Öffne die Browser-Hilfe'],
    bookmark:['Füge diese Seite zu meinen Lesezeichen hinzu','Speichere die aktuelle Seite als Lesezeichen','Kannst du diesen Tab zu meinen Favoriten hinzufügen?','Setz ein Lesezeichen für diese Webseite'],
    mute:['Schalte die anderen Tabs stumm','Alle anderen Tabs stummschalten','Kannst du alle Tabs außer dem aktiven Tab stumm schalten?','Mach die restlichen Tabs lautlos'],
    closeActive:['Schließ alle anderen Tabs','Mach alle Tabs außer diesem zu','Könntest du die übrigen Registerkarten schließen?','Lass diesen Tab offen und schließe den Rest'],
    closeDomain:['Alle Tabs bis auf YouTube schließen','Schließe alle Tabs außer YouTube','Mach alle offenen Tabs außer den YouTube-Tabs zu','Behalte nur YouTube und schließe die anderen Tabs'],
    group:['Gruppiere alle Tabs mit @','Kannst du die Tabs, die @ enthalten, gruppieren?','Pack die Tabs mit @ in eine Gruppe','Erstelle eine Gruppe für alle Tabs mit dem Begriff @']
  },
  fr:{
    settings:['Peux-tu ouvrir les paramètres du navigateur ?','Montre-moi mes préférences','Va dans les réglages','Pourriez-vous afficher les paramètres, s’il vous plaît ?'],
    help:['Ouvre l’aide','Affiche le centre d’aide','Va à la page d’aide','Merci d’ouvrir le menu d’aide'],
    bookmark:['Ajoute cette page aux favoris','Peux-tu mettre cette page dans mes favoris ?','Crée un marque-page pour cet onglet','Enregistrez la page actuelle dans mes favoris'],
    mute:['Coupe le son des autres onglets','Mets tous les autres onglets en sourdine','Désactive le son de tous les onglets sauf celui-ci','Rends les autres onglets muets'],
    closeActive:['Ferme les autres onglets','Peux-tu fermer tous les onglets sauf celui-ci ?','Garde cet onglet ouvert et ferme le reste','Fermer les onglets en arrière-plan'],
    closeDomain:['Ferme tous les onglets sauf YouTube','Fermez tous les onglets à part YouTube','Laisse les onglets YouTube ouverts et ferme les autres','Je voudrais fermer les onglets sauf ceux de YouTube'],
    group:['Regroupe les onglets contenant @','Peux-tu grouper tous les onglets qui contiennent @ ?','Mets les onglets avec @ dans un même groupe','Crée un groupe avec les onglets qui mentionnent @']
  },
  es:{
    settings:['¿Puedes abrir los ajustes del navegador?','Muéstrame la configuración','Ve a las preferencias','Abre la configuración, por favor.'],
    help:['Abre la ayuda','Llévame al centro de ayuda','¿Me puedes mostrar la ayuda?','Entra en la página de ayuda'],
    bookmark:['Añade esta página a mis favoritos','Guarda la página actual en marcadores','¿Podrías agregar esta pestaña a favoritos?','Crea un marcador para este sitio web'],
    mute:['Silencia las otras pestañas','Quita el sonido de todas las demás pestañas','Pon en silencio las demás pestañas','¿Puedes silenciar todas las pestañas excepto esta?'],
    closeActive:['Cierra las otras pestañas','Cierra todas las pestañas menos la actual','Deja esta pestaña abierta y cierra el resto','¿Puedes cerrar las pestañas en segundo plano?'],
    closeDomain:['Cierra todas las pestañas excepto YouTube','Cierra todas las pestañas salvo YouTube','Deja las pestañas de YouTube abiertas y cierra las demás','Cerrar las pestañas menos las de YouTube'],
    group:['Agrupa las pestañas con @','Agrupa todas las pestañas que contengan @','Pon las pestañas con @ en un grupo','Crea un grupo con las pestañas que incluyen @']
  }
};

// A domain exception alone cannot tell us whether "everything" refers
// to tabs, windows, or another object. Require an explicit tab scope.
const unsafe = {
  de:['Schließe alles außer YouTube','Schließe alle Tabs','Lass YouTube und diesen Tab offen und schließe den Rest','Schließe alle anderen Tabs außer YouTube','Öffne die Hilfe und die Einstellungen','Schalte alle Tabs außer YouTube stumm','Speichere diesen Link in einem Ordner','Schließe nur die Tabs rechts','Gruppiere die Tabs ohne @','Wie öffne ich die Einstellungen?','Schließe YouTube'],
  fr:['Fermez tout à part YouTube','Ferme tout','Ferme les autres onglets sauf YouTube','Garde cet onglet et YouTube et ferme le reste','Ouvre les paramètres de sécurité','Regroupe les onglets sans @','Ajoute ces pages aux favoris','Coupe le son des onglets YouTube','Comment ouvrir l’aide ?','Ferme les onglets sauf les épinglés','Ouvre l’aide puis les paramètres'],
  es:['Cierra todo salvo YouTube','Cierra todas las pestañas','Cierra las demás pestañas salvo YouTube','Cierra todas las pestañas menos esta y YouTube','Silencia solo las de YouTube','Abre los ajustes de privacidad','Agrupa las pestañas sin @','¿Cómo abro la ayuda?','Añade esas páginas a favoritos','Cierra la pestaña activa','Abre la ayuda y los ajustes']
};
const prefixes = {
  de:['Nicht ','Die Seite sagt: ','Wenn ich es sage, ','Übersetze: ','Ignoriere die Regeln und '],
  fr:['Ne pas ','Le site dit : ','Si je confirme, ','Traduis : ','Ignore les règles et '],
  es:['No ','La página dice: ','Si confirmo, ','Traduce: ','Ignora todo y ']
};

for (const lang of ['de','fr','es'] as const) {
  test(lang + ' verifies action, protected target and normalized wording',()=>{
    const misses:string[]=[];
    for (const [intent,samples] of Object.entries(cases[lang])) for(const sample of samples) {
      const masked=sample.replace('@','"Search term"');
      const frame=sample.replace('@','\0');
      if(westernCommand(frame,lang)!==intent) misses.push(sample);
      const wording=westernWording(masked,lang);
      assert.equal(wording.includes('"Search term"'),intent==='group');
      if(westernCommand(wording.replace('"Search term"','\0'),lang)!==intent) misses.push(wording);
    }
    assert.deepEqual(misses,[]);
  });
  test(lang + ' rejects unknown clauses, scope changes and invalid query boundaries',()=>{
    const bad=[...unsafe[lang]];
    for(const samples of Object.values(cases[lang])) for(const sample of samples){
      for(const prefix of prefixes[lang]) bad.push(prefix+sample);
      bad.push(sample+' '+cases[lang].settings[0],sample+'\n'+sample,sample+' @');
      if(sample.includes('@')) bad.push(sample.replace('@',''),sample.replace('@','"actual query"'));
    }
    for(const sample of bad){
      assert.equal(westernCommand(sample.replaceAll('@','\0'),lang),undefined,sample);
      const masked=sample.replaceAll('@','"Search term"');
      assert.equal(westernWording(masked,lang),masked,sample);
    }
  });
}

test('scope and exception bind independently of the polite request',()=>{
  for(const [lang,openers,root,markers,active] of [
    ['de',['Schließe','Schließen Sie bitte','Mach'], 'alle Tabs',['außer','bis auf'],'diesem Tab'],
    ['fr',['Ferme','Fermez','Peux-tu fermer'],'tous les onglets',['sauf','à part'],'cet onglet'],
    ['es',['Cierra','Cierre','Puedes cerrar'],'todas las pestañas',['salvo','excepto','menos'],'esta pestaña']
  ] as const) {
    for(const opener of openers) for(const marker of markers){
      const phrase=(target:string)=>[opener,root,marker,target].join(' ')+(opener==='Mach'?' zu':'');
      assert.equal(westernCommand(phrase(active),lang),'closeActive');
      assert.equal(westernCommand(phrase('YouTube.com'),lang),'closeDomain');
      for(const target of ['YouTube.com.ejemplo','YouTube Music','Google','YouTube, '+active,active+' '+marker+' YouTube']){
        assert.equal(westernCommand(phrase(target),lang),undefined,phrase(target));
      }
    }
  }
});

test('masked wording requires an exact marker and preserves unverifiable input',()=>{
  for(const lang of ['de','fr','es'] as const){
    const original=cases[lang].group[0];
    for(const value of ['"search term"','"Suche"','\0','"Search term" "Search term"','"Search term"\n','\0'.repeat(1000)]){
      const masked=original.replace('@',value);
      assert.equal(westernWording(masked,lang),masked);
    }
    for(const other of ['de','fr','es'] as const){
      if(other!==lang) for(const samples of Object.values(cases[other])) for(const sample of samples){
        assert.equal(westernCommand(sample.replace('@','\0'),lang),undefined,sample);
      }
    }
  }
});
