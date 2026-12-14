type BasicIntent = 'settings' | 'help' | 'group' | 'bookmark'

// Compile complete clauses only. A modifier outside this grammar must survive
// parsing, even when the remainder looks like a valid command.
function clauses(...forms: string[]) {
  const patterns = forms.map(form => new RegExp('^' + form + '$', 'u'))
  return (text: string) => patterns.some(pattern => pattern.test(text))
}

const owner = "(?:(?:sapifortis(?:'?in)?|tarayıcı(?:nın)?|uygulama(?:nın)?) )?"
const surface = '(?:sayfası|bölümü|ekranı|kısmı|paneli|menüsü|sekmesi)'
const panel = '(?:ayar(?:lar)?|yardım)'
const article = '(?:(?:şu|bir|bi) )?'
const object = article + owner + '(?:ayarlar(?:ı(?:nı)?)?|yardımı(?:nı)?|' + panel + ' ' + surface + '(?:n[ıiuü])?)'
const destination = article + owner + '(?:ayarlar(?:ın)?a|yardım(?:ına|a)|' + panel + ' ' + surface + 'n[ae])'
const question = ' (?:misin(?:iz)?|miyiz)'
const open = '(?:aç(?:ın|sana|alım|ıver|ar mısın(?:ız)?|abilir misin(?:iz)?)?|' +
  'göster(?:in|sene|elim|(?:ir|ebilir)' + question + ')?|(?:öne )?getir(?:sene|in|ir misin(?:iz)?)?|görelim)'
const go = '(?:(?:gir|geç|dön)(?:in|sene|elim(?: mi)?|sek(?: ya)?|(?:er|ebilir)' + question + ')?|' +
  'giriver|gidiver|gidelim(?: mi)?|gid(?:er|ebilir)' + question + '|götür(?:ür müsün(?:üz)?)?|' +
  'al(?:ır mısın(?:ız)?|abilir misin(?:iz)?)|yönlendir|bakalım)'
const showPanel = clauses(
  object + ' ' + open + '(?: da (?:okuyayım|göreyim|(?:dil )?seçeneğini bulayım))?',
  open + ' (?:bakalım )?' + object,
  destination + ' ' + go,
  go + ' (?:artık )?' + destination,
  destination + ' (?:gir|geç|dön)(?:mem lazım|men mümkün mü)',
  destination + ' bakmak istiyorum ' + open,
  'bakayım ' + destination + ' ' + open,
  object + ' (?:(?:önümde |ekranda )?görmek (?:istiyorum|mümkün mü)|görsem iyi olacak|açmayı sana bırakıyorum)',
  owner + '(?:ayarlar|yardım) nerede(?: saklı)? (?:benim için )?(?:' + open + '|oraya ' + go + ')',
  owner + '(?:ayarları|yardımı) gelsin',
  article + owner + panel + ' ' + surface + ' vardı ya onu (?:bir )?' + open,
  '(?:açabilirsen|açabilirseniz) ' + object + ' aç(?:ın)?',
  'aç da ' + owner + panel + ' ' + surface + 'ndeki seçenekleri göreyim'
)

const current = '(?:(?:(?:şu |bu )?(?:okuduğum|baktığım|açık olan) (?:bu |şu )?)|(?:bu|şu|aktif|mevcut) )'
const page = '(?:burayı|bunu|' + current + '(?:sayfayı|sekmeyi|adresi|(?:sayfanın|sekmenin) (?:adresini|bağlantısını)))'
const here = '(?:buraya|' + current + '(?:sayfaya|sekmeye))'
const forPage = '(?:burası|' + current + '(?:sayfa|sekme)) için'
const list = '(?:yer imlerime|yer imlerine|favorilerime|favorilere|sık kullanılanlarıma|sık kullanılanlara)'
const inside = '(?:favorilerimde|yer imlerimde|sık kullanılanlarımda)'
const save = '(?:ekle(?:sene|yelim|r misin(?:iz)?)?|al(?:alım|abilir miyiz)?|atalım|dahil et)'
const mark = '(?:bir )?yer imi (?:oluştur(?:abilir misin(?:iz)?)?|koy)'
const subject = current + '(?:sayfa|sekme|(?:sayfanın|sekmenin) (?:adresi|bağlantısı))'
const bookmark = clauses(
  page + ' (?:da )?' + list + ' ' + save,
  list + ' (?:bir de )?' + page + ' (?:da )?' + save,
  list + ' ' + save + ' ' + page,
  page + ' (?:bir )?(?:yıldızla(?:yıver)?|yer imi (?:yap(?:alım)?|olarak işaretle(?:r misin(?:iz)?)?))',
  here + ' (?:bir )?yıldız (?:koy(?:ar mısın(?:ız)?)?|ekle(?:meni rica ediyorum)?)',
  mark + ' (?:' + here + '|' + forPage + ')',
  forPage + ' (?:de )?' + mark,
  'kalsın ' + subject + ' ' + inside,
  subject + ' (?:da |de )?(?:' + inside + ' olsun|' + list + ' eklensin)',
  '(?:şu|bu) bağlantı açıkken onu (?:bir )?' + list + ' ' + save
)

// A single protected search literal must select all matching tabs. Bind the
// field to the literal itself so a second criterion cannot be introduced.
const inTabs = '(?:(?:şu )?(?:açık )?sekmeler(?:de|den)|başlıkta|başlığında|başlıklarında|sekme adında|sekme adlarında)'
function matching(front = '', back = front) {
  return '\0 (?:(?:geçen|içeren|ile eşleşen)' + front + '|(?:yazan|bulunan)' + back + ')'
}
const match = matching()
const hits = '(?:' + inTabs + ' (?:' + matching('leri', 'ları') + '|' + match + ' ne varsa)|(?:' + inTabs + ' )?' + match +
  ' (?:(?:bütün |tüm )?sekmeleri|her sekmeyi))'
const name = '(?:bir|tek|aynı|tek bir) (?:grup|sekme grubu)'
const place = '(?:bir|tek|aynı|tek bir) (?:grupta|grup altında)'
const make = '(?:' + name + '|grup) (?:yap(?:alım|sak|sana|abilir miyiz)?|oluştur(?:sak)?|açalım)'
const collect = '(?:(?:birlikte )?grupla(?:r mısın|yalım mı|yıver)?|' + make +
  '|(?:bir|tek|aynı) gruba al(?:sana)?|' + place + ' (?:topla|istiyorum|görebilir miyim)|tek grup halinde topla)'
const group = clauses(
  hits + ' ' + collect,
  collect + ' ' + hits,
  '(?:' + inTabs + ' )?' + match + ' (?:sekmeler|sekmelerin hepsi) (?:' + name + ' olsun|' + place + ' (?:olsun|dursun))',
  inTabs + ' ' + matching('lerin', 'ların') + ' hepsi ' + place + ' (?:olsun|dursun)',
  inTabs + ' ' + matching('ler', 'lar') + ' var ya onları ' + collect,
  inTabs + ' \0 (?:yazıyorsa|geçiyorsa|görüyorsan) (?:onları|o sekmeleri) ' + collect,
  '(?:\0 (?:ifadesi )?hangi sekmelerde|sekmelerin hangilerinde \0) geçiyorsa hepsini ' + collect,
  'şunları ' + make + ' ' + hits,
  match + ' sekmelere ' + make,
  make + ' ' + match + ' sekmeler için',
  'arada dursun ' + match + ' sekmeler gruplayıver',
  'sekme grubu istiyorum içinde ' + matching('ler', 'lar') + ' olsun'
)

export function reviewBasics(text: string): BasicIntent | undefined {
  if (!text || text.length > 512 || /[^a-zçğıöşüâîû' ,\0]/u.test(text)) return
  const body = text.replace(/, /gu, ' ')
    .replace(/^(?:lütfen|hadi|şimdi(?: de)?|şimdilik sadece|şöyle|önce|aynen|doğrudan|şuradan|bi(?:r)? (?:dakka|dakika|saniye|saniyeliğine)) /u, '')
    .replace(/^(?:benim için|benim yerime|bana|bize|beni|bizi|sen|bir de|bir|bi) /u, '')
    .replace(/ (?:lütfen|bir zahmet|rica etsem|acaba|şimdi|önce|bir dakika|bi|bana|beni|bize|bizi|benim için|ekrana)$/u, '')
    .replace(/ (getir|aç|açın|göster) bakalım$/u, ' $1')
  if (body.includes('\0')) return group(body) ? 'group' : undefined
  if (bookmark(body)) return 'bookmark'
  if (showPanel(body)) return body.includes('yardım') ? 'help' : 'settings'
}
