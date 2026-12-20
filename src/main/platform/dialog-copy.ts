import type { BaseWindow } from 'electron';

const languages = new WeakMap<BaseWindow,string>();
export function setDialogLocale(win:BaseWindow, locale:string) {
  languages.set(win,locale);
}
export function dialogLocale(win?:BaseWindow) { return win && languages.get(win); }

// Translate only browser-owned labels. Filenames, addresses and extension names
// are kept verbatim, separate from trusted text.
const labels = new Map<string, [string, string]>([
  ['Cancel','İptal','Avbryt'],
  ['Remove','Kaldır','Ta bort'],
  ['Allow','İzin ver','Tillåt'],
  ['Open file','Dosyayı aç','Öppna filen'],
  ['Clear history','Geçmişi temizle','Rensa historiken'],
  ['Restore library','Kitaplığı geri yükle','Återställ biblioteket'],
  ['Roll back','Geri al','Ångra'],
  ['Import bookmarks','Yer imlerini içe aktar','Importera bokmärken'],
  ['Remove workspace','Çalışma alanını kaldır','Ta bort arbetsytan'],
  ['Remove extension','Eklentiyi kaldır','Ta bort tillägget'],
  ['Extension permissions','Eklenti izinleri','Tilläggsbehörigheter'],
  ['Extension debugger','Eklenti hata ayıklayıcısı','Felsökning av tillägg'],
  ['Keep current version','Mevcut sürümü koru','Behåll nuvarande version'],
  ['Allow all declared sites','Listelenen tüm sitelere izin ver','Tillåt alla angivna webbplatser'],
].map(([en,tr,sv]):[string,[string,string]]=>[en,[tr,sv]]));

export function dialogLabel(lang:string,label:string) {
  const pair=labels.get(label);
  return pair && lang==='tr'?pair[0]:pair && lang==='sv'?pair[1]:label;
}
export function dialogText(win:BaseWindow,en:string,tr:string,sv:string) {
  const lang=dialogLocale(win)?.split('-')[0];
  return lang==='tr'?tr:lang==='sv'?sv:en;
}
