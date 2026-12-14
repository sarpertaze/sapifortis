import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import { httpUrl, loopback } from './policy';

const documents = new WeakMap<WebContents, { generation:number; revision:number }>();
export function documentState(page:WebContents) {
  let state = documents.get(page);
  if (!state) {
    const counter = { generation:0, revision:0 };
    state = counter;
    documents.set(page, counter);
    page.on('did-start-navigation', event => {
      if (!event.isMainFrame) return;
      counter.revision++;
      if (!event.isSameDocument) counter.generation++;
    });
  }
  return state;
}

export function webDestination(value:unknown, fixture = false) {
  const url = httpUrl(value);
  if (!url || !/^https?:\/\//iu.test(String(value)) ||
      (!(fixture && loopback(url)) && (url.protocol !== 'https:' || !url.hostname.includes('.') ||
      /^\d+(\.\d+){3}$|\.local$|\.localhost$|\.internal$|\.home\.arpa$/iu.test(url.hostname.replace(/\.$/,''))))) {
    throw Error('blocked_destination');
  }
  return url;
}

// Observe the browser's own transition independently of a document-scoped debugger.
export function transition(page: WebContents, destination:URL, dispatch:()=>void, valid:()=>boolean,
  signal:AbortSignal, fixture=false) {
  const state = documentState(page);
  const operationId = randomUUID();
  return new Promise<{operationId:string;generation:number;origin:string;redirects:number;status:string}>((resolve,reject)=>{
    let started=false, committed=false, redirects=0, expected=destination.href;
    const partition=page.session;
    const finish = (error?:string) => {
      clearTimeout(timer);
      partition.off('will-download',download);
      signal.removeEventListener('abort',cancel);
      page.off('did-start-navigation',start).off('will-redirect',redirect).off('did-navigate',commit)
        .off('did-navigate-in-page',inPage).off('did-finish-load',ready).off('did-fail-load',fail)
        .off('destroyed',lost).off('render-process-gone',lost);
      if (error || !valid() || page.getURL()!==expected) reject(Error(error || 'stale_target'));
      else resolve({operationId,generation:state.generation,origin:new URL(expected).origin,redirects,status:'committed'});
    };
    const cancel = () => {
      finish(started?'effect_unknown':'canceled');
      if (started && !committed && !page.isDestroyed() && page.isLoadingMainFrame()) page.stop();
    };
    const lost = () => finish('stale_target');
    const download = (event:Electron.Event,_item:Electron.DownloadItem,owner:WebContents) => {
      if (owner!==page) return;
      event.preventDefault();
      finish('download_blocked');
    };
    const start = (e:Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
      if (!e.isMainFrame) return;
      // A page can use replaceState before its load event. This is still the
      // committed document, and any old element references are already stale.
      if (committed && e.isSameDocument && httpUrl(e.url)?.origin===new URL(expected).origin) {
        expected=e.url;
        return;
      }
      if (started || e.url!==expected) return lost();
      started=true;
    };
    const redirect = (e:Electron.Event<Electron.WebContentsWillRedirectEventParams>) => {
      if (!e.isMainFrame || !started) return;
      try {
        const url=webDestination(e.url,fixture);
        if (loopback(url) && url.origin!==destination.origin) throw Error();
        expected=url.href;
        redirects++;
      } catch { e.preventDefault(); finish('blocked_destination'); }
    };
    const commit = (_:unknown,url:string,status:number) => {
      if (!started || url!==expected || status>=400) return finish('navigation_failed');
      committed=true;
    };
    const ready = () => { if (committed) finish(); };
    const inPage = (_:unknown,url:string,main:boolean) => {
      if (!main || !started) return;
      if (committed && httpUrl(url)?.origin===new URL(expected).origin) {expected=url;return;}
      finish(url===expected?undefined:'stale_target');
    };
    const fail = (_:unknown,_code:number,_message:string,_url:string,main:boolean) => {
      if (started && main) finish('navigation_failed');
    };
    const timer=setTimeout(cancel,20000);
    if (signal.aborted || !valid() || page.isLoadingMainFrame()) return finish('stale_target');
    signal.addEventListener('abort',cancel,{once:true});
    partition.prependListener('will-download',download);
    page.on('did-start-navigation',start).on('will-redirect',redirect).on('did-navigate',commit)
      .on('did-navigate-in-page',inPage).on('did-finish-load',ready).on('did-fail-load',fail)
      .on('destroyed',lost).on('render-process-gone',lost);
    try { dispatch(); } catch { finish('navigation_failed'); }
  });
}
