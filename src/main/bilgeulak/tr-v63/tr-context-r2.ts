import {parseCommand as context,localizedWording as wording} from './tr-context';
import {asksForTabAdvice as previousAdvice} from './tab-scope';

const normalize=(text:string)=>text.normalize('NFC').toLocaleLowerCase('tr').replaceAll('’',"'")
  .trim().replace(/ +/gu,' ').replace(/[.!?]$/u,'');

// Do not resolve a reference to an unspecified earlier page using today's
// active tab. A quoted group term is data, not a request about the past.
export function asksForTabAdvice(text:string) {
  const s=normalize(text.replace(/"[^"]*"|“[^”]*”/gu,' '));
  if(previousAdvice(s))return true;
  if(!/(?:^|[ ,])(?:sekme|sayfa|adres|bağlantı)\p{L}*/u.test(s))return false;
  return /(?:^|[ ,])hangi (?:\p{L}+ ){0,2}(?:sayfayı|sekmeyi|adresi|bağlantıyı) .*(?:favori|yer imi|yer imler|kaydet|ekle|yıldızla)/u.test(s)
    || /(?:^|[ ,])(?:neden|niye|niçin|hangi) .*(?:mış|miş|muş|müş|acak|ecek)[td][ıiuü](?:k|m|n)?$/u.test(s)
    || /^(?:bu |şu )?(?:son|önceki|o) (?:sekmeyi|sayfayı) nasıl (?:geri getir|kurtar|bul)\p{L}*$/u.test(s);
}

// Distinguish the user's own purpose ("... göreyim") from an instruction
// to the browser. Only one bounded, non-operative clause can be discarded.
function purpose(s:string) {
  if(s.length>86||!/^([\p{L}]+ ){1,7}(?:bakayım|göreyim|okuyayım|inceleyeyim|öğreneyim|anlayayım|düzelteyim|düzenleyeyim|kişiselleştireyim|gidereyim|dinleyeyim|duyayım|odaklanayım|göstereyim|devam edeyim|göz atayım)$/u.test(s))return false;
  if(/(?:^| )\p{L}+(?:sa|se|madan|meden|ınca|ince|unca|ünce|masın|mesin|mayın|meyin|dığında|diğinde) /u.test(s))return false;
  return !/(?:^| )(?:(?:ama|ve|ya da|sonra da|eğer|ancak|fakat|şayet|yoksa) |vazgeç|iptal|sakın|istem|komut|onay|önizleme|şart|hariç|dışında|süre|dakika|saniye|pencere|sekm|youtube|sessiz|sustur|kapat|aç|ekle|kaydet|sil|bırak|çalıştır|uygula|yapma|geri al|söyle|dedi|yazdı|talimat|değil|bekle|önce |yarın aç)/u.test(s);
}

function background(s:string){
  return /^(?:(?:dün |galiba )?(?:bir şeyi kapattım|yanlış yaptım|tarif edildiği gibi yapmadım)(?: galiba)?|(?:bunun )?bir açıklaması olmalı|(?:bir yerde )?anlatılıyordu bu|böyle denemekle olmayacak|(?:bu )?(?:renk|tema|görünüm) bana göre değil|(?:gezinti )?(?:düğmeler|seçenekler|ayarlar)(?:i)? değişmiş|(?:hafta sonu|yarın|sonra) lazım olur)$/u.test(s)
    || /^(?:(?:ekran|ortalık) (?:çok )?karıştı|yer kalmadı(?: yukarıda)?|bu kadar sekme beni yoruyor|(?:şarkının sözleri|sesler) anlaşılmıyor|biri (?:daha )?konuşuyor(?: sanki)?|(?:arka tarafta )?reklam başladı)$/u.test(s)
    || /^(?:(?:arka arkaya |sadece )?(?:birkaç )?(?:video|film|klip) izleyeceğim|(?:video|klip) listem açık|(?:tarifleri|videoları) açtım(?: bile)?|(?:yayının|dersin) başlamasına az kaldı|kanalı inceleyeceğiz)$/u.test(s);
}

function clause(s:string) {
  const lead=/^([^.]+)\. (.+)$/u.exec(s);
  if(lead&&background(lead[1]))return lead[2];
  for(const sep of s.matchAll(/(?:, | d[ae] | ki )/gu)){
    if(purpose(s.slice(sep.index+sep[0].length)))return s.slice(0,sep.index);
  }
  // A polite conditional verb can introduce the user's own purpose. Never
  // remove a condition on whether or when an operation should be performed.
  const wish=/^(.+ )(aç|göster|getir|al)(?:abilir|ebilir|ır|ir|ar|er)?s(?:an(?:ız)?|en(?:iz)?) (.+)$/u.exec(s);
  if(wish&&purpose(wish[3]))return wish[1]+wish[2];
  return s;
}

const panel=/^(?:(?:tarayıcı(?:nın)?|sapifortis(?:'in)?|uygulama(?:nın)?) )?(yardım|ayar(?:lar)?)(?:ı(?:nı)?|a|ına| (?:sekmesi|sayfası|bölümü|ekranı|penceresi|merkezi|menüsü|paneli|kısmı)(?:n[aeıiuü])?)? (.+)$/u;
const show=/^(?:(?:bir |ekrana )?(?:aç|göster|getir)(?:alım|elim|abilir miyiz|ebilir miyiz|ar mısın|ir misin|ıp bırak)?|ekrana al(?:alım)?|(?:gir|git|geç|götür|yönlendir)(?:elim|iver|sek|er misiniz|ebiliriz|ir misin| beni)?|gidelim|bulamadım, açar mısın)$/u;
function request(text:string){
  const s=clause(normalize(text)).replace(/^(?:hemen |önce |en iyisi |beni )/u,'')
    .replace(/ (?:artık|lütfen|bir)$/u,'');
  const match=panel.exec(s);
  if(match&&show.test(match[2]))return match[1]==='yardım'?'Yardım sayfasını aç':'Ayarları aç';
  const target=/^(?:burayı|(?:bu|şu|şu anki|bu sekmedeki|(?:şu an )?(?:okuduğum|baktığım)) (?:sayfayı|sekmeyi|adresi)) (.+)$/u.exec(s);
  if(target&&/^(?:(?:favorilerime|favorilere|yer imlerime|yer imlerine|favorilerim arasına) (?:al|alalım|kaydet|kaydedelim|kaydediversek mi|ekle)|(?:favorilerimde|yer imlerimde) görmek istiyorum, ekle)$/u.test(target[1]))
    return 'Bu sayfayı favorilerime ekle';
  // Reuse the original full-clause grammar after normalizing the reference.
  return s.replace(/(^| )(?:şu an(?:da)? )?(?:üzerinde çalıştığım bu|önümüzdeki|etkin olan) sekme/u,'$1etkin sekme')
    .replace(/(^| )(?:açık )?youtube(?:\.com)?(?:'daki|'a ait|'da açık olan)? (?:tüm )?sekmeler(i(?:mi|m|ni)?)?(?= |,|$)/gu,
      (_,start,ending)=>start+(/^(?:imi|ini)$/u.test(ending)?'youtube sekmelerini':'youtube sekmeleri'))
    .replace(/^açık bırakacağın tek şey (youtube sekmeleri) olsun$/u,'sadece $1 açık kalsın')
    .replace(/ (dışında|haricinde|hariç) (?:tek bir sekme bile açık|başka açık sekme) kalmasın$/u,' $1 açık sekme kalmasın')
    .replace(/ (?:dışında|haricinde) (?:başka sekme görmek|açık sekme) istemiyorum, diğerlerini kapat$/u,' hariç tüm sekmeleri kapat')
    .replace(/^youtube sekmeleri kapanmasın, diğer sitelerin sekmelerini /u,'youtube açık kalsın, diğer sitelerin sekmelerini ')
    .replace(/^yalnız etkin sekme sesli kalsın, diğerlerini sustur$/u,'diğer sekmeleri sessize al')
    .replace(/(^| )(?:geri )?kalan (?:tüm )?(?:açık )?sekmeler/u,'$1diğer sekmeler')
    .replace(/sekmeleri açık bırak ama seslerini (?:tamamen )?kes$/u,'sekmeleri sessize al')
    .replace(/sekmelerin sesi (?:tamamen )?kesilsin$/u,'sekmeler sessize alınsın')
    .replace(/sekmelerimi /u,'sekmeleri ');
}

function group(text:string){
  const q=/^([^"“”]*)(?:"([^"“”]+)"|“([^"“”]+)”)([^"“”]*)$/u.exec(text);
  if(!q)return;
  const frame=normalize(q[1]+'\0'+q[4]);
  if(!/^(?:sekmeler arasında \0 ile eşleşenleri (?:birlikte )?gruplamamız mümkün mü|\0 (?:ifadesi )?hangi sekmelerde geçiyorsa onları bir grupta topla|gruplama yapalım, \0 geçen tüm sekmeler birlikte olsun)$/u.test(frame))return;
  return context('"'+(q[2]??q[3])+'" geçen sekmeleri grupla','tr');
}

export function parseCommand(text:string,mode:Parameters<typeof context>[1]='rules'):ReturnType<typeof context>{
  if(!['tr','proposal','rules'].includes(mode))return context(text,mode);
  if(asksForTabAdvice(text))return;
  const found=context(text,mode);
  if(found||mode==='rules'||text.length>240||/[<>\p{Cc}\u2028\u2029]/u.test(text))return found;
  if(/["“”]/u.test(text))return group(text);
  const simplified=request(text);
  if(simplified!==normalize(text))return context(simplified,'tr');
}

export function localizedWording(text:string,language:'tr'|'sv'){
  if(language==='tr'){
    switch(parseCommand(text,'tr')?.intent){
      case 'help':return 'Yardım sayfasını aç';
      case 'settings':return 'Ayarları aç';
      case 'bookmark':return 'Bu sayfayı favorilerime ekle';
      case 'closeActive':return 'Bu sekme hariç tüm sekmeleri kapat';
      case 'closeDomain':return 'YouTube hariç tüm sekmeleri kapat';
      case 'mute':return 'Diğer tüm sekmeleri sessize al';
      case 'group':if(group(text))return '"'+parseCommand(text,'tr')?.query+'" geçen sekmeleri grupla';
    }
  }
  return wording(text,language);
}
