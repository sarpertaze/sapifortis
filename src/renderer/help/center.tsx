import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { helpCategories, helpTargetAllowed, helpTargets, helpTopicAddress, popularHelpTopics, shortcutReference, terminalReference,
  topicMetadata, type HelpCategory, type HelpTopic } from '../../shared/help';
import type { Snapshot } from '../../shared/contracts';
import { translate, useI18n } from '../i18n';
import { Button, panelNames, type Dispatch } from '../ui';
import { helpArticles, helpLanguage, searchHelp } from './search';

const categories: Record<HelpCategory, string> = {
  setup: 'Installation and updates', home: 'Getting started and Home', tabs: 'Tabs and workspaces', data: 'Bookmarks and local data',
  appearance: 'Appearance and accessibility', downloads: 'Downloads and SADE', privacy: 'Privacy and permissions',
  extensions: 'Extensions and store', ai: 'Models and Sapifortis AI', research: 'AI Web Search',
  translation: 'Translation and languages', tools: 'Reading, media and performance', reference: 'Commands and keyboard',
};
const passThroughLabels = {
  updates: 'Updates', home: 'Customize Home', appearance: 'Appearance', sleep: 'Background tabs', backup: 'Local backup',
  'download-settings': 'Connections and downloads', research: 'Internet access', translation: 'Offline translation',
} as const;

function moveFocus(id: string): void {
  const heading = document.getElementById(id);
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: 'start' });
}

export function HelpCenter({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { language } = useI18n();
  const catalogLanguage = helpLanguage(language);
  const t = (key: string, values?: Record<string, string | number>) => translate(catalogLanguage, key, values);
  const articles = helpArticles[catalogLanguage];
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<HelpCategory>();
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const returnPosition = useRef<{ scroll: number; focus?: string } | null>(null);
  const topic = state.helpTopic === 'unavailable' ? null : state.helpTopic;
  const selected = topic ? topicMetadata[topic] : null;
  const results = searchHelp(catalogLanguage, query, category);
  const hasQuery = Boolean(query.trim());

  useLayoutEffect(() => {
    const panel = root.current?.closest('main');
    if (topic) {
      panel?.scrollTo(0, 0);
      title.current?.focus({ preventScroll: true });
    } else if (panel) {
      const previous = returnPosition.current;
      const opener = previous?.focus && document.getElementById(previous.focus);
      (opener || search.current)?.focus({ preventScroll: true });
      panel.scrollTop = previous?.scroll ?? 0;
      returnPosition.current = null;
    }
  }, [topic, state.helpNavigation]);

  function open(event: MouseEvent<HTMLAnchorElement>, id: HelpTopic) {
    event.preventDefault();
    if (!topic) returnPosition.current = { scroll: root.current?.closest('main')?.scrollTop ?? 0, focus: event.currentTarget.id };
    void dispatch({ type: 'help:open', topic: id });
  }

  function link(id: HelpTopic, prefix: string, className?: string) {
    return <a id={`help-${prefix}-${id}`} href={helpTopicAddress(id)} className={className}
      onClick={event => open(event, id)}>{articles[id][0]}</a>;
  }

  if (topic && selected) {
    const article = articles[topic];
    const target = selected.target;
    const canOpenTarget = target && helpTargetAllowed(target, state.private);
    const targetLabel = canOpenTarget
      ? Object.hasOwn(passThroughLabels, target) ? passThroughLabels[target as keyof typeof passThroughLabels] : panelNames[helpTargets[target].panel][0]
      : undefined;
    const reference = topic === 'browser-commands' ? terminalReference : topic === 'keyboard-shortcuts' ? shortcutReference : null;
    const referenceTitle = topic === 'browser-commands' ? 'Terminal OS' : 'Keyboard shortcuts';
    const longArticle = Boolean(reference || article[3].join(' ').length + article[4].length >= 700);
    return <div ref={root} className="help-center" lang={catalogLanguage}>
      <Button icon="back" onClick={() => void dispatch({ type: 'help:open' })}>{t('Back to help topics')}</Button>
      <article className="help-article section stack" aria-labelledby="help-article-title">
        <header><p className="muted">{t(categories[selected.category])}</p>
          <h2 id="help-article-title" ref={title} tabIndex={-1}>{article[0]}</h2><p>{article[1]}</p>
        </header>
        {longArticle && <nav className="help-inline" aria-label={t('On this page')}>
          <Button onClick={() => moveFocus('help-steps')}>{t('Steps')}</Button>
          {reference && <Button onClick={() => moveFocus('help-reference')}>{t(referenceTitle)}</Button>}
          <Button onClick={() => moveFocus('help-outcome')}>{t('What to expect')}</Button>
        </nav>}
        <section aria-labelledby="help-steps">
          <h3 id="help-steps" tabIndex={-1}>{t('Steps')}</h3>
          <ol className="help-steps">{article[3].map(step => <li key={step}>{step}</li>)}</ol>
        </section>
        {reference && <section aria-labelledby="help-reference">
          <h3 id="help-reference" tabIndex={-1}>{t(referenceTitle)}</h3>
          <dl className="help-reference">
            {reference.map(([input, meaning]) => <div key={input}>
              <dt dir="ltr">{topic === 'browser-commands' ? <code>{input}</code> : <kbd>{input}</kbd>}</dt>
              <dd>{t(meaning)}</dd>
            </div>)}
          </dl>
        </section>}
        <section aria-labelledby="help-outcome">
          <h3 id="help-outcome" tabIndex={-1}>{t('What to expect')}</h3><p>{article[4]}</p>
        </section>
        {canOpenTarget && targetLabel && <div className="help-inline">
          <Button className="primary" onClick={() => void dispatch({ type: 'help:target', target })}>
            {t('Open {destination}', { destination: t(targetLabel) })}
          </Button>
        </div>}
        <nav aria-label={t('Related topics')}>
          <h3>{t('Related topics')}</h3>
          <ul className="help-link-list">{selected.related.map(id => <li key={id}>{link(id, 'related')}</li>)}</ul>
        </nav>
      </article>
    </div>;
  }

  return <div ref={root} className="help-center stack" lang={catalogLanguage}>
    {state.helpTopic === 'unavailable' && <p role="status">{t('This help topic could not be found. Search or choose a topic below.')}</p>}
    {catalogLanguage === 'en' && !['en', 'en-US'].includes(language) &&
      <p className="muted">{t('Help is available in English, Turkish and Swedish.')}</p>}
    <div role="search" aria-label={t('Help Center')} className="help-search">
      <label htmlFor="help-query">{t('Search help')}</label>
      <input id="help-query" className="field" ref={search} type="search" value={query} maxLength={160} autoComplete="off" spellCheck={false}
        placeholder={t('Try HTTP 406 or Ctrl+Shift+T')} onChange={event => setQuery(event.target.value)} />
      {hasQuery && <Button onClick={() => { setQuery(''); search.current?.focus(); }}>{t('Clear search')}</Button>}
    </div>
    {!hasQuery && !category && <section className="section" aria-labelledby="help-popular">
      <h2 id="help-popular">{t('Popular topics')}</h2>
      <ul className="help-links">{popularHelpTopics.map(id => <li key={id}>{link(id, 'popular', 'help-tile')}</li>)}</ul>
      <ul className="help-link-list">
        <li>{link('browser-commands', 'reference')}</li>
        <li>{link('keyboard-shortcuts', 'reference')}</li>
      </ul>
    </section>}
    <section className="help-results stack" aria-labelledby="help-results-title">
      <div className="help-inline help-filter">
        <h2 id="help-results-title">{t(hasQuery ? 'Search results' : 'Topics')}</h2>
        <label>{t('Category')} <select className="field" value={category ?? ''} onChange={event => setCategory((event.target.value || undefined) as HelpCategory | undefined)}>
          <option value="">{t('All categories')}</option>
          {helpCategories.map(id => <option key={id} value={id}>{t(categories[id])}</option>)}
        </select></label>
      </div>
      {hasQuery && <p className="muted" role="status">{results.length === 0
        ? t('No topics found. Try a shorter term or choose a different category.')
        : t(results.length === 1 ? '1 topic found' : '{count} topics found', { count: results.length })}</p>}
      <ul className="help-links">
        {results.map(id => <li key={id} className="help-result">
          {link(id, 'result')}<p>{articles[id][1]}</p><span className="muted">{t(categories[topicMetadata[id].category])}</span>
        </li>)}
      </ul>
    </section>
  </div>;
}
