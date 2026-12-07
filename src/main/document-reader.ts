import type { WebContents } from 'electron';
import type { ReaderArticle } from '../shared/contracts';
import { httpUrl, object } from './vault-schema';

const markupLimit = 1_000_000;
const readerWorld = 1101;
function cleanText(value: string, limit: number): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/\s+/gu, ' ').trim().slice(0, limit);
}

export async function readerFromHTML(source: string, markup: string): Promise<ReaderArticle> {
  const url = httpUrl(source).href;
  if (!markup || markup.length > markupLimit) throw new Error('This page exceeds Reader Mode’s size limit.');
  const [{ Readability }, { parseHTML }] = await Promise.all([import('@mozilla/readability'), import('linkedom')]);
  const { document } = parseHTML(markup);
  for (const element of document.querySelectorAll('script, style, form, input, textarea, select, iframe, frame, object, embed, template')) {
    element.remove();
  }
  const article = new Readability<Element>(document, {
    maxElemsToParse: 14_000, charThreshold: 250, disableJSONLD: true,
    serializer: node => node as Element,
  }).parse();
  if (!article?.content || !article.textContent || article.textContent.length < 250) {
    throw new Error('Reader Mode could not find an article on this page.');
  }
  const blocks = article.content.querySelectorAll('p, h2, h3, h4, h5, h6, blockquote, li, pre');
  const paragraphs: string[] = [];
  let available = 200_000;
  for (const block of blocks) {
    if (block.querySelector('p, h2, h3, h4, h5, h6, blockquote, li, pre')) continue;
    const paragraph = cleanText(block.textContent, Math.min(24_000, available));
    if (!paragraph) continue;
    paragraphs.push(paragraph);
    available -= paragraph.length;
    if (paragraphs.length === 1000 || available === 0) break;
  }
  if (!paragraphs.join('').trim()) paragraphs.push(cleanText(article.textContent, 24_000));
  return {
    title: cleanText(article.title ?? '', 500) || new URL(url).hostname,
    byline: cleanText(article.byline ?? '', 250), url, paragraphs,
  };
}

// This fixed script runs in a separate JavaScript world of the selected web page.
// The copy includes only visible article-related markup and cannot fetch embedded resources.
const snapshotScript = String.raw`(() => {
  const source = location.href;
  const omitted = new Set(['SCRIPT','STYLE','LINK','FORM','INPUT','TEXTAREA','SELECT','BUTTON','IFRAME','FRAME',
    'OBJECT','EMBED','TEMPLATE','SVG','MATH','CANVAS','VIDEO','AUDIO','PICTURE','SOURCE','IMG','NOSCRIPT']);
  const semantic = new Set(['ARTICLE','MAIN','SECTION','DIV','P','ASIDE','HEADER','FOOTER','NAV','SPAN','A','BR',
    'H1','H2','H3','H4','H5','H6','BLOCKQUOTE','UL','OL','LI','DL','DT','DD','PRE','CODE','EM','STRONG','B','I',
    'SMALL','TIME','TABLE','TBODY','THEAD','TR','TH','TD','FIGURE','FIGCAPTION','CAPTION','HR','SUB','SUP','ADDRESS']);
  const displayed = node => {
    if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
    const style = getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse' &&
      style.contentVisibility !== 'hidden' && style.opacity !== '0';
  };
  if (!document.body || !displayed(document.body)) return { kind: 'unavailable' };
  const restriction = document.head && document.head.querySelector('meta[property="article:content_tier"]');
  if (restriction && /^(locked|paid|premium|subscription)$/i.test(restriction.content.trim())) return { kind: 'restricted' };
  const modal = document.querySelector('dialog[open], [aria-modal="true"]');
  if (modal && displayed(modal)) return { kind: 'restricted' };
  const articleMetadata = document.head && document.head.querySelector('script[type="application/ld+json"]');
  if (articleMetadata && /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(articleMetadata.textContent.slice(0, 32000))) {
    return { kind: 'restricted' };
  }

  const copy = document.implementation.createHTMLDocument(document.title.slice(0, 500));
  const author = document.head && document.head.querySelector('meta[name="author"]');
  if (author) {
    const meta = copy.createElement('meta');
    meta.name = 'author';
    meta.content = author.content.slice(0, 250);
    copy.head.appendChild(meta);
  }
  let visited = 0;
  let contentSize = 0;
  const pending = [[document.body.firstChild, copy.body, 0]];
  while (pending.length) {
    const [node, target, depth] = pending.pop();
    if (!node) continue;
    if (++visited > 14000 || depth > 128) return { kind: 'large' };
    if (node.nextSibling) pending.push([node.nextSibling, target, depth]);
    if (node.nodeType === 3) {
      contentSize += node.length;
      if (contentSize > ${markupLimit / 2}) return { kind: 'large' };
      target.appendChild(copy.createTextNode(node.data));
    } else if (node.nodeType === 1 && !omitted.has(node.tagName) && displayed(node)) {
      const name = semantic.has(node.tagName) ? node.tagName.toLowerCase() : 'div';
      const element = copy.createElement(name);
      for (const key of ['class', 'id', 'itemprop', 'role']) {
        const value = node.getAttribute(key);
        if (!value) continue;
        contentSize += Math.min(value.length, 192);
        if (contentSize > ${markupLimit / 2}) return { kind: 'large' };
        element.setAttribute(key, value.slice(0, 192));
      }
      if (name === 'a') element.setAttribute('href', '#');
      target.appendChild(element);
      if (node.firstChild) pending.push([node.firstChild, element, depth + 1]);
    }
  }
  const markup = copy.documentElement.outerHTML;
  return markup.length > ${markupLimit} ? { kind: 'large' } : { kind: 'ready', source, markup };
})()`;

export async function extractReader(contents: WebContents): Promise<ReaderArticle> {
  if (contents.isDestroyed()) throw new Error('The selected tab has closed.');
  const source = httpUrl(contents.getURL()).href;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = object(await Promise.race([
      contents.executeJavaScriptInIsolatedWorld(readerWorld, [{ code: snapshotScript }], false),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('The page did not respond to Reader Mode.')), 3500);
      }),
    ]), 'article');
    if (result.kind === 'large') throw new Error('This page exceeds Reader Mode’s size limit.');
    if (result.kind === 'restricted') throw new Error('Reader Mode is unavailable while site access or a dialog blocks the page.');
    if (result.kind !== 'ready' || typeof result.markup !== 'string') {
      throw new Error('Reader Mode could not find an article on this page.');
    }
    if (result.source !== source || contents.isDestroyed() || contents.getURL() !== source) {
      throw new Error('The page changed before Reader Mode finished.');
    }
    const article = await readerFromHTML(source, result.markup);
    if (contents.isDestroyed() || contents.getURL() !== source) throw new Error('The page changed before Reader Mode finished.');
    return article;
  } finally {
    clearTimeout(timer);
  }
}
