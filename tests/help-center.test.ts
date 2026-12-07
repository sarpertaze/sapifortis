import assert from 'node:assert/strict';
import test from 'node:test';
import { helpAddress, helpCategories, helpTargetAllowed, helpTopicAddress, helpTopicIds, isHelpTarget,
  shortcutReference, terminalPanelCommands, terminalReference, topicMetadata } from '../src/shared/help';
import { parseAction, terminal } from '../src/main/policy';
import { helpArticles, helpLanguage, searchHelp } from '../src/renderer/help/search';
import { translate } from '../src/renderer/i18n';

test('all help topics have localized content, valid related topics and registered destinations', () => {
  assert.deepEqual(new Set(helpTopicIds.map(id => topicMetadata[id].category)), new Set(helpCategories));
  for (const [language, articles] of Object.entries(helpArticles)) {
    assert.deepEqual(Object.keys(articles).sort(), [...helpTopicIds].sort(), language);
    assert.equal(new Set(Object.values(articles).map(article => article[0])).size, helpTopicIds.length);
    for (const id of helpTopicIds) {
      const [title, summary, terms, steps, outcome] = articles[id];
      assert.ok(title.trim() && summary.trim() && terms.trim() && outcome.trim(), `${language}: ${id}`);
      assert.ok(steps.length > 1 && steps.every(step => step.trim()), `${language}: ${id}`);
      const { related, target } = topicMetadata[id];
      assert.ok(related.every(next => next !== id && helpTopicIds.includes(next)));
      assert.equal(new Set(related).size, related.length);
      if (target) assert.ok(isHelpTarget(target), id);
      assert.equal(helpAddress(helpTopicAddress(id)), id);
    }
    if (language !== 'en') {
      for (const [, label] of [...shortcutReference, ...terminalReference]) assert.notEqual(translate(language, label), label);
    }
  }
});

test('search finds local titles, variants, errors, exact commands and exact shortcuts', () => {
  assert.equal(searchHelp('tr', 'web araması çevrimdışı')[0], 'web-offline');
  assert.equal(searchHelp('tr', 'WEB ARAMASI CEVRIMDISI')[0], 'web-offline');
  for (const language of ['en', 'tr', 'sv'] as const) {
    assert.equal(searchHelp(language, 'HTTP 406')[0], 'translation-download');
    assert.equal(searchHelp(language, 'Ctrl + Shift + T')[0], 'keyboard-shortcuts');
    assert.equal(searchHelp(language, 'F11')[0], 'keyboard-shortcuts');
    assert.equal(searchHelp(language, 'help')[0], 'browser-commands');
    assert.ok(searchHelp(language, 'Chrome Web Store').includes('home-widgets'));
  }
  assert.equal(searchHelp('en', 'reopen closed tab')[0], 'keyboard-shortcuts');
  assert.ok(searchHelp('sv', 'aktivera webbsökning').some(id => id === 'web-offline' || id === 'ai-web-search'));
  assert.deepEqual(searchHelp('sv', 'aktivera webbsökning'), searchHelp('sv', 'aktivera webbso\u0308kning'));
  assert.deepEqual(searchHelp('sv', 'aktivera webbsökning'), searchHelp('sv', 'aktivera webbsokning'));
  assert.equal(searchHelp('tr', 'çeviri dili indir')[0], 'translation-download');
  assert.equal(searchHelp('tr', 'ceviri dili indir')[0], 'translation-download');
  assert.equal(searchHelp('en', '', 'research').length, 2);
  assert.deepEqual(searchHelp('en', 'HTTP 406', 'extensions'), []);
  assert.deepEqual(searchHelp('en', 'qzxjhk27mmpp'), []);
  assert.equal(helpLanguage('ar'), 'en');
});

test('help routes never dispatch arbitrary destinations and Terminal OS retains its commands', () => {
  assert.equal(helpAddress('Sapifortis://Help'), null);
  assert.equal(helpAddress('sapifortis://help/no-such-topic'), 'unavailable');
  assert.equal(helpAddress('sapifortis://help/constructor'), 'unavailable');
  assert.equal(helpAddress('sapifortis://help/../settings'), 'unavailable');
  assert.equal(helpAddress('https://help/site'), undefined);
  assert.equal(parseAction({ type: 'help:open', topic: 'constructor' }), null);
  assert.equal(parseAction({ type: 'help:open', topic: 'model-hub', extra: true }), null);
  assert.equal(parseAction({ type: 'help:target', target: '__proto__' }), null);
  assert.equal(parseAction({ type: 'help:target', target: 'https://example.com' }), null);
  assert.deepEqual(parseAction({ type: 'help:target', target: 'research' }), { type: 'help:target', target: 'research' });
  for (const target of ['research', 'models', 'languages', 'translation', 'updates', 'home', 'sleep', 'backup', 'download-settings'] as const) {
    assert.equal(helpTargetAllowed(target, true), false);
  }
  assert.equal(helpTargetAllowed('downloads', true), true);
  for (const panel of terminalPanelCommands) assert.deepEqual(terminal(panel, 'duckduckgo', []), { type: 'panel', panel });
  assert.deepEqual(terminal('/help', 'duckduckgo', []), { type: 'help:open', topic: 'browser-commands' });
  assert.deepEqual(terminal('memory', 'duckduckgo', []), { type: 'panel', panel: 'resources' });
});
