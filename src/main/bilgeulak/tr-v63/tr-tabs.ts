// Match the entire request. An explicit exception or an exclusive keep clause
// binds the target, so a bare “kalsın” can never imply closing everything else.
const only = '(?:bir tek|tek|sadece|yalnızca|yalnız)';
const all = '(?:(?:tüm|bütün) )?';
const other = '(?:diğer|öbür|öteki)';
const rest = '(?:(?:geri(?:ye)? )?kalan|diğer|öteki|öbür)';
const tabs = all + '(?:açık )?sekmeler';
const except = '(?:hariç|dışında|haricinde)';
const link = '(?:, |,? (?:ve|ama|da|de|sonra|ardından) )';
const focus = '(?:benim )?(?:şu an(?:da)? )?(?:aktif|etkin|seçili|öndeki|şu anki|mevcut|bu|şu|kullandığım|bulunduğum|baktığım|okuduğum|içinde olduğum|üzerinde olduğum|gözümün önünde olan|açık tuttuğum şu)';
const current = focus + ' sekme';
const selected = '(?:aktif|etkin|seçili|şu anki)';
const site = 'youtube(?:\\.com)?';
const siteTabs = site + '(?: sekmeler(?:i|im)| sayfaları| olanlar)?';
const close = '(?:bir |bir kerede |tek seferde |bir zahmet )?kapa(?:t?(?:ın|sana|sanıza|ıver)?|yın|yıver|(?:tır|r) mısın(?:ız)?|(?:y|t)abilir (?:misin(?:iz)?|miyiz)|(?:y|t)abilirsin(?:iz)?|(?:y|t)alım(?: mı)?|(?:t)?manı istiyorum|tmam lazım|tırsın)(?: gitsin)?';
const shut = '(?:kapansın(?:lar)?|kapanabilir|kapansa (?:iyi olur|iyi olacak|nasıl olur))';
const stay = '(?:açık |olduğu gibi )?(?:dursun|kalsın|kalacak|kalabilir mi)(?: açık)?';
const keepVerb = '(?:tut(?:un|ar mısın(?:ız)?)?|bırak(?:ın|ır mısın(?:ız)?)?|(?:tut|bırak)(?:alım(?: mı)?|abilir (?:misin(?:iz)?|miyiz)|sana))';
const keep = '(?:açık |olduğu gibi )?' + keepVerb + '(?: açık)?';
const remainder = '(?:' + rest + ' ' + tabs + '(?:i|in (?:hepsini|tümünü))|' + other + 'leri(?:ni|n tümünü)|(?:geri(?:ye)? )?kalanları|gerisini|kalanı)';
const remaining = '(?:gerisi|(?:geri(?:ye)? )?kalanlar|' + other + 'leri|' + rest + ' ' + tabs + ')';
const closeRest = '(?:' + remainder + ' ' + close + '|' + close + ' ' + remainder + '|' + remaining + ' ' + shut + '|' + shut + ' ' + remaining + ')';
const silence = '(?:bir )?(?:sessize (?:al|geçir)(?:ın|in|alım|elim|ır mısın(?:ız)?|abilir misin(?:iz)?|sana)?|sustur(?:un|uver|sana|sanıza|alım|ur musun(?:uz)?|abilir misin(?:iz)?)?)';
const cut = '(?:' + close + '|kes(?:in|er misin(?:iz)?|elim(?: mi)?)?)';
const quiet = '(?:' + shut + '|kapalı (?:olsun|kalsın)|olmasın|kesilsin)';

function sentences(...forms: string[]) {
  return forms.map(form => new RegExp('^' + form + '$', 'u'));
}

function closing(subject: string, object: string, exception: string) {
  const retain = '(?:' + subject + ' ' + stay + '|' + stay + ' ' + subject + '|' + object + ' ' + keep + ')';
  const scope = exception + ' ' + except;
  const excepted = '(?:' + scope + '(?: kalan)?|' + exception + ' (?:dışındaki|haricindeki))';
  return sentences(
    '(?:geriye )?' + only + ' ' + retain,
    '(?:' + only + ' )?' + retain + link + closeRest,
    closeRest + link + '(?:açık sekmelerde )?(?:' + only + ' )?' + retain,
    remainder + ' kapatıp ' + object + ' ' + keep,
    object + ' (?:açık )?(?:bırakıp|bırakarak|tutup|tutarak) ' + closeRest,
    excepted + ' (?:' + tabs + 'i|her sekmeyi|' + tabs + 'in (?:hepsini|tümünü)|hepsini|tümünü|ne kadar sekme varsa|ne açıksa) ' + close,
    close + ' ' + excepted + ' (?:' + tabs + 'i|her sekmeyi|hepsini)',
    excepted + ' (?:' + tabs + '|her sekme|hepsi|kalanlar) ' + shut,
    '(?:hepsi|' + tabs + '|sekmelerin tümü) ' + shut + '(?:, | )' + scope + '(?: olsun)?',
    // Negative concord applies only to the existence of other open tabs.
    // Never treat a negated close command as a request to close.
    scope + ' (?:hiçbir )?(?:sekme açık|açık sekme) (?:kalmasın|bırakma)',
    tabs + 'i ' + close + link + '(?:' + scope + '|' + retain + ')'
  );
}

const domainObject = site + ' (?:sekmelerini|sayfalarını|olanları)';
const domainRules = closing(siteTabs, domainObject, '(?:' + siteTabs + '|' + site + ' için açtığım sekmeler)').concat(sentences(
  '(?:şunlardan|bunlardan) ' + only + ' ' + domainObject + ' (?:açık ' + keepVerb + '|' + keepVerb + ' açık)',
  site + ' olmayan (?:' + tabs + 'i|' + tabs + 'in hepsini) ' + close,
  site + ' olmayanlar ' + shut + ', sekmelerden (?:söz ediyorum|bahsediyorum)',
  site + ' ' + stay + link + other + ' sitelerin sekmelerini ' + close,
  other + ' sitelere ait sekmeler ' + shut + link + site + ' ' + stay,
  site + ' ' + except + ' hangi sitelerde sekme açıksa ' + close,
  site + ' ' + except + ' sekme istemiyorum' + link + closeRest,
  'başka siteden açık sekme kalmasın' + link + site + ' (?:yeter|açık kalsın)',
  tabs + 'i (?:' + close + '|kapatmaya geçelim)' + link + domainObject + ' hariç tut'
));

const activeRules = closing(current, current + 'yi', '(?:' + current + '(?:nin)?|bu|şu|ben hangisindeysem o)').concat(sentences(
  '(?:açık )?sekmelerden ' + only + ' (?:' + selected + ' olanı ' + keep + '|şu an (?:baktığım|kullandığım|bulunduğum) ' + stay + ')',
  '(?:(?:buradan çıkmadan|burayı kaybetmeden) )?' + other + ' ' + tabs + '(?:i|ini) ' + close,
  '(?:benim )?şu an (?:baktığım|kullandığım|bulunduğum) (?:dışındaki|haricindeki) ' + tabs + ' ' + shut,
  only + ' (?:bunu|şunu) (?:tutup|bırakıp) ' + closeRest + ', sekmelerden (?:bahsediyorum|söz ediyorum)',
  'buradan çıkmadan ' + closeRest,
  '(?:bunu|şunu) (?:bırakıp|tutup) ' + closeRest,
  other + ' sekmelerin hepsinden çık' + link + '(?:bunu|şunu) açık tut',
  '(?:hangi sekmedeysem onu tut|(?:sonunda )?doğru sekmedeyim)' + link + closeRest
));

const others = '(?:' + all + other + ' ' + tabs + '|arka planda kalan ' + tabs + '|(?:geri )?kalan ' + tabs + ')';
const excludeCurrent = '(?:' + current + '|bu|şu) ' + except;
const audioSubject = '(?:' + others + 'in|' + excludeCurrent + ' (?:(?:' + other + ' )?' + tabs + 'in|hepsinin|kalanların))';
const listening = ' da (?:bu|şu) (?:videoyu|yayını|kaydı|dersi|şarkıyı) (?:dinleyelim|dinleyeyim|duyabileyim)';
const muteRules = sentences(
  audioSubject + ' sesini ' + cut + '(?:' + listening + ')?',
  cut + ' ' + audioSubject + ' sesini',
  audioSubject + ' sesi ' + quiet,
  'sesi ' + quiet + ' ' + audioSubject,
  '(?:' + others + '(?:i|in hepsini)|' + current + ' dışındakileri|' + excludeCurrent + ' (?:hepsini|' + tabs + 'i)) ' + silence,
  '(?:açık sekmeler içinde )?' + only + ' (?:' + current + '(?: sesli|nin sesi açık)|şu anki sesli) (?:kalsın|dursun)',
  only + ' ' + current + 'den ses (?:duymak istiyorum|gelsin(?:' + link + 'gerisini ' + silence + ')?)',
  'ses ' + only + ' ' + current + 'de açık (?:dursun|kalsın)',
  current + ' (?:dışından|dışında) (?:hiç )?ses gelmesin(?: hiçbir sekmeden)?',
  'şu an (?:baktığımın|kullandığımın|bulunduğumun) (?:haricindeki|dışındaki) ' + tabs + 'den ses (?:çıkmasın|gelmesin)',
  silence + ' (?:şunları|diğerlerini), ' + current + ' dışındakileri diyorum',
  audioSubject + ' sesi ' + quiet + link + only + ' (?:bununki|bu sekmenin sesi) açık (?:olsun|kalsın)',
  'ses gelmesin (?:artık )?' + others + 'den',
  'sesleri ' + cut + ' ' + excludeCurrent + ' hepsinde',
  'sekmelerin sesini ' + cut + link + selected + ' olanı hariç',
  '(?:şu an )?hangi sekmedeysem onun dışındakileri ' + silence,
  '(?:' + current + ' sesli kalsın|' + selected + ' sekmedeyim|başka sekmeden ses duymayayım)' + link + other + 'lerini ' + silence,
  'sekmeler açık (?:dursun|kalsın)' + link + '(?:' + other + 'lerinin|' + excludeCurrent + ' hepsinin) sesi ' + quiet,
  others + ' sessize geçsin' + link + current + ' dursun'
);

export function reviewTabs(text: string): 'closeDomain' | 'closeActive' | 'mute' | undefined {
  if (text.length > 512 || !/(?:sekme|youtube)/u.test(text)) return;
  const body = text.replace(/^(?:lütfen|benim için|şimdi|şu anda|artık|şu andan itibaren),? /u, '')
    .replace(/,? (?:lütfen|rica etsem|tamam mı|benim için|bir zahmet)$/u, '')
    .replace(/^bu (?:pencerede|penceredeki|pencerenin) /u, '');
  if (body.includes('youtube')) {
    const command = body.replace(/^(?:(?:şu anki |açık )?sekmelerden|sekme çubuğunda) /u, '');
    if (domainRules.some(rule => rule.test(command))) return 'closeDomain';
  } else {
    if (muteRules.some(rule => rule.test(body))) return 'mute';
    const command = body.replace(/^(?:açık )?sekmelerden (?=(?:bu|şu) hariç )/u, '');
    if (activeRules.some(rule => rule.test(command))) return 'closeActive';
  }
}
