import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { CloudFile, CloudStore, Collection, Provider, SyncStatus } from '../../shared/cloud-sync';
import { merge, seal, unseal, vaultId } from './sync-engine';
import { hash, type journal, type LocalView } from './sync-local';

export type Binding = {
  root: string; key: string; provider: Provider; device: string; selected: Collection[];
  last?: number; pending?: boolean;
  seen: Record<string, {revision:number; digest:string}>;
};
export type LocalStores = {
  view(collection: Collection): Promise<LocalView>;
  journal(collection: Collection): ReturnType<typeof journal>;
  tabs(): {url:string;title:string}[];
};
type Choice = { collection:Collection; choice:'local'|'remote'; expected:string };
type Tab = {url:string; title:string};
type Envelope = {revision:number;data:unknown};
type Review = NonNullable<SyncStatus['preview']>[number];
type Plan = { review:Review; fingerprint:string; run:()=>Promise<void> };
const fileCap = 16 * 1024 * 1024;
const guid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const filePattern = new RegExp(`^sf1-[0-9a-f]{32}-(${guid})-(vault|bookmarks|history|passwords|addresses|tabs|appearance|zoom|reading)\\.bin$`);

export function parseTabs(value: unknown): Tab[] {
  if (!Array.isArray(value) || value.length > 2048) throw Error('invalid');
  return value.map(tab => {
    if (!tab || typeof tab.url !== 'string' || typeof tab.title !== 'string' || tab.title.length>512 || tab.url.length>16384)
      throw Error('invalid');
    const url = new URL(tab.url);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('invalid');
    return {url:url.href, title:tab.title};
  });
}

export function newBinding(root:string, provider:Provider, key:string, selected:Collection[]): Binding {
  return {root, provider, key, selected, device:randomUUID(), seen:{}};
}

// Rebuild the plan after confirmation. Only non-secret counts and a digest
// survive the preview. A stale decision must never affect a later snapshot.
export async function planTransfer(binding:Binding, store:CloudStore, local:LocalStores, guard:()=>void,
  creating=false, choice?:Choice) {
  const {provider,device,key,selected} = binding;
  if (!selected.length || new Set(selected).size!==selected.length || selected.includes('reading') ||
    (choice && !selected.includes(choice.collection))) throw Error('invalid');
  const vault = vaultId(key);
  const prefix = `sf1-${vault}-`;
  const context = (name:string) => JSON.stringify(['sapifortis',1,provider,'folder-v1',name]);
  const listed = await store.list();
  guard();
  const files = listed.filter(file => file.name.startsWith(prefix));
  if (files.length>256 || files.some(file=>!filePattern.test(file.name))) throw Error('invalid');
  if (creating && listed.length) throw Error('changed');
  const markers = files.filter(file=>file.name.endsWith('-vault.bin'));
  if (!creating && markers.length!==1) throw Error(markers.length ? 'invalid' : 'missing');
  if (Object.keys(binding.seen).some(name=>!files.some(file=>file.name===name))) throw Error('missing');
  const nextSeen = {...binding.seen};
  const tabs: NonNullable<SyncStatus['tabs']> = [];
  const plans:Plan[] = [];
  let total = 0;
  const unpack = (name:string, bytes:Buffer) => {
    const item = unseal(key,context(name),bytes) as Envelope;
    if (!item || !Number.isSafeInteger(item.revision) || item.revision<1 || !('data' in item)) throw Error('invalid');
    return item;
  };
  async function read(file:CloudFile) {
    const bytes = await store.read(file);
    guard();
    total += bytes.length;
    if (total > 64*1024*1024 || bytes.length>fileCap) throw Error('quota');
    const item = unpack(file.name,bytes);
    const digest = hash(bytes);
    const old = binding.seen[file.name];
    if (old && (old.revision>item.revision || old.revision===item.revision && digest!==old.digest)) throw Error('changed');
    nextSeen[file.name] = {revision:item.revision,digest};
    return {item,bytes};
  }
  async function write(name:string, revision:number, bytes:Buffer, previous?:CloudFile) {
    guard();
    const output = await store.write(name,bytes,previous);
    if (output.name!==name || !bytes.equals(await store.read(output))) throw Error('storage');
    guard();
    nextSeen[name] = {revision,digest:hash(bytes)};
  }
  if (!creating) {
    const marker = (await read(markers[0])).item;
    if (!isDeepStrictEqual(marker.data,{vault})) throw Error('key');
  }

  for (const collection of choice ? [choice.collection] : selected) {
    guard();
    const name = `${prefix}${device}-${collection}.bin`;
    const own = files.find(file=>file.name===name);
    const journal = local.journal(collection);
    const point = journal.read(name);
    const current = point && unpack(name,point.bytes);
    if (point && !point.pending && !own) throw Error('missing');
    if (own) {
      const {bytes,item} = await read(own);
      if (!point || !current || item.revision>current.revision ||
          ((!point.pending || item.revision===current.revision) && !point.bytes.equals(bytes))) throw Error('changed');
    }
    const others = files.filter(file=>file.name.endsWith(`-${collection}.bin`) && file.name!==name)
      .sort((a,b)=>a.name.localeCompare(b.name));
    const remote:unknown[]=[];
    let expanded = 0;
    for (const file of others) {
      const writer = filePattern.exec(file.name)![1];
      const {data} = (await read(file)).item;
      if (collection==='tabs') {
        for (const tab of parseTabs(data)) {
          if (tabs.length>=4096) throw Error('quota');
          tabs.push({...tab,device:writer});
        }
      } else {
        if ((data as {device?:string})?.device !== writer) throw Error('invalid');
        expanded += Buffer.byteLength(JSON.stringify(data));
        if (expanded>96*1024*1024) throw Error('quota');
        remote.push(data);
      }
    }
    const view = collection==='tabs' ? undefined : await local.view(collection);
    guard();
    const localTabs = view ? undefined : parseTabs(local.tabs());
    const rows = view?.rows ?? [];
    const fingerprint = hash(JSON.stringify([name,point && hash(point.bytes),rows,localTabs,
      others.map(f=>[f.name,nextSeen[f.name]]),own && nextSeen[own.name]]));
    if (choice && choice.expected!==fingerprint) throw Error('changed');
    const result = view ? merge({device,collection,state:current?.data,local:rows,remote,resolve:choice?.choice}) : undefined;
    const values = new Map(rows.map(item=>[item.id,item.value]));
    const output = result?.rows ?? [];
    const retained = new Set(output.map(item=>item.id));
    const incoming = result ? output.filter(item=>!isDeepStrictEqual(values.get(item.id),item.value)).length : tabs.length;
    const removed = rows.filter(item=>!retained.has(item.id)).length;
    const conflicts = result?.conflicts ?? 0;
    const changed = result ? result.changed : !isDeepStrictEqual(localTabs,current?.data);
    const review = {collection,local:localTabs?.length ?? rows.length,incoming,removed,conflicts};
    plans.push({review,fingerprint,run:async()=>{
      if (conflicts || (!changed && !point?.pending)) return;
      guard();
      const revision = (current?.revision ?? 0) + (changed ? 1 : 0);
      if (!Number.isSafeInteger(revision)) throw Error('invalid');
      const bytes = changed ? seal(key,context(name),{revision,data:result?.outbound ?? localTabs}) : point!.bytes;
      if (bytes.length>fileCap) throw Error('quota');
      if (changed) {
        const conflict = choice ? seal(key,context(name)+'#conflicts',{rows,remote}) : undefined;
        if (conflict && conflict.byteLength>fileCap) throw Error('quota');
        if (view) await view.commit(output,{name,bytes,conflict},guard);
        else journal.save({name,bytes});
      }
      guard();
      if (!own || nextSeen[name]?.digest!==hash(bytes)) await write(name,revision,bytes,own);
      journal.ack(name,bytes);
    }});
  }
  const preview = plans.map(plan=>plan.review);
  const digest = hash(JSON.stringify([provider,creating,plans.map(plan=>plan.fingerprint)]));
  return {
    digest,preview,tabs,
    conflicts: Object.fromEntries(plans.filter(p=>p.review.conflicts).map(p=>[p.review.collection,p.fingerprint])),
    async apply() {
      guard();
      const versions=(items:CloudFile[])=>items.map(item=>item.name+'='+item.version).sort();
      if (!isDeepStrictEqual(versions(listed),versions(await store.list()))) throw Error('changed');
      guard();
      binding.seen=nextSeen;
      if (creating) {
        const name = `${prefix}${device}-vault.bin`;
        await write(name,1,seal(key,context(name),{revision:1,data:{vault}}));
      }
      for (const plan of plans) await plan.run();
    }
  };
}
