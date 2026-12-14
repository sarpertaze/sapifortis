import type { WebContents } from 'electron';
import { findArxiv, findDoi, findPmid, MAX_EXCERPT, paperText, type Paper } from '../../shared/research-workspace';

type PageAction = 'metadata' | 'highlight' | 'locate' | 'clear';

// This function runs only on explicit user action, in the active document's isolated world.
// Keep all page text here except the chosen excerpt and bounded citation metadata.
function inspectPage(action: PageAction, id: string, quote: string, maximum: number) {
  const root = document.body;
  if (!root) return null;
  const world = window as Window & { researchMarks?: Map<string, Range> };
  const excluded = 'script,style,noscript,template,form,input,textarea,button,dialog,[hidden],[aria-hidden="true"],[contenteditable]';
  const eligible = (node: Node) => node.parentElement && !node.parentElement.closest(excluded);
  let excerpt = '';
  if (action !== 'metadata') {
    const marks = world.researchMarks ??= new Map();
    let range: Range | undefined;
    if (action === 'highlight') {
      const selected = window.getSelection();
      if (!selected?.rangeCount || selected.isCollapsed || selected.rangeCount !== 1) return null;
      range = selected.getRangeAt(0).cloneRange();
      if (!root.contains(range.commonAncestorContainer)) return null;
      const first = range.startContainer;
      const last = range.endContainer;
      const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
      let node = (walker.root.nodeType === Node.TEXT_NODE ? walker.root : walker.nextNode()) as Text | null;
      let count = 0;
      while (node) {
        if (++count > 6000) return null;
        if (range.intersectsNode(node)) {
          if (!eligible(node)) return null;
          const start = node === first ? range.startOffset : 0;
          const end = node === last ? range.endOffset : node.length;
          if (excerpt.length + end - start > maximum) return null;
          excerpt += node.substringData(start, end - start);
        } else if (excerpt) break;
        node = walker.nextNode() as Text | null;
      }
      if (!excerpt.trim()) return null;
    }
    if (action === 'locate') {
      range = marks.get(id);
      if (!range || !root.contains(range.commonAncestorContainer) || range.toString() !== quote) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const chunks: { node: Text; start: number; end: number }[] = [];
        let text = '';
        let node: Text | null;
        while (chunks.length < 12000 && text.length < 500000 && (node = walker.nextNode() as Text | null)) {
          const start = text.length;
          text += eligible(node) ? node.substringData(0, 500000 - text.length) : '\0';
          chunks.push({ node, start, end: text.length });
        }
        const index = text.indexOf(quote);
        if (index < 0) return null;
        const first = chunks.find(item => item.end > index);
        const last = chunks.find(item => item.end >= index + quote.length);
        if (!first || !last) return null;
        range = document.createRange();
        range.setStart(first.node, index - first.start);
        range.setEnd(last.node, index + quote.length - last.start);
        if (range.toString() !== quote) return null;
      }
      const top = range.getBoundingClientRect().top + window.scrollY - window.innerHeight / 3;
      window.scrollTo({ top, behavior: 'instant' });
    }
    if (range) marks.set(id, range);
    else marks.delete(id);
    if (marks.size) CSS.highlights.set('sapifortis-research', new Highlight(...marks.values()));
    else CSS.highlights.delete('sapifortis-research');
    if (action === 'highlight') window.getSelection()?.removeAllRanges();
  }

  const metadata: Record<string, string> = {};
  if (action === 'highlight' || action === 'metadata') {
    const names = ['citation_title', 'citation_doi', 'dc.identifier', 'citation_pmid', 'citation_arxiv_id',
      'citation_author', 'citation_journal_title', 'citation_publication_date', 'citation_date', 'dc.date'];
    for (const meta of Array.from(document.head?.querySelectorAll('meta[name]') ?? []).slice(0, 300)) {
      const name = meta.getAttribute('name')?.toLowerCase() ?? '';
      const value = meta.getAttribute('content')?.slice(0, 360);
      if (!value || !names.includes(name)) continue;
      if (name === 'citation_author' && metadata[name]) {
        if (metadata[name].length + value.length < 340) metadata[name] += ', ' + value;
        else if (!metadata[name].endsWith('…')) metadata[name] += '…';
      } else metadata[name] ??= value;
    }
    // Avoid inferring the current paper's identifiers from its references.
    const walker = document.createTreeWalker(document.querySelector('article,main') ?? root, NodeFilter.SHOW_TEXT);
    let node: Text | null;
    let count = 0;
    let scanned = 0;
    while (count++ < 1200 && scanned < 24000 && (node = walker.nextNode() as Text | null)) {
      if (!eligible(node) || node.parentElement?.closest('nav,footer,[role="doc-bibliography"],#references,.references')) continue;
      const text = node.substringData(0, Math.min(2000, 24000 - scanned));
      scanned += text.length;
      if (!metadata['citation_doi']) {
        const match = /\bdoi\s*:?\s*(?:https?:\/\/doi\.org\/)?(10\.\d{4,9}\/[^\s<>"?#]{1,200})/iu.exec(text);
        if (match) metadata['citation_doi'] = match[1];
      }
      if (!metadata['citation_pmid']) {
        const match = /\bPMID\s*[:#]?\s*([1-9]\d{0,8})\b/iu.exec(text);
        if (match) metadata['citation_pmid'] = match[1];
      }
      if (metadata['citation_doi'] && metadata['citation_pmid']) break;
    }
  }
  return { metadata, excerpt };
}

export async function readResearchPage(contents: WebContents, valid: () => boolean, paper: Paper, action: PageAction,
  id = '', quote = '') {
  const url = contents.getURL();
  const frame = contents.mainFrame;
  const check = () => {
    if (!valid() || contents.isDestroyed() || contents.getURL() !== url || contents.mainFrame !== frame) {
      throw new Error('The page changed. Select the text again.');
    }
  };
  check();
  if (action === 'highlight' || action === 'locate') {
    await contents.insertCSS('::highlight(sapifortis-research){background-color:#ffe174;color:#202124}', { cssOrigin: 'user' });
    check();
  }
  const args = JSON.stringify([action, id, quote, MAX_EXCERPT]);
  const code = '(' + inspectPage.toString() + ')(...' + args + ')';
  const result: ReturnType<typeof inspectPage> = await contents.executeJavaScriptInIsolatedWorld(1003, [{ code }]);
  check();
  if (!result || (action === 'highlight' && (!result.excerpt?.trim() || result.excerpt.length > MAX_EXCERPT))) {
    throw new Error(action === 'locate' ? 'The highlighted text could not be found on this page.'
      : 'Select up to 2,400 characters of page text outside forms.');
  }
  const meta = (key: string) => paperText(result.metadata[key], 360);
  const source: Paper = {
    ...paper,
    title: meta('citation_title') || paper.title,
    doi: findDoi(meta('citation_doi')) ?? findDoi(meta('dc.identifier')) ?? paper.doi,
    pmid: paper.pmid ?? findPmid('PMID ' + meta('citation_pmid')),
    arxiv: paper.arxiv ?? findArxiv(meta('citation_arxiv_id')),
    authors: meta('citation_author') || undefined,
    journal: meta('citation_journal_title') || undefined,
    year: /\b(?:1[5-9]|20)\d{2}\b/u.exec(meta('citation_publication_date') || meta('citation_date') || meta('dc.date'))?.[0],
  };
  return { source, excerpt: result.excerpt };
}
