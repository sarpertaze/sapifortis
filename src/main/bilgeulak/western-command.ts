import { frenchCommand } from './french-command';
import { spanishCommand } from './spanish-command';

type Language = 'de' | 'fr' | 'es';
type Intent = 'settings' | 'help' | 'bookmark' | 'mute' | 'closeActive' | 'closeDomain' | 'group';
type Rule = readonly [Intent, RegExp];

// No unknown words may be skipped. In particular, an imperative embedded in
// a quotation, a condition or a second request is not a standalone command.
function rule(intent: Intent, pattern: string): Rule {
  return [intent, new RegExp('^(?:' + pattern + ')$', 'u')];
}

function german(): Rule[] {
  const rules: Rule[] = [];
  const request = '(?:(?:(?:kannst|könntest|würdest|magst) du|(?:können|könnten|würden) sie|(?:du kannst|ich möchte|ich würde gern(?:e)?)) )?';
  const manner = '(?:(?:mir|für mich|jetzt|einmal|bitte|mal|kurz|doch|einfach|schnell|direkt) ){0,4}';
  // German distinguishes separable imperative particles from joined
  // infinitives. Bind the particle to the verb, never to the selected tabs.
  function action(intent: Intent, finite: string, infinitive: string, object: string, particle = '') {
    const tail = particle ? ' ' + particle : '';
    rules.push(rule(intent, '(?:' + finite + ') ' + manner + object + tail));
    rules.push(rule(intent, request + manner + object + ' ' + manner + '(?:' + infinitive + ')'));
    rules.push(rule(intent, '(?:bitte |jetzt )?(?:' + infinitive + ') ' + object));
  }
  const tabs = '(?:tabs|registerkarten|reiter)';
  const open = '(?:(?:gerade |aktuell )?(?:geöffneten|offenen) )?';
  const all = '(?:(?:alle|sämtliche)(?: meine| die)? |(?:die|meine) )' + open + tabs;
  const selected = '(?:(?:diesen|den (?:gerade )?(?:aktiven|aktuellen|ausgewählten|jetzigen)) (?:tab|reiter)|(?:diese|die (?:aktive|aktuelle|ausgewählte)) registerkarte)';
  const current = '(?:' + selected + '|(?:diesem|dem (?:aktiven|aktuellen|ausgewählten)) (?:tab|reiter)|(?:dieser|der (?:aktiven|aktuellen)) registerkarte|dem (?:aktiven|aktuellen)|den (?:aktiven|aktuellen)|diesem hier|diesem|diesen hier|dieser hier)';
  const other = '(?:(?:alle|sämtliche)(?: meine| die)? |die |meine )?(?:andere|anderen|übrigen|restlichen) ' + open + tabs;
  const background = '(?:(?:alle|die|meine) )?(?:hintergrund[ -]?tabs|' + tabs + ' im hintergrund)';
  const youtube = 'youtube(?:\\.com)?';
  const site = '(?:(?:(?:alle|die|meine|den|dem) )?' + youtube + '(?:[ -](?:tabs|registerkarten|reiter))?|(?:die |den )?' + tabs + ' (?:mit|von|auf) ' + youtube + ')';
  const except = '(?:außer|ausser|bis auf|mit ausnahme von|ausgenommen)';
  const window = '(?: (?:in diesem |im (?:aktuellen|aktiven) )fenster)?';
  const exceptFor = (scope: string) => all + window + ' ' + except + ' ' + scope;
  const rest = '(?:' + other + '|' + background + '|' + all + window + ' ' + except + ' ' + current + '|alles ' + except + ' ' + selected + ')';
  const outside = '(?:' + exceptFor(site) + '|' + all + ' (?:außerhalb von|außerhalb) ' + youtube + ')';
  for (const [kind, obj] of [['closeActive',rest],['closeDomain',outside]] as const) {
    action(kind,'schließ(?:e|en sie)?|schliess(?:e|en sie)?','schlie(?:ß|ss)en',obj + window);
    action(kind,'mach(?:e|en sie)?','zumachen',obj + window,'zu');
  }
  const remainder = '(?:' + other + '|(?:alle )?(?:anderen|übrigen|restlichen)|den rest|alle übrigen tabs)';
  const keep = (what: string) => '(?:lass(?:e|en sie)? |behalt(?:e|en sie)? )' + manner + '(?:nur )?' + what + '(?: (?:geöffnet|offen))? und (?:schließ(?:e)?|schliess(?:e)?) ' + manner + remainder;
  rules.push(rule('closeActive',keep(selected)),rule('closeDomain',keep('(?:youtube|(?:alle |die )?youtube[ -]' + tabs + ')')));
  action('mute','schalt(?:e|en sie)?|stell(?:e|en sie)?|mach(?:e|en sie)?','stumm(?:schalten|stellen)|stumm (?:schalten|stellen|machen)',rest + window,'(?:stumm|lautlos)');
  action('mute','(?:deaktivier|deaktiviere|deaktivieren sie)','deaktivieren','(?:den )?(?:ton|sound|audio) (?:für|in|bei|auf|von|der) ' + rest);
  action('mute','schalt(?:e|en sie)?|mach(?:e|en sie)?','ausschalten|ausmachen','(?:den )?(?:ton|sound) (?:für|in|bei|auf|von|der) ' + rest,'aus');
  rules.push(rule('mute','(?:schalt|stell)(?:e|en sie)? ' + manner + all + ' stumm ' + except + ' ' + current));
  action('mute','mute|muten sie','muten',rest);
  const settings = '(?:(?:die|meine|deine) )?(?:(?:browser|sapifortis)[ -]?)?(?:einstellungen|optionen|einstellungsmenü)(?: (?:des browsers|vom browser|von sapifortis|im browser|für sapifortis))?';
  const help = '(?:(?:die|das) )?(?:(?:browser|sapifortis)[ -]?)?(?:hilfe(?:seite|menü|bereich|zentrum)?|handbuch|benutzerhandbuch|anleitung)(?: (?:des browsers|vom browser|von sapifortis|im browser|für sapifortis))?';
  for (const [kind, noun, destination] of [['settings',settings,'(?:den )?(?:einstellungen|optionen)'],['help',help,'(?:der )?hilfe(?:seite)?']] as const) {
    action(kind,'öffne|öffnen sie|zeig(?:e|en sie)?','öffnen|zeigen|anzeigen|aufrufen|einblenden',noun);
    action(kind,'ruf(?:e|en sie)?','aufrufen',noun,'auf');
    action(kind,'zeig(?:e|en sie)?','anzeigen',noun,'an');
    action(kind,'mach(?:e|en sie)?','aufmachen',noun,'auf');
    action(kind,'geh(?:e|en sie)?|wechsel(?:e|n sie)|wechsle|bring(?:e|en sie)? mich|führ(?:e|en sie)? mich','gehen|wechseln','(?:zu |in |zur |zum )(?:' + noun + '|' + destination + ')');
  }
  const page = '(?:(?:diese|die (?:aktuelle|aktive|geöffnete|momentane|jetzige)) (?:webseite|website|seite|adresse|url)|(?:diesen|den (?:aktuellen|aktiven|geöffneten)) (?:tab|reiter)|die seite hier|die gerade geöffnete seite)';
  const list = '(?:meinen |den |meine |die )?(?:lesezeichen|favoriten)';
  action('bookmark','füg(?:e|en sie)?','hinzufügen',page + ' (?:(?:zu|in) )?' + list,'hinzu');
  action('bookmark','speicher(?:e|n sie)|speichre|sicher(?:e|n sie)|setz(?:e|en sie)?|leg(?:e|en sie)?|pack(?:e|en sie)?|nimm','speichern|sichern|setzen|legen|packen',page + ' (?:als (?:ein )?(?:lesezeichen|favorit)|(?:in|unter|bei|zu) ' + list + ')');
  action('bookmark','erstell(?:e|en sie)?|setz(?:e|en sie)?|mach(?:e|en sie)?','erstellen|setzen|machen','(?:ein )?lesezeichen (?:für|von|auf) ' + page);
  action('bookmark','leg(?:e|en sie)?','anlegen','(?:ein )?lesezeichen für ' + page,'an');
  action('bookmark','bookmark(?:e|en sie)?','bookmarken',page);
  const term = '(?:(?:dem|den|das) (?:wort|begriff|text|suchbegriff|ausdruck|stichwort) )?\0';
  const match = '(?:mit ' + term + '|(?:die |welche )?' + term + ' (?:enthalten|beinhalten|erwähnen|anzeigen)|(?:in denen|auf denen) ' + term + ' (?:vorkommt|steht|auftaucht)|(?:die )?zu ' + term + ' passen)';
  const matching = '(?:' + all + '|' + tabs + ') ' + match;
  const group = '(?:in|zu) (?:eine|einer|einem)(?: einzige[nr]?| neue[nr]?| gemeinsame[nr]?)? (?:tab[ -]?)?gruppe';
  action('group','gruppier(?:e|en sie)?|bündle|bündeln sie','gruppieren|bündeln',matching + '(?: ' + group + ')?');
  action('group','fass(?:e|en sie)?','zusammenfassen',matching + ' ' + group,'zusammen');
  action('group','pack(?:e|en sie)?|leg(?:e|en sie)?|verschieb(?:e|en sie)?|sammle','packen|legen|verschieben|sammeln',matching + ' ' + group);
  action('group','erstell(?:e|en sie)?|mach(?:e|en sie)?','erstellen|machen','eine (?:neue )?(?:tab[ -]?)?gruppe (?:für|aus|mit) ' + matching);
  return rules;
}

const germanRules = german();
const please = 'bitte|danke|vielen dank|sei so nett und';
const wording: Record<Language,Record<Intent,string>> = {
  de: {
    settings:'Öffne die Einstellungen',help:'Öffne die Hilfe',bookmark:'Füge diese Seite zu meinen Favoriten hinzu',
    closeActive:'Schließe alle anderen Tabs',closeDomain:'Schließe alle Tabs außer YouTube',
    mute:'Schalte alle anderen Tabs stumm',group:'Gruppiere alle Tabs mit "Search term"'
  },
  fr: {
    settings:'Ouvrez les réglages',help:"Ouvre l'aide",bookmark:'Ajoute cette page à mes favoris',
    closeActive:'Fermez tous les autres onglets',closeDomain:'Fermez tous les onglets sauf YouTube',
    mute:'Coupe le son des autres onglets',group:'Regroupez les onglets contenant "Search term"'
  },
  es: {
    settings:'Abre la configuración',help:'Abre la ayuda',bookmark:'Añade esta página a mis favoritos',
    // "Pestañas" in isolation can be translated as eyelashes.
    closeActive:'Cierra las otras pestañas',closeDomain:'Cierra todas las pestañas del navegador excepto YouTube',
    mute:'Silencia las otras pestañas',group:'Agrupa las pestañas que contienen "Search term"'
  }
};

export function westernCommand(frame: string, lang: Language): Intent | undefined {
  if (!Object.hasOwn(wording,lang) || frame.length > 480 || /[\x01-\x1f\x7f]/u.test(frame) || frame.indexOf('\0') !== frame.lastIndexOf('\0')) return;
  if(lang==='es')return spanishCommand(frame);
  if(lang==='fr')return frenchCommand(frame);
  const text = frame.normalize('NFC').toLocaleLowerCase(lang).replaceAll('’',"'")
    .replace(/[\u00a0\u202f]/gu,' ').trim().replace(/[.!?]$/u,'').trim()
    .replace(/, +/gu,' ').replace(/ +/gu,' ')
    .replace(new RegExp('^(?:' + please + ') ','u'),'')
    .replace(new RegExp(' (?:' + please + ')$','u'),'');
  if (!text || text.split(' ').length > 42) return;
  const literal = text.includes('\0');
  let found: Intent | undefined;
  for (const [intent, pattern] of germanRules) {
    if ((intent === 'group') !== literal || !pattern.test(text)) continue;
    if (found && found !== intent) return;
    found = intent;
  }
  return found;
}

// Only a protected marker may enter the second translation. Never replace
// raw quoted content, or infer a command from an unverified verb or noun.
export function westernWording(masked: string, lang: Language): string {
  if (masked.includes('\0') || masked.length > 480) return masked;
  const intent = westernCommand(masked.replace('"Search term"','\0'),lang);
  return intent ? wording[lang][intent] : masked;
}
