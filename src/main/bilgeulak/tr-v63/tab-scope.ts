import {parseCommand as previous} from './tr-review';
import {reviewTabs} from './tr-tabs';
import {reviewBasics} from './tr-basics';
import {localizedWording as originalWording} from '../localized-wording';

// Deliberation about a selection is neither a command nor a help topic.
export function asksForTabAdvice(text:string) {
  const s=text.toLocaleLowerCase('tr').replace(/"[^"]*"|“[^”]*”/gu,'').trim();
  return /(?:^| )sekme\p{L}*/u.test(s) &&
    /(?:^| )(?:(?:kapat?sa[mk]|sustursa[mk]|sessize alsa[mk]) mı acaba|nasıl (?:düzenle|grupla|sırala)m[ae]l[ıi](?:yız|yım|yiz|yim)?)[?!.]*$/u.test(s);
}

// Normalize inflection on explicit tab references only. The existing
// full-clause grammar must still prove the action and its protected set.
function tabForms(s:string) {
  return s.replace(/^(?:şimdi|artık|bir zahmet) /u,'')
    .replace(/,? (?:lütfen|artık|rica etsem)$/u,'')
    .replace(/^(?:(?:bu pencerede|tarayıcıda) açık sekme olarak |(?:üstteki |açık olan |bütün )?sekmeler(?:im)?den (?=sadece |yalnız|bir tek ))/u,'')
    .replace(/(^| )(?:(?:şu an )?açık olan bu|içinde bulunduğum|bakmakta olduğum|seçili olan|önümdeki|ekrandaki) sekme(?= |yi |m |$)/gu,'$1etkin sekme')
    .replace(/(^| )sekmemi(?= |$)/gu,'$1sekmeyi')
    .replace(/(^| )sekmem(?= |$)/gu,'$1sekme')
    .replace(/(^| )(?:açık )?youtube(?:\.com)?(?:'a ait|'daki| için açtığım)? (?:bütün )?sekmeler(?:inin (?:tamamını|hepsi)|imi|im|ini|i)?(?= |,|$)/gu,
      (noun:string,lead:string)=>lead+'youtube '+(/(?:tamamını|imi|ini)$/u.test(noun)?'sekmelerini':'sekmeleri'))
    .replace(/youtube sekmeleri (?=(?:açık )?(?:tut|bırak))/u,'youtube sekmelerini ')
    .replace(/youtube sekmeleri (?=(?:dışında|haricinde) sekme istemiyorum, )/u,'youtube ')
    .replace(/(^| )sekmelerim(in|i)(?= |$)/gu,'$1sekmeler$2')
    .replace(/(^| )kalan (?:tüm|bütün) sekmeler/gu,'$1diğer sekmeler')
    .replace(/ (hariç|haricinde|dışında) (?:(?:başka |açık (?:duran |kalan )?)?sekme (?:olmasın|kalmasın))$/u,' $1 açık sekme kalmasın')
    .replace(/ ((?:kalsın|dursun)(?: sadece| bir tek)?) (?:ekranda|şimdi|yeter)$/u,' $1')
    .replace(/^(?:başka sekme kalmasın, |elimde )(?=(?:sadece|yalnızca|bir tek) [^,]+ sekme(?:leri)? (?:açık )?(?:kalsın|dursun)(?: açık)?$)/u,'')
    .replace(/^(?:bugün )?(.+ sekme(?:leri)?) yeter bana, (?=gerisini )/u,'$1 kalsın, ')
    .replace(/ kapanmasın, onun (?:dışında|haricinde) hepsini /u,' açık kalsın, gerisini ')
    .replace(/^(.+ sekme) (?:tek başına (kalsın|dursun)|(kalsın|dursun) (?:sadece|bir tek))$/u,'sadece $1 $2$3')
    .replace(/sekmelerin (?:tamamının )?sesini (?:tamamen )?/u,'sekmelerin sesini ')
    .replace(/sekmelerin tamamını /u,'sekmelerin hepsini ')
    .replace(/ (?:kapatma|açık bırak) ama sessiz yap$/u,' sessize al')
    .replace(/ sesi kesik olsun$/u,' sesi kapalı olsun')
    .replace(/ (susturalım|sessize alalım) da (?:anlayayım|duyayım|dinleyeyim)$/u,' $1')
    .replace(/ (?:tek seferde |topluca )(?=sustur|sessize al)/u,' ')
    .trim();
}

// A short personal reason may precede one complete request. Never discard
// arbitrary text before a comma, a second action, a condition or a timer.
function requestClause(s:string) {
  const split=/^([^.,]+)[.,] (.+)$/u.exec(s);
  if(!split)return s;
  const [,reason,request]=split;
  if(/^(?:kamera|mikrofon|konum) iznini kontrol etmem (?:gerek|lazım)$/u.test(reason) ||
     /^(?:(?:ayarları|seçenekleri|menüyü) anlayamadım|(?:adını|ismini) unutuyorum)$/u.test(reason) ||
     /^(?:toplantıday(?:ım|ız)|(?:derste|görüşmede)y(?:im|iz))$/u.test(reason) ||
     /^(?:(?:kahvaltıda|akşam) )?(?:video|film|dizi) izliyor(?:um|uz)$/u.test(reason))return request;
  return s;
}

export function parseCommand(text:string,mode:Parameters<typeof previous>[1]='rules'):ReturnType<typeof previous> {
  if(mode!=='tr'&&mode!=='proposal')return previous(text,mode);
  if(asksForTabAdvice(text))return;
  const known=previous(text,mode);
  if(known||/["“”<>\r\n\u2028\u2029]/u.test(text))return known;
  const s=requestClause(text.normalize('NFC').toLocaleLowerCase('tr').replaceAll('’',"'").trim().replace(/ +/gu,' ').replace(/[.!?]$/u,''));
  const simple=s.replace(/ aç da (?:bakayım|bakalım)$/u,' aç')
    .replace(/^şu anki (sayfayı|adresi) /u,'bu $1 ')
    .replace(/ (favorilere|yer imlerine|yer imlerime|favorilerime) at(?:ıversen iyi olur)?$/u,' $1 ekle');
  const intent=reviewTabs(tabForms(s))??reviewBasics(simple);
  if(intent)return {intent};
}

// Use the verified exception, not a keyword such as "kapat" or "ses".
// commandModelInput reparses this wording and compares the entire proposal.
export function localizedWording(text:string,language:'tr'|'sv') {
  if(language==='tr'){
    switch(parseCommand(text,'tr')?.intent){
      case 'closeActive': return 'Bu sekme hariç tüm sekmeleri kapat';
      case 'closeDomain': return 'YouTube hariç tüm sekmeleri kapat';
      case 'mute': return 'Diğer tüm sekmeleri sessize al';
      case 'bookmark': return 'Bu sayfayı favorilerime ekle';
      case 'settings': return 'Ayarları aç';
      case 'help': return 'Yardım sayfasını aç';
    }
  }
  return originalWording(text,language);
}
