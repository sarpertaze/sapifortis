import {
  app,
  clipboard,
  ClipboardItem,
  dialog,
  type BaseWindow,
  type ContextMenuParams,
  type MenuItemConstructorOptions as Item,
  type WebContents,
} from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pageZoomLabels } from '../../shared/page-zoom-copy';
import { localLabel } from '../../shared/local-ai-copy';
import { appDialogs } from './app-dialog';
import { menuLabel, type menuLabels } from './page-menu-copy';
import { contextMedia } from './context-media';
import { httpUrl, searchDestination, type SearchProvider } from './policy';

type OpenMode = 'background' | 'foreground' | 'split' | 'window' | 'private' | 'isolated';
interface MenuHost {
  window: BaseWindow;
  page: WebContents;
  locale: string;
  search: SearchProvider;
  zoom: number;
  web: boolean;
  regular: boolean;
  isolated: boolean;
  activeTab: boolean;
  canOpen: boolean;
  canSplit: boolean;
  extensions: Item[];
  valid(): boolean;
  open(url: string, mode: OpenMode): void | Promise<unknown>;
  saveLink(url: string): unknown;
  copyClean(url: string): void;
  command(name: string, payload?: Record<string, unknown>): void;
  tabAction(action: string): void;
}

const plain = (text: string) => text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').trim();
const menuText = (text: string) => plain(text).replaceAll('&', '&&');
function groups(...blocks: Item[][]): Item[] {
  const result: Item[] = [];
  for (const block of blocks) {
    if (!block.length) continue;
    if (result.length) result.push({ type: 'separator' });
    result.push(...block);
  }
  return result;
}

export function pageMenu(host: MenuHost, p: ContextMenuParams): Item[] {
  const { page, locale, valid, activeTab, regular, web } = host;
  const t = (key: keyof typeof menuLabels) => menuLabel(locale, key);
  const action = (id: string, label: string, run: () => unknown, enabled = true, accelerator?: string): Item => ({
    id,
    label,
    enabled,
    accelerator,
    registerAccelerator: false,
    click: async () => {
      if (!enabled || !valid()) return;
      try {
        await run();
      } catch {
        if (valid())
          await appDialogs.showMessageBox(host.window, {
            type: 'warning',
            title: 'Sapifortis',
            message: label,
            detail: t('This action is unavailable for the current content.'),
            buttons: [t('OK')],
          });
      }
    },
  });
  const submenu = (id: string, label: string, items: Item[]): Item => ({ id, label, submenu: items });
  const copy = (id: string, label: string, value: string) => action(id, label, () => clipboard.writeText(value));
  const open = (id: string, label: string, target: URL, mode: OpenMode) =>
    action(id, label, () => host.open(target.href, mode), mode === 'window' || mode === 'private' || host.canOpen);
  const password = p.formControlType === 'input-password';
  const selected = !password && p.selectionText.trim();
  const link = !password && httpUrl(p.linkURL);
  const src = httpUrl(p.srcURL);
  const main = p.frame === page.mainFrame;
  const flags = p.editFlags;
  const edit: Item[] = [],
    text: Item[] = [],
    links: Item[] = [],
    media: Item[] = [],
    ai: Item[] = [];
  const inspect = web ? [action('inspect', t('Inspect'), () => page.inspectElement(p.x, p.y))] : [];

  if (p.isEditable) {
    const spelling: Item[] = [];
    if (!password && p.spellcheckEnabled && p.misspelledWord) {
      for (const word of p.dictionarySuggestions.slice(0, 5)) {
        spelling.push(action('spell-' + spelling.length, menuText(word), () => page.replaceMisspelling(word)));
      }
      if (regular)
        spelling.push(
          action('dictionary', t('Add to dictionary'), () =>
            page.session.addWordToSpellCheckerDictionary(p.misspelledWord),
          ),
        );
    }
    edit.push(
      ...groups(
        spelling,
        [
          action('undo', t('Undo'), () => page.undo(), flags.canUndo, 'Ctrl+Z'),
          action('redo', t('Redo'), () => page.redo(), flags.canRedo, 'Ctrl+Y'),
        ],
        [
          action('cut', t('Cut'), () => page.cut(), !password && flags.canCut, 'Ctrl+X'),
          action('copy', t('Copy'), () => page.copy(), !password && flags.canCopy, 'Ctrl+C'),
          action('paste', t('Paste'), () => page.paste(), flags.canPaste, 'Ctrl+V'),
          action(
            'plain',
            t('Paste as plain text'),
            () => page.pasteAndMatchStyle(),
            flags.canPaste,
            'Ctrl+Shift+V',
          ),
          action('delete', t('Delete'), () => page.delete(), flags.canDelete),
          action('all', t('Select all'), () => page.selectAll(), flags.canSelectAll, 'Ctrl+A'),
        ],
      ),
    );
  }
  if (password) return edit;

  if (selected) {
    if (!p.isEditable) {
      text.push(
        action('copy', t('Copy'), () => page.copy(), true, 'Ctrl+C'),
        copy('copy-text', t('Copy as plain text'), p.selectionText),
      );
    }
    const short = Array.from(plain(selected.slice(0, 80)));
    const sample = '“' + menuText(short.slice(0, 32).join('')) + (short.length > 32 ? '…' : '') + '”';
    const engine = { google: 'Google', bing: 'Bing', duckduckgo: 'DuckDuckGo', brave: 'Brave' }[host.search];
    if (web)
      text.push(
        open(
          'search',
          t('Search with {engine}').replace('{engine}', engine) + ' ' + sample,
          searchDestination(selected.slice(0, 1800).replace(/[\ud800-\udfff]/gu, ''), host.search),
          'foreground',
        ),
      );
    if (activeTab && selected.length <= 4000)
      text.push(
        action('translate', t('Translate selection offline…'), () =>
          host.command('translate-selection', { selection: selected }),
        ),
      );
    const address = httpUrl(selected);
    if (web && address && !/\s/u.test(selected) && /^https?:\/\//i.test(selected))
      text.push(open('open-selection', t('Go to selected address'), address, 'foreground'));
  }

  if (link && web) {
    links.push(open('link-tab', t('Open link in new tab'), link, 'background'));
    if (host.canSplit) links.push(open('link-split', t('Open link in split view'), link, 'split'));
    if (!host.isolated) links.push(open('link-window', t('Open link in new window'), link, 'window'));
    if (regular) links.push(open('link-private', t('Open link in private window'), link, 'private'));
    links.push(
      open('link-isolate', t('Open in isolated tab'), link, 'isolated'),
      action('link-save', t('Save link as…'), () => host.saveLink(link.href)),
      copy('link-address', t('Copy link address'), link.href),
      action('link-clean', t('Copy clean link'), () => host.copyClean(link.href)),
    );
    if (p.linkText?.trim()) links.push(copy('link-text', t('Copy link text'), p.linkText));
  }

  if (p.mediaType === 'image' || p.mediaType === 'canvas') {
    const image = p.hasImageContents || p.mediaType === 'canvas';
    if (src && web) {
      media.push(
        open('image-tab', t('Open image in new tab'), src, 'background'),
        action('image-save', t('Save image as…'), () => page.downloadURL(src.href)),
      );
    } else if (image && main) {
      media.push(
        action('image-png', t('Save image as PNG…'), async () => {
          const data = await contextMedia(page, p, 'png');
          const prefix = 'data:image/png;base64,';
          if (typeof data !== 'string' || !data.startsWith(prefix)) throw Error();
          if (!valid()) return;
          const pick = await dialog.showSaveDialog(host.window, {
            title: t('Save image as PNG…'),
            defaultPath: path.join(app.getPath('downloads'), 'image.png'),
            filters: [{ name: 'PNG', extensions: ['png'] }],
            properties: ['showOverwriteConfirmation'],
          });
          if (!pick.canceled && pick.filePath && valid()) {
            if (path.extname(pick.filePath).toLowerCase() !== '.png') throw Error();
            await writeFile(pick.filePath, Buffer.from(data.slice(prefix.length), 'base64'));
          }
        }),
      );
    }
    if (image) media.push(action('image-copy', t('Copy image'), () => page.copyImageAt(p.x, p.y)));
    if (src && web) media.push(copy('image-address', t('Copy image address'), src.href));
    if (p.altText?.trim()) media.push(copy('image-alt', t('Copy alt text'), p.altText));
    if (image && main)
      media.push(
        action('image-info', t('Image information'), async () => {
          const size = await contextMedia(page, p, 'info');
          if (!valid()) return;
          const info = [size, src?.hostname, plain(p.altText || p.titleText || '').slice(0, 300)].filter(Boolean);
          if (!info.length) throw Error();
          await appDialogs.showMessageBox(host.window, {
            type: 'info',
            title: 'Sapifortis',
            message: t('Image information'),
            detail: info.join('\n'),
            buttons: [t('OK')],
          });
        }),
      );
  }
  if (p.mediaType === 'video' || p.mediaType === 'audio') {
    const video = p.mediaType === 'video';
    const f = p.mediaFlags;
    const run = async (op: Parameters<typeof contextMedia>[2], rate?: number) => {
      if (!(await contextMedia(page, p, op, rate))) throw Error();
    };
    if (main && !f.inError) {
      media.push(action('play', f.isPaused ? t('Play') : t('Pause'), () => run(f.isPaused ? 'play' : 'pause')));
      if (f.hasAudio) media.push(action('mute', f.isMuted ? t('Unmute') : t('Mute'), () => run('mute')));
      if (f.canLoop)
        media.push({ ...action('loop', t('Loop'), () => run('loop')), type: 'checkbox', checked: f.isLooping });
      if (f.canToggleControls)
        media.push({
          ...action('controls', t('Show controls'), () => run('controls')),
          type: 'checkbox',
          checked: f.isControlsVisible,
        });
      media.push(
        submenu(
          'speed',
          t('Playback speed'),
          [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((rate) =>
            action('speed-' + rate, rate.toLocaleString(locale) + '×', () => run('speed', rate)),
          ),
        ),
      );
      if (video && f.canShowPictureInPicture)
        media.push(
          action('pip', f.isShowingPictureInPicture ? t('Exit picture in picture') : t('Picture in picture'), () =>
            run('pip'),
          ),
        );
    }
    if (src && web) {
      media.push(
        open('media-tab', video ? t('Open video in new tab') : t('Open audio in new tab'), src, 'background'),
      );
      if (f.canSave)
        media.push(
          action('media-save', video ? t('Save video as…') : t('Save audio as…'), () =>
            page.downloadURL(src.href),
          ),
        );
      media.push(copy('media-address', video ? t('Copy video address') : t('Copy audio address'), src.href));
    }
  }

  if (regular && activeTab && web && !p.isEditable) {
    const tasks = selected
      ? ['Explain', 'Summarize', 'Rewrite', 'Translate', 'Ask about selection']
      : ['Summarize', 'Key points', 'Ask about page'];
    ai.push(
      submenu(
        'local-ai',
        localLabel(locale, 'Local AI') ?? 'Local AI',
        tasks.map((task) =>
          action('ai-' + task, localLabel(locale, task) ?? task, () =>
            host.command('local-ai-context', { task, selection: p.selectionText.trim().slice(0, 4001) }),
          ),
        ),
      ),
    );
  }

  const navigation = [
    action(
      'back',
      t('Back'),
      () => page.navigationHistory.goBack(),
      page.navigationHistory.canGoBack(),
      'Alt+Left',
    ),
    action(
      'forward',
      t('Forward'),
      () => page.navigationHistory.goForward(),
      page.navigationHistory.canGoForward(),
      'Alt+Right',
    ),
    action('reload', t('Reload'), () => page.reload(), true, 'Ctrl+R'),
  ];
  const { zoom } = host;
  const labels = pageZoomLabels(locale);
  const tools: Item[] = [
    submenu('zoom', labels.title + '  ' + zoom + '%', [
      action('zoom-in', labels.in, () => host.tabAction('zoom-in'), zoom < 250, 'Ctrl+Plus'),
      action('zoom-out', labels.out, () => host.tabAction('zoom-out'), zoom > 50, 'Ctrl+-'),
      action('zoom-reset', labels.reset, () => host.tabAction('zoom-reset'), zoom !== 100, 'Ctrl+0'),
    ]),
  ];
  if (activeTab) {
    if (web && regular)
      tools.push(action('bookmark', t('Bookmark this page'), () => host.command('bookmark'), true, 'Ctrl+D'));
    tools.push(action('find', t('Find on page'), () => host.command('find'), true, 'Ctrl+F'));
    if (web) tools.push(action('reader', t('Open in Reader'), () => host.command('reader'), true, 'F9'));
  }
  if (web)
    tools.push(
      copy('address', t('Copy page address'), page.getURL()),
      action('save-page', t('Save page as…'), async () => {
        const result = await dialog.showSaveDialog(host.window, {
          title: t('Save page as…'),
          defaultPath: path.join(app.getPath('downloads'), 'page.html'),
          filters: [
            { name: 'HTML', extensions: ['html', 'htm'] },
            { name: 'MHTML', extensions: ['mhtml'] },
          ],
          properties: ['showOverwriteConfirmation'],
        });
        if (!result.canceled && result.filePath && valid()) {
          const kind = path.extname(result.filePath).toLowerCase();
          if (!['.html', '.htm', '.mhtml'].includes(kind)) throw Error();
          await page.savePage(result.filePath, kind === '.mhtml' ? 'MHTML' : 'HTMLOnly');
        }
      }),
    );
  tools.push(
    action('print', t('Print…'), () => page.print({ silent: false })),
    action('capture', t('Copy visible area'), async () => {
      const shot = await page.capturePage();
      if (valid() && !shot.isEmpty()) {
        const png = new Blob([new Uint8Array(shot.toPNG())], { type: 'image/png' });
        await clipboard.write([new ClipboardItem({ 'image/png': png })]);
      }
    }),
    action('fullscreen', t('Full screen'), () => host.tabAction('fullscreen'), true, 'F11'),
  );
  const target = media.length || links.length || text.length || edit.length;
  const linkGroup = media.length && links.length ? [submenu('link', t('Link'), links)] : links;
  const pageActions = target
    ? [submenu('page', t('Page actions'), groups(navigation, tools))]
    : groups(navigation, tools);
  return groups(edit, text, media, linkGroup, pageActions, ai, host.extensions, inspect);
}
