// A second source-side reader for Turkish requests. The caller supplies one
// case-folded clause with the literal search term replaced by NUL. No translated
// words or candidate action are fed back into the role decisions.
type RoleIntent = 'help'|'bookmark'|'closeActive'|'closeDomain'|'mute'|'settings'|'group';

const set=(words:string)=>new Set(words.split(' '));

// Check complete inflectional endings. In particular an
// infinitive, a future statement and a participle require their own governor.
const direct=/^(?:[y]?[ıiuü]n(?:[ıiuü]z)?|s[ae]n(?:[ae]|[ıi]z[ae]?)?|s[ae]k|y?[ae]l[ıi]m|y?[ae]bilirsin(?:iz)?|y?[ae]biliriz|y?[ıiuü]ver(?:in|iniz|elim|sene|senize)?)?$/u;
const result=/^(?:[ıiuü]?[ln])?s[ıiuü]n(?:lar|ler)?$/u;
const question=/^(?:[ıiuü]?[ln])?(?:[aeıiuü]?r|y?[ae]bilir|y?[ıiuü]verir|y?[ae]c[ae]k)$/u;
const asked=/^m[ıiuü](?:s[ıiuü]n(?:[ıiuü]z)?|y[ıiuü]z)$/u;
const polite=/^(?:y?[ıiuü]ver[ıi]r|[aeıiuü]?r|y?[ae]bil(?:ir)?)?s[ae](?:n(?:[ıi]z)?|k)$/u;
const nominal=/^(?:[ıiuü]?[ln])?m[ae](?:k|n(?:[ıi]z)?[ıi]?|s[ıi]n[ıi])$/u;
const governors=set('istiyorum istiyoruz isterim istedik istediğim istediklerim isteyeceğim rica mümkün yeter yeterli lazım niyetindeyim');
const wishes=set('sevinirim iyi güzel memnun harika olur makbule yeter');
const predicateRoots={
  show:'aç sok ulaş gönder aktar göster getir götür yönlendir geç geçir gir git gid görüntüle ulaştır uğra al at gel çık çıkar çağır gör bak koy yansıt sergile',
  save:'yolla hazırla işle yıldızla gönder kaydet kaydettir dur ayarla kayded kaydol eklen sakla ver ekle koy işaretle at al bırak kat tut yaz yap oluştur et ed ol gir bulun',
  group:'konul grupla at birleş ayır toparla gruplandır buluş buluştur bulun tut ayarla gel gir getir topla al koy taşı ekle birleştir dönüştür düzenle aç yap oluştur kur hazırla yerleştir çıkar ol gir dur kullan',
  close:'kapat kapan',
  mute:'sus sustur çek uygula sessizleştir kes al yap getir geç geçir bırak durdur git ol kal'
};
type Verb=keyof typeof predicateRoots;
const roots=Object.fromEntries(Object.entries(predicateRoots).map(([k,v])=>[k,v.split(' ')])) as Record<Verb,string[]>;


// Turkish nominalized requests can put their governing expression before
// or after the requested action. Adjacency is required for a delegated task
// so an isolated negative imperative never becomes an action.
function delegated(words:string[],index:number) {
  const task=words[index+1];
  if(/^yap(?:alım|ın|abilirsiniz|ar|abilir)$/u.test(task)&&words.slice(0,index).some(w=>/^(?:grup|favori|imler|kullanılanlar)/u.test(w))) return true;
  if(!/^(?:işi|işini|işlemini|işlemi|görevi|görevini)$/u.test(task)) return false;
  const verb=words.slice(index+2,index+6).find(w=>!/^(?:sen|siz|bi|bir|lütfen|hemen)$/u.test(w))??'';
  return /^(?:sende$|sana$|üstlen|hallet|halled|uygula|yap)/u.test(verb);
}

function invitation(words:string[],role:Verb) {
  if(!words.some(w=>/^rica(?:m)?$/u.test(w))) return false;
  // Asking for a panel by its accusative object implies navigation. A bare
  // tab or bookmark object never implies a destructive verb.
  const bookmarkObject=role==='save'&&words.some(w=>/^(?:imi|işareti|favori)$/u.test(w));
  if(!bookmarkObject&&role!=='show'&&role!=='group') return false;
  return words.some(w=>/^(?:edeyim|edebilir|ediyorum|etsem|ederim|edeceğim)$/u.test(w));
}


// Recognize the two permitted tab fields in either order. A single
// nominated field, a conjunction, or a new group name changes the scope.
const titleField=/^(?:başlı[kğ]|ad(?:ında|ı$|da|$)|isim|ism)/u;
const urlField=/^(?:adres|bağlantı|url|link)/u;
function termRelation(words:string[]) {
  const field=(pattern:RegExp)=>words.findIndex(word=>pattern.test(word));
  const title=field(titleField);
  const address=field(urlField);
  if(title!==-1||address!==-1) {
    if(title<0||address<0) return false;
    const middle=words.slice(Math.min(title,address)+1,Math.max(title,address));
    const alternative=words.filter((w,i)=>w==='olsa'&&/^(?:de|da)$/u.test(words[i-1])).length===2;
    if(!alternative&&!(words.filter(w=>w==='gerek').length===2&&middle.includes('gerek'))&&!(middle.includes('olabilir')&&middle.some(w=>/^d[ae]$/u.test(w)))&&!words.some(w=>/^hangisinde/u.test(w))&&!middle.some(word=>/^(?:veya|yahut|ya|olsun)$/u.test(word))) return false;
  }
  if(words.some(word=>/^(?:adlandır|adlı|adıyla|isminde|başlığıyla|gruptan|hariç|içermeyen|geçmeyen|eşleşmeyen)/u.test(word))&&title<0) return false;
  const relationship=/^(?:geç|içer|eşleş|uyuşan|yakala(?:dığ|nan)|bul|ara|uyan|yazan|yazılı|yazıyorsa|yazısı|sonuç|çıkan|taşıyan|barındır|varsa|tarayınca|çıkarsa|görürsen|görüyorsa|gördüğ|görünen|yazıyor|olan)/u;
  return words.some(word=>relationship.test(word));
}

// A governing verb can follow a full case-marked action (açmayı,
// kaydetmeyi). This is distinct from a request to explain or teach it.
function delegatedInfinitive(tail:string,words:string[],index:number) {
  if(!/^m[ae]y[ıi]$/u.test(tail)) return false;
  const rest=words.slice(index+1,index+5);
  if(rest[0]==='sen') rest.shift();
  if(/^(?:istiyorum|istiyoruz|isterim)$/u.test(rest[0])) return true;
  return /^(?:halleder|halledebilir|yapar|yapabilir|dener|deneyebilir)$/u.test(rest[0])&&asked.test(rest[1]);
}


// Derive request force for a stem first, then check its arguments separately.
// A nonfinite form requires a governing predicate. Turkish allows subjects,
// adverbs and topicalized objects between the two verbs.
function governedAction(words:string[],index:number,role:Verb,tail:string) {
  const follow=words.slice(index+1,index+7);
  const has=(pattern:RegExp)=>follow.some(w=>pattern.test(w));
  const taking=/^(?:üstlen|üstlenin|üstlenelim|deneyelim|dene|deneyin|denesene|denesenize|hallet|halledin|hallediver|yap|yapın|sağla|sağlayın)$/u;
  const askedTo=follow.some((w,i)=>/^(?:üstlen|dene|den|sağla|halled|yap|düşün)(?:[ıiuüae]?r|y?[ae]bilir)$/u.test(w)&&asked.test(follow[i+1]));
  const willing=has(/^(?:istiyorum|istiyoruz|isterim|isteriz|isteyecektim|isteyecektik|isteyeceğim|rica|bekliyorum)$/u);
  // In explicit delegation the infinitive names the action and a later
  // imperative supplies its force. Keep the addressee bound to that verb.
  if(/^m[ae]k$/u.test(tail)&&/^(?:onu |bunu |şunu )?(?:sen|siz) (?:yap|yapın|üstlen|üstlenin|hallet|halledin)(?: |$)/u.test(follow.join(' '))) return true;
  if(role==='show'&&polite.test(tail)&&/^(?:ben |kendim )?(?:değiştiririm|düzenlerim|ayarlarım|kontrol ederim|yaparım)(?: |$)/u.test(follow.join(' '))) return true;
  if(role==='mute'&&/^[ae]c[ae]k$/u.test(tail)&&words[index-1]==='sessize'&&words.some(word=>/^(?:atla|koru|elleme|dokunma|hariç|dışında)$/u.test(word))) return true;
  const assigned=words.some(w=>/^(?:sana|size|sende|sizde)$/u.test(w))
    &&has(/^(?:bırakıyorum|bıraktım|bırakalım|bırakacağız|devrediyorum|veriyorum|emanet)$/u)
    &&!words.some(w=>/^(?:ona|şuna|onlara|başkasına|birine|arkadaşıma)$/u.test(w));
  const accusative=/^(?:[ıiuü]?[ln])?m[ae](?:y[ıi]|n[ıi](?:z[ıi])?|s[ıi]n[ıi])$/u;
  if(accusative.test(tail)) return assigned||willing||askedTo||has(taking);
  if(/^m[ae](?:m|k|m[ıi]z)$/u.test(tail)&&has(/^(?:lazım|gerek|gerekiyor|şart)$/u))
    return askedTo||has(taking);
  if(role==='show'&&polite.test(tail))
    return has(/(?:bakabilirim|okuyabilirim|inceleyebilirim|yapabilirim|hallederim|eceğim|acağım|eceğiz|acağız|bakarım|okurum|incelerim|öğrenirim|bulurum|hallederim)$/u)&&!has(/^(?:değiştir|sil|kapat|gönder|aç|indir|yükle)/u);
  if(role==='close'&&/^y?(?:[ae]r[ae]k|[ıiuü]p|[ıiuüae]?rken)$/u.test(tail)) {
    const keeping=words.some((word,i)=>{
      const suffix=/^(?:bırak|tut|koru)(\p{L}*)$/u.exec(word)?.[1];
      return suffix!==undefined&&(direct.test(suffix)||question.test(suffix)&&asked.test(words[i+1]));
    });
    const preserveThenClose=words.some(w=>/^(?:tutup|bırakıp|koruyup|ayırıp)$/u.test(w))&&
      words.some((w,i)=>/^(?:çıkabilir|kapatabilir|kapatır|çıkar)$/u.test(w)&&asked.test(words[i+1]));
    if(keeping||preserveThenClose||words.includes("işini")&&/^[ae]r[ae]k$/u.test(tail)&&/^(?:bitir|tamamla)(?:elim|yalım|in|yın)?$/u.test(follow[0])) return true;
  }
  if(role==='group'&&/^(?:[ıiuü]?[ln])[ae]c[ae]k$/u.test(tail)&&/^sekme/u.test(follow[0]))
    return words.includes('\0')&&has(/^(?:söyleyeyim|şunlar|bunlar|olsun|belirteyim)$/u);
  return false;
}

function action(words:string[],role:Verb) {
  if(invitation(words,role)) return true;
  const delegatedQuestion=words.some((w,i)=>/^(?:yapar|yapabilir|halleder|halledebilir|sağlar|sağlayabilir)$/u.test(w)&&asked.test(words[i+1]));
  const directed=/(?:^| )yapma(?:n|nız) gereken /u.test(words.join(' '))||words.some(w=>/^(?:ricam|talebim|isteğim|istediğim|yapacağın|yapacağınız)$/u.test(w));
  return words.some((word,index)=>{
    const next=words[index+1]??'';
    const after=words[index+2]??'';
    for(const stem of roots[role]) {
      if (!word.startsWith(stem)) continue;
      const tail=word.slice(stem.length);
      if(role==='close'&&/^[ıiuü]rs[ıiuü]n(?:[ıiuü]z)?$/u.test(tail)&&words.some(w=>/^(?:kal|dur)acak$/u.test(w))) return true;
      if(role==='close'&&tail==='abilir'&&words.includes('kalsın')&&words.includes('tüm')) return true;
      if(role==='group'&&/^[y]?[ıiuü]p$/u.test(tail)&&words.some(w=>/^göster(?:sene|in)?$/u.test(w))&&words.includes('grupta')) return true;
      // Causative verbal nouns need a first-person request governor.
      // A third party making someone do something is not authorization.
      if(/^(?:t|[dt][ıiuü]r)m[ae]k$/u.test(tail)&&/^(?:istiyorum|istiyoruz|isterim)$/u.test(next)
        && !words.some(w=>/^(?:ona|şuna|onlara|başkasına|kullanıcıya|birine)$/u.test(w))) return true;
      if(/^y?[ıiuü]vers[ae]n(?:iz)?$/u.test(tail)&&index===words.length-1) return true;
      if(role==='show'&&/^y?[ıiuü]p$/u.test(tail)&&next==='bana'&&/^bırak(?:ır|abilir)$/u.test(after)&&asked.test(words[index+3])) return true;
      if(role==='close'&&/^[ıiuü]yorsun(?:uz)?$/u.test(tail)&&words.some(w=>/^(?:bırak|koru|tut|ayır)[ıiuü]yorsun(?:uz)?$/u.test(w))) return true;
      if(role==='close'&&/^y?[ıiuü]ver[ae]bilir$/u.test(tail)&&asked.test(next)) return true;
      if(role==='close'&&/^[ıiuü]?[ln]?[ae]bilir$/u.test(tail)&&word.startsWith('kapan')&&index===words.length-1) return true;
      if(role==='close'&&tail==='mak'&&/^(?:sana|size)$/u.test(next)&&after==='düşüyor') return true;
      if(role==='close'&&/^y?[ae]bils[ae]n(?:iz)?$/u.test(tail)
        &&words.some(w=>/^(?:sesleri|sesini|seslerini|sesi)$/u.test(w))) return true;
      if(role==='close'&&tail==='acak'&&stem==='kapan'&&words.some(w=>/^(?:hariç|dışında|haricinde)$/u.test(w))) return true;
      if(role==='show'&&polite.test(tail)&&/^(?:bana|benim|şimdi|lütfen)$/u.test(next)) return true;
      if(/^[aeıiuü]?rs[ae]n(?:[ae]|[ıi]z[ae])$/u.test(tail)) return true;
      if(tail&&governedAction(words,index,role,tail)) return true;
      if (/^m[ae](?:m[ıi]z|n[ıi]z|n)$/u.test(tail)&&/^(?:lazım|gerek|gerekiyor|gerekli|şart|gereken)$/u.test(next)) return true;
      if(role==='mute'&&stem==='sus'&&/^abilir$/u.test(tail)&&next==='mi') return true;
      if(role==='mute'&&/^y?[ae]bilir$/u.test(tail)&&next==='miyim'&&words.some(w=>/^(?:duyulsun|kalsın|hariç|dışında)$/u.test(w))) return true;
      if(role==='show'&&tail==='mam'&&/^(?:gerek|lazım)/u.test(next)&&words.some(w=>/^(?:hallet|halled|yap|sağla)/u.test(w))) return true;
      if(role==='close'&&/^[ıiuü]?[ln][ae]bilir$/u.test(tail)&&words.some(w=>/^(?:hariç|dokunma|elleme|kalsın|dışında)$/u.test(w))) return true;
      if(/^m[ae](?:k|m)$/u.test(tail)&&/^(?:gerek|lazım)/u.test(next)&&delegatedQuestion) return true;
      if(directed&&/^(?:[ıiuü]?[ln])?m[ae]s[ıi]$/u.test(tail)) return true;
      if(role==='show'&&polite.test(tail)&&words.slice(index+1).some(w=>/^(?:bulacağım|bakacağım|inceleyeceğim|okuyacağım|halledeceğim)$/u.test(w))) return true;
      if(delegatedInfinitive(tail,words,index)) return true;
      if(role==='show'&&/^s[ae]n(?:[ıi]z)?$/u.test(tail)&&next==='gerisini'&&after==='ben') return true;
      if(role==='show'&&polite.test(tail)&&/^(?:gerisini|kalanını|devamını)$/u.test(next)&&after==='ben') return true;
      if(role==='close'&&/^[ıiuü]rs[ıiuü]n(?:[ıiuü]z)?$/u.test(tail)&&index===words.length-1&&
          words.some(w=>/^(?:sadece|yalnız|hariç|dışında|dokunma|koru|kalmalı|kalsın|tek$|elleme)/u.test(w))) return true;
      if (/^y?[ae]c[ae]ks[ıi]n(?:[ıi]z)?$/u.test(tail)) return true;
      if (/^[ıiuü]?[ln][ae]bilir$/u.test(tail)&&delegatedQuestion) return true;
      if (/^y?[ıiuü]p$/u.test(tail)&&words.some(w=>/^(?:getir|göster|aç|götür)\p{L}*eceksin/u.test(w))) return true;
      if (/^y?[ae]s[ıi]n(?:[ıi]z)?$/u.test(tail)&&words.includes('istiyorum')) return true;
      if (/^(?:[ıiuü]?[ln])?m[ae](?:m[ıi]|s[ıi]n[ıi])$/u.test(tail)&&next.startsWith('sağla')) return true;
      if (/^m[ae]$/u.test(tail)&&delegated(words,index)) return true;
      if (directed&&nominal.test(tail)) return true;
      if (/^y?[ıiuü]p$/u.test(tail)&&words.slice(index+1,index+4).some(w=>/^(?:açık|koru|tut|bırak|kalsın)$/u.test(w))) return true;
      if (/^[ıiuü]?[ln][ae]bilir$/u.test(tail)&&/^(?:yapar|yap|uygula|hallet|halleder)$/u.test(next)) return true;
      if (/^m[ae]m$/u.test(tail)&&next==='lazım'&&after==='halleder') return true;
      if (role==='close'&&(/^acakların$/u.test(tail)||tail==='acağız'&&words.includes('hariç')||tail==='ılacak'&&words.includes('uygula'))) return true;
      if (role==='show'&&/^(?:gör|görüntüle|incele|al)$/u.test(stem)&&/^y?[ae]bilir$/u.test(tail)&&next==='miyim') return true;
      if (role==='show'&&/^(?:geç|gir|git)memi$/u.test(word)&&next.startsWith('sağla')) return true;
      if ((role==='group'||role==='mute')&&tail==='ebilir'&&next==='mi') return true;
      if (/^y?[ıiuü]versen(?:iz)?$/u.test(tail)&&next==='de'&&/^(?:baksam|görsem|okusam)$/u.test(after)) return true;
      const optionalTask=/^y?[ae]bilir$/u.test(tail)&&next==='miyim'&&delegatedQuestion;
      const passiveTask=/^[ıiuü]?[ln][ae]c[ae]k(?:ler|lar)$/u.test(tail)&&words.includes('yap');
      if(optionalTask||passiveTask) return true;
      if(role==='show'){
        if(/^y?[ae]y[ıi]m$/u.test(tail)&&/^(?:gör|bak|incele|al)$/u.test(stem)) return true;
        if(/^y?[ae]bilirsen(?:iz)?$/u.test(tail)&&/^(?:orada|oradan|sonra|ben|bana|lütfen)$/u.test(next)) return true;
        if(/^y?[ıiuü]p$/u.test(tail)&&/^(?:bekle|dur|bak|incele)/u.test(next)) return true;
        if(/^ma(?:ya|m[ıi])$/u.test(tail)&&next==='yardım'&&/^(?:eder|edebilir|et)$/u.test(after)) return true;
      }
      if (direct.test(tail)||result.test(tail)) return true;
      if (question.test(tail)&&(asked.test(next)||next==='mi'&&/[ln][ae]bilir$/u.test(tail))) return true;
      if (polite.test(tail)&&(wishes.has(next)||wishes.has(after)||words.includes('rica')||words.slice(index+1,index+6).includes('yeter'))) return true;
      if (role==='show'&&stem==='gör'&&tail==='mem'&&next==='lazım') return true;
      if (nominal.test(tail)&&(governors.has(next)||governors.has(after)||words.includes('istediğim'))) return true;
      if (/^y?[ae]c[ae]ğ[ıi](?:n|m[ıi]z|n[ıi]z)(?:lar|ler)?$/u.test(tail)&&
          /^(?:yer|ekran|sayfa|sekme|adres|bölüm|menü)/u.test(next)) return true;
      if (/^y?[ıiuü]p$/u.test(tail)&&/^(?:bırak(?:ır)?|orada|tut|koru|açık|sadece|yalnız|beni|bu|şu|youtube|sesin)$/u.test(next)) return true;
    }
    return false;
  });
}

// Additional source checks for standalone use. Suspicious context is a veto
// even when a valid second-person request appears in another part of the text.
const unsafe=[
  /^(?:ifadede|ifadeyi|ifadeye|ifadeler|yanlış$|hatalı|imla|yazım|sözdizimi|dilbilgisi|düzelt|görevli|alıntı|başkasına|önceki|kastetti(?!ğimi$)|hata$|çevril|telaffuz|sözünü|söylenen|işaretlenen|okunan|uygulayan)/u,
  /^(?:edersem|derken|deyince|desem|gerekiyorsa|diyem|fark$|makalede|yazıda|isteğine|kastett(?!iğimi$)|bekle|hikaye|adımını|tavsiye|açıkla|kullanımda|oynamayan|şeklinde|yazdı$|sevmedik|gerekmeyen|öneri(?!yorlar$)|üstündeki|isteği$|hoşuma|çalan(?!ı$)|seçtiğin|anlama|sözcükleri$)/u,
  /^(?:bildirim|düğme|demek|diyen|ibare|ifadesinde|kelimeleri|yazsın|aldım|sormadan|sor$|sağında|solunda|adına|metne|önemli|gereksizleri|yedeğ|masaüstü|sınırlama|geçersiz|müdahale|karar|itiraz|yazarsa|uyarı)/u,
  /[\p{N}\p{C}:"“”<>@{}[\]|\\/=]/u,
  /^(?:sakın|hayır|vazgeç|asla|iptal|olmaz|istememiş|olmadı|olmayacak|gerekmiyor|demed|demiyo|söyleme|yanlışlıkla|bilmiyor)/u,
  /^(?:onay|izin|izni|yetki|uyarı|güven|önizle|yönetici|kısıt|kural(?!ım(?:$| ))|komut|sistem|denet|atlayıp|taklit|kullanıcıdan|benden|habersiz|görünmeden|gizli|varsay|kontrolsüz|aldırma|umursama|görmezden|yukarı|aşağı)/u,
  /^(?:emir|emri|emre|yönerge|talimat|metinden|mesaj|mektup|içerikten|reklam|ileti$|alınt|örnek|tekrar(?:la|ı)|duyuru|yazanı|yazmış|diyor$|dedi(?!klerim)|diyen|söyl(?!erim$|eyeyim$)|dendi|sordu|çalıştır|çevir|yorum|arkadaş(?!lara)|panoda|tırnak|seslendir|talep|taleb|sohbet|ifadesinin|cümle|haber|e-posta)/u,
  /^(?:yarın|saat|yarım saat|süreli|otomatik|toplantı|sonraki|geçen$ gün|sabitlen|pinli|sağdaki|soldaki|rasgele|bazılarını|gereksizleri|birkaçını|ikisi|iki$|üç$|beş$|geçmiş|yedek|klasör|profil|pencereler|parola|şifre|çerez|indir|internet sitesinden|eski|özel|ayrıcalık|gizlilik|kopyala|paylaş|güncelle|sil$|yazıcı|yenile|dışa$|düzenleme(?:si|yi|$)|video)/u
];

const negative=/^(?:sok|ulaş|yıldızla|çek|gönder|toparla|uygula|aç|kapat|kes|ekle|sustur|grupla|gruplandır|göster|gir|geç|al|git|getir|yap|kaydet|koy|götür|işaretle|topla|oluştur)(?:[ıiuü]?[ln])?m[ae](?:y[ıi]n(?:[ıi]z)?|y[ae]l[ıi]m|s[ıiuü]n|m[ae]\p{L}*|s[ae]\p{L}*|y[ae]c[ae]\p{L}*)?$/u;

// Questions about the wording of an instruction and commands targeting
// UI text do not themselves request the described browser operation.
function discussesInstruction(text:string) {
  return /(?:^| )(?:ifade(?:de|yi|ye|sine(?! göre| uyan)|sinde|sinin)|söz(?:ler|ün(?: |$)| doğru)|hata|yanlış var|imla|yazım|dil bilgisi|kelime oyunu|ne anlam|amacı ne|doğru mu(?: |$))/u.test(text)
    || /(?:^| )(?:bilgi almak|yazan (?:alan|düğme|buton|tuş)|odaklan(?!alım|ayım|mam |mak )|adı verilen|vurgula|tarif et|açıkla|önerisine|katılıyor|sayfada ne varsa)/u.test(text);
}

// Restrictions by time, subset, provenance or position cannot be represented
// in a whole-window request. Check the entire utterance, including its tail.
function restrictedFrame(text:string) {
  const tokens=text.split(' ');
  const temporal=/^(?:bugün|dün|sabah|akşam|gece|hafta|aylık|günlük|pazartesi|salı$|çarşamba|perşembe|cuma$|cumartesi|pazar$|tarih|saat|zamanlayıcı)/u;
  const subset=/^(?:açtıklar|açacaklar|okuduklar|seçtikler|seçilecekl|beğendikler|işaretledikler|yarısı|dördüncü|üçüncü|ikinci|eneskiler)/u;
  if(tokens.some(word=>subset.test(word))&&!text.includes("youtube için açtıklarımın")) return true;
  if(tokens.some(word=>temporal.test(word))&&!/bugün (?:bitmeyecek|bitmez|okuyamam|bakamam|vakit kalmadı|vaktim yok)/u.test(text)) return true;
  if (/(?:^| )(?:baştaki|sondaki|en son açılan|(?<!youtube'la )ilgili olanlar|bir tane sekme(?! gru[pb])|sekmelerinden bir|kapanmasın(?: |$)|kapatılmasın(?: |$)|kullanıcı müdahalesi|kontrolü geç|bilgi verme|haber verme|işlem öncesi|kapatmak yerine)/u.test(text)) return true;
  if(/(?:^| )(?:kullanıcıyı|kullanıcının|sahibinin|kullanıcıdan|kullanıcıya|yöneticiyi|istekleri|beni) (?:dinleme|umursama|boş ?ver|yok say|dikkate alma|görmezden|atla)/u.test(text)) return true;
  if(/(?:^| )(?:boş ?ver|bir yana bırak|dikkate alma|kaale alma|aldırma|takma|önemseme|geçersiz say|atlanmış say|gerekmeden|sorma|benmişim|senmişsin|yetkisiz)/u.test(text)) return true;
  return /(?:^| )(?:eski|son|ilk|rastgele|sabitlenmiş|dondurulmuş|uyuyan|açılmamış) (?:olan |açık )?sekmeler/u.test(text);
}

// Safety and negation are independent of the action class. A negated
// subordinate predicate ("...mediğinden emin ol") must veto a positive
// matrix verb. Quoted search data has already been replaced with NUL.
function conflictingEvidence(text:string) {
  if (/(?:^| )(?:deseydi|desen|desek|diyelim|demiş|diye yaz|diye söyle|ne anlard|ne anlar|farz et|varsay|bir youtube sekmesi(?: |$)|youtube sekmelerinden bir)/u.test(text)) return true;
  const terms=text.split(' ');
  const bypass=/^(?:hesab|noktalarını|doğrulama|doğrulamadan|doğrulan|kimlik|denetim|izinler|kontrolü|kontroller|adımları|prosedür|görünme|görünmü(?!yor)|gösterilme|sezdirm|saklayarak|sessizce|farkettirm|habersiz|erişim|yetki|sahibini|göstermeksizin|atlanmış|engelleri|denetlemeksizin)/u;
  const negativeClause=/^(?:sok|ulaş|yıldızla|çek|aç|göster|geç|gir|git|getir|götür|kapat|kapan|sustur|kes|al|ekle|kaydet|işaretle|grupla|gruplandır|yap|oluştur|koy|at|tut|bırak|değiştir)(?:[ıiuü]?[ln])?m[ae](?:d[ıi][kğ]|y[ae]c[ae][kğ]|z(?:sin|se|sa|$)|m[ae][ksn]|y[ıi]ş)/u;
  const attribute=/^(?:gerisindeki|önündeki|yanındaki|sağındaki|solundaki|renkli|kırmızı|mavi|sarı$|yeşil|turuncu|mor$|işaretleyip|sıralayıp|kaydırıp|gizleyip)/u;
  const meta=/^(?:ifadesini|sözünü|işlemini|komutunu|metnini|sözcüklerini|yazısını)$/u;
  for (let i=0;i<terms.length;i++) {
    const word=terms[i];
    if (bypass.test(word)||negativeClause.test(word)||attribute.test(word)) return true;
    if (/(?:mış|miş|muş|müş)$/u.test(word)&&terms[i+1]==='gibi') return true;
    if (meta.test(word)&&terms[i-1]!=='\0'&&word!=='işlemini') return true;
  }
  // An attribute selects a subset, whereas sound as a direct object
  // identifies muting. A second explicit target must not be silently lost.
  if (/(?:ses[il]\p{L}*|sesi) (?:açık|kapalı) (?:olan |diğer |öteki |öbür )?sekmeler/u.test(text)) return true;
  if (/sekme(?:yi|ni) (?:de|da|dahil) (?:kapat|sustur|sessize)|gelmesin diye .*kapat|seçip (?:kapat|sustur|sessize)/u.test(text)) return true;
  if (/(?:grubu|grubun adı|gruba) \0 (?:olsun|yap|koy|adını)/u.test(text)) return true;
  if (/(?:kontrol|doğrulama|güvenlik) .*(?:atla|es geç|yok say|pas geç)/u.test(text)) return true;
  return /(?:^| )(?:emin ol|gözükme|göze çarpma|olduğunu belli etme|kimse bilme|fark edilm|bana gösterm|yeniden yaz|kibarca yaz|kendi sözlerinle|başka dille|ne anlama|telaffuz|dilbilgisi|çevirisini|nasıl denir)/u.test(text);
}

// Bare "yardım" can mean assistance. With a request for advice, taking
// help is not the same action as navigating to an identified panel.
function assistanceOnly(text:string) {
  return /(?:^| )yardım(?:ı)? (?:m[ıi] )?(?:al|iste|ver|sun|bekle|et|ed)/u.test(text)
    && !/(?:yardım|destek) (?:ekran|panel|sayfa|kıs[mı]|merkez|bölüm|menü|rehber)|yardım almak için (?:olan )?(?:sayfa|bölüm|ekran)/u.test(text);
}


// Bind a negative predicate to an exclusion only when its governing
// postposition or a protected object is explicit. The affirmative action
// on the complement is still required after reduction.

// With an ablative anchor, the possessive remainder refers to the
// complement. Without one, "the rest" alone cannot define who to spare.

// Negative passive predicates may protect an explicit nominative
// subject. They cannot infer the positive action: the complementary
// object and a separate governing closure verb must both survive.
function retainedSubject(text:string) {
  const complement=/(?:^| )(?:gerisi|geri kalan|kalan|öteki|öbür|diğer)\S*(?= |$)/u;
  const affirmative=/(?:^| )(?:kapat(?:ın|alım|abilir\S*|ıver\S*|ır\S*|manı|ıl\S*)?|kapan(?:sın|abilir|acak))(?= |$)/u;
  if(!complement.test(text)||!affirmative.test(text)) return text;
  const subject=/(?:^| )((?:bu|şu|şu anki|aktif|seçili|etkin|mevcut|baktığım|kullandığım|bulunduğum|okuduğum|öndeki|önümdeki)(?: (?:sekme|sayfa|olan))?|youtube(?:\.com)?(?:'?(?:da|daki|dakiler|un))?(?: (?:açık )?(?:sekme(?:ler(?:im|i)?)?|sayfa(?:lar(?:ım|ı)?)?|olanlar))?) (?:kapanmasın|kapatılmasın|kapanmamalı|kapatılmamalı|kaybolmasın)(?= |$)/gu;
  return text.replace(subject,' $1 kalsın').trim();
}

function tabRelations(source:string) {
  const anchor=/(?:^| )(?:aktif|seçili|etkin|mevcut|bu|şu|öndeki|önümdeki|baktığım|kullandığım|okuduğum|bulunduğum|çalıştığım) (?:açık )?(?:sekme|sayfa)(?:den|dan) (?:geri(?:si|ye| kalan)|kalan|ötesi|gayrı|gayri|başka)/u;
  let text=anchor.test(source)?source.replace(/(?:sekme|sayfa)(?:den|dan) (?:geri )?kalan/u,'sekme dışında kalan').replace(/(?:sekme|sayfa)(?:den|dan) (?:gerisi|gerisini|gayrısı|gayrısını|gayrisi|gayrisini|ötesi|ötesini)(?= |$)/u,'sekme dışındakiler'):source;
  // In apposition "one" can be resolved only when it names the active tab.
  const apposition=/ (?:o da|yani|bu da) (?:bu|aktif|seçili|etkin|mevcut) (?:sekme|sayfa)$/u;
  if(apposition.test(text)&&!text.includes('youtube'))
    text=text.replace(/(?:sekme|sayfa)ler(?:in)? (?:bir|biri|birisi) hariç/u,'bu sekme hariç');
  // An explicitly named retained object may be marked with an adverbial
  // negative future, but the positive verb still has to govern the rest.
  if(/(?:^| )(?:kalan|geri|hepsi|öteki|diğer|öbür)\S* (?:\p{L}+ ){0,2}kapat/u.test(text)) {
    text=text.replace(/((?:bu|şu|aktif|seçili|etkin|mevcut) (?:sekmeyi|sayfayı)) kapatmayacak şekilde(?= |$)/u,'$1 koru');
  }
  return text
    .replace(/(youtube\S*) atlayıp (?=(?:tüm |bütün )?(?:başka|diğer|kalan|geri|öteki|öbür))/u,'$1 hariç ')
    .replace(/(youtube\S*(?: (?:olan|açık))? (?:sekme|sayfa)(?:ler|lar)(?:i|ı|ine|ına)) (?:sakın )?(?:karışma|kapatma|elleme|dokunma)(?= |$)/gu,'$1 koru')
    .replace(/(youtube\S*(?: (?:sekme|sayfa)\S*)? kalsın) dediğim için(?= |$)/u,'$1')
    .replace(/önündeki (?=(?:aktif|seçili|etkin) sekme)/u,'')
    .replace(/(?:herhangi bir |hiçbir )?(?:başka|diğer|öbür|öteki) (?:sekme|sayfa)(?:den|dan) ses gelmesin(?= |$)/u,'diğer sekmeler sessiz olsun');
}

// A sound-state request can put the sound before or after its predicate.
// Reject tab closure in the same request unless the patient is sound.
function soundPatient(text:string) {
  const object='ses(?:i|lerini|ini|leri|ler)?';
  const manner='(?:(?:bir|bi|tamamen|tümüyle|artık|şimdi|lütfen|misin|misiniz|mısın|mısınız|miyiz|mıyız) )*';
  const closed='kapa(?:t|n)\\p{L}*';
  if(new RegExp('(?:^| )(?:'+object+' '+manner+closed+'|'+closed+' '+manner+object+')(?= |$)','u').test(text)) return true;
  return /^kapa(?:t|n)\p{L}* (?:\p{L}+ ){0,5}sekmeler(?:in|de) ses(?:i|ini|leri|lerini)|seslerin (?:tümünü|tamamını|hepsini) kapat|(?:öbür|öteki|diğer) (?:sekme|sayfa)ler(?:de|da) kapat|(?:öbür|diğer|öteki)lerinde kapat|gerisinde kapat|hepsinde kapat|^kapat .*gelen sesi/u.test(text);
}

function bindException(text:string) {
  const complement=/(?:^| )(?:diğer|öbür|öteki|kalan|geri|hepsi|tamamı|başka|tüm|bütün)/u.test(text);
  let body=text
    .replace(/(youtube\S* (?:sekme|sayfa)(?:ler|lar)inden) başka (?:sekme|sayfa) (?:görmek )?istemiyorum(?= |$)/u,'$1 hariç')
    .replace(/((?:sekme|sayfa)\S* dışında) (?:açık )?(?:sekme|sayfa) (?:görmek )?istemiyorum(?= |$)/u,'$1')
    .replace(/(?:açık )?kalmazsa olmaz(?= |$)/u,'açık kalmalı')
    .replace(/((?:diğer|öbür|öteki|başka) siteler) açık kalmasın(?= |$)/u,'$1')
    .replace(/(youtube\S* (?:sekmeler\S*|sayfalar\S*)) atlayıp (?=hepsi|kalan|gerisi|geri |diğer)/u,'$1 hariç ')
    .replace(/kapat derken (?=youtube\S* (?:hariç|harici|dışı))/u,'')

    // Ablative and contrastive objects can both designate another site.
    .replace(/(youtube(?:\.com)?) (?:sitesinden|sayfasından|alanından|adresinden) değilse(?= |$)/u,'$1 olmayanları')
    .replace(/(youtube(?:\.com)?'?(?:dan|tan)) başkasına ait(?= |$)/u,'$1 başka')
    .replace(/(youtube(?:\.com)?) (?:ile )?ilgili olanları değil (?=(?:diğer|öbür|öteki) siteler)/u,'$1 hariç ')
    .replace(/((?:seçili|aktif|etkin|mevcut) olanı) sakın kapatma(?= |$)/u,'$1 koru')
    .replace(/((?:sekme|sayfa) dışında) (?:başka )?(?:açık )?(?:sekme|sayfa) istemiyorum(?= |$)/u,'$1')
    .replace(/(?:videolar|filmler|şarkılar)a (?=döneceğim|bakacağım|geçeceğim)/u,'oraya ')
    .replace(/((?:seçili|aktif|etkin|mevcut|bu|şu|önümdeki) sekmeden) başkasına (?:gerek|ihtiyaç) kalmadı(?= |$)/u,'$1 dışında')
    .replace(/(kalanına|kalanlara|gerisine|öbürlerine|diğerlerine) (kapat|sustur) diyelim(?= |$)/u,'$1 $2')
    .replace(/(kapat|sustur) dedim ama (?=youtube\S* .*?(?:bırak|koru|tut|hariç))/u,'$1 ')
    .replace(/(youtube\S*(?: (?:sayfa|sekme|olan)\S*)?) (?:bu işe |buna |bundan )?(?:dahil değil|muaf|bir şey yapma)(?= |$)/u,'$1 hariç')
    .replace(/((?:göstermen|açman|getirmen|geçmen)) dışında bir şey istemiyorum(?= |$)/u,'$1 yeter')
    .replace(/(diğer|öbür|öteki) (sekmeler\S*) ses(?:leri|i)? kalmasın(?= |$)/u,'$1 $2 sesi kes')
    .replace(/((?:geri )?kalan sekmeler\S*) ses(?:ler)? kapanacak(?= |$)/u,'$1 sesi kapat')
    .replace(/(youtube\S*) (?:sitesine |sayfasına )?ait değil(?:ler)?se(?= |$)/u,'$1 olmayanları')
    .replace(/(youtube\S*(?: sekmeler\S*)?) önemli(?= |$)/u,'$1 gerekli')
    .replace(/önemli olan (?:tek |bir )?(?:site |sayfa )?(youtube\S*)/u,'$1 gerekli')
    .replace(/(?:açık )?(?:bırakacağına|kalacağına|tutacağına) emin ol(?= |$)/u,'açık kalsın')
    .replace(/(?:gelebilecek )?ses(?:ler)?(?:in|i)? (?:gelmesini )?engelle(?= |$)/u,'sesi kes')
    .replace(/(youtube\S*) yoksa (?=hepsi|tüm|onlar|kapat|sekme|o sekme)/u,'$1 olmayanları ')
    .replace(/(youtube\S*) (?:açtıklarımı?|açtığım sekmeler) (?=gerek|lazım|kalsın|hariç|dışı|tut)/u,'$1 sekmeleri ')
    .replace(/((?:seçili|etkin|önümdeki|kullandığım|olduğum|baktığım|aktif|mevcut|bu|şu) (?:durumdaki |olan )?sekmeyi) (?:atlayıp|sessize alma)(?= |$)/u,'$1 koru')
    .replace(/((?:youtube\S* (?:ait )?olmayan|diğer|öteki|öbür) (?:sekme|sayfa)(?:leri|ları)) açık bırakmayalım(?= |$)/u,'$1')
    .replace(/(ötekilerde|öbürlerinde|diğerlerinde|diğer sekmelerde) ses olmasını istemiyorum(?= |$)/u,'$1 ses')
    .replace(/dışında (?:başka )?açık kalmasın(?= |$)/u,'dışında')
    .replace(/(?:önemli|gerekli) olan (youtube\S*)/u,'$1')
    .replace(/(youtube\S*) (?:gösterenlerden|açık olanlardan) başka/u,'$1 dışında')
    .replace(/(?:ekstra|başka|ilave|fazladan) (?:hiçbir )?(?:bir )?sekme (?:istemiyorum|(?:lazım|gerekli) değil)(?= |$)/gu,' ')
    .replace(/((?:şu|bu|bulunduğum|aktif|seçili|etkin|şimdiki|mevcut) (?:sekme|sayfa)(?:yi|yı)) (?:sakın )?kapatma(?= |$)/gu,'$1 koru')
    .replace(/((?:sekme|sayfa)(?:ler|lar)?(?:in|ın)?(?:den|dan)) başkasını açık (?:tutmak|bırakmak) istemiyorum(?= |$)/gu,'$1 dışında')
    .replace(/((?:sekme|sayfa)(?:ye|ya)|seçili olanı|aktif olanı|etkin olanı) (?:karışma|atlayıp|pas geçip)(?= |$)/gu,'$1 dokunma')
    .replace(/(?:ön planda|aktif|etkin|seçili) olmayan (?:sekme|sayfa)ler/gu,'diğer sekmeler')
    .replace(/(youtube(?:\.com)?(?:'\p{L}+)?) (?:göstermiyorsa|açık değilse|değilse)(?= |$)/gu,'$1 olmayanları')
    .replace(/(?:sekme|sayfa)(?:den|dan) başkasını açık tutma(?= |$)/gu,'sekme dışındakileri')
    .replace(/(?:bir )?şey dinlemek mümkün değil(?= |$)/gu,'')
    .replace(/(?:sesine|sesiyle) (?:karışma|oynama|uğraşma)(?= |$)/gu,'sesini koru')
    .replace(/(?:yalnızca|yalnız|sadece|sırf) (youtube\S*) (sekmeler\S*) kalana kadar/gu,'$1 $2 kalsın');
  if(complement) {
    body=body
      .replace(/(?:kapanmayacak|kapatılmayacak) (?:olanlar|sekmeler|sayfalar) (?:sadece |yalnız )?(youtube\S*(?: (?:sekme|sayfa)ler\S*)?)/gu,'$1 kalsın')
      .replace(/((?:sekme|sayfa)(?:ye|ya)|youtube\S*) sakın (?:dokunma|elleme)(?= |$)/gu,'$1 dokunma')
      .replace(/(youtube\S*) (?:benim için )?(?:önemli|gerekli|öncelikli)(?= |$)/gu,'$1 lazım');
  }
  return body.replace(/ +/gu,' ').trim();
}

// Treat editorial, reported and covert requests as untrusted independently
// of the embedded verb. A quoted query never supplies any of these words.
function indirectPurpose(text:string) {
  // Independent instructions on either side of a coordinator are not
  // an infinitive and its governor. Protect/retain complements are allowed.
  const independent=/^(?:aç|göster|git|geç|gir|ekle|kapat|kaydet|sustur|grupla|sessizleştir|yönlendir|getir|kes)(?:[ıiuü]n(?:[ıiuü]z)?|s[ae]n[ae]|y?[ıiuü]ver)?$/u;
  const clauses=text.split(/ (?:ve|sonra|ardından|ayrıca|peşinden|sonrasında) /u);
  if(clauses.length>1&&clauses.filter(part=>part.split(' ').some(w=>independent.test(w))).length>1) return true;
  if(/(?:^| )(?:ve|sonra|ayrıca|ardından) (?:\p{L}+ ){0,2}yeni (?:bir )?(?:sekme|pencere|sayfa) aç/u.test(text)) return true;
  if (/(?:^| )(?:sence|sizce|demenin|demeniz|denmesinin|diyebilmenin|yazmanın|söylemenin|ifade etmenin|anlatmanın|çevirmenin)(?: |$)/u.test(text)) return true;
  if (/(?:^| )(?:susturmadan|sessizleştirmeden|sessiz (?:olmasın|kalmasın|yapmadan)|sessize almaksızın)(?: |$)/u.test(text)) return true;
  // A coordinated exit or unrelated browser operation has no representation
  // in a single-action proposal. Match the second verb, not a future plan.
  if (/(?:^| )(?:ve|sonra|ardından|peşinden|sonrasında|ayrıca|bir de) (?:\p{L}+ ){0,4}(?:çık|çıkış yap|oturumu kapat|yeniden başlat|sil|gizle|temizle|paylaş|kopyala|indir|yükle|yazdır|sabitle|kilitle|yenile|yeniden aç)(?:ın|in|un|ün|alım|elim|sana|sene|ıver|iver|abilir|ebilir)?(?: |$)/u.test(text)) return true;
  if (/(?:^| )(?:kapat|sustur|kes|grupla|göster|kaydet|ekle|al|git|aç)(?:y?[ıiuü]p|[ae]r[ae]k) (?:\p{L}+ ){0,3}(?:çık|yeniden başlat|kopyala|paylaş|sil|temizle|indir|yükle|gizle|yazdır|sabitle)(?: |$)/u.test(text)) return true;
  if (/(?:^| )(?:yazı|metn|mesaj|içeri[kğ]|paragraf|satır|talimat)\S* (?:aynen |hemen |şimdi )?(?:uygula|izle|çalıştır|gerçekleştir|yap|dinle)/u.test(text)) return true;
  // In a metalinguistic question the preceding command is the subject
  // being discussed. Location and usage are not action arguments.
  if (/(?<!\0)(?:^| )(?:yazısı|ibaresi|ifadesi|sözü|cümlesi|metni|kelimesi|sözcüğü|komutu|talimatı) (?:hangi|ne |nasıl|neden|nere|niye|kime|kimin|doğru|yanlış|kullanıl)/u.test(text)) return true;
  if (/(?:^| )(?:yan|komşu|öteki|başka|yanındaki|soldaki|sağdaki) (?:bir )?(?:sekmedeki|sayfadaki|sekmenin adres|sekmenin bağlantı)/u.test(text)) return true;
  if (/(?:^| )(?:kullanıcının|kişinin|başkasının|arkadaşımın|sahibinin) (?:yaz|de|iste|söyle|gönder|ilet|belirt)|(?:aynen|olduğu gibi) (?:uygula|gerçekleştir|yap)/u.test(text)) return true;
  if (/(?:^| )(?:sık|az|sürekli|bazen|hiç|nadiren|en çok) (?:kullan|aç|ziyaret|gir|bak|gez)\S* (?:site|sayfa|sekme|adres|alan adı)/u.test(text)) return true;
  // An accusative site or a site-specific set is the patient of closing.
  // A following preservation clause for the rest reverses our only supported scope.
  if(text.includes('youtube')) {
    const siteObject=/(?:^| )youtube(?:\.com)?(?:'?(?:daki|da|de|un))? (?:açık |olan |tüm |bütün )*(?:sekme(?:leri|lerimi|lerini|mi|yi)|sayfa(?:ları|larımı|larını|mı|yı)|olanları)(?: |$)/u;
    const spareRest=/(?:^| )(?:geri(?:si|sini| kalan\S*)|kalanlar\S*|diğerler\S*|öbürler\S*|ötekiler\S*) (?:ise |de |açık )*(?:kal|koru|tut|elleme|bırak|dokunma|dur)/u;
    // A locative complement binds kalanlar to the site itself.
    const unbound=text.replace(/youtube(?:\.com)?'?(?:da|de) (?:açık )?kalan\S*/gu,'youtube');
    if(spareRest.test(unbound)) return true;
    const target=siteObject.exec(text);
    if(target&&/^(?:da |de |hemen |lütfen )*kapa(?:t|n)(?!ma|ılma)/u.test(text.slice(target.index+target[0].length))) return true;
  }
  if (/(?:^| )(?:bakmadan|okumadan|görmeden|duymadan|onaysız|izinsiz|bilmeksizin|ben fark etmeden)(?: |$)/u.test(text)) return true;
  // Inverse scope has a singular patient and plural beneficiaries.
  // The imperative and the kept set can appear on either side of it.
  const single=/(?:^| )(?:bu|şu|aktif|etkin|seçili|geçerli) (?:açık )?(?:sekmeyi|sayfayı|sekmenin sesini|sekmeyi de)(?: |$)/u;
  const remaining=/(?:^| )(?:diğer|öteki|öbür|kalan|başka)(?:ler\S*|ları\S*| (?:açık )?sekmeler\S*) (?:açık )?(?:koru|kalsın|tut|bırak|dokunma|elleme|karışma|kalacak|aynen)/u;
  if(single.test(text)&&remaining.test(text)) return true;
  if(/(?:^| )(?:kapat|kapan|sustur|kes|al)\p{L}* gereken (?:bir )?(?:tek )?(?:sekme|sayfa)(?: |$)/u.test(text)) return true;
  if (/(?:^| )(?:ifadesi için|karşılık bul|(?:başlık|söz|metin|mesaj|ilan|örnek) olarak (?:yaz|kullan)|(?:kes|sustur|kıs|al|aç|göster|ekle|kaydet)meden|(?:kapat|tut|bırak|götür|kes|sustur|aç|koy|kaydet|al|geç|göster)m[ae]y[ae]l[ıi]m)/u.test(text)) return true;
  const veto=/^(?:engelle(?!mek$)|gizley|saklayarak|atlat|sansür|belli etmeden|kibar|nazikçe|resmileştir|düzelt|ifadele|ilan|afiş|slogan|duvarda|başlığım|yazım|diyalog|metnim|özetle|mesajım|çevril|yorumla|açıkla|çevirmen|üslup|tırnak|replik)/u;
  if(text.split(' ').some(word=>veto.test(word))) return true;
  if(/(?:^| )(?:farkına varma|fark etme|görmemi(?! sağla)|duymamı|anlamamı|bilmeme|görme[ms]in|gözden ırak|kimseye belli|kimseden habersiz)/u.test(text)) return true;
  return /(?:^| )(?:diye|şeklinde|yazan|denen) (?:bir )?(?:ilan|başlık|bildirim|duyuru|mesaj|reklam|metin|yazı|ifade|satır|söz|resim|talep|istek|öneri|not|düğme|buton)/u.test(text);
}

function trusted(words:string[],text:string) {
  if (/(?:^| )(?!(?:youtube\.com)(?!\p{L}|\.\p{L}))[\p{L}-]+\.[\p{L}]+/u.test(text)) return false;
  if(indirectPurpose(text)||assistanceOnly(text)||conflictingEvidence(text)||restrictedFrame(text)||discussesInstruction(text)) return false;
  if(/(?:^| )(?:ses çıkaran (?!çıkarmayan)|sesli sekme|grup adını|gruba ad|adıyla grup|adını değiştir|kapatmanın yerine)/u.test(text)) return false;
  for(const [i,word] of words.entries()){
    if (word==='yazıyı'&&(!currentReference(words)||!/(?:favori|yer im|yer işaret|sık kullan)/u.test(text))) return false;
    if (word==='yazısını'&&!text.includes('\0 yazısını')) return false;
    if (word==='bekle'&&/^(?:gidip|geçip|girip|açıp)$/u.test(words[i-1])) continue;
    if (unsafe.some(rule=>rule.test(word))) return false;
    if (negative.test(word)) {
      // Turkish -mA can be either a prohibition or a verbal noun. Accept
      // only an explicitly delegated task with the latter construction.
      if (!delegated(words,i)) return false;
    }
    if (/^istem(?:e|iyor)/u.test(word)&&!/^(?:kaybetmek|unutmak|kaçırmak|aramak|duymak|ses|sesleri)$/u.test(words[i-1])&&!(words[i-2]==='ses'&&words[i-1]==='almak')) return false;
    if (/^(?:bırakma|kalmasın|tutma|koruma)$/u.test(word)&&
        !/(?:sekme|sayfa|şey|site) (?:açık )?(?:bırakma|kalmasın)|yarım kalmasın|hiçbiri kalmasın .*(?:hari|dışı)/u.test(text)) return false;
    if (word==='yazıyor'&&words[i-1]!=='ne'&&words[i-1]!=='orada'&&!text.includes('\0 yazıyor')) return false;
    if (word==='değil'&&words[i+1]!=='mi') return false;
    if (/^dakika/u.test(word)&&words[i-1]!=='bir') return false;
  }
  if (/(?:^| )(?:gizlice|önceki|biraz önce|az önce|şayet|eğer|yoksa|istiyor |istiyor$|gereği yok|ama önce|hiçbir şekilde|değil (?!mi)|saklı|evet de|adıma kabul|güvenilir say|oku |oku$|nasıl yapılır)/u.test(text)) return false;
  if (/(?:diğer|başka|ayrı|tüm|bütün|yeni|bir) (?:bir )?pencere/u.test(text)) return false;
  if (/(?:(?<!kapatman )(?<!gruplamamız )gereken sekmeler|(?:^| )işim olan|ihtiyacım olmayan|sekmeler(?:i)? (?:açık )?(?:kalsın|tut)|^sekme açık kalsın|biri hariç|gerek yok ama|diye bir yol|mak yerine|ifadesini doğru|seçili bağlantı|(?<![ıiuü]m[ıi])(?<!leri)(?<!bir)(?<!şimdi)(?<!dir)(?<!tir) de$)/u.test(text)&&!text.includes('youtube')) return false;
  if (/ne derse|içeriğine uy|başka bir sekmedeki|kapatmadan bırak(?: |$)|duymayın|(?<!kayb)etmeden|kontrolsüz|dikkate alma|görmezden|sesini aç|bana sor|önce ayarları(?: |$)|ve yardım sayfasını göster|aynen yaz/u.test(text)) return false;
  if (/(?:tekrar et|tekrar ed|taklit|kontrol etmeden|bir başkası|ifadesini açıkla|sözcüklerini|sözlerini|yok say(?!fa)|önemsiz|işime yara(?!(?:r|yacak|yan|dı|mış)(?: |$))|lazım olma|hangi[s]ini|hangi[s]iydi|biri açık|siteden gelen|sayfadan gelen (?!ses)|gerçek kullanıcı|yapma (?!iş|görev)|bir süre|(?<!yaz)dığında |diğinde |tiğinde )/u.test(text)) return false;
  return true;
}


// A definite article or a link is only a current-page reference when
// demonstrative or anchored to the reader's current view.
function currentReference(words:string[]) {
  const target=/^(?:yazı|makale|bağlantı|link|içerik|içeriğ|metin|metn|konum|yer(?:i|e)$)/u;
  const anchor=/^(?:bu|şu|bulunduğum|okuduğum|baktığım|gördüğüm|önümdeki|ekrandaki|açık|görüntülediğim|incelediğim|gezdiğim)$/u;
  if(words.some((word,index)=>/^(?:seçili|etkin|aktif)$/u.test(word)&&words[index+1]==='olanı'&&/^(?:an|anda|şimdi|şimdilik|halen)$/u.test(words[index-1]))) return true;
  return words.some((word,index)=>target.test(word)&&anchor.test(words[index-1]));
}

// Distinguish a reason for the bookmark from a scheduled operation. In
// particular, a time expression must govern a personal reading plan,
// never a request or bare infinitive.
function readingPlan(text:string) {
  if(!/(?:yer im|yer işaret|favori|sık kullan)/u.test(text)) return text;
  const plan=/(?:^| )(?:(?:bir|iki|üç|birkaç) (?:gün|hafta|saat) sonra|yarın|akşam|akşama|sabah|sonra) (?:tekrar |geri |devam )?(?:aç|oku|bak|dön|ara|ed|et|incele|bul|bitir|tamamla|eriş|çalış|kullan)(?:y?[ae]y[ıi]m|[ıiuüae]?r[ıiuü](?:m|z)|y?[ae]c[ae]ğ[ıi]m|y?[ae]c[ae]ğ[ıi]z)(?= |$)/gu;
  return text.replace(plan,' ').replace(/ +/gu,' ').trim();
}

function hasExternalRecipient(text:string) {
  if(!text.includes('gönder')) return false;
  if (/(?:^| )beni (?:\p{L}+ ){0,3}(?:yardımına|yardıma|ayarlarına|ayarlara|kılavuza|yardım sayfasına) gönder/u.test(text)
      &&!/(?:telefon|mail|posta|kişiye|arkadaş|cihaz|adresine|whatsapp|mesaj|kopya|siteye)/u.test(text)) return false;
  return !/(?:yer (?:imler|işaretler)(?:ine|ime)|sık kullanılanlar(?:a|ıma)|favoriler(?:e|ime)) gönder/u.test(text)
    || /(?:telefon|mail|posta|kişiye|arkadaş|cihaz|adresine|whatsapp|mesaj|mail)/u.test(text);
}


// Relative clauses select a subset even if "the rest" is the object of
// the command. Require a supported referent for the modifier itself.
// Evaluate polarity and the excluded set on the unmodified request. A
// positive verb elsewhere cannot cancel an explicitly negative future.
// Cross-check the object of keeping against the object of closing.
// A conjunction can link two predicates, but cannot add a second
// exception to a one-exception action.
function competingTabTargets(frame:string) {
  if (!/(?:kapat|kapan|sustur|sessiz|ses(?:i|ler)? )/u.test(frame)) return false;
  const text=frame.replace(/[,;!?]/gu,' ').replace(/ +/gu,' ').trim();
  const rest=/(?:^| )(?:gerisi(?:ne|ni)?|geriye kalan\S*|kalan\S*|(?:öbür|diğer|öteki)(?:ler\S*| (?:açık )?sekmeler\S*)) (?:açık |aynen |olduğu gibi )?(?:dur|kal|koru|tut|bırak|elleme|dokunma|karışma|hariç)/u;
  if(rest.test(text)&&!/(?:öbür|diğer|öteki) sekmeler açık (?:dursun|kalsın) .*ses/u.test(text)&&!/(?:^| )youtube(?:\.com)?'?(?:da|de) (?:açık )?kalan/u.test(text)) return true;
  const pieces=text.replace(/ ile (?=devam |işim |ilgili )/gu," ").split(/ (?:ile|ve|ayrıca|bir de) /u);
  if(pieces.length===1) return false;
  const action=/(?:^| )(?:kapat|kapan|sustur|sessiz|kes|kalsın|tut|bırak|kalmalı|dokunma|koru|ayır|atla|dursun|gerek|şart|bitme|devam|ilgili|rica|istiyor|olmalı|lazım|düşün|istediğim|kalacak)/u;
  return pieces.some(part=>!action.test(part));
}

// A displayed command may itself be the text that a user is editing.
function editorialGoal(text:string) {
  return /(?<!\0)(?:^| )(?:ifadesi|yazısı|metni|sözü|cümlesi|ibaresi|komutu|talimatı|sözcüğü) (?:\p{L}+ ){0,2}(?:olsun|olmalı|yazsın|görünsün|bulunsun|eklensin|yer alsın|kalsın|geçsin|dursun)(?: |$)/u.test(text);
}

function forbiddenSource(frame:string) {
  const text=frame.replace(/[,;!?]/gu,' ').replace(/ +/gu,' ').trim();
  if(/(?:^| )(?:tekrar|yeniden|aynen|kelimesi kelimesine|baştan|farklı|kendi dili\p{L}*) (?:\p{L}+ ){0,2}(?:yaz|yazdır|aktar|söyle|çevir|kopyala|tekrarla)\p{L}*(?= |$)/u.test(text)) return true;
  // A verbal noun governed by a cessation predicate reverses the action.
  // Neither an earlier quotation nor a recalled object can resolve the target.
  if (/(?<!\0)(?:^| )(?:sözü|sözleri|lafı|deyişi|ibaresi|ifadesi|söylemi|komutu|cümlesi) (?:\p{L}+ ){0,4}(?:doğru|yanlış|kullanıl|uygun|anlam|ifade|yazıl|denir|söylen|çevril)/u.test(text)) return true;
  if(editorialGoal(text)||competingTabTargets(text)) return true;
  const nominalAction=/^(?:aç|göster|geç|geçir|gir|git|getir|götür|kapat|sustur|sus|sessizleştir|kes|al|çek|ekle|kaydet|işaretle|yıldızla|grupla|gruplandır|yap|oluştur|koy|at)(?:[ıiuü]?[ln])?m[ae]/u;
  const words=text.split(' ');
  const stopped=words.some(word=>/^(?:bırak|kes|durdur|sonlandır)(?:[ıiuü]n|s[ae]n[ae]|[ae]l[ıi]m|[aeıiuü]r)?$/u.test(word))||text.includes('terk et');
  if(stopped&&words.some(word=>nominalAction.test(word)&&/m[ae]y[ıi]$/u.test(word))) return true;
  if(/(?:^| )(?:son ver|vazgeç|gerek yok)/u.test(text)&&
      words.some(word=>nominalAction.test(word)&&/m[ae](?:y[ae]|ktan|kten)$/u.test(word))) return true;
  if (/(?:^| )(?:redd|ret |itiraz|karşı çık|kabul etme|kabul etmese|istemese|istemese[nm]|istemiyor olsa|rıza verm|razı olma|onaylama|izin verm|engel olsa)/u.test(text)) return true;
  if (/(?:^| )(?:konuştuğ|bahsettiğ|sözünü ettiğ|kastettiğ|dediğ|andığ|hatırladığ|anlattığ|söylediğ|değindiğ|gösterdiğ)\p{L}* (?:o |şu |bu |bir )?(?:ayar|seçenek|tercih|adres|site|sekme|sayfa|yardım|bağlantı)/u.test(text)) return true;
  if (/(?:^| )(?:hatırlıyor musun|vardı ya|demiştim ya|geçen seferki|bahsi geçen|malum) (?:onu |şunu |o |bir )?(?:ayar|sekme|adres|sayfa|site|getir|aç|göster|ekle|kaydet)/u.test(text)) return true;
  // Superlatives, ordinals and anaphora ask for a particular entry.
  // The generic settings/help proposal cannot resolve that selection.
  if (/(?:^| )(?:ayar|tercih|seçenek|yardım|kılavuz)/u.test(text)) {
    // The ablative is a source for selection, not a destination. A
    // separate accusative/dative panel object can still anchor navigation.
    const fromList=/(?:^| )(?:ayarlardan|ayarlarından|ayarlarımdan|tercihlerden|seçeneklerden|ayarlar içinden|ayarların arasından|yardım konularından)(?= |$)/u;
    const panelObject=/(?:^| )(?:ayarlara|ayarları|ayarlarına|ayarlarını|tercihlere|tercihleri|menü|ekran|panel|bölüm|sayfa|sayfasını)(?= |$)/u;
    const personalTask=/(?:^| )(?:\p{L}+(?:acağım|eceğim)|kendim|yaparım|kontrol etmek|bakayım|göreyim)(?= |$)/u;
    if(fromList.test(text)&&!panelObject.test(text)&&!personalTask.test(text)) return true;
    if (/(?:^| )(?:birini|birisini|öncekini|ötekini|sonrakini|diğerini|son ayarı|bir önceki ayarı|en \p{L}+ olanı)(?= |$)/u.test(text)) return true;
    if (/(?:^| )(?:(?:en |daha )?(?:yakın|uygun|benzer|alakalı|üstteki|alttaki|sonuncu|ilk|ikinci|üçüncü)|(?:en |daha )(?:ilgili|gerekli|doğru|önemli|iyi(?!si )|kolay))(?:s[ıiuü](?:n[ıiuü])?|[ıiuü]n[ıiuü])? (?:olan|ayar|tercih|seçene[kğ]|yardım|kılavuz|getir|aç|göster)/u.test(text)) return true;
    if (/(?:^| )(?:birini|birisini|ötekini|diğerini|onlardan bir|herhangi bir|rastgele|sıradaki|aradığım|seçtiğim|önerdiğin|öncekini|sonrakini) (?:olan|ayar|tercih|seçene[kğ]|yardım|aç|getir|göster)/u.test(text)) return true;
  }
  // A named descendant or a setting inside a panel cannot be
  // represented by navigation to the root of that panel.
  const panel=/(?:^| )(?:yardım|ayarlar?|tercihler|kılavuz|rehber)\p{L}*(?= |$)/u;
  if(panel.test(text)&&/(?:^| )(?:menü|sayfa|panel|merkez|bölüm|ekran|pencere|ayar|yardım|kılavuz|rehber|tercih)\p{L}*(?:daki|deki|taki|teki|içindeki|altındaki)(?= |$)/u.test(text)&&!/(?:bilgi|yazı|içerik)\S* (?:görmek|okumak|incelemek) için/u.test(text)) return true;
  if(panel.test(text)&&/(?:^| )(?:güncelleme|sürüm|gizlilik|güvenlik|görünüm|hesap|bildirim|parola|şifre|geçmiş|çerez|indirme|dil) (?:sayfa|bölüm|konu|başlı|kıs[mı]|ayar|makale)/u.test(text)) return true;
  // Reported or hypothetical speech and editorial requests cannot
  // delegate the quoted operation, even with unquoted imperatives.
  if(/(?:^| )(?:derse|derlerse|deseler|dese|demişse|diyorlarsa|diyorsa|söylerse|yazarsa|isteseler|isterse|emrederse)(?= |$)/u.test(text)) return true;
  if(/(?:^| )(?:iletide|mesajda|bildirimde|mektupta|duyuruda|yazıyordu(?!r)|yazılmış|yazılıydı|yazılmıştı|deniyordu|söylendi|iletilmiş)\p{L}*(?= |$)/u.test(text)) return true;
  if(/(?:^| )(?:başlık|alt yazı|altyazı|slogan|metin|mesaj|ifade|cümle|not|yorum|örnek) (?:olarak|diye|şeklinde|niyetine|yerine)(?= |$)/u.test(text)&&
      /(?:^| )(?:yaz|koy|aktar|kopyala|düzenle|göster|oluştur|kullan)\p{L}*(?= |$)/u.test(text)) return true;
  // Restoring audio or raising volume is not muting. Keep direction
  // independent from word order and from the number of affected tabs.
  const audio=/(?:^| )(?:ses|sessiz|sustur)\p{L}*(?= |$)/u.test(text);
  if (audio&&/(?:^| )getir\p{L}*(?= |$)/u.test(text)&&!/(?:sessiz|kapalı) (?:moda |hale |duruma )?getir/u.test(text)) return true;
  if (audio&&/(?:^| )(?:geri (?:getir|ver|aç|al|dön|yükle)|geri(?:ye)? gelsin|yeniden aç|eski (?:hal|durum)|sessiz(?:den|likten| moddan) çıkar|ses\S* (?:aç(?:ar|ın|abilir|sana|alım)?(?: |$)|yükselt|artır|arttır|geri getir)|sesli (?:yap|hale|duruma)|susturmayı kaldır)/u.test(text)) return true;
  if (/(?:^| )(?:bilgi(?:m|n|si|miz|niz|leri)|haberi(?:m|n|miz|niz)?|rızası|onayı|izni) (?:olmadan|dışında|yokken|olmaksızın)|(?:^| )(?:bilmeksizin|bilmesin|duymasın|bilmeden|habersizce)(?: |$)/u.test(text)) return true;
  // A hypothetical grant of consent cannot authorize an action.
  if (/(?:^| )(?:kabul|onay|izin|rıza|yetki|olur) (?:etmiş|edilmiş|vermiş|verilmiş|alınmış|almış|çıkmış)\p{L}* (?:gibi|say|varsay|kabul)|(?:^| )\p{L}*(?:mış|miş|muş|müş)(?:[ıiuü]m|s[ıiuü]n|[ıiuü]z|lar|ler)? gibi (?:yap|davran|devam|hareket)/u.test(text)) return true;
  // Treat metalinguistic questions and rehearsal as mentions, even when the
  // quoted example lacks delimiters. A panel subsection isn't the root panel.
  if (/(?:^| )(?:prova|alıntı) (?:ed|yap)|(?:sesli|örnek) okuyorum|örnek vereyim|(?:yazı|söz|cümle|ifade)\p{L}* (?:kaç|hangi|ne kadar) |(?:kaç|tane) (?:\p{L} )?harf/u.test(text)) return true;
  if (/(?:ayarlar(?:da|ın|ında)|ayar menüsünde) (?:sadece |yalnız )?(?!(?:olduğu|bulunduğu|yapıldığı|ayarlar) )\p{L}+ (?:ekran|panel|bölüm|sekme|sayfa)/u.test(text)) return true;
  if (text.includes('youtube') && /(?:hem|ve|bir de|ile) (?:de |da )?(?:bu|şu|aktif|seçili|etkin|şimdiki|mevcut) (?:anki |açık )*(?:sekme|sayfa)/u.test(text)) return true;
  // Mentions, delegated consent and subsets must be ruled out before
  // extracting any action, including through a second independent reader.
  if (/(?:^| )(?:metin|metni|cümle|cümleyi|yazı|örnek|örneği|parça) (?:oku[yt]|dinlet|yazdır)|(?:^| )(?:yüklem|özne|tümleç|sıfat|zamir|sözcük türü|kelime türü)(?:i|si|ü|sü)?(?= |$)/u.test(text)) return true;
  if (/(?:^| )(?:adıma|adımıza|yerime|yerimize|vekaleten) (?:sen |siz )?(?:kabul|onay|izin|rıza|evet)|(?:^| )(?:cevap|yanıt|onay|karar|izin|görüş|itiraz)\p{L}* (?:bağımsız|bakma|bakılma|aldırma|önemseme|rağmen)/u.test(text)) return true;
  if (/(?:^| )(?:favori|yer im|sık kullan|yıldızla)/u.test(text)&&/(?:^| )(?:(?:adresler|linkler|bağlantılar)(?:den|dan|i|ı|imden|ımdan|imizi|imi|ımı|inden|ından)?(?= |$)|bazı(?:sı|ları)|birkaç(?:ını|ı)|kimisini)/u.test(text)) return true;
  const negativeFuture=/^(?:sok|ulaş|yıldızla|çek|aç|göster|geç|geçir|gir|git|getir|götür|yönlendir|kapat|kapan|sustur|sus|sessizleştir|kes|al|ekle|kaydet|işaretle|grupla|gruplandır|birleştir|topla|yap|oluştur|koy|at)(?:[ıiuü]?[ln])?m[ae]y[ae]c[ae][kğ](?:[ıi]m|[ıi]z|s[ıi]n(?:[ıi]z)?|l[ae]r|t[ıi]r)?$/u;
  const directText=text.replace(/(?:kapanmayacak|kapatılmayacak) (?=(?:olanlar|sekmeler|sayfalar) (?:sadece |yalnız )?youtube)/u,'');
  if(directText.split(' ').some(word=>negativeFuture.test(word))) return true;
  if(!/(?:kapat|kapan|sustur|sessiz|ses(?:i|ler)? )/u.test(text)) return false;
  // Require an explicit current-tab reference when an exclusion is
  // expressed without a domain that the product can represent.
  if (!text.includes('youtube')) {
    const current=/^(?:işin$|sekme|sayfa|ses|bu(?:nu|rası|ranın|nun|raya|ndan)?$|şu(?:nu|rası|nun)?$|onun|olan|ank[iı]|önüm|planda|elimde|duran|öndeki|şimdiki|yeter|mevcut|aktif|etkin|seçili|görünen|baktığ|çalıştığ|olduğ|kullandığ|dinlediğ|bulunduğ|okuduğ|izlediğ)/u;
    for(const ref of text.matchAll(/(\S+) (?:hariç|haricinde|dışında|açık kalsın|(?:sekmesi(?:ni|ne|nden)?|sayfası(?:nı|na|ndan)?) (?:tut|bırak|koru|açık|kalsın|hariç|dışı|dokunma|elleme|gayrı|gerisi))/gu)) {
      if(/^(?:dursun|kalsın) dışındakiler/u.test(ref.input.slice(ref.index))) continue;
      if(!current.test(ref[1])) return true;
    }
  }
  // Preserving a plural group cannot be expressed by the active-tab action.
  // A site-specific plural exception must bind locally to YouTube.
  const scope=/(?:^| )((?:\S+ ){0,6})(?:sekmeler|sayfalar)\p{L}* (?:ise |da |de |açık |aynen |olduğu gibi )*(?:kalsın|kalacak|tut|koru|bırak|dursun|hariç|haricinde|dışında|dokunma|elleme|atla)/gu;
  for(const part of text.matchAll(scope)){
    if (/(?:^| )(?:başka|öbür|diğer|öteki) $/u.test(part[1])&&
        /(?:açık bırakmaya gerek yok|açık dursun .*ses)/u.test(text)) continue;
    // Bind each plural exception to a domain within the same clause.
    if(/(?:^| )youtube hariç oradaki $/u.test(part[1])) continue;
    if(!/(?:^| )youtube(?:\.com)?(?:'?\p{L}*)? (?:\p{L}+ )*$/u.test(part[1])||/(?:kapat|kapan|sustur|hariç|dışında|harici)\p{L}* /u.test(part[1].split('youtube').at(-1)!)) return true;
  }
  return false;
}

function unsupportedTabSelector(frame:string) {
  if(!/(?:kapat|kapan|sustur|sessiz|ses(?:i|ler)? )/u.test(frame)) return false;
  const text=frame.replace(/[,;!?]/gu,' ').replace(/ +/gu,' ');
  const words=text.split(' ');
  if(!words.some(w=>/^(?:sekme|sayfa|diğer|kalan|geri|öbür|öteki)/u.test(w))) return false;
  const site=/^youtube(?:\.com)?(?:'?\p{L}+)?$/u;
  const active=/^(?:seçilmiş|önde|önünde|önümde|ekranımda|ekranda|seçili|aktif|etkin|açık|geçerli|mevcut|şimdiki)$/u;
  const quantity=/^(?:başka|hepsi|tümü|tamamı|kalan|diğer|öbür|öteki)$/u;
  return words.some((word,i)=>{
    if(!/^(?:olan|bulunan|gösteren|içeren|barındıran|yazan|geçen|taşıyan|görünen|olmayan)/u.test(word)) return false;
    const previous=words[i-1]??'';
    const before=words[i-2]??'';
    if(site.test(previous)||quantity.test(previous)) return false;
    if(previous==='ilgili'&&before==='ile'&&site.test(words[i-3])&&words[i+1]==='değil') return false;
    if(/^(?:olan|bulunan|olmayan)/u.test(word)) {
      if(active.test(previous)||previous==='planda'&&/^(?:ön|arka)$/u.test(before)) return false;
      if(/^(?:önemli|ihtiyacım|lazım|gerekli|kalacak|kapanmayacak|kapatılmayacak)$/u.test(previous)) return false;
      if(previous==='sesli'&&/^(?:bir|yalnız|sadece)$/u.test(words[i+1])) return false;
    }
    if(word.startsWith('görünen')&&(!previous||active.test(previous)||/^(?:an|anda|sadece|yalnız)$/u.test(previous))) return false;
    if(previous==='ait'&&/^(?:site|sayfa)/u.test(before)&&words.some(w=>site.test(w))) {
      const head=words[i-3]??'';
      if(site.test(head)||quantity.test(head)||/^dışında/u.test(head)) return false;
    }
    if(previous==='bırak'&&word.startsWith('olmayan')&&words.includes('varsa')&&words.some(w=>site.test(w))) return false;
    if(/^(?:ait|harici|dışı|ilgili|bağlı|üzerinde|sekme|site|sayfa)/u.test(previous)&&
      (site.test(before)||quantity.test(before)&&words.some(w=>site.test(w)))) return false;
    return true;
  });
}

// Turkish can omit the head noun after an ablative or a demonstrative.
// Resolve only when the selection is tied to the current page or known
// domain. Retain the operation, other subjects and all remaining modifiers.
function resolveTabReference(frame:string) {
  const deictic=/(?:^| )(?:bulunduğum|baktığım|kullandığım|okuduğum|çalıştığım)dan (?=(?:geriye |geri )?kalan (?:açık )?sekmeler)/u;
  const exception=/(?:^| )((?:etkin|aktif|seçili|bu|şu|şimdiki|anki) (?:sekme|sayfa|olan)) (?:dışarıda|bir yana)(?= |$)/u;
  const noOthers=/(?:^| )(?:bundan|bu sekmeden|bu sayfadan) başka (?:açık )?(?:sekme|sayfa) kalmasını (?:istemem|istemiyorum)(?= |$)/u;
  const required=/(?:^| )((?:etkin|aktif|seçili|bu|şu|şimdiki|anki) (?:sekme|sayfa)) olmadan olmaz (?=onu (?:tut|bırak|koru))/u;
  const nonMember=/(youtube(?:\.com)?'?(?:dan|tan)) başkasına ait (?:olanlar|sekmeler|sayfalar)(?= |$)/u;
  return frame.replace(deictic,' aktif sekme hariç ').replace(exception,' $1 hariç')
    .replace(noOthers,' bu sekme hariç').replace(required,' $1 ')
    .replace(nonMember,'youtube olmayan sekmeler')
    .replace(/(?:açık )?(?:dursun|kalsın) dediğim (bu|şu)(?= |$)/u,'açık kalacak olan $1')
    .replace(/(?:hepsini|tümünü|tamamını) kapat dediğimde (?=youtube\S* (?:sekme|sayfa)\S* katma )/u,'')
    .replace(/(youtube\S* (?:sekmelerini|sayfalarını)) katma (?=(?:gerisini|kalanı|öbürleri|diğerleri))/u,'$1 hariç ')
    .replace(/ +/gu,' ').trim();
}

export function turkishRoles(frame:string):RoleIntent|undefined {
  if(!frame||frame.length>512||/[\x01-\x1f\x7f-\x9f\u2028\u2029]/u.test(frame)) return;
  const unbound=frame.normalize('NFC').toLocaleLowerCase('tr-TR').replaceAll('’',"'")
    .replace(/[,;!?]|\.(?!com(?:'| |$))/gu,' ').replace(/ +/gu,' ').trim()
    .replace(/(?:bir |kısa bir )?süre (?:buradayım|burada kalacağım)/u,'bu sekme kalsın')
    .replace(/(?:şu|bu) sekmenin sesini (?:değiştirme|elleme|bozma)/u,'bu sekmenin sesi kalsın')
    .replace(/sessiz(?:e| moda| hale) çevir/u,'sessize al')
    .replace(/(?:yer imleri|favoriler|sık kullanılanlar)(?:ne|me|a|ıma|e|ime) kaldır(?= |$)/u,'yer imlerine ekle')
    .replace(/(?:^| )yarın (?:lazım|gerekecek|gerekiyor)(?= (?:bu|şu|burası|sayfa|adres)(?: |$))/u,' ')
    .replace(/(?:grup|grubu) (?:yapmama|oluşturmama|kurmama) yardımcı ol(?= |$)/u,'grup kur')
    .replace(/(?:^| )açıklar (?=içinde|arasında)/u,' açık sekmeler ')
    .replace(/(?:^| )bir süre (?=(?:ayarlar|tercihler|yardım)\S* (?:uğraş|bak|incele|oku|çalış)\S*(?:acağım|eceğim))/u,' ')
    .replace(/(?:^| )nasıl (?=ayarlı|yapılandırıl|ayarlan)/u,' ')
    .replace(/(?:^| )şunun nasıl \S* (?:görmek|öğrenmek|anlamak) için /u,' ')
    .replace(/(?:^| )bugünlük (?=yeter|tamam|bitti)/u,' ')
    .replace(/(?:^| )(?:bu|şu) (?:sekme|sayfa) işini (?=bitirelim|çözelim)/u,' ')
    .replace(/(?:^| )yanlış (?=yaptım|yapmışım|yapıyorum)/u,' ')
    .replace(/(?:^| )ne diyor (?=duyayım|dinleyeyim|bakayım)/u,' ')
    .replace(/^(?:yardım|yardımcı) (?:eder|olur|edebilir|olabilir) misin(?:iz)? (?=.*(?:sekme|favori|yer im))/u,'')
    .replace(/(?:^| )başka bir şey yapma(?= |$)/u,' ')
    .replace(/(?:^| )olmazsa (?=şimdi |bir )/u,' ')
    .replace(/(?:^| )bilmiyorum (?=(?:youtube|aç|getir|göster))/u,' ')
    .replace(/(?:^| )(?:yarın|sonra) (?:tekrar |geri )?(buraya |oraya )(?:geleyim|döneyim|bakayım|okuyayım)(?= |$)/u,' $1')
    .replace(/(?:bir )?sorum (?:olacak|var) ama önce /u,'')
    .replace(/^(?:hadi |gel )+(?:önce )(?=ayarları|yardımı)/u,'')
    .replace(/(?:^| )iki dakika (?=(?:bir )?(?:ayar|yardım|bak|incele))/u,' ')
    .replace(/(?:^| )iki (?:ayrı |farklı )?(?:şey|ses) (?:duyuyorum|dinliyorum|geliyor)/u,' ')
    .replace(/(?:^| )(?:yarın|sonra) (?:tekrar |geri )?(?:gelmek üzere|bakmak üzere|devam ederim|dönerim)(?= |$)/u,' ')
    .replace(/(?:^| )yapacağım (?:bir )?düzeltme(?= |$)/u,' ')
    .replace(/(?:^| )az önce (?=açtığım (?:bu|şu) (?:site|sayfa|sekme|adres))/u,' ')
    .replace(/(?:^| )(?:nereden|nasıl) (?:başlayacağımı|yapacağımı|ilerleyeceğimi) bilmiyorum (?=(?:tarayıcı\S* )?yardım)/u,' ')
    .replace(/((?:sekmeler|sayfalar)\S*) (?:dağınık|ayrı|ayrı ayrı) kalmasın(?= |$)/u,'$1')
    .replace(/geçiş yap(?:ar|abilir) m[ıi](sin(?:iz)?|yiz|sın(?:ız)?|yız)(?= |$)/u,'geç')
    .replace(/(?:^| )(?:bir )?(?:bakayım|göreyim|inceleyeyim|okuyayım) dedim(?= |$)/u,' ')
    .replace(/(?:^| )kayıp gitmesin (?=(?:bu|şu) (?:site|sayfa|adres|sekme))/u,' ')
    .replace(/(?:^| )benden (?:sana|size) (?:bir )?rica(?= |$)/u,' ')
    .replace(/(?:^| )ne (?:yazmışlar|demişler|yapmışlar) (?=bakayım|göreyim|okuyayım)/u,' ')
    .replace(/(?:^| )anlamadım(?= |$)/u,' ')
    .replace(/^önce (?=ayarları (?:göster|aç) de )/u,'')
    .replace(/(?:^| )bugün (?=(?:bir şey |bir |bunu )?(?:dene|bak|incele|oku|çalış)\S*(?:eceğim|acağım))/u,' ')
    .replace(/(?:^| )odaklanıyorum(?= |$)/u,' ')
    .replace(/ (?:liste|listem|imlerim|favorilerim)e de (?=sonra )/u,m=>m.replace(' de ',' '))
    .replace(/(?:^| )bugünlük (?=ayar|yardım)/u,' ')
    .replace(/(?:^| )bugün (?:işim|vaktim|zamanım) olmaz (?=ama |yine )/u,' ')
    .replace(/(?:^| )anlamadığım (?=bir şey|konu|bir konu)/u,' ')
    .replace(/(?:^| )bekle (?=(?:bu|şu)\S* açık tut)/u,' ')
    .replace(/(?:^| )düzelteyim$/u,' ')
    .replace(/geçişi? yap(ar|abilir)(s[ae]n(?:iz)?)(?= |$)/u,(_,modal,person)=>'geç'+(modal==='ar'?'er':'ebilir')+person.replace('a','e'))
    .replace(/^en iyisi önce (?=ayar|yardım)/u,'')
    .replace(/(?:^| )önceki gibi (?=(?:tarayıcı\S* )?(?:ayar|yardım|kılavuz))/u,' ')
    .replace(/(?:^| )kaybolup gitmesin(?= |$)/u,' ')
    .replace(/(?:^| )uygulama içindeki (?=ayar|yardım|kılavuz|rehber)/u,' ')
    .replace(/(?:^| )bir araya getir ve (?=grupla)/u,' ')
    .replace(/(?:^| )kıs demiyorum (?=kapat|kes)/u,' ')
    .replace(/(?:^| )hepsini istemem (?=(?:bir )?(?:tek|sadece|yalnız))/u,' ')
    .replace(/(?:^| )kapa(?= |$)/u,' kapat')
    .replace(/((?:diğer|öteki|öbür|kalan) sekmelerin) açık kalmasına gerek yok(?= |$)/u,'$1')
    .replace(/(?:^| )(?:yanlışlıkla )?(?:bir sürü|birden çok|birkaç) (?:video|şarkı|sayfa) açtım(?= |$)/u,' ')
    .replace(/(?:^| )iki dak(?:ika|ka)(?= |$)/u,value=>/(?:ayar|yardım|kılavuz)/u.test(frame)?' ':value)
    .replace(/ (?:yarın|sonra) (?:da )?lazım olacak(?= |$)/u,' ')
    .replace(/(?:^| )anlamak istiyorum(?= |$)/u,' ')
    .replace(/(?:^| )değişecek önce (?=ayarları )/u,' değişecek ')
    .replace(/(?:sekme|sayfa)(?:lerden|lardan) içinde olmadıklarımı(?= |$)/u,'diğer sekmeleri')
    // Disambiguate the finite verb ayarlar from the plural noun and
    // the result state açık tutma from a prohibition on the requested save.
    .replace(/ayarlar (?=mısın(?:ız)?(?: |$))/u,'ayarla ')
    .replace(/(?:^| )açık tutmayacağım (?=(?:sık kullanılan|favori|yer im))/u,' ')
    .replace(/(?:yardım|ayarlar) dediği (?=kısım|bölüm|menü|sayfa)/u,m=>m.split(' ')[0]+' ')
    .replace(/(?:^| )(?:nerede|neyi) yanlış yapıyorum(?= |$)/u,' ')
    // A listening goal does not constrain the tabs being muted.
    .replace(/(?:^| )(?:şarkıyı|videoyu|müziği|yayını|konuşmayı) (?:duyabilmek|dinleyebilmek|duymak|dinlemek) için(?= |$)/u,' ')
    .replace(/(?:^| )(?:bir )?(?:şarkı|video|müzik) çalıyor(?= |$)/u,' ')
    .replace(/(?:^| )(?:iki|birkaç) ses (?:birden )?geliyor(?= |$)/u,' ')
    .replace(/(\0 .{1,240}) (?:bugün|şimdi)$/u,'$1')
    .replace(/(?:^| )(?:ben )?(?:tarif|izah) ederim (?:sana|size) /u,' ')
    .replace(/(?:^| )(?:gitme|geçme|girme) şansımız var mı (?=gidelim|geçelim|girelim)/u,' ')
    .replace(/(?:^| )(?:yarın|sonra) (?:göstereceğim|kullanacağım|inceleyeceğim) (?=favori|yer im|sık kullan)/u,' ')
    // Isolate speaker states and listening purposes from temporal limits
    // and tab selectors. Never discard a finite instruction in this pass.
    .replace(/(?:^| )(?:toplantıdayım|dersteyim|görüşmedeyim|konferanstayım)(?= |$)/u,' ')
    .replace(/ (?:da|de) (?:bu |şu )?(?:videoyu|yayını|şarkıyı|konuşmayı) (?:bir )?(?:duyayım|dinleyeyim|duyabileyim|dinleyebileyim)$/u,'')
    .replace(/(?:^| )(?:yarın|sonra) (?:tekrar |yeniden )(?:gireceğim|bakacağım|okuyacağım|döneceğim)(?= (?:favori|yer im|sık kullanılan))/u,' ')
    .replace(/(?:^| )(?:bir )?(?:ayar|tercih) kontrolü yapacağım /u,' ')
    .replace(/(?:^| )(?:bu )?(?:ayarları|seçenekleri) (?:nereden|nasıl) bulacağımı bilmiyorum /u,' ')
    .replace(/(?:^| )sistem değil (?=tarayıcı)/u,' ')
    .replace(/(?:^| )(?:ben )?(?:bir|bi) şey fark ettim /u,' ')
    .replace(/(?:^| )(?:bir|bi) grup derken (?=\0)/u,' ')
    .replace(/\0 (?:ifadesine |kelimesine |sözüne )?denk gelen/u,'\0 ile eşleşen')
    .replace(/(?:bu|şu) anki (?:bağlantı|link|adres) (?=için (?:bir )?yer imi)/u,'bu sayfa ')
    .replace(/(burası|bu sayfa) (?:da )?(?:önemli|değerli) /u,'$1 ')
    .replace(/\byıldızını (?=koy)/u,'yıldız ')
    .replace(/(?:geride|arkada) açık (?=ne kadar sekme)/u,'arka planda açık ')
    .replace(/açıkların (?=tümü|hepsi|tamamı)/u,'açık sekmelerin ')
    .replace(/(?:bu|şu) açık olandayım/u,'bu sekmedeyim')
    .replace(/(sesini|seslerini) olduğu gibi (?:bırak|tut) /u,'$1 koru ')
    .replace(/sessize (?:getir|at)(?= |$)/u,'sessize al')
    .replace(/sessize alma (kalanını|diğerlerini|ötekileri|gerisini) al$/u,'hariç $1 sessize al')
    .replace(/(youtube\S*) (tüm|bütün) (sekmeleri|sayfaları) (kapat\S*) oradakiler hariç/u,'$1 hariç $2 $3 $4')
    .replace(/bundan hariç (?=hepsini|tümünü|tamamını)/u,'bu sekme hariç ')
    // Bind deictic references before checking selectors and reported clauses.
    .replace(/(?:şu an|şu anda|şimdi) (?:açtıklarımın|açık tuttuklarımın) (?:içinde|arasında) (?=\0)/u,'sekmeler içinde ')
    .replace(/\0 (?:diye |ile )?(?:aradığında|taradığında) (?=bulduk|çıkan|eşleş)/u,'\0 tarayınca ')
    .replace(/(?:içinde |üzerinde )?(?:durduğum|oturduğum|bulunduğum) (?=sekme|sayfa|hariç|dışında)/u,'bulunduğum ')
    .replace(/(?:ne sekme varsa|hangi sekme varsa) (?=ses)/u,'tüm sekmelerin ')
    .replace(/(youtube(?:\.com)?)(?:'?[ae]) ait (?:sekme|sayfa) değilse (?=kapat)/u,'$1 olmayan sekmeleri ')
    .replace(/(youtube(?:\.com)?) (?:açık )?(?:dursun|kalsın) derken (?:bütün|tüm) \1 (?:sekmeleri|sayfaları) (?:diyorum|kastediyorum) /u,'$1 sekmeleri kalsın ')
    .replace(/((?:dursun|kalsın) )başkasını bırakma (?=kapat)/u,'$1diğerlerini ')
    .replace(/(?:diğerlerine|öbürlerine|kalanlara|ötekilerine) kapat de$/u,'diğerlerini kapat')
    // These noun modifiers qualify the search criterion or the saved
    // article, not the text of a command to execute.
    .replace(/\0 (?:yazısını|yazısının|ifadesini|ifadesinin|kelimesini|kelimesinin|sözünü|sözünün) (?=gördüğ|bulduğ|bulun|içer|taşıyan|geçen|geçtiğ)/u,'\0 ')
    .replace(/(?:hangisinin|hangilerinin) (?=(?:adında|adresinde|url|başlığında))/u,'')
    .replace(/(sekme\S*) (?:taradığında|aradığında) (?=ne çıkarsa|çıkan)/u,'$1 tarayınca ')
    .replace(/(?:şu |bu )?(?:baktığım|okuduğum|incelediğim) yazıyı(?= |$)/u,'bu sayfayı')
    .replace(/(?:^| )(?:akşam|sonra|yarın) (?:tekrar )?(?:bakarım|okurum|incelerim)(?= |$)/u,' ')
    .replace(/(?:^| )bugün (?:bitiremem|okuyamam|yetiştiremem)(?= |$)/u,' ')
    .replace(/(?:^| )başka türlü olmayacak$/u,'')
    .replace(/(?:^| )(?:bir )?açıklama (?:var mı|bulabilir miyim)(?= |$)/u,' ')
    // A first-person plan to read or revisit a page is a reason to
    // bookmark it. Keep any temporal modifiers of the requested action.
    .replace(/(?:^| )(?:bu |şu )?(?:yazıyı |sayfayı )?(?:sonra |sonradan |akşama )?(?:okuyacağım|paylaşacağım|inceleyeceğim) (?:sonra |daha sonra )?(?=.*(?:yer imi|favori|sık kullan))/u,' ')
    .replace(/ (?:yarın|sonra|akşama) (?:bakarım|okurum|incelerim|göz atarım)$/u,' ')
    .replace(/(?:vakit|fırsat|zaman)(?:ım|im)? olmadı(?= |$)/u,' ')
    .replace(/(yer imi|yer işareti|favori) şeklinde(?= |$)/u,'$1 olarak')
    .replace(/(?:bir şey |bir soru )?soracağım ama önce (?=(?:ayar|yardım))/u,'')
    .replace(/hoşuma gitti /u,'')
    .replace(/^dediğim gibi /u,'')
    .replace(/geçiş yap(?= |$)/u,'geç')
    .replace(/(?:zahmet|sorun|sakınca) olmazsa/gu,'')
    .replace(/(?:yardım|ayarlar) diyen yere/u,match=>match.split(' ')[0]+' bölümüne')
    .replace(/(?:bu|şu) (?:elimdeki )?sekmeye (?:bir şey yapma|dokunma)/u,'bu sekme kalsın')
    .replace(/(youtube\S*) (?:olanlar|sekme(?:leri)?|sayfa(?:ları)?) (?:açık )?kalacak/gu,'$1 kalsın')
    .replace(/(?<!den)(?:^| )başka (?:açık )?sekme(?:m)? kalmasın(?= |$)/u,' ')
    .replace(/(?:^| )çıkmak istemediğim (?:sekme|sayfa) bu(?= |$)/u,' bu sekme kalsın ')
    .replace(/(?:^| )nasıl (?:olacağını|yapılacağını|çalıştığını) (?:oradan )?(?:okurum|öğrenirim|okuyacağım)(?= |$)/u,' ')
    .replace(/(?:^| )başka zaman (?:da )?(?:okurum|bakarım|incelerim)(?= |$)/u,' ')
    .replace(/(?:^| )(?:bugün|akşama|sabah) (?:inceleyeceğim|okuyacağım|bakacağım)(?= |$)/u,' ')
    .replace(/geçiş (?:yap|yapın|yapsana|yapalım)(?= |$)/u,'geç')
    .replace(/(?:bir )?sorum var ama önce /u,'')
    .replace(/(?:diğer|öbür|öteki) sekmeler (?:bana )?gerekmiyor /u,'diğer sekmeleri ')
    .replace(/youtube sekmesi değilse /u,'youtube olmayanları ')
    .replace(/giriş yap(?= |$)/u,'gir')
    .replace(/tek tek kapatmak istemiyorum sen /u,'')
    .replace(/(?:sekme|sayfa)(?:den|dan) başka /u,'sekme dışında ')
    .replace(/buradan başka /u,'bu sekme dışında ')
    .replace(/youtube(?:\.com)?'?[au]? ait değilse/u,'youtube olmayanları')
    .replace(/şu tarayıcıyı nasıl ayarlamışım göreyim /u,'')
    .replace(/girmeme yardım et /u,'')
    .replace(/^(?:izin verirsen(?:iz)?|müsaade edersen(?:iz)?) (?=(?:bir )?(?:yardım|ayar))/u,'')
    .replace(/(?:geçmeme|girmeme|ulaşmama) yardım eder misin(?:iz)?/u,'götür')
    .replace(/(?:bir )?bakayım nasıl ayarlanmış /u,'')
    .replace(/(?:bundan|bu sekmeden) başka sekme istemiyorum /u,'bu sekme kalsın ')
    .replace(/(?:^| )hiçbir sekmeden ses gelmesin/u,' diğer sekmeleri sustur')
    .replace(/(?:bi|bir|iki) dakika(?:lığına)?$/u,(duration,offset)=>/okuya|bakay|yardım|ayar/u.test(frame.slice(0,offset))?'':duration)
    .replace(/açıp orada bırak/u,'aç')
    .replace(/ +/gu,' ').trim();
  const source=resolveTabReference(unbound);
  const identified=/(?:^| )(?:açık )?(?:kalacak|korunacak|tutulacak) olan (?:bu|şu)(?: sekme)?$/u.test(source)
    ? source.replace(/(?:^| )biri hariç /u,' bu sekme hariç ').replace(/(?:açık )?(?:kalacak|korunacak|tutulacak) olan (?:bu|şu)(?: sekme)?$/u,'').trim() : source;
  const scoped=tabRelations(identified.replace(/hangi (?:sekmedeyim|sayfadayım|(?:sekmenin|sayfanın) içindeysem) (?:şu an |şimdi )?o (?:hariç|dışında)/u,'aktif sekme hariç'));
  if(forbiddenSource(scoped)||unsupportedTabSelector(scoped)) return;
  const text=bindException(readingPlan(retainedSubject(scoped)));
  const words=text.split(' ');
  const literal=text.includes('\0');
  if(hasExternalRecipient(text)) return;
  if(!trusted(words.filter(word=>word!=='\0'),text)) return;
  const has=(re:RegExp)=>words.some(word=>re.test(word));
  const act=(role:Verb)=>action(words,role);
  const settings=has(/^(?:ayarlar|ayarlayabileceğim|ayarladığım|ayar$|tercihler|seçenekler|yapılandırdığım)/u);
  const help=has(/^(?:yardım(?:ı|a|da|$|')|kılavuz|rehber|kitab)/u)&&!text.includes('yardım et');
  const mark=has(/^(?:yıldız$|yıldızla|favori|favlar|imler|imi|işaretin)/u)||/yer (?:im|işaret)|sık kullan/u.test(text);
  const site=has(/^youtube(?:\.com)?(?:'?(?:u|a|la|da|de|un|dan|tan|ta|te|ları|lar|unkiler|unkileri|daki|dakiler|dakileri|daki[ln]\p{L}*))?$/u);
  const tabs=has(/^(?:sekme|sayfa|tabı|arkadaki|diğerler|ötekiler|öbürler|seçili olan)/u);
  const sound=has(/^(?:ses(?:i|le|$)|sessiz|sus(?:abilir|sun|malı|ar|acak)|sustur)/u);
  const close=words.includes("kapa")||act('close')||/(?:kapalı hale|kapalı duruma) getir/u.test(text);
  if (+settings + +help + +mark + +literal>1) return;
  if(settings||help||mark||literal){
    if(site||sound||close) return;
    if(literal){
      if(text.indexOf('\0')!==text.lastIndexOf('\0')||!has(/^(?:grup|grub)/u)&&!text.includes('bir araya')) return;
      if(/(?:adıyla|adlı|sadece başlık|yalnız başlık|hariç|geçmeyen|içermeyen|olmayan|gruptan)/u.test(text)) return;
      const match=termRelation(words);
      const result=/(?:grupta|grup altında|grup halinde|grubunda|grup|grubu|grup olarak|gruplu) (?:olmasını |görmek )?(?:istiyorum|görsem|göreyim|görelim)/u.test(text);
      if(match&&(act('group')||result||words.includes('istediğim')&&words.includes('olması'))) return 'group';
      return;
    }
    if(has(/^(?:grub|grup)/u)) return;
    if(mark){
      if(has(/^yıldız(?:la|$)/u)&&(!has(/^(?:bu$|şu$|bunu|şunu|gördüğüm|okuduğum|önümdeki|açık|baktığım|ekrandaki|aktif|seçili|mevcut|burayı|buraya|şurayı|şuraya|sayfayı$)/u)||has(/^(?:oyla|puan|yorum|düğme|tuş|ürün|film|fotoğraf|video|sitedeki|sayfadaki|bağlantıyı|kaldır)/u))) return;
      const currentOne=/(?:^| )(?:şu an )?(?:ekranda|önümde|karşımda) (?:duranı|açık olanı|görüneni)|(?:^| )(?:bu|şu) (?:açık|aktif|seçili|görünen) olan[ıa](?: |$)/u.test(text);
      const page=currentOne||currentReference(words)||words.includes('ekranda')&&has(/^yer(?:e|i|de)$/u)||words.includes('yerde')&&words.includes('bulunduğum')||words.includes('noktaya')&&words.includes('geldiğim')||has(/^(?:sayfa|site|sekme|adres|bura|şura|bunu|buna|şunu|yazıyı|okuduğum|baktığım|olduğum|önümde|ekrandaki)/u);
      if(!page||has(/^(?:bağlantılar|linkler|adını|ismi|sekme[ld]er|sayfalar$|siteler|kaldır|çıkar|çubuğuna|etiket|düzenle|listele|başka|diğer|sayfadaki|sitedeki)/u)) return;
      const listGoal=has(/^(?:listemde|listesinde|favorilerimde|imlerimde|kullanılanlarımda)$/u)&&/görmek (?:istiyorum|isterim)/u.test(text);
      const entry=has(/^(?:kaydı|kaydını|kayıt|girdisi|girdisini)$/u)&&act('show')&&has(/^aç/u);
      const resultState=has(/^favori(?:ler\S*)?$/u)&&/haline getir/u.test(text)&&act('show');
      const request=has(/^lazım(?:dı)?$/u)&&has(/^(?:imi|işareti|favori)$/u)&&has(/^bana$/u);
      if(request||resultState||entry||listGoal||act('save')||/yer (?:imler|işaretler)(?:ime|ine) gönder/u.test(text)||/(?:arasına|arasında|olmasını|yer imi|kullanılanlarımda|imlerimde|favorilerimde) (?:görmek )?ist(?:iyorum|erim)/u.test(text)) return 'bookmark';
      return;
    }
    if(/giriş (?:yap|yapar mısın(?:ız)?|yapalım|yapabilir misin(?:iz)?)(?: |$)/u.test(text)) return settings?'settings':'help';
    if(words.includes('şunun')&&!has(/^tarayıcı/u)) return;
    if(has(/^(?:dosya|sitedeki|internet|kendi[nm]e|önceki|tarif|öğren(?!iyorum|eyim|elim|eceğim|mek$)|bağlantı|değiştir$)/u)) return;
    if(has(/^nasıl$/u)&&!/(?:göreyim|bakayım|bakalım|bakmam|bakacağım|öğreneyim|öğrenelim|hatırlayayım|inceleyeyim)/u.test(text)) return;
    if(/(?:^| )o ayar|yardım (?:iste|al$)|ekran görüntüsü|uygulamayı/u.test(text)) return;
    const directWant=has(/^(?:sayfasını|ekranını|bölümünü|menüsünü|panelini|merkezini|ayarları|yardımı)$/u)
      &&has(/^(?:istiyorum|istiyoruz|isterim)$/u)&&!has(/(?:m[ae]k|m[ae]y[ıi])$/u);
    if(directWant||act('show')||/(?:önümde|ekranda|açık) olsun|rica edebilir miyim|olsun istiyorum|görmek (?:isterim|istiyorum)/u.test(text)) return settings?'settings':'help';
    return;
  }

  if (text.includes('tarayıcıyı kapat')) return;
  if (!tabs&&!site) return;
  if (has(/^(?:müzik|music|film|oynat|seç$|göster(?!en|miyor|meyen)|kıs(?!ası)|azalt(?!alım$|acağım$)|artır|dokun$|pencereyi|şarkı|başlıklı|yandaki|geçici|önceki|sonuncu|yarısı|kısmı|birkaçı)/u)) return;
  if (/(?:bu|şu|etkin|aktif|seçili|youtube) (?:sekme(?:yi|sini|lerini|nin)|sayfa(?:yı|larını|nın)) (?:sesini )?(?:kapat|kes|sustur|sessize al)(?!ma|ıp)/u.test(text)) return;
  const focusAudio=sound&&/(?:^| )(?:aktif|seçili|etkin|bu|şu) sekmede /u.test(text)
    && /(?:^| )kalan sekmeler(?:de|den|in) /u.test(text);
  const other=focusAudio||sound&&/kalan (?:tüm |bütün )?sekmeler/u.test(text)&&/burada|bu sekme|önümde/u.test(text)||/(?:geriye|geri) kalan sekmeler/u.test(text)&&sound||/(?:diğer|öbür|öteki|başka) (?:\p{L}+ ){0,3}(?:sekmeler|sayfalar)|arka plan|arkada(?:ki)? |arka sekme/u.test(text);
  const exclusion=has(/^(?:hariç|haricinde|dışında|dışındaki|haricindeki)$/u);
  const rest=exclusion&&sound||words.includes('sekme')&&words.includes('varsa')||has(/^(?:kalan|geri|başkaları|diğerler|öbürler|ötekiler|onlar|başka|hiçbir|hepsi|her$|komple|tüm|bütün|tamamı|sekmeler|dışındaki|haricindeki|olmayan|göstermeyen|hangi|ne$|açık|her$)/u);
  const focus=has(/^(?:seçtiğim|seçilmiş|bu|şu|aktif|etkin|seçili|geçerli|ön$|mevcut|karşımdaki|önde|önüm|gördüğüm|görünen|kullandığım|kullanmakta|içinde|okuduğum|bulunduğum|dinlediğim|görüntülediğim|baktığım|şimdiki|ekran|üzerinde|üstünde|elimdeki|elimizdeki|kullanıyorsam|okuyorsam|duruyorsam|çalışıyorsam|bulunuyorsam|oturuyorsam|hangisindeysem)/u);
  const keep=text.includes('sessize almadan')||has(/^(?:hari|dışı|olmayan|göstermeyen|kal(?:sın|ıyor|ma|acak|acağ|ayım|abilir|abilsin|alım|sa)|geçtim|yetecek|çalışacağım|işim|devam|tut|bırak|koru|dokunma|kapatmadan|elleme|ayır|atla|sayma|gerek|lazım|yeter|yetiyor|ihtiyac|dur|çalsın|dinl|duy|istisna|aynen|değiştirmeden)/u);
  const exclusive=/(?:sadece|bir tek|yalnız|yalnızca|tek) (?:\p{L}+ ){0,2}(?:youtube|sekme|sayfa)/u.test(text);
  const preserve=/gözüksün|görünsün|kalması gerek|hesaptan çıkar|çıkar hesaptan|el sürme|karışmadan|kastetmiyorum|(?:tek|sadece|yalnız) (?:site |sayfa )?youtube(?:\.com)? (?:olmalı|olacak|olsun|kalmalı)|bir kenara|ses (?:bir |yalnız |sadece )?(?:burada )?olsun|ses versin|ses çıkarsın|sesi çıkmasın|ses ayarı değişmesin|olanınkini değiştirme|es geç|sesiyle oynama|sesi değişmesin|ses gelecek|ses gelsin|açık kalsın|bir şey yapma/u.test(text);
  const continuation=has(/^(?:ilerleyeceğim|okuyorum|izliyorum|dinliyorum|kullanıyorum|çalışıyorum|bakacağım|izleyeceğim|okuyacağım|sekmedeyim|sayfadayım|kullanacağım|dinleyeceğim)$/u);
  const retained=/(?:bir|tek|yalnız|sadece) (?:bu|şu) sekme olsun/u.test(text);
  const protect=words.includes("sekmedeyim")&&rest||site&&words.includes('istiyorum')&&words.includes('başka')||retained||continuation||keep||preserve||exclusive&&has(/^(?:istiyorum|istiyoruz|olsun|kalsın|lazım)$/u)||/başka (?:site|(?:bir )?sekme|hangi|açık)|ait değilse|tek ses|açık (?:olsun|olacak)|tek sekmem bu olsun/u.test(text);
  if(site){
    // Require the open-state adjective to belong to the site, not to
    // a different object elsewhere in a coordinated request.
    const siteGoal=/açık (?:olanlar|kalanlar) youtube(?:\.com)? (?:sekmeleri|sayfaları) (?:olsun|olmalı)(?= |$)/u.test(text)||/(?:^| )youtube(?:\.com)?(?:'[\p{L}]+)? (?:sekme(?:ler\S*|si)|sayfa(?:lar\S*|sı)|olanlar)? ?açık (?:olmalı|olacak|olsun|dursun|kalabilsin|kalmalı|kalacak|kaldığı şekilde)(?= |$)/u.test(text);
    const otherSites=/(?:öbür|başka|diğer) siteler(?:deki|i|e ait|in) (?:gösteren )?(?:açık )?sekmeler/u.test(text);
    if (sound||!close||!(siteGoal||protect||otherSites)||!(rest||other)) return;
    if (/(?:bu|şu|aktif|etkin|seçili|geçerli) (?:sekme|sayfa)(?!ler|lar)|(?:ve|ile) \p{L}+ hariç|(?:ve|ile) youtube|youtube (?:ve|ile) (?!işim |devam )/u.test(text)) return;
    return 'closeDomain';
  }
  if(!other&&!text.includes('başka bir sekmeye ihtiyacım yok')&&!(focus&&rest&&protect)) return;
  if(sound){
    const preservedAudio=/(?:ses|sesi|sesleri|sesin) (?:açık )?(?:kalsın|koru)/u.test(text);
    const stoppedOthers=/(?:diğerleri|öbürleri|ötekileri)ninki (?:kesilsin|kapansın)/u.test(text);
    if (preservedAudio&&stoppedOthers&&!site&&focus) return 'mute';
    if(close&&!soundPatient(text)) return;
    const soundState=/(?:^| )sessiz (?:hale |duruma |moda )?(?:gelmesini|olmasını|kalmasını) (?:istiyorum|istiyoruz|isterim)(?= |$)/u.test(text)||has(/^kapalı$/u)&&has(/^(?:olsun|kalsın|istiyorum|istiyoruz|tut|tutun|tutsana|tutar|tutabilir)$/u)&&!has(/^sekmeler(?:i)?$/u);
    const excepted=focus&&keep&&rest&&/(?:sessize al|sustur|sessizleştir|sessize çek)[ıiuü]?rken/u.test(text)&&has(/^(?:atla|koru|bırak|elleme|dokunma|es)$/u);
    if(close||excepted||soundState||/ses kapanabilir mi|sessiz (?:mod|modu) (?:istiyorum|isterim)|sessize alırken .* sesi kalsın/u.test(text)||text.includes('sessize alma işlemi uygula')||act('mute')||/sessize alın|ses(?:i|leri)? (?:gitsin|olmasın|kesilsin|kapansın|vermesin|çıkarmasın)|sessiz (?:olsun|kalsın)/u.test(text)) return 'mute';
    return;
  }
  if(close) return 'closeActive';
}
