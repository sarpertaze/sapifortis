import './html-drop';
import { ipcRenderer, webFrame } from 'electron';
import { operationCode } from '../main/agent/page';
import { credentialForm } from '../main/services/credential-form';
import { installMeetingScreen } from './meeting-screen';

installMeetingScreen();

// No page-facing API. The browser sends only an approved read name, never code.
if (process.isMainFrame && /^https?:$/.test(location.protocol)) {
  const read='sapifortis:agent-read';
  ipcRenderer.on(read,async (_, {id,url,action,text,binding})=>{
    if (location.href!==url || document.readyState==='loading' ||
        (action!=='page_snapshot' && action!=='page_wait')) return;
    try {
      const code=operationCode(action,{text},binding);
      const result=await webFrame.executeJavaScriptInIsolatedWorld(1357,[{code}]);
      if (location.href===url) ipcRenderer.send(read,id,result);
    } catch { ipcRenderer.send(read,id,{error:'unavailable'}); }
  });
}

// Sandboxed top-frame observer. No page API, keystroke forwarding or DOM overlays.
if (process.isMainFrame && location.protocol === 'https:') {
  const channel = 'sapifortis:credential-event';
  let offer = false;
  let last: HTMLInputElement | undefined;
  let ready = false;
  ipcRenderer.on(channel, (_, enabled) => {
    offer = enabled === true;
    const field = document.activeElement;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) {
      last = field instanceof HTMLInputElement ? field : undefined;
      hint(field);
    }
  });

  function hint(field: Element, explicit = false) {
    const probe = credentialForm({ mode: 'probe', href: location.href }, field);
    ready = !!probe?.ready;
    const { x, y, width, height } = field.getBoundingClientRect();
    ipcRenderer.send(channel, 'hint', { login: probe?.login, address: probe?.address, ready, explicit,
      field: { x, y, width, height }, documentId: performance.timeOrigin });

  }
  const dismiss = () => ipcRenderer.send(channel, 'dismiss');
  document.addEventListener('focusout', event => {
    // Native popup clicks can transfer focus out of this document before mouseup.
    if (event.relatedTarget || document.hasFocus()) dismiss();
  }, true);
  document.addEventListener('pointerdown', dismiss, true);
  let scrolling = false;
  document.addEventListener('scroll', () => {
    if (scrolling || !(document.activeElement instanceof HTMLElement)) return;
    scrolling = true;
    dismiss();
    requestAnimationFrame(() => { scrolling = false; });
  }, true);
  document.addEventListener('click', event => {
    const field = event.target;
    if (event.isTrusted && field === document.activeElement &&
        (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement)) {
      hint(field, true);
    }
  }, true);
  document.addEventListener('focusin', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const field = event.target;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) {
      last = field instanceof HTMLInputElement ? field : undefined;
      hint(field);
    }
  }, true);
  document.addEventListener('input', event => {
    const field = event.target;
    if (!event.isTrusted || !(field instanceof HTMLInputElement)) return;
    last = field;
    if (field.type === 'password' && ready !== Boolean(field.value)) hint(field);
  }, true);

  function commit(target: Element) {
    if (!offer || !navigator.userActivation.isActive) return;
    const login = credentialForm({ mode: 'capture', href: location.href }, target);
    if (!login || (!login.username && !login.password)) return;
    ipcRenderer.send(channel, 'commit', { username: login.username, password: login.password });
  }
  document.addEventListener('submit', event => {
    if (event.isTrusted && event.target instanceof HTMLFormElement) commit(event.target);
  }, true);
  // Multi-step sign-in pages may navigate without dispatching a form submit.
  document.addEventListener('keydown', event => {
    if (event.isTrusted && event.key === 'ArrowDown' && event.target instanceof HTMLInputElement) hint(event.target, true);
    if (event.isTrusted && event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement) commit(event.target);
  }, true);
  document.addEventListener('click', event => {
    if (!event.isTrusted || !last?.isConnected || !(event.target instanceof Element)) return;
    const button = event.target.closest('button, [role=button], input[type=submit]');
    if (!button || button.closest('form') && button.closest('form') !== last.form) return;
    if (/^(next|continue|sign in|log in|login|sonraki|devam|giriş yap|oturum aç|nästa|logga in)$/iu.test(
      (button.textContent || button.getAttribute('aria-label') || button.getAttribute('value') || '').trim())) commit(last);
  }, true);
}
