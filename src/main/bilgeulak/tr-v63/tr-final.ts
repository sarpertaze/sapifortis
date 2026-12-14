import {parseCommand as previous,localizedWording as wording} from './tr-context-r3';
import {asksForTabAdvice} from './tr-context-r2';
import {finalTabs} from './tr-final-tabs';

const standard={
  settings:'Ayarları aç',help:'Yardım sayfasını aç',bookmark:'Bu sayfayı favorilerime ekle',
  closeActive:'Bu sekme hariç tüm sekmeleri kapat',closeDomain:'YouTube hariç tüm sekmeleri kapat',
  mute:'Diğer tüm sekmeleri sessize al'
} as const;
type Basic='settings'|'help'|'bookmark';

// Only a declarative context in the same family may accompany the request.
// In particular never strip an arbitrary sentence or resolve a different page.
function context(s:string):Basic|undefined {
  if(/^(?:(?:şifreler kaydediliyor mu|(?:varsayılan )?(?:tarayıcıyı|aramayı|arama motorunu|dili|izinleri)(?: tek tek)?) (?:kontrol edeceğim|değiştireceğim)|(?:önceki )?ayarlarım duruyor mu bakayım|tarayıcı (?:her defasında |hep )?aynı sayfayı açıyor|(?:kurulumdan sonra )?dil yanlış kalmış|bildirim almak istemediğim siteler var|(?:açılır pencerelere|izinlere|temalara) bakacağım|bilgisayarı değiştirdim)$/u.test(s))return 'settings';
  if(/^(?:(?:okuduğum |bunun )?bir açıklama(?: vardı|sı olmalı)|belgelerde bir şey arıyorum|(?:kullanım talimatını|açıklamayı) okuyacağım|bir tuşa bastım, ekran değişti|(?:bir )?kısayolu (?:yanlış hatırlıyorum(?: galiba)?|(?:bir türlü )?hatırlayamıyorum)|tarif edildiği gibi yapmadım galiba)$/u.test(s))return 'help';
  if(/^(?:bilgisayarı kapatacağım|sayfanın adını hemen unuturum|(?:hafta sonu|yarın|sonra) lazım olur)$/u.test(s))return 'bookmark';
}

const panel=/^(?:(?:bu |şu )?(?:tarayıcı(?:nın)?|sapifortis) )?(ayar(?:lar(?:ı(?:n[ıa])?|a)?)?|yardım(?:ı(?:n[ıa])?|a)?)(?: (?:sayfasın[ıa]|ekranın[ıa]|penceresin[ie]|panelin[ie]|bölümün[üe]|menüsün[üe]|sekmesin[ie]|merkezin[ie]))? (.+)$/u;
const navigate=/^(?:(?:sen|bir|orayı|görebilmem için) )?(?:aç(?:sana|alım|man yeter|ıverir misin|ar mısın(?:ız)?|abilir mi(?:sin|yiz)|ıp bırak)?|göster(?:sene|ir misin|ebilir misin)?|(?:ekrana )?getir(?:ir misin|ebilir misin)?|ekrana alalım|geç(?:elim|iver|ebiliriz)?|git|gidersen oradan bakarım|götür(?: beni|ebilir misin)?)(?: lütfen| artık)?$/u;
const current='(?:şu anki|bu|şu|şu an okuduğum|bu sekmedeki) (?:sayfayı|adresi)';
const destination='(?:yer imleri(?:m|n)e|favoriler(?:e|ime|im arasına))';
const save=new RegExp('^(?:'+current+' '+destination+'|'+destination+' '+current+') (?:ekle(?:meyi unutmayalım|yip saklayabilir miyiz|yelim)?|kaydet|kaydedelim|alalım)$','u');

function basic(s:string):Basic|undefined {
  const parts=s.split(/[.?!] /u);
  if(parts.length>2)return;
  let request=parts[0], family:Basic|undefined;
  if(parts.length===2){
    family=context(parts[0]);
    if(family)request=parts[1];
    else family=context(parts[1]);
    if(!family)return;
    const prior=previous(request,'tr');
    if(prior)return prior.intent===family?family:undefined;
  }
  const phrase=request.replace(/^(?:(?:bir göz atayım|bir inceleyeyim) dedim|kendim bulayım|bulamadım bir türlü), /u,'')
    .replace(/^(?:hemen|şimdi|en iyisi|bir zahmet|lütfen|önce|bana|beni) /u,'').replace(/^bir /u,'');
  if(save.test(phrase))return !family||family==='bookmark'?'bookmark':undefined;
  const target=phrase.replace(/^(?:gelelim|geçelim) (.+), orayı /u,'$1 ')
    .replace(/ kendim giremedim, sen götür$/u,' götür')
    .replace(/(?:, (?:ben (?:bulurum|oradan devam ederim)|bir şeye bakıp çıkacağım|merak ettiğim bir şey var)| bir göz atayım)$/u,'');
  const match=panel.exec(target);
  if(!match||!navigate.test(match[2]))return;
  const type=match[1].startsWith('ayar')?'settings':'help';
  if(!family||type===family)return type;
}

function additional(text:string){
  if(text.length>240||/["“”<>@\p{Cc}\u2028\u2029]/u.test(text)||asksForTabAdvice(text))return;
  const s=text.normalize('NFC').toLocaleLowerCase('tr').trim().replace(/ +/gu,' ').replace(/[.!?]$/u,'');
  if(/(?:^|[\s.,!?])(?:vazgeçtim|fikrimi değiştirdim|dokunma(?:yın)?|sakın|iptal)(?:$|[\s.,!?])/u.test(s))return;
  return basic(s)??finalTabs(text);
}

export function parseCommand(text:string,mode:Parameters<typeof previous>[1]='rules'):ReturnType<typeof previous> {
  if ((mode==='tr'||mode==='proposal') && /(?:^|[\s.,!?])arada bir(?=$|[\s.,!?])/u.test(
    text.replace(/"[^"]*"|“[^”]*”/gu,' ').toLocaleLowerCase('tr').replace(/ +/gu,' ')))return;
  const found=previous(text,mode);
  if(found||mode!=='tr'&&mode!=='proposal')return found;
  const intent=additional(text);
  if(intent)return {intent};
}

export function localizedWording(text:string,language:'tr'|'sv'){
  if(language==='tr'&&!previous(text,'tr')){
    const intent=additional(text);
    if(intent)return standard[intent];
  }
  return wording(text,language);
}
