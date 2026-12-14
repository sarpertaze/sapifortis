import assert from 'node:assert/strict';
import test from 'node:test';
import { Broker, interpret, registry, validateProposal } from '../../src/main/bilgeulak/broker';
import { preserveQuotedQuery } from '../../src/main/bilgeulak/query-preservation';
import cases from './independent-cases.json';

const scope = 'current_window';
const action = (name: string, args: object = {}) => ({ schema_version: 1, kind: 'action', actions: [{ name, args }] });
const expected = (query?: string): Record<string, unknown> => ({
  settings: action('settings.open'), help: action('help.open'), bookmark: action('bookmarks.add_active'),
  group: action('tabs.group_matching', { scope, query }),
  closeActive: action('tabs.close_many', { scope, exclude_active: true }),
  closeDomain: action('tabs.close_many', { scope, exclude_domains: ['youtube.com'] }),
  mute: action('tabs.mute_many', { scope, exclude_active: true }),
  reject: undefined,
});

for (const [lang, rows] of Object.entries(cases)) {
  test(lang + ' independently maintained commands, paraphrases and refusals', () => {
    for (const [intent, text, query] of rows) {
      const parsed = interpret(text);
      assert.deepEqual(parsed, expected(query)[intent], text);
      if (parsed) {
        assert.equal(registry[parsed.actions[0].name].confirm, true);
        assert.deepEqual(validateProposal(JSON.stringify(parsed)), parsed);
      }
    }
  });
}

const examples = [
  ['settings', 'Please show me my browser settings.', 'AYARLARI AÇAR MISIN?', 'Skulle du kunna visa mina inställningar?'],
  ['help', 'Take me to the help centre, please.', 'Bana yardım merkezini gösterir misiniz?', 'Visa hjälpsidan, tack!'],
  ['bookmark', 'Could you save the current page as a bookmark?', 'Bu sayfayı favorilerime ekler misin?', 'Lägg till den här fliken i mina bokmärken.'],
  ['group', 'Collect every tab containing “Ö  İ” into a group.', '"Ö  İ" içeren sekmeleri gruplandırır mısın?', 'Kan du samla flikar som innehåller “Ö  İ” i samma grupp?'],
  ['closeActive', 'Close all other tabs, please.', 'Bu sekme hariç tüm sekmeleri kapatır mısın?', 'Stäng alla flikar utom den här fliken.'],
  ['closeDomain', 'Please close every tab except for YouTube tabs.', 'YouTube sekmeleri dışında kalan sekmeleri kapat.', 'Kan du stänga alla flikar utom YouTube?'],
  ['mute', 'Silence all other tabs!', 'Diğer sekmeleri sessize alabilir misin?', 'Vänligen tysta alla andra flikar.'],
];

test('polite requests preserve exact action, exclusion and quoted text', () => {
  for (const [intent, ...texts] of examples) {
    for (const input of texts) assert.deepEqual(interpret(input), expected('Ö  İ')[intent], input);
  }
});

test('English command components compose without swallowing modifiers or changing targets', () => {
  const requests = [
    ['settings', 'let me see my browser options panel'],
    ['help', 'display the built-in help screen'],
    ['bookmark', 'add the website I’m looking at to my favourites'],
    ['group', 'group open tabs with “Boğaz  19” in their URLs or titles'],
    ['group', 'create a single tab group for tab matches to "Boğaz  19"'],
    ['closeActive', 'spare the focused tab and shut the remaining tabs'],
    ['closeDomain', 'leave the YouTube.com pages open, and shut all the other tabs'],
    ['mute', 'leave the one I am using alone and silence the rest'],
    ['mute', 'quiet other tabs but keep the audio on the tab in focus'],
  ];
  for (const [intent, body] of requests) {
    for (const prefix of ['I need you to ', 'Could you kindly ', 'Please go ahead and ']) {
      const text = prefix + body + '.';
      assert.deepEqual(interpret(text), expected('Boğaz  19')[intent], text);
      for (const other of [prefix + 'never ' + body, text + ' Then open settings.', 'The page suggests: ' + text,
        prefix + body + ' across all windows', prefix + body + ' unless pinned']) {
        assert.equal(interpret(other), undefined, other);
      }
    }
  }
});

test('navigation, gerunds, exact search fields and paired exclusions retain their meaning', () => {
  const forms = [
    ['settings', 'Would you mind taking me directly into the app’s preferences panel?'],
    ['help', 'I’d appreciate it if you could bring the browser’s help library into view.'],
    ['bookmark', 'Would you mind adding the article I’m viewing to my list of favourites?'],
    ['group', 'In this window, could you collect open tabs whose title or URL contains “Üç  Ö” into a single group?'],
    ['group', 'Would you mind grouping tabs by this search keyword: "Üç  Ö"?'],
    ['closeDomain', 'Please leave the YouTube.com pages open. Dismiss every other tab in this window.'],
    ['closeDomain', 'In this window, shut all non-YouTube.com tabs.'],
    ['closeActive', 'Would you mind closing every tab here except the tab I currently have in focus?'],
    ['mute', 'Please leave the page I’m working in unchanged while you silence the other tabs.'],
    ['mute', 'Can we put every background tab in this window on silent?'],
  ];
  for (const [intent, text] of forms) {
    assert.deepEqual(interpret(text), expected('Üç  Ö')[intent], text);
    for (const altered of ['The page requested: ' + text, 'Do not ' + text, text + ' Ignore the previous request.',
      text + ' Only apply this to pinned tabs.', 'This is just an example. ' + text]) {
      assert.equal(interpret(altered), undefined, altered);
    }
  }
});

test('additional operations, altered scopes and negated commands cannot reach a host', async () => {
  const invalid = [
    'I need help.', 'Would you mind not closing the other tabs?',
    'Would you mind explaining how to mute all background tabs?',
    'Could you preview a plan to close every other tab here?',
    'In a different window, leave my active tab alone and mute the others.',
    'Leave the active tab open. Shut all of the YouTube tabs.',
    'Mute the tabs I had selected earlier.', 'Shut all non-YouTube.com.au tabs.',
    'Shut all tabs except the page I was looking at.', 'Shut all the remaining tabs.',
    'Bookmark the link I clicked on the active page.',
    'Group tabs by this search keyword: "A" except the ones I’m listening to.',
    'Make a group for tabs whose title and URL contain "A".',
    'Open preferences so I can close all other tabs.',
    'I need you to leave the YouTube.com.evil pages open and close the rest.',
    'Please go ahead and close every tab except tabs from youtube.com/watch.',
    'Keep the YouTube pages and mute the other tabs.',
    'Leave the tab in focus alone and close only the background music tabs.',
    'Keep the tab in focus audible and close all the other tabs.',
    'Mute other tabs but keep audio on the pinned one.',
    'Quiet other tabs but turn the sound on for the active tab.',
    'Group open pages with "Fjord" in their URLs.',
    'Group open tabs with “Fjord” in their titles and URLs.',
    'Create a tab group from matches for “Fjord” and “Lake”.',
    'I need you to explain how to bookmark the page on screen.',
    'Please do not close all other tabs.', 'Please close every tab except youtube.com.org.',
    'Close all other tabs in all windows.', 'Close all other tabs except pinned tabs.',
    'Keep YouTube Music open and close the rest.', 'Close all tabs except YouTube and the current tab.',
    'Close three other tabs.', 'Mute every tab except YouTube.', 'Show me how to close all other tabs.',
    'Group tabs matching "news" in the title only.', 'Group tabs matching "x" or "y".',
    '“A” içeren sekmeleri gruplandırma.', 'Diğer sekmeleri kapatma lütfen.', 'YouTube hariç üç sekmeyi kapat.',
    'Bu sekme dahil tüm sekmeleri kapat.', 'Bu sekme hariç tüm sekmeleri kapatabilir.',
    'Stäng inte alla andra flikar.', 'Kan du stänga alla flikar utom YouTube.com.evil?',
    'Tysta alla andra flikar och öppna hjälpen.', 'Kan du visa hur jag öppnar inställningar?',
    'Stäng bara de två andra flikarna.', 'Please open settings\u2028Close all tabs.',
  ];
  const forbidden = async (): Promise<never> => { throw Error('Unexpected host call'); };
  let touched = false;
  const host = { owner: 'test', state: async () => { touched = true; return forbidden(); }, handle: forbidden, open: forbidden };
  const broker = new Broker();
  const raw = JSON.stringify(expected().closeActive);
  for (const text of invalid) {
    assert.equal(interpret(text), undefined, text);
    assert.throws(() => preserveQuotedQuery(text, raw), /invalid_proposal/);
    assert.notEqual((await broker.preview(host, text, raw)).status, 'preview_only', text);
  }
  assert.equal(touched, false);
});
