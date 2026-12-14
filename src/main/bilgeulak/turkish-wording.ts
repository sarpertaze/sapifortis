// Normalize Turkish browser terminology before offline translation. Only
// non-group requests are eligible, so no user-supplied literal is rewritten.
// The caller checks that the entire original proposal survives unchanged.
export function turkishWording(text:string):string {
  const lower=text.toLocaleLowerCase('tr');
  const phrase=lower
    .replace(/^(lütfen,? )?(?:diğer (?:(?:tüm|bütün) )?|(?:tüm|bütün) diğer )sekmeleri /u,
      '$1bu sekme hariç tüm sekmeleri ')
    .replace(/ sekmeleri sustur(?=[.!?]?$)/u,' sekmeleri sessize al')
    .replace(/ sekmeleri susturabilir misin(iz)?(?=[.!?]?$)/u,' sekmeleri sessize alabilir misin$1')
    .replace(/ sekmeleri susturur musun(uz)?(?=[.!?]?$)/u,(_,plural)=>' sekmeleri sessize alır mısın'+(plural?'ız':''))
    .replace(/ (?:yer imi|yer işareti) olarak (?:kaydet|ekle)(?=[.!?]?$)/u,' favorilerime ekle');
  return phrase===lower?text:phrase.charAt(0).toLocaleUpperCase('tr')+phrase.slice(1);
}
