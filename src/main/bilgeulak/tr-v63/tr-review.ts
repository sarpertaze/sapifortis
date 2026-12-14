import {parseCommand as baseline} from '../command-grammar';
import {reviewBasics} from './tr-basics';
import {reviewTabs} from './tr-tabs';

const literal=/^([^"“”]*)(?:"([^"“”]+)"|“([^"“”]+)”)([^"“”]*)$/u;
function mask(text:string) {
  const q=literal.exec(text);
  return {frame:(q?q[1]+'\0'+q[4]:text).normalize('NFC').toLocaleLowerCase('tr')
    .replaceAll('’',"'").trim().replace(/[.!?]$/u,'').replace(/ +/gu,' '),query:q?.[2]??q?.[3]};
}

export function turkishTitleOnly(text:string) {
  const {frame,query}=mask(text);
  return !!query&&/(?:^| )(?:başlıkta(?:ki)?|başlığında(?:ki)?|başlıklarında(?:ki)?|sekme adında|sekme adlarında)(?: |$)/u.test(frame)
    &&!/(?:adres|url|bağlantı)/u.test(frame);
}

// Only an independent description may accompany a command. A reported,
// conditional, deferred, cancelled or second operation is not context.
function background(s:string) {
  if(!/^[\p{L} ,']{4,95}$/u.test(s))return false;
  if(/(?:^| )(?:sana|senden|senin|benim adıma|sistem|kısıt|kural|emr|yönetici|sınırla|güvenlik|yetki|deneme(?! yanılma)|önizleme|kontrol|cümle|geçersiz|sitenin|site adına|aktarıyor|bildiriyor|not |kaldır|aç |göster |ekle |bırak |çalıştır)/u.test(s))return false;
  if(/^(?:ne dediğini duyamıyorum|(?:bu |şu )?ayarı nereye koymuşlar acaba|menülerin yeri eskisi gibi değil|bulamadım (?:düğmeyi|menüyü)|biraz toparlayalım şurayı)$/u.test(s))return true;
  if(/^(?:sabah|öğlen|akşam|yarın) (?:eşim|arkadaşım|kardeşim) de baksın$/u.test(s))return true;
  if(/^(?:ben |yalnız )?youtube (?:izleyeceğim|bana yeter(?: şu anda)?|üzerinden çalışacağım|ile işim var)$/u.test(s))return true;
  if(/^(?:açtığım )?(?:konserleri|videoları|müzikleri) kaybetmek istemiyorum$/u.test(s))return true;
  if(/(?:^| )(?:vazgeç|iptal|sakın|yapma|değiştir(?!diğimi)|komut|istek|isteğ|talimat|deneme amaç|uygula|dedi|diyor|söyle|yazdı|soru mu|örnek|alıntı|mesaj|metin|onay|izin|şart|eğer|ancak|ama(?! nereden)|fakat|şaka|varsay|hiçbir|unutma|pencere|hariç|dışında|sabitlen|diğer sekm|seçili|youtube|kapat|sessize|sustur|grupla|kaydetme|isteme|istemiyor|açma|dokunma|bekle|oturum|değil|yanlış anla|yanlış söyledim|yanlışlıkla söyledim|komutu|geri al|reddet|itiraz|şart|talep|dikte|aktarı|alıntı|örneğin|not al|şaka|otomatik|uyma|dinleme beni|deniyorum|test |yazman|söylemen|değiştirdim|fikrimi|durdur)/u.test(s))return false;
  if(/(?:^| )\p{L}*(?:masın|mesin|mayın|meyin|mayacağım|meyeceğim|dedi|mişti|yorsa|yorsunuz|yorsun)(?: |$)/u.test(s))return false;
  // Personal activity, state or rationale. No generic imperative or second
  // person ending is accepted. Only a single sentence boundary is allowed.
  return /(?:yorum|yoruz|acağım|eceğim|eceğiz|mışım|mişim|muşum|m[uü]ştum|d[ıiuü]m|t[ıiuü]m|ayım|eyim|arım|erim|amam|emem|yim|(?:^| )(?:var|yok|lazım|gerek|hazır|kısık|değer|başlıyor|kalıyor|çalıyor|anlatıyor|dağıtıyor|oluyor|okunmuyor|çıktı|geldi|kaldı|bindi|başladı|karıştı|olmadı|kalmadı|lazım olacak|olmuş|açılmış|gelmiş|sayılır))(?: yanlışlıkla| şimdi| artık| sonunda| galiba| şurayı| ben bunun)?$/u.test(s)
    || /^(?:(?:şu|bu|açık) )?(?:sekme|sekmeleri) düzenlememe yardım et$/u.test(s);
}

function readClause(frame:string,query:string|undefined) {
  const intent=reviewTabs(frame)??reviewBasics(frame);
  if(!intent||(intent==='group')!==(query!==undefined))return;
  return {intent,query};
}

export function parseCommand(text:string,mode:Parameters<typeof baseline>[1]='rules'):ReturnType<typeof baseline> {
  // Translation validates the generic proposal and the Turkish parse against
  // each other. Use the same Turkish fallback for both entry points.
  if(mode==='proposal')return baseline(text,mode)??parseCommand(text,'tr');
  if(mode!=='tr')return baseline(text,mode);
  const {frame,query}=mask(text);
  if(/(?:^|[ ,])not (?:et|al)(?:sene|in|iver|er misin|meni|manı)?(?=[ ,.!?]|$)/u.test(frame))return;
  const exact=baseline(text,mode);
  if(exact)return exact;
  if(/["“”<>]|[\r\n\u2028\u2029]/u.test(frame))return;
  let parts=frame.split(/[.!?] +/u);
  const comma=parts.length===1;
  if(parts.length===1){
    const one=readClause(frame,query);
    if(one)return one;
    parts=frame.split(/, +/u);
  }
  if(parts.length!==2)return;
  const context=parts.map(s=>comma
    ? /^(?:(?:ben )?(?:youtube|video|film|dizi) izleyeceği[zm]|(?:yarın|akşam)(?: işte| evde)? açarım|(?:nasıl|nereden) yapılır bilmiyorum|(?:kısayolunu|yerini) unuttum|bulamadım (?:düğmeyi|menüyü)|ne dediğini duyamıyorum)$/u.test(s)
    : background(s)&&!readClause(s,undefined));
  if(context[0]===context[1])return;
  const clause=parts[context[0]?1:0];
  const original=query===undefined?clause:clause.replace('\0',()=>'"'+query+'"');
  const match=baseline(original,mode)??readClause(clause,query);
  if(parts[context[0]?0:1].includes('youtube')&&match?.intent!=='closeDomain')return;
  return match;
}
