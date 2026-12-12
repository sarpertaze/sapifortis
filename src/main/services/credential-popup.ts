import { WebContentsView, type BaseWindow, type Input, type Rectangle, type WebContents } from 'electron';

export type PopupHost = { bounds(): Rectangle | undefined; manage(login: boolean): void };
type Row = { title: string; detail: string };
const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}body{margin:0;color:#f5f3ff;background:#28223d;border:1px solid #776499;
border-radius:10px;font:14px "Segoe UI",sans-serif;height:100vh;display:flex;flex-direction:column;overflow:hidden}
header{font-size:12px;padding:9px 14px;color:#bcb4d4;flex:none;height:34px}
section{overflow:auto;scrollbar-width:thin;min-height:0}
button{cursor:pointer;display:flex;align-items:center;width:100%;text-align:left;gap:12px;height:54px;
padding:0 14px;color:inherit;font:inherit;border:0;background:transparent}
button:hover,button[aria-selected=true]{background:#493a75}
b{border-radius:50%;background:#534779;color:#bcdefc;width:31px;line-height:31px;text-align:center;flex:none}
div,small,header{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
small{display:block;color:#c5bfdb;font-size:12px;margin-top:2px}
body>button{border-top:1px solid #51486a;height:42px;color:#a6dcff;flex:none;font-weight:600}
</style><header></header><section role="listbox"></section>`;

// This document has its own sandbox and receives display labels only, never passwords.
function render(origin: string, rows: Row[], manage: string) {
  document.querySelector('header')!.textContent = origin;
  const list = document.querySelector('section')!;
  return new Promise<number>(resolve => {
    for (const [index, row] of [...rows, { title: manage, detail: '' }].entries()) {
      const button = document.createElement('button');
      if (index < rows.length) {
        button.setAttribute('role', 'option');
        const mark = document.createElement('b');
        mark.textContent = Array.from(row.title)[0]?.toUpperCase() || '*';
        const label = document.createElement('div');
        label.dir = 'auto';
        label.textContent = row.title;
        const sub = document.createElement('small');
        sub.textContent = row.detail;
        label.append(sub);
        button.append(mark, label);
        list.append(button);
      } else {
        button.textContent = manage;
        document.body.append(button);
      }
      button.onmousedown = event => event.preventDefault();
      button.onclick = event => { if (event.isTrusted) resolve(index); };
    }
  });
}

export function showCredentialPopup(window: BaseWindow, page: WebContents, bounds: Rectangle, field: Rectangle,
  origin: string, rows: Row[], manage: string, select: (index: number) => void) {
  const scale = page.getZoomFactor();
  const width = Math.min(bounds.width, 460, Math.max(290, Math.round(field.width * scale)));
  const top = Math.round(field.y * scale);
  const bottom = Math.round((field.y + field.height) * scale) + 5;
  const below = bounds.height - bottom;
  const desired = 78 + 54 * Math.min(5, rows.length);
  const above = below < desired && top - 5 > below;
  const height = Math.min(desired, above ? top - 5 : below);
  if (height < Math.min(132, desired) || width < 160 || top < 0 || bottom > bounds.height + 5) return;
  const view = new WebContentsView({ webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'credential-menu', spellcheck: false,
  } });
  const wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  view.setBackgroundColor('#00000000');
  view.setBounds({ x: bounds.x + Math.max(0, Math.min(bounds.width - width, Math.round(field.x * scale))),
    y: bounds.y + (above ? top - height - 5 : bottom), width, height });
  let closed = false;
  let index = -1;
  function close() {
    if (closed) return;
    closed = true;
    if (!page.isDestroyed()) page.removeListener('before-input-event', key);
    if (!window.isDestroyed()) {
      window.removeListener('blur', close);
      window.removeListener('resize', close);
      window.contentView.removeChildView(view);
    }
    if (!wc.isDestroyed()) wc.close();
  }
  function choose(i: number) {
    if (closed || i < 0 || i > rows.length) return;
    close();
    select(i);
  }
  function key(event: Electron.Event, input: Input) {
    if (closed || input.type !== 'keyDown') return;
    if (input.key === 'Escape') { event.preventDefault(); close(); return; }
    if (input.key === 'Enter' && index >= 0) { event.preventDefault(); choose(index); return; }
    if (!['ArrowDown', 'ArrowUp'].includes(input.key)) { close(); return; }
    event.preventDefault();
    index = input.key === 'ArrowDown' ? (index + 1) % (rows.length + 1) : index <= 0 ? rows.length : index - 1;
    void wc.executeJavaScript("document.querySelectorAll('button').forEach((b,i)=>{const on=i===" + index +
      ";b.setAttribute('aria-selected',String(on));if(on)b.scrollIntoView({block:'nearest'})})").catch(close);
  }
  window.once('blur', close);
  window.once('resize', close);
  void wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).then(async () => {
    if (closed || page.isDestroyed() || window.isDestroyed()) return close();
    window.contentView.addChildView(view);
    page.on('before-input-event', key);
    wc.on('before-input-event', key);
    const args = [origin, rows, manage].map(value => JSON.stringify(value)).join(',');
    choose(await wc.executeJavaScript('(' + render.toString() + ')(' + args + ')'));
  }).catch(close);
  return close;
}
