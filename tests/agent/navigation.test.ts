import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { WebContents } from 'electron';
import { agentDocumentReady, transition } from '../../src/main/platform/agent-navigation';

function start() {
  const previous='https://old.test/';
  const next=new URL('https://new.test/');
  let url=previous,loading=false;
  const events=Object.assign(new EventEmitter(),{
    session:new EventEmitter(),getURL:()=>url,isDestroyed:()=>false,
    isLoadingMainFrame:()=>loading,stop:()=>{loading=false;},
  });
  const page=events as unknown as WebContents;
  const controller=new AbortController();
  const begin=()=>events.emit('did-start-navigation',{isMainFrame:true,url:next.href});
  const pending=transition(page,next,()=>{loading=true;begin();},()=>true,controller.signal,false,'document');
  const commit=()=>{url=next.href;events.emit('did-navigate',{},url,200);};
  const abort=(u:string)=>events.emit('did-fail-load',{},-3,'ERR_ABORTED',u,true);
  return {events,page,previous,next,begin,commit,abort,pending};
}

test('a late cancellation belongs to the previous page only, before or after commit',async()=>{
  for (const after of [false,true]) {
    const x=start();
    if (after) x.commit();
    x.abort(x.previous);
    if (!after) x.commit();
    assert.equal(agentDocumentReady(x.page),false);
    x.events.emit('dom-ready');
    assert.equal((await x.pending).readiness,'dom');
    assert.equal(agentDocumentReady(x.page),true);
    x.begin();
    assert.equal(agentDocumentReady(x.page),false);
    assert.equal(x.events.listenerCount('dom-ready'),0);
    assert.equal(x.events.session.listenerCount('will-download'),0);
  }
});

test('cancellation of the destination is never mistaken for a stale previous event',async()=>{
  const x=start();
  x.commit();
  x.abort(x.next.href);
  x.events.emit('dom-ready');
  await assert.rejects(x.pending,/navigation_failed/);
  assert.equal(agentDocumentReady(x.page),false);
});

test('a missing commit and a stalled document time out separately without claiming readiness',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const committed of [false,true]) {
    const x=start();
    if (committed) x.commit();
    else x.events.emit('dom-ready');
    t.mock.timers.tick(40000);
    await assert.rejects(x.pending,committed?/document_timeout/:/navigation_timeout/);
    assert.equal(x.events.listenerCount('did-finish-load'),0);
  }
});
