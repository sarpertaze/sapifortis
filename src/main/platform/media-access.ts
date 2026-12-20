import { appDialogs } from './app-dialog';
import { type BaseWindow, type BrowserWindow } from 'electron';
import { kinds, verdict, type Permission, type Rules } from './security-policy';

import { mediaDialog, mediaStyle, escapeText } from './media-dialog';

export interface Access {
  origin: string;
  revision: number;
  once: Set<string>;
  granted: Set<string>;
  pending: boolean;
  navigating?: boolean;
  meetingAsked?: boolean;
  meetingTask?: Promise<void>;
}
export function freshAccess(origin = ''): Access {
  return { origin, revision: 0, once: new Set(), granted: new Set(), pending: false };
}

interface Target {
  access: Access;
  parent: BaseWindow;
  locale(): Promise<string>;
  rules: Rules;
  ephemeral: boolean;
  save(keys: Permission[], value: 'allow' | 'block'): void;
  update(): void;
  valid(child?: BrowserWindow): boolean;
}

const copy = {
  tr: [
    'Şimdi değil',
    'Bu sayfaya izin ver',
    'Engelle',
    'Her zaman izin ver',
    'Site izinleri',
    'İstenen erişim',
    'Mikrofon',
    'Kamera',
    'Konum', 'Kulaklık / hoparlör seçimi', 'Google Meet hangi cihazları kullanabilsin?',
  ],
  sv: [
    'Inte nu',
    'Tillåt på den här sidan',
    'Blockera',
    'Tillåt alltid',
    'Webbplatsbehörigheter',
    'Begär åtkomst',
    'Mikrofon',
    'Kamera',
    'Plats', 'Val av hörlurar / högtalare', 'Vilka enheter får Google Meet använda?',
  ],
  en: [
    'Not now',
    'Allow for this page',
    'Block',
    'Always allow',
    'Site permissions',
    'Requested access',
    'Microphone',
    'Camera',
    'Location', 'Headphone / speaker selection', 'Which devices may Google Meet use?',
  ],
};
async function askDevices(target: Target, keys: Permission[], text:string[], meeting=false) {
  const paths = {
    microphone:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3 M8 22h8',
    camera:'M3 5h12v14H3z M15 10l6-4v12l-6-4',
    'speaker-selection':'M3 16v-4a9 9 0 0 1 18 0v4 M3 13h5v8H5a2 2 0 0 1-2-2z M21 13h-5v8h3a2 2 0 0 0 2-2z',
  };
  const rows=keys.map(key=>`<label><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[key as keyof typeof paths]}"/></svg>
    ${text[key==='microphone'?6:key==='camera'?7:9]}${meeting?'<input type="checkbox" value="'+key+'">':''}</label>`).join('');
  const html=`<!doctype html><meta charset="utf-8">${mediaStyle(target.parent)}
    <style>h1{font-size:19px}label{display:flex;align-items:center;gap:14px;padding:14px;background:var(--card);border:1px solid var(--line);border-radius:10px;font-weight:550}
    label:has(input){cursor:pointer}label:has(input:checked),label:has(input):hover{border-color:var(--accent)}
    svg{width:22px;color:var(--accent)}input{margin-left:auto}footer{gap:8px}button{padding:8px 12px}</style>
    <header><h1>${meeting?text[10]:text[5]}</h1><small dir="ltr">${escapeText(target.access.origin)}</small></header>
    ${rows}<footer><button id="cancel">${text[0]}</button>
    ${meeting?'':'<button id="block">'+text[2]+'</button>'+(target.ephemeral?'':'<button id="always">'+text[3]+'</button>')}
    <button class="primary" id="allow" ${meeting?'disabled':''}>${text[1]}</button></footer>
    <script>
    const selected=()=>Array.from(document.querySelectorAll('input:checked'),e=>e.value);
    const allow=document.querySelector('#allow');
    document.onchange=()=>allow.disabled=!selected().length;
    window.choice=new Promise(resolve=>{
      for(const b of document.querySelectorAll('button'))b.onclick=()=>resolve({action:b.id,selected:selected()});
      window.onkeydown=e=>{if(e.key==='Escape')resolve(null)};
    });
    </script>`;
  return mediaDialog<{action:string;selected:string[]}>(target.parent,text[4],html,meeting?510:610,260+keys.length*70,target.valid);
}

// Wait for explicit consent before Chromium answers the meeting's first synchronous permission checks.
export function checkMeetingDevices(target: Target, url: URL) {
  const { access, rules } = target;
  if (access.meetingTask) return access.meetingTask;
  if (url.origin !== 'https://meet.google.com' || !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(url.pathname) ||
      access.origin !== url.origin || access.meetingAsked || access.pending || !target.valid()) return;
  const keys:Permission[]=['microphone','speaker-selection','camera'];
  const available=keys.filter(k=>!rules[k] && !access.once.has(k));
  if (!available.some(k=>k!=='speaker-selection')) return;
  access.meetingAsked = true;
  access.pending = true;
  access.meetingTask=(async()=>{
    const lang=(await target.locale()).split('-')[0];
    const choice=await askDevices(target,available,lang==='tr'||lang==='sv'?copy[lang]:copy.en,true);
    if (choice?.action==='allow' && target.valid()) {
      for (const k of available) if (choice.selected.includes(k) && !rules[k]) access.once.add(k);
    }
  })().finally(()=>{access.pending=false; access.meetingTask=undefined;});
  return access.meetingTask;
}

export async function requestAccess(target: Target, permission: string, media?: string[]) {
  const keys = kinds(permission, media);
  const { access, rules, ephemeral, parent } = target;
  if (access.meetingTask) await access.meetingTask;
  if (access.pending || !target.valid()) return false;
  if (!keys.length) return false;
  const locale = (await target.locale()).split('-')[0];
  if (access.pending || !target.valid()) return false;
  const text = locale === 'tr' || locale === 'sv' ? copy[locale] : copy.en;
  const decision = verdict(keys, rules, access.once);
  if (decision === 'deny') return false;
  if (decision === 'ask') {
    if (permission === 'notifications') return false;
    access.pending = true;
    try {
      const buttons = text.slice(0, ephemeral ? 3 : 4);
      const devices = permission === 'media' || permission === 'speaker-selection';
      const requested = keys.filter(k=>!rules[k] && !access.once.has(k));
      const choice = devices ? await askDevices(target,requested,text) : undefined;
      const result = devices ? {response:['cancel','allow','block','always'].indexOf(choice?.action ?? '')} : await appDialogs.showMessageBox(parent, {
        type: 'question',
        title: 'Sapifortis · ' + text[4],
        message: access.origin,
        detail:
          text[5] + ' · ' + keys.map((key) => text[key === 'microphone' ? 6 : key === 'camera' ? 7 : 8]).join(' + '),
        buttons,
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (!target.valid() || keys.some((key) => rules[key] === 'block')) return false;
      if (result.response === 2) target.save(requested, 'block');
      if (result.response === 3 && !ephemeral) target.save(requested, 'allow');
      else if (result.response === 1) keys.forEach((key) => access.once.add(key));
      else return false;
    } finally {
      access.pending = false;
    }
  }
  if (permission === 'media') {
    keys.forEach((key) => access.granted.add(key));
    target.update();
  }
  return true;
}
