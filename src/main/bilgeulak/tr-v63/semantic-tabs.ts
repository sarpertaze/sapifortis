import {reviewTabs} from './tr-tabs';

// Only remove a complete declarative clause. In particular a timer or a
// condition attached to the verb must remain part of the parsed request.
function background(s:string) {
  return /^(?:bugünlük bu kadar|(?:bana )?(?:tek bir|bir|tek) sekme yeter|tek sekmeyle çalışacağım|bunlarla işim bitti|diğer sitelerle işim yok|başka siteye bakmayacağım|hepsini (?:tek tek )?kapatmak uzun sürecek)$/u.test(s)
    || /^(?:(?:şimdi|biraz) )?(?:film|video|klip|dizi|yayın|yemek tarifi) (?:izleyeceğim|izliyorum)$/u.test(s)
    || /^(?:(?:son )?(?:videoya|şarkıya|klibe) geldim|(?:şarkıları|videoları|klipleri) seçtim|(?:videolar|klipler|şarkılar) (?:hazır|(?:peş peşe )?açık)|(?:şarkım|videom|müziğim) (?:yarıda kalmasın|kesilmesin)|yayını kaçırmayalım)$/u.test(s)
    || /^(?:(?:her yerden|başka bir yerden) (?:ses|müzik) geliyor|(?:kulaklığımda )?sesler karışıyor|(?:yayına|toplantıya) bağlandım|(?:filmde|videoda|yayında) ne dediklerini anlamıyorum|(?:şimdi )?sıra bende)$/u.test(s);
}

function tabClause(s:string) {
  for(const separator of s.matchAll(/[.,] /gu)){
    const left=s.slice(0,separator.index),right=s.slice(separator.index+2);
    if(background(left))return right;
    if(background(right))return left;
  }
  return s;
}

// Resolve the named set before interpreting the verb. The spelling of a
// domain must match a whole token, with only known case endings allowed.
function references(s:string) {
  return s
    .replace(/^(?:açık )?sekmeler(?:im)?den (?=sadece |yalnız|bir tek )/u,'')
    .replace(/(^| )(?:(?:şu an(?:da)? )?(?:(?:aktif|etkin|seçili|açık) olan bu|(?:aktif|etkin|seçili) olan|ekranda gördüğüm|üzerinde olduğum|içinde olduğum|kullandığım|baktığım)(?: bu)?|aktif|etkin|seçili|bu) sekme(m(?:i)?|yi)?(?= |,|$)/gu,
      (_,lead,ending)=>lead+(/^(?:mi|yi)$/u.test(ending)?'etkin sekmeyi':'etkin sekme'))
    .replace(/(^| )(?:açtığım )?youtube(?:\.com)?(?:'un|'a ait|'daki|'da açtığım| için açık olan)? (?:açık |tüm |bütün )?sekmeler(?:inin (?:tamamı(?:nı)?|hepsi(?:ni)?)|imi|im|ini|i)?(?= |,|$)/gu,
      (noun:string,lead:string)=>lead+'youtube '+(/(?:tamamını|hepsini|imi|ini)$/u.test(noun)?'sekmelerini':'sekmeleri'))
    .replace(/youtube sekmeleri (?=(?:açık )?(?:bırak|tut))/u,'youtube sekmelerini ')
    .replace(/(^| )sekmelerim(i|in)(?= |,|$)/gu,'$1sekmeler$2');
}

function closing(s:string) {
  const command=s
    .replace(/^tek istediğim /u,'sadece ')
    .replace(/^tek bir sekme açık kalsın, o da (etkin sekme) olsun$/u,'sadece $1 açık kalsın')
    .replace(/^((?:etkin sekme(?:yi)?|youtube sekmeleri(?:ni)?) (?:açık )?(?:kalsın|dursun|bırak|tut))(?:,| da) başka sekme (?:açık )?kalmasın$/u,'sadece $1')
    .replace(/ (hariç|dışında|haricinde) (?:açık )?(?:bir tek |bir |hiçbir )?sekme (?:bile |açık )?(?:kalmasın|olmasın|bırakma(?: açık)?)$/u,' $1 açık sekme kalmasın')
    .replace(/^diğer sitelerin sekmeleri kapansın, youtube sekmeleri /u,'diğer sitelere ait sekmeler kapansın, youtube ')
    .replace(/^(youtube sekmelerini (?:açık )?(?:bırak|tut)), diğer siteleri kapat$/u,'$1, gerisini kapat')
    .replace(/, (?:ötekileri|diğerlerini|öbürlerini) (?=kapat)/u,', gerisini ');
  const intent=reviewTabs(command);
  if(intent==='closeDomain'||intent==='closeActive')return intent;
}

function audio(s:string) {
  // Preserve the object of "kapat". Only the sound can be turned off here.
  const command=s
    .replace(/sekmelerin (?:tümünü|tamamını|hepsini) /u,'sekmeleri ')
    .replace(/sekmelerin (?:tümü|tamamı|hepsi) sessizde olsun$/u,'sekmeleri sessize al')
    .replace(/ (?:hariç|dışında|haricinde) her sekme sessize alınsın$/u,' hariç sekmeleri sessize al')
    .replace(/ (?:bir kerede |tek seferde |tamamen )?(?:kapatmadan )?sessize (?:alıver|alalım mı|alman mümkün mü(?: acaba)?|almanı istiyorum|al)$/u,' sessize al')
    .replace(/ (sesini|sesi) (?:tamamen|bir kerede|tek seferde) /u,' $1 ');
  if(reviewTabs(command)==='mute')return 'mute';
}

export function semanticTabs(text:string):'closeActive'|'closeDomain'|'mute'|undefined {
  if(text.length>512||/["“”<>\r\n\u2028\u2029]/u.test(text))return;
  const s=tabClause(text.normalize('NFC').toLocaleLowerCase('tr').replaceAll('’',"'")
    .trim().replace(/ +/gu,' ').replace(/[.!?]$/u,''))
    .replace(/^(?:bir zahmet|lütfen|şu anda|şimdi|bu pencerede),? /u,'')
    .replace(/,? (?:şimdi|lütfen|rica etsem)$/u,'');
  const clause=references(s);
  return audio(clause)??closing(clause);
}
