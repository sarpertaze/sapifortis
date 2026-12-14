import {semanticTabs} from './semantic-tabs';

type TabIntent='closeActive'|'closeDomain'|'mute';

// A situation can explain one operation. It must not supply its target.
function situation(s:string):TabIntent|undefined {
  if(/^(?:(?:bu|şu) (?:belgeyi|kaydı|formu) (?:bitireyim|tamamlamam gerek|dolduracağım)|(?:daha )?burada işim var|(?:ben )?buradan devam ediyorum|diğerlerini okudum bitirdim|sekmeler üst üste bindi|(?:yalnız|sadece) bu (?:belge|sayfa) gerekli|bundan başka bir yere bakmayacağım)$/u.test(s))return 'closeActive';
  if(/^(?:(?:(?:şimdi|sadece|yalnızca) )?(?:maç|konser|ders|film|video|klip|yayın) izleyece(?:ğim|ğiz)|(?:ders için )?(?:video|şarkı|klip) (?:seçiyorum|seçmem lazım)|(?:şarkıları|klipleri|videoları) (?:peş peşe )?açtım|(?:müzik|video) (?:kanalları|listeleri) (?:zaten )?açık|(?:müzik )?videolarına geçeceğim|(?:canlı )?dersler orada|youtube üzerinden takip ediyorum|bugün (?:yayın|maç) günü)$/u.test(s))return 'closeDomain';
  if(/^(?:(?:karşı tarafa|mikrofona) (?:ses|müzik|gürültü) gidiyor|(?:ses )?kaydına (?:ses|müzik|gürültü) karışıyor|(?:arkadan )?(?:bir )?(?:reklam|görüşme|toplantı) başladı|(?:filmde|videoda|yayında) ne dediklerini duyamıyorum|gürültü oluyor)$/u.test(s))return 'mute';
}

const only='(?:bir tek|sadece|yalnızca|yalnız)';
const other='(?:diğer|öteki|öbür|(?:geri )?kalan)';
const extent='(?:(?:tüm|bütün) )?(?:açık )?';
const join='(?:, |[.?] | d[ae] | ve )';
const close='(?:topluca )?kapa(?:t|tıver|yalım|talım|tsana(?: bir)?|tabilir mi(?:sin|yiz)|tır mısın(?:ız)?)';
const keep='(?:aynı şekilde |aynen )?(?:açık )?(?:kal(?:sın|acak)|dur(?:sun|acak)|(?:bırak|tut)(?:sana|alım|abilir mi(?:sin|yiz)|sak olur mu|ar mısın|ır mısın)?|görmek istiyorum)(?: açık)?';
const retain='@ '+keep;
const rest='(?:'+other+' '+extent+'sekmeler(?:i|in (?:tamamını|hepsini|tümünü))|'+other+'leri(?:ni|nin (?:tamamını|hepsini|tümünü))|gerisini|onun dışındakileri)';
const restSubject=other+'(?: '+extent+'sekmeler|lerinin (?:hepsi|tamamı|tümü))';
const noOther='başka (?:hiçbir )?(?:açık )?(?:sekme|site) (?:açık )?kalmasın(?: açık| istiyorum)?';
const except='@ (?:hariç|dışında|haricinde)';
const entire=(s:string)=>new RegExp('^(?:'+s+')$','u');

// @ denotes exactly one protected set. A bare retain clause is insufficient.
const closure=[
  only+' '+retain,
  '@ (?:tek başına '+keep+'|'+keep+' '+only+')',
  'tek (?:bir )?sekme (?:açık )?kalsın, o da @ olsun',
  noOther+join+'(?:'+only+' )?'+retain,
  retain+join+noOther,
  '(?:'+only+' )?(?:'+retain+'|@ (?:lazım sadece|kapatma)|(?:bana )?@ yeter)'+join+'(?:'+rest+' '+close+'|'+restSubject+' kapansın)',
  '@ (?:açık )?(?:bırakıp|bırakarak|tutup|tutarak) '+rest+' '+close,
  rest+' kapa(?:yı|tı)p (?:'+only+' )?'+retain,
  'hepsini kapatacağız ama '+retain,
  except+' (?:(?:başka |açık |bir tane bile |tek |hiçbir sitenin )?sekme(?:si)? (?:bile |açık )?kalmasın|başka hangi sekme varsa '+close+')',
  '@ (?:dışındaki|haricindeki) '+extent+'sekmeleri '+close,
  '@ (?:dışındakilerin|haricindekilerin) (?:hepsini|tamamını|tümünü) '+close
].map(entire);

const otherSites=entire('(?:'+other+' '+extent+'sitelerin '+extent+'sekmelerini|'+other+' sitelerdekileri|youtube olmayanları)');
function protectedSet(s:string) {
  const active=s.replace(/(^| )(?:(?:şimdi|şu an(?:da)?) )?(?:(?:aktif|etkin|seçili) (?:durumdaki|olan)|(?:bu )?(?:etkin|aktif|seçili)|açık olan bu|şu anki|ekrandaki|görüntülediğim|baktığım|(?:içinde )?bulunduğum|içinde olduğum|bu)(?: bu)? sekme(?:m(?:i)?|yi)?(?= |,|$)/u,'$1@');
  if(active!==s)return closure.some(r=>r.test(active))?'closeActive':undefined;
  const site=s.replace(/(^| )(?:açtığım |şu açık |açık )?youtube(?:\.com)?(?:(?:'a ait|'da açtığım|'dan açılmış|'daki)? (?:açık |tüm |bütün )?sekmeler(?:i(?:m|ni|mi)?|(?:in|inin) (?:hepsi|tamamı|tümü)(?:ni|nı|nü)?)?)?(?= |,|$)/u,'$1@');
  if(s===site)return;
  const domain=site.replace(/^sadece @ ile işim var, /u,'@ kalsın, ')
    .replace(/(, |ıp |up )([^,]+?) (?=kapa)/u,(match,lead,noun)=>otherSites.test(noun)?lead+'gerisini ':match);
  if(closure.some(r=>r.test(domain)))return 'closeDomain';
}

const target='(?:açık (?:olan|duran) )?'+other+' '+extent+'sekmeler';
const owner='(?:'+target+'in|(?:şu an(?:da)? )?(?:seçili|etkin|aktif|bu) sekme (?:haricindeki|dışındaki) her sekmenin)';
const audio=[
  owner+' ses(?:ini|lerini) (?:(?:tamamen|bir kerede) )?(?:'+close+'|kes(?:ebilir misin|er misin)?)',
  owner+' sesi (?:hiç gelmesin|(?:tamamen )?kapansın|kesilsin)',
  target+'i (?:sessize al(?:ıver|alım|manı istiyorum|ır mısın|abilir miyiz)?|sustur(?:abilir misin)?)'
].map(entire);

function resolve(s:string):TabIntent|undefined {
  const clause=s.replace(/^(?:şimdi|şu an(?:da)?|bundan sonra|bir zahmet|lütfen) /u,'')
    .replace(/^(?:tarayıcıda|(?:bu )?ekranda|bu pencerede|(?:açık )?(?:sekmelerden|olan sitelerden)|(?:açtığım )?sekmeler arasında) /u,'')
    .replace(/,? (?:lütfen|artık)$/u,'')
    .replace(/(^| )sekmelerim(i|in)(?= |$)/gu,'$1sekmeler$2');
  // Preserve narrowed targets such as tabs that are currently making sound.
  const sound=clause.replace(/^(?:buradaki ses kalsın|(?:diğer|öbür|öteki)leri duyulmasın), /u,'')
    .replace(/(?: ama sekmeleri kapatma|, gürültü oluyor)$/u,'');
  if(audio.some(r=>r.test(sound)))return 'mute';
  return protectedSet(clause)??semanticTabs(s)??semanticTabs(clause);
}

export function finalTabs(text:string):TabIntent|undefined {
  if(text.length>256||/[^ \p{L}\p{M}.,!?'’]/u.test(text))return;
  const s=text.normalize('NFC').toLocaleLowerCase('tr').replaceAll('’',"'")
    .trim().replace(/ +/gu,' ').replace(/[.!?]$/u,'');
  if(!/(?:sekme|youtube)/u.test(s))return;
  for(const sep of s.matchAll(/[.,?] /gu)){
    const left=s.slice(0,sep.index),right=s.slice(sep.index+2);
    const first=situation(left),last=situation(right);
    if(first)return resolve(right)===first?first:undefined;
    if(last)return resolve(left)===last?last:undefined;
  }
  return resolve(s);
}
