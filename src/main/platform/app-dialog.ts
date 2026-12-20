import { randomUUID } from 'node:crypto';
import { dialogLabel, dialogLocale } from './dialog-copy';
import { app, BrowserWindow, screen, session, type BaseWindow } from 'electron';

type Options = Electron.MessageBoxOptions & { locale?: string };
const titles = {
  en: { info: 'Information', warning: 'Warning', error: 'Error', question: 'Confirmation', none: 'Sapifortis', ok: 'OK' },
  sv: { info: 'Information', warning: 'Varning', error: 'Fel', question: 'Bekräftelse', none: 'Sapifortis', ok: 'OK' },
  tr: { info: 'Bilgi', warning: 'Uyarı', error: 'Hata', question: 'Onay', none: 'Sapifortis', ok: 'Tamam' },
};
const symbols = {
  info: 'M12 11v6m0-10v.1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z',
  question: 'M9 9a3 3 0 1 1 5 2.25Q12 12.5 12 14m0 3v.1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z',
  warning: 'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3ZM12 9v5m0 3v.1',
  error: 'M9 9l6 6m0-6-6 6M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z',
  none: '',
};

// Keep filenames, account labels and extension-supplied text out of the document URL.
const pages = new Map<string, { html: string; nonce: string }>();
const initialized = new WeakSet<Electron.Session>();
function dialogSession() {
  const ses = session.fromPartition('sapifortis-app-dialog', { cache: false });
  if (!initialized.has(ses)) {
    ses.setPermissionCheckHandler(() => false);
    ses.setPermissionRequestHandler((_wc, _key, reply) => reply(false));
    ses.setDisplayMediaRequestHandler((_request, reply) => reply(null));
    ses.protocol.handle('https', request => {
      const page = pages.get(request.url);
      if (!page) return new Response(null, { status: 403 });
      pages.delete(request.url);
      return new Response(page.html, { headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${page.nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      } });
    });
    initialized.add(ses);
  }
  return ses;
}

export async function showAppDialog(parent: BaseWindow | undefined, options: Options): Promise<Electron.MessageBoxReturnValue> {
  const { escapeText, mediaStyle } = await import('./media-dialog');
  const { setWindowCaptionTheme, windowCaptionOptions, windowTheme } = await import('./window-caption');
  const safeText = (value: string) => escapeText(value.replace(/[\u202a-\u202e\u2066-\u2069]/gu, ''));
  const language = (options.locale || dialogLocale(parent) || app.getLocale()).split('-')[0];
  const lang = language === 'tr' || language === 'sv' ? language : 'en';
  const type = options.type ?? 'none';
  const title = dialogLabel(lang,options.title?.trim() || titles[lang][type]);
  const buttons = options.buttons?.length ? options.buttons.map(label=>dialogLabel(lang,label)) : [titles[lang].ok];
  const validIndex = (i: unknown): i is number =>
    typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < buttons.length;
  const initial = validIndex(options.defaultId) ? options.defaultId : 0;
  const cancel = validIndex(options.cancelId) ? options.cancelId :
    Math.max(0, buttons.findIndex(b => /^(cancel|no|avbryt|nej|iptal|İptal|hayır)$/iu.test(b.replace('&', '').trim())));
  const cancelled = { response: cancel, checkboxChecked: !!(options.checkboxLabel && options.checkboxChecked) };
  const { signal } = options;
  if (parent?.isDestroyed() || signal?.aborted) return cancelled;
  const area = (parent ? screen.getDisplayMatching(parent.getBounds()) : screen.getPrimaryDisplay()).workArea;
  const win = new BrowserWindow({
    parent, modal: !!parent, show: false, title, autoHideMenuBar: true, minimizable: false,
    maximizable: false, fullscreenable: false, useContentSize: true,
    width: Math.min(buttons.length > 2 ? 590 : 518, area.width - 20), height: Math.min(300, area.height - 20),
    ...windowCaptionOptions(),
    webPreferences: { session: dialogSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
  });
  const url = 'https://app-dialog.invalid/' + randomUUID();
  const wc = win.webContents;
  const destroy = () => { if (!win.isDestroyed()) win.destroy(); };
  const closed = new Promise<undefined>(resolve => win.once('closed', () => resolve(undefined)));
  win.setMenu(null);
  setWindowCaptionTheme(win, windowTheme(parent ?? win));
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.once('render-process-gone', destroy);
  parent?.once('closed', destroy);
  signal?.addEventListener('abort', destroy, { once: true });
  try {
    const actions = buttons.map((button, i) =>
      `<button type="button" ${i === initial ? 'class="primary" autofocus' : ''}>${safeText(button)}</button>`).join('');
    const symbol = symbols[type];
    const nonce = randomUUID();
    const html = `<!doctype html><html lang="${lang}"><meta charset="utf-8">
      ${mediaStyle(parent ?? win)}
      <style>
        body{padding-top:54px;gap:16px;line-height:1.45;overflow:auto}
        body:before{z-index:1}
        main{overflow:auto;flex:1 1 auto;min-height:65px;user-select:text;overflow-wrap:anywhere}
        header{display:flex;gap:14px;align-items:center}
        svg{flex:none;background:var(--card);color:var(--accent);width:40px;height:40px;padding:9px;border-radius:12px}
        h1{font-size:19px;line-height:1.35;margin:0;white-space:pre-wrap}
        small{font-weight:600;color:var(--accent)}
        p{margin:13px 0 0;color:var(--muted);white-space:pre-wrap;unicode-bidi:plaintext}
        label{display:flex;align-items:center;cursor:pointer;overflow-wrap:anywhere}
        input{flex:none}footer{border-top:1px solid var(--line);padding-top:15px}
        button{font-size:14px;min-width:88px;line-height:1.35;overflow-wrap:anywhere;max-width:100%}
        button:focus-visible{outline-offset:-4px}button.primary:focus-visible{outline-color:var(--bg)}
      </style>
      <body role="alertdialog" aria-labelledby="message" aria-describedby="detail">
      <main tabindex="-1"><header>
        ${symbol ? `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${symbol}"/></svg>` : ''}
        <div>${title === 'Sapifortis' ? '' : '<small>' + safeText(title) + '</small>'}
        <h1 dir="auto" id="message">${safeText(options.message)}</h1></div>
      </header><p id="detail" ${options.detail ? '' : 'hidden'}>${safeText(options.detail ?? '')}</p></main>
      ${options.checkboxLabel ? `<label><input type="checkbox" ${cancelled.checkboxChecked ? 'checked' : ''}>${safeText(options.checkboxLabel)}</label>` : ''}
      <footer>${actions}</footer>
      <script nonce="${nonce}">
        const buttons = [...document.querySelectorAll('button')];
        const checkbox = document.querySelector('input');
        window.choice = new Promise(resolve => {
          const choose = response => resolve({response, checkboxChecked: !!checkbox?.checked});
          window.dismiss = () => choose(${cancel});
          buttons.forEach((b,i)=>b.onclick=()=>choose(i));
          window.onkeydown = e => {
            if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
            const index = buttons.indexOf(document.activeElement);
            if (e.key === 'Escape') window.dismiss();
            else if (e.key === 'Enter') choose(index < 0 ? ${initial} : index);
            else if (index >= 0 && ['ArrowLeft','ArrowRight'].includes(e.key))
              buttons[(index + (e.key==='ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length].focus();
            else return;
            e.preventDefault();
          };
        });
        buttons[${initial}].focus();
      </script></body></html>`;
    pages.set(url, { html, nonce });
    await win.loadURL(url);
    if (win.isDestroyed() || parent?.isDestroyed() || signal?.aborted) return cancelled;
    const height = await wc.executeJavaScript(`(() => {
      const main=document.querySelector('main');
      return innerHeight-main.clientHeight+main.scrollHeight;
    })()`);
    if (win.isDestroyed()) return cancelled;
    win.setContentSize(win.getContentSize()[0], Math.min(area.height - 20, 620, Math.max(225, height + 8)));
    win.on('close', event => {
      event.preventDefault();
      void wc.executeJavaScript('window.dismiss()').catch(destroy);
    });
    const decision = wc.executeJavaScript('window.choice');
    win.show();
    const choice = await Promise.race([closed, decision]);
    if (win.isDestroyed() || parent?.isDestroyed() || signal?.aborted || !validIndex(choice?.response)) return cancelled;
    return { response: choice.response, checkboxChecked: !!options.checkboxLabel && choice.checkboxChecked === true };
  } catch {
    return cancelled;
  } finally {
    pages.delete(url);
    signal?.removeEventListener('abort', destroy);
    parent?.removeListener('closed', destroy);
    destroy();
    // Callers recheck tab ownership and focus after modal dismissal on Windows.
    for (let i = 0; parent && i < 15 && !parent.isDestroyed() && !parent.isFocused(); i++)
      await new Promise(resolve => setTimeout(resolve, 20));
  }
}

export const appDialogs = { showMessageBox: showAppDialog };
