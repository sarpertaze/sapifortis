import { resolvedSelection, unsafeDirective } from './swedish-command';

// Restricted to a fully verified request. Resolve browser terminology,
// deictic references and inflected verbs in the source language. No English
// action labels enter the translator. The caller checks semantic equivalence.
export function localizedWording(masked:string, language:'tr'|'sv') {
  const s=masked.toLocaleLowerCase(language).normalize('NFC').replace(/ +/gu,' ');
  if(language==='tr'){
    if(s.includes('"search term"') && /gru[pb]|bir araya|birleştir|topla/u.test(s))
      return '"Search term" içeren tüm sekmeleri grupla';
    if(/yer (?:im|işaret)|yerimi(?![zn]?[ae] )|favori|favlar|sık kullan|yıldızla|yıldız (?:koy|ekle)/u.test(s)) return 'Bu sayfayı favorilerime ekle';
    if(/(?:yardım(?!cı| et)|destek|kılavuz|rehber|el kitab)/u.test(s))return 'Yardım sayfasını aç';
    if(/(?:^|\s)(?:ayar|tercih|seçenek|yapılandır)/u.test(s)&&!s.includes('ses ayarı'))return 'Ayarları aç';
    // 'sesini kapat' has audio as its object. Never interpret it as closing a tab.
    const verb=/sessiz|sus(?:tur|abilir|sun|malı|mak)|ses|duyul|duyma|duyayım/u.test(s)?'sessize al':
      /kapa|kaldır|(?:yalnız|sadece|bir tek).*(?:kal|bırak|tut|açık dur)|(?:hariç|dışında|haricinde).*bırakma|(?:açık sekme|sekme açık) kalmasın|sekmelerin hepsinden çık/u.test(s)?'kapat':undefined;
    if(!verb)return masked;
    const subject=/youtube/u.test(s)?'YouTube hariç tüm sekmeleri':
      /diğer|öbür|öteki|arka plan/u.test(s)?'Diğer tüm sekmeleri':'Bu sekme hariç tüm sekmeleri';
    return subject+' '+verb;
  }
  // Keep exclusivity explicit on the second translation. A literal
  // translation of "bara" as "just" can lose that distinction.
  const request=s.replace(/[.!?]$/u,'').trim().replace('"search term"','\x00');
  // Never allow a translation retry to supply a missing page reference.
  if(unsafeDirective(request))return masked;
  const selection=resolvedSelection(request);
  if(selection==='stäng alla andra flikar')return 'Stäng alla andra flikar';
  if(selection==='stäng alla flikar utom youtube')return 'Stäng alla flikar utom YouTube';
  if(selection==='tysta alla andra flikar')return 'Stäng av ljudet på alla andra flikar';
  if(s.includes('"search term"')&&(selection==='gruppera alla flikar med \x00'||/grupp|samla|bunta/u.test(s)))return 'Gruppera flikar med "Search term"';
  if(/bokmärk|favorit|stjärnmärk|sätt(?:a)? en stjärna/u.test(s))return 'Bokmärk den här sidan';
  // "Ställa in ... på ljudlöst" describes a mute operation, not navigation.
  if(/flik/u.test(s)&&/(?:^| )mut(?:a|ar|e|ea|a ner)(?= |$)|ljudlös|på tyst|ljudet av|tyst läge/u.test(s))return 'Stäng av ljudet på alla andra flikar';
  if(/inställ|ställ(?:er|a) in|preferens/u.test(s))return 'Öppna inställningarna';
  if(/hjälp|guid|handbok|manual|instruktion|support/u.test(s.replace(/hjälper du (?:mig|oss)[?.!]?$/u,'').replace(/hjälp(?:a)? (?:mig (?:(?:med )?att )?|till (?:och|att) )/u,'')))return 'Öppna hjälpen';
  const verb=/ljud|tyst|stum|höras|hörs|dämp|höra|låter(?! (?:du bli|bli|denna|den |det |dem |den$|alla |youtube|min |flik|de ))/u.test(s)?'Stäng av ljudet på':/stäng|avsluta|slå igen|kryssa (?:igen|ner|ned|bort)|bort med|ta bort|lägg ner/u.test(s)?'Stäng':undefined;
  if(!verb)return masked;
  return verb+(/youtube/u.test(s)?' alla flikar utom YouTube':' alla andra flikar');
}
