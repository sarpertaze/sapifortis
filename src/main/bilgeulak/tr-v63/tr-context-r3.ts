import {parseCommand as previous,localizedWording as wording} from './tr-context-r2';

// Veto an explicit withdrawal or a prohibition against touching the audio.
// Never interpret words inside a group query as a cancellation.
function veto(text:string){
  const frame=text.replace(/"[^"]*"|“[^”]*”/gu,' ').normalize('NFC').toLocaleLowerCase('tr');
  if (/(?:^|[\s.,!?])(?:fikrimi değiştirdim|vazgeçtim)(?=$|[\s.,!?])/u.test(frame))return true;
  // A protected active tab is compatible only with an explicit mute-others command.
  if (!/(?:^|[\s.,!?])(?:sesine|seslerine|ses ayarlarına) (?:sakın )?dokunma(?:yın)?(?=$|[\s.,!?])/u.test(frame))return false;
  return !/(?:^| )(?:(?:etkin|aktif|bu|şu anki|bulunduğum|seçili) sekmenin|şu aktif olanın) sesine dokunma(?=$|[\s.,!?])/u.test(frame)
    || previous(text,'tr')?.intent!=='mute';
}

// Only a complete panel-opening phrase and a first-person purpose qualify.
// No control, editing or tab operation is inferred from the purpose.
function panelRequest(text:string) {
  if(text.length>240||/[<>"“”\p{Cc}\u2028\u2029]/u.test(text))return;
  const s=text.normalize('NFC').toLocaleLowerCase('tr').trim().replace(/[.!?]$/u,'').replace(/ +/gu,' ');
  const suffix=/(?:, | d[ae] | )((?:(?:seçtiğim|mevcut|geçerli) )?(?:temayı|dili|görünümü|ayarları) kontrol edeyim|(?:(?:buradan )?sonrasını |devamını )?(?:kendim )?çözeyim|(?:örneklerden|talimatlardan|açıklamalardan) yararlanayım)$/u.exec(s);
  if(!suffix)return;
  const request=s.slice(0,suffix.index).replace(/ aç(?:abilirsen(?:iz)?|arsan(?:ız)?)$/u,' aç');
  if(!/^(?:(?:tarayıcı(?:nın)?|sapifortis) )?(?:ayarlar|yardım)\p{L}*(?: (?:sayfa|ekran|pencere|panel|bölüm|menü|sekme)\p{L}*)? (?:aç|açalım|göster|getir|geç|götür(?: beni)?)$/u.test(request))return;
  const command=previous(request,'tr');
  if(command?.intent==='settings'||command?.intent==='help')return command;
}

export function parseCommand(text:string,mode:Parameters<typeof previous>[1]='rules'):ReturnType<typeof previous> {
  if(!['tr','proposal','rules'].includes(mode))return previous(text,mode);
  if(veto(text))return;
  return previous(text,mode)??(mode==='rules'?undefined:panelRequest(text));
}

export function localizedWording(text:string,language:'tr'|'sv'){
  const phrase=wording(text,language);
  if(language!=='tr')return phrase;
  // Only R2's alternate masked retry failed translation. Reuse the established
  // group wording, with the same placeholder and the same verified proposal.
  if(phrase==='"Search term" geçen sekmeleri grupla'&&previous(text,'tr')?.intent==='group')
    return '"Search term" içeren tüm sekmeleri grupla';
  if(!previous(text,'tr')){
    const command=panelRequest(text);
    if(command?.intent==='settings')return 'Ayarları aç';
    if(command?.intent==='help')return 'Yardım sayfasını aç';
  }
  return phrase;
}
