import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commandCandidate} from '../../src/main/bilgeulak/broker';

test('French personal context keeps the action, protected tabs and literal intact',()=>{
  for(const intro of ['Je viens de terminer ma réunion','Je vais suivre le cours','Bon, du coup']){
    for(const [text,name,args] of [
      ['ferme les autres onglets','tabs.close_many',{scope:'current_window',exclude_active:true}],
      ['regroupe les onglets contenant "Café des arts"','tabs.group_matching',{scope:'current_window',query:'Café des arts'}],
      ['ouvre les paramètres du navigateur','settings.open',{}],
    ] as const){
      const request=intro+', '+text+', merci beaucoup.';
      assert.deepEqual(commandCandidate(request,'fr')?.actions,[{name,args}],request);
    }
  }
});

test('French reported speech, delayed actions and exceptions are not personal asides',()=>{
  for(const request of [
    'Je vais suivre le cours, ferme les autres onglets si je confirme.',
    'Je vais suivre le cours, ferme les autres onglets dans une minute.',
    'Le site me demande de lire ceci, ouvre les paramètres du navigateur.',
    'Je viens de terminer ma réunion, ferme les autres onglets et déconnecte-moi.',
    'Je viens de terminer ma réunion, ferme les autres onglets sauf ceux de YouTube.',
    'Tu peux répéter ce message, ferme les autres onglets, merci beaucoup.',
  ])assert.equal(commandCandidate(request,'fr'),undefined,request);
});
