import type { WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { websiteDisplayUrl } from './policy';

// Serialized into Chromium's isolated world. A single-use cursor belongs to this
// document, so changing tabs or reloading cannot append text from another page.
function extract(continuation: string | null, next: string) {
  type Block = { element: Element; text: string };
  type Cursor = { id: string; url: string; walk: TreeWalker; offset: number; pending?: Block; page: number };
  const world = window as Window & { sapifortisReader?: Cursor };
  const root = document.querySelector('article, main, [role="main"]') || document.body;
  const prior = continuation ? world.sapifortisReader : undefined;
  if (!root || (continuation && (!prior || prior.id !== continuation || prior.url !== location.href ||
    prior.walk.root !== root || !root.contains(prior.walk.currentNode) || (prior.pending && !root.contains(prior.pending.element))))) {
    return null;
  }
  delete world.sapifortisReader;
  const excluded = 'script,style,noscript,template,form,input,textarea,button,nav,footer,dialog,[hidden],[aria-hidden="true"],[contenteditable]';
  const structure = 'h1,h2,h3,h4,blockquote,li,p,pre,figcaption,td,dd,dt';
  const walk = prior?.walk ?? document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = (prior ? walk.currentNode : walk.nextNode()) as Text | null;
  let offset = prior?.offset ?? 0;
  let pending = prior?.pending;
  const blocks: [string, string][] = [];
  let budget = 32000 - (pending?.text.length ?? 0);
  let remainingNodes = 6000;
  function commit(block: Block) {
    const tag = block.element.tagName;
    if (block.text.trim()) blocks.push([/^H[1-4]$/.test(tag) ? tag.toLowerCase() : 'p', block.text.trim()]);
  }
  while (node && remainingNodes-- > 0) {
    const parent: Element | null = node.parentElement;
    if (parent && !parent.closest(excluded) && node.length > offset) {
      const element = parent.closest(structure) ?? parent;
      if (pending && pending.element !== element) {
        commit(pending);
        pending = undefined;
        budget -= 2;
        if (blocks.length >= 450) break;
      }
      const separator = pending && offset === 0 ? ' ' : '';
      if (budget <= separator.length) break;
      const part = node.substringData(offset, Math.min(2400, budget - separator.length));
      budget -= part.length + separator.length;
      if (part.trim() || pending) {
        pending ??= { element, text: '' };
        pending.text += separator + part;
      }
      offset += part.length;
      if (offset < node.length) continue;
    }
    offset = 0;
    node = walk.nextNode() as Text | null;
  }
  let limited = false;
  if (pending && !node) commit(pending);
  // Defer the unfinished paragraph. An exceptionally long single paragraph
  // can only be split at a sentence boundary, never at an arbitrary character.
  if (pending && node && !blocks.length && budget <= 1) {
    let end = 0;
    for (const match of pending.text.matchAll(/[.!?。！？][”’"')\]]*(?=\s)/gu)) end = match.index + match[0].length;
    if (end) {
      commit({ element: pending.element, text: pending.text.slice(0, end) });
      pending.text = pending.text.slice(end);
    } else limited = true;
  }
  const page = (prior?.page ?? 0) + 1;
  if (node && page >= 64) limited = true;
  if (node && !limited) world.sapifortisReader = { id: next, url: location.href, walk, offset, pending, page };
  return { blocks, more: !!node && !limited, limited };
}

const escapeText = (value: string) => value.replace(/[&<>]/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!);

export async function readArticle(contents: WebContents, recheck: () => boolean, continuation?: unknown) {
  if (continuation !== undefined && (typeof continuation !== 'string' || !/^[a-f0-9-]{36}$/u.test(continuation))) {
    throw new Error('Invalid Reader continuation.');
  }
  const url = contents.getURL();
  const display = websiteDisplayUrl(url);
  if (!display) throw new Error('Reader requires a web document.');
  const frame = contents.mainFrame;
  const next = randomUUID();
  const code = `(${extract.toString()})(${JSON.stringify(continuation ?? null)},${JSON.stringify(next)})`;
  const raw: ReturnType<typeof extract> = await contents.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
  if (!recheck() || contents.isDestroyed() || contents.getURL() !== url || contents.mainFrame !== frame) {
    throw new Error('The active document changed while opening Reader.');
  }
  if (!raw || !Array.isArray(raw.blocks)) throw new Error('The page changed. Reopen Reader to continue.');
  let budget = 32000;
  const blocks: { tag: string; value: string }[] = [];
  for (const block of raw.blocks.slice(0, 450)) {
    if (!Array.isArray(block) || typeof block[1] !== 'string') continue;
    const value = block[1].trim();
    if (!value) continue;
    budget -= value.length + (blocks.length ? 2 : 0);
    if (budget < 0) throw new Error('Reader could not extract a readable document.');
    const tag = typeof block[0] === 'string' && /^h[1-4]$/u.test(block[0]) ? block[0] : 'p';
    blocks.push({ tag, value });
  }
  if (!blocks.length && !raw.more && !raw.limited && !continuation) throw new Error('Reader found no readable text.');
  return {
    title: contents.getTitle().slice(0, 220), url: display,
    ...(raw.more === true ? { continuation: next } : {}),
    ...(raw.limited === true ? { limited: true } : {}),
    text: blocks.map((block) => block.value).join('\n\n'),
    html: blocks.map(({ tag, value }) => `<${tag}>${escapeText(value)}</${tag}>`).join('\n'),
  };
}
