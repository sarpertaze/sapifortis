import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import { httpUrl, loopback } from './policy';

const documents = new WeakMap<WebContents, { generation:number; revision:number; readyRevision:number }>();
export function documentState(page:WebContents) {
  let state = documents.get(page);
  if (!state) {
    const counter = { generation:0, revision:0, readyRevision:-1 };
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

// A verified main document can be read while its images and child frames load.
// Every subsequent navigation invalidates this exception, including SPA changes.
export function agentDocumentReady(page:WebContents) {
  if (page.isDestroyed()) return false;
  const state=documentState(page);
  return !page.isLoadingMainFrame() || state.readyRevision===state.revision;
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
  signal:AbortSignal, fixture=false, waitFor:'load'|'document'='load') {
  const state = documentState(page);
  const operationId = randomUUID();
  return new Promise<{operationId:string;generation:number;origin:string;redirects:number;status:string;readiness:string}>((resolve,reject)=>{
    let started=false, committed=false, redirects=0, expected=destination.href;
    const previous=page.getURL();
    const partition=page.session;
    const finish = (error?:string,readiness='load') => {
      clearTimeout(timer);
      partition.off('will-download',download);
      signal.removeEventListener('abort',cancel);
      page.off('did-start-navigation',start).off('will-redirect',redirect).off('did-navigate',commit)
        .off('did-navigate-in-page',inPage).off('dom-ready',dom).off('did-finish-load',ready).off('did-fail-load',fail)
        .off('destroyed',lost).off('render-process-gone',lost);
      if (error || !valid() || page.isDestroyed() || page.getURL()!==expected) return reject(Error(error || 'stale_target'));
      if (committed && waitFor==='document') state.readyRevision=state.revision;
      resolve({operationId,generation:state.generation,origin:new URL(expected).origin,redirects,status:'committed',readiness});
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
      if (!started || url!==expected || !(status>=200 && status<400)) return finish('navigation_failed');
      committed=true;
    };
    const dom = () => { if (committed && waitFor==='document') finish(undefined,'dom'); };
    const ready = () => { if (committed) finish(); };
    const inPage = (_:unknown,url:string,main:boolean) => {
      if (!main || !started) return;
      if (committed && httpUrl(url)?.origin===new URL(expected).origin) {expected=url;return;}
      finish(url===expected?undefined:'stale_target','same_document');
    };
    const fail = (_:unknown,code:number,_message:string,url:string,main:boolean) => {
      if (!started || !main) return;
      // ERR_ABORTED for an unfinished prior document can arrive on either
      // side of commit. Never suppress a failure of the requested destination.
      if (code===-3 && url===previous && url!==expected && url!==destination.href) return;
      finish('navigation_failed');
    };
    const timer=setTimeout(()=>{
      if (waitFor==='load') return cancel();
      finish(committed?'document_timeout':'navigation_timeout');
      if (started && !committed && !page.isDestroyed() && page.isLoadingMainFrame()) page.stop();
    },waitFor==='document'?40000:20000);
    if (signal.aborted || !valid() || (waitFor==='document'?!agentDocumentReady(page):page.isLoadingMainFrame())) return finish('stale_target');
    signal.addEventListener('abort',cancel,{once:true});
    partition.prependListener('will-download',download);
    page.on('did-start-navigation',start).on('will-redirect',redirect).on('did-navigate',commit)
      .on('did-navigate-in-page',inPage).on('dom-ready',dom).on('did-finish-load',ready).on('did-fail-load',fail)
      .on('destroyed',lost).on('render-process-gone',lost);
    try { dispatch(); } catch { finish('navigation_failed'); }
  });
}
