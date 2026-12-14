import {asksForTabAdvice, localizedWording as wording, parseCommand as original} from './tab-scope';
import {reviewBasics} from './tr-basics';
import {reviewTabs} from './tr-tabs';

// Only an independent description of the user's situation can be set aside.
// The remaining clause still has to name one complete, supported operation.
function context(s:string) {
  if(s.length>80)return false;
  const words=s.split(' '),verb=words.pop(),subject=words.join(' ');
  if(!verb)return false;
  if(/^(?:bakayım|bakalım|okuyayım|yapayım|anlayayım|göreyim|öğreneyim)$/u.test(verb))
    return /^(?:doğru mu yapmışım|örneklere|tarif edildiği gibi|burada ne diyorlar|talimatları|açıklamaları|detayları|nasıl yapıldığını)?$/u.test(subject);
  if(/^(?:unuttum|unutuyorum|bulamadım|anlamadım|bilmiyorum)$/u.test(verb))
    return /^(?:nasıl (?:yapıldığını|yapacağımı)|(?:bu |şu anki )?sayfanın adını|yerini|adını|cevabını|yanıtını|aradığımı|kısayolunu)(?: hep)?$/u.test(subject);
  if(/^(?:bekliyorum|bitireceğim|kaçırmayalım|izleyeceğim|izliyorum|dinliyorum)$/u.test(verb))
    return /^(?:canlı )?(?:yayın|liste|video|ders|film|dizi|yemek tarifi)(?:y?[ıiuü])?$/u.test(subject);
  return /^(?:(?:bu |şu )?(?:özellik|konu|menü) bana yabancı|(?:f1|kısayol|yardım tuşu) çalışmıyor|(?:anlatımı|açıklaması|cevabı) vardır belki)$/u.test(s)
    || /^(?:(?:yarın|haftaya|sonra) (?:yine )?(?:lazım|bakacağım|bakacağız)|(?:günde|haftada) (?:bir|iki|üç) kez bakıyorum|not almama gerek kalmasın)$/u.test(s)
    || /^(?:(?:(?:maçın|videonun|dersin) )?sesi? (?:az |çok )?geliyor|araya reklam giriyor|biri konuşuyor)$/u.test(s);
}

function request(s:string) {
  // Keep contrast, conditions, quoted speech and additional actions intact.
  for(const pair of s.matchAll(/(?:[.,] | d[ae] )/gu)){
    const left=s.slice(0,pair.index),right=s.slice(pair.index+pair[0].length);
    if(context(left))return right;
    if(context(right))return left;
  }
  return s;
}

// Normalize nouns separately from the action. Never infer "close the rest"
// from a bare request to keep a tab or from a request about sound.
function tabs(s:string):ReturnType<typeof reviewTabs> {
  const clause=s
    .replace(/^(?:(?:bana )?bir sekme yeter|(?:artık )?(?:bunlarla işim bitti|diğerlerine ihtiyacım yok|diğer sitelerle işim yok))[,.] (?=(?:sadece|yalnızca|yalnız|bir tek) )/u,'')
    .replace(/^müziğim kesilmesin[.,] (?=(?:tek istediğim |sadece |yalnızca )youtube )/u,'')
    .replace(/^açık sekmelerimden /u,'')
    .replace(/(^| )(?:açtığım )?youtube(?:'un|'a ait)? (?:açık |tüm |bütün )?sekmeler(i(?:ni|m)?)?(?= |,|$)/gu,
      (_,lead,ending)=>lead+(ending==='ini'?'youtube sekmelerini':'youtube sekmeleri'))
    .replace(/youtube sekmeleri (?=(?:açık )?(?:bırak|tut))/u,'youtube sekmelerini ')
    .replace(/^(diğer|öbür|öteki) sitelerin sekmeleri /u,'$1 sitelere ait sekmeler ')
    .replace(/(sitelere ait sekmeler kapansın, youtube) sekmeleri /u,'$1 ')
    .replace(/, (?:ötekileri|diğerleri|öbürleri) (?=kapat)/u,', gerisini ')
    .replace(/(^| )seçili olan bu sekme/u,'$1seçili sekme')
    .replace(/ (hariç|dışında|haricinde) (?:açık )?(?:bir tek |bir )?sekme (?:bile )?kalmasın$/u,' $1 açık sekme kalmasın')
    .replace(/ sekme bırakma açık$/u,' açık sekme bırakma')
    .replace(/^tek istediğim /u,'sadece ')
    .replace(/^(.+ (?:kalsın|dursun|bırak))(?:,| da) başka (?:sekme|sayfa) açık (?:kalmasın|olmasın)$/u,'sadece $1')
    .replace(/^(.+ (?:kalsın|dursun)) da başka sekme kalmasın$/u,'sadece $1')
    .replace(/^(?:bugün )?bana (?:yalnızca |sadece )?(.+ sekme) lazım, /u,'$1 kalsın, ')
    .replace(/^(?:bu pencerede )?tek bir sekme açık kalsın, o da (.+ sekme) olsun$/u,'sadece $1 açık kalsın');
  const intent=reviewTabs(clause);
  if(intent==='closeDomain'||intent==='closeActive')return intent;
  // An explicit keep-open request can qualify mute, never close.
  const audio=s.replace(/, sekmeler açık kalsın$/u,'')
    .replace(/ açık tutarak sessize /u,' sessize ')
    .replace(/sekmeler(?:im)?in (?:tümünü|hepsini) /u,'sekmeleri ')
    .replace(/sekmeler(?:im)?in hiçbirinden ses gelmesin$/u,'sekmelerin sesi olmasın')
    .replace(/sessize alalım mı$/u,'sessize alalım');
  if(reviewTabs(audio)==='mute'||original(audio,'tr')?.intent==='mute')return 'mute';
}

function secondary(text:string) {
  if(/["“”<>\r\n\u2028\u2029]/u.test(text)||asksForTabAdvice(text))return;
  const s=request(text.normalize('NFC').toLocaleLowerCase('tr').replaceAll('’',"'")
    .trim().replace(/ +/gu,' ').replace(/[.!?]$/u,'')).replace(/^mümkünse /u,'');
  const simple=s.replace(/yardım (?:penceresini|merkezini)/u,'yardım ekranını')
    .replace(/yardım (?:penceresi|merkezi)/u,'yardım ekranı')
    .replace(/ (?:sen )?açabilir misin$/u,' aç')
    .replace(/yardım (?:paneli|ekranı|menüsü|sayfası) açılsın$/u,'yardım sayfasını aç')
    .replace(/^önümdeki sayfayı /u,'bu sayfayı ')
    .replace(/ (favorilerime|favorilere|yer imlerine|yer imlerime) (?:atıver|atar mısın|kaydet)$/u,' $1 ekle');
  const intent=reviewBasics(simple)??tabs(s);
  if(intent)return {intent};
}

export function parseCommand(text:string,mode:Parameters<typeof original>[1]='rules'):ReturnType<typeof original>{
  const known=original(text,mode);
  if(known||(mode!=='tr'&&mode!=='proposal'))return known;
  return secondary(text);
}

// The normal path verifies both translations and model output against the
// Turkish proposal. A model guess alone cannot create or widen a preview.
export function localizedWording(text:string,language:'tr'|'sv') {
  if(language==='tr'&&!original(text,'tr')){
    switch(secondary(text)?.intent){
      case 'closeDomain':return 'YouTube hariç tüm sekmeleri kapat';
      case 'closeActive':return 'Bu sekme hariç tüm sekmeleri kapat';
      case 'mute':return 'Diğer tüm sekmeleri sessize al';
      case 'help':return 'Yardım sayfasını aç';
      case 'bookmark':return 'Bu sayfayı favorilerime ekle';
      case 'settings':return 'Ayarları aç';
    }
  }
  return wording(text,language);
}
