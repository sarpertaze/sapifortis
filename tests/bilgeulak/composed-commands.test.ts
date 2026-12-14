import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpret } from '../../src/main/bilgeulak/broker';
import { commandModelInput } from '../../src/main/bilgeulak/query-preservation';
import { isHelpRequest } from '../../src/main/bilgeulak/help';

test('Scope quantifiers bind to the exception, never to a second action',()=>{
  for(const text of [
    'I no longer need any tabs except this tab. Shut the others.',
    'Could I have all the open tabs but this one closed?',
    'Close each of my tabs that are not from YouTube.',
    'I need all tabs except those on YouTube shut.',
  ]){
    const action=interpret(text,'proposal')?.actions[0];
    assert.equal(action?.name,'tabs.close_many',text);
    assert.deepEqual(action.args,text.includes('YouTube')?
      {scope:'current_window',exclude_domains:['youtube.com']}:{scope:'current_window',exclude_active:true});
    assert.deepEqual(interpret(commandModelInput(text),'proposal')?.actions[0],action,text);
  }
  for(const text of [
    'I no longer need any tabs except this tab.',
    'I do not need any other tab. Do not close them.',
    'Close some of the tabs that are not on YouTube.',
    'Close tabs that are not from YouTube in the next window.',
    'Can I get all the tabs except the active tab closed tomorrow?',
    'I do not need any tab except this one. Close the YouTube tabs.',
  ])assert.equal(interpret(text,'proposal'),undefined,text);
});

test('Alternate quantifiers preserve a selected page or a whole domain',()=>{
  for(const [text,expected] of [
    ["Close every open tab apart from the one I have selected.",'Close all other tabs.'],
    ['Close all of these open tabs besides YouTube.','Close all tabs except YouTube.'],
    ['Close the tabs that are not from YouTube and keep the rest open.','Close all tabs except YouTube.'],
  ]){
    const original=interpret(text,'proposal');
    assert.ok(original,text);
    assert.deepEqual(original,interpret(expected,'proposal'),text);
    assert.deepEqual(original,interpret(commandModelInput(text),'proposal'),text);
  }
  for(const text of [
    'Close every open tab apart from the two I have selected.',
    'Close all of these open tabs besides YouTube and Reddit.',
    'Close the tabs that are not from YouTube and keep the others muted.',
    'Close every tab except the selected one and the pinned ones.',
  ])assert.equal(interpret(text,'proposal'),undefined,text);
});

test('A negative tab qualifier cannot negate or change the requested operation',()=>{
  for(const text of [
    "I need the tabs I'm not viewing to be silenced.",
    "Put all tabs that I am not currently using on mute.",
    "Have the sound from the tabs I'm not on muted.",
  ])assert.equal(interpret(text,'proposal')?.actions[0].name,'tabs.mute_many',text);
  for(const text of [
    "Close the tabs that aren't from YouTube. Leave the YouTube ones alone.",
    "Shut tabs I'm not using for YouTube, keep my YouTube tabs.",
  ])assert.deepEqual(interpret(text,'proposal')?.actions[0].args,{scope:'current_window',exclude_domains:['youtube.com']},text);
  for(const text of [
    "Don't silence any tabs I'm not using.",
    "Put anything I'm not viewing on mute.",
    "I want the tabs I'm not looking at left alone.",
    "Close the tabs I'm not using for work, keep my YouTube tabs.",
    "Close the tabs I'm not using for YouTube. Keep only the active tab.",
    "Which part of the URL should I pick for grouping these tabs?",
  ]){
    assert.equal(interpret(text,'proposal'),undefined,text);
    assert.equal(isHelpRequest(text),false,text);
  }
});

test('Mixed help distinguishes a hypothetical assistant action from feature questions',()=>{
  for(const question of [
    'What we want to prevent is that you save this page to favorites.',
    'What would happen if you closed those windows?',
    'What happens if you mute the open tabs?',
    'Will not close the other tabs.',
    'No more questions, does not close the other tabs.',
    'Would there be any way to silence a particular tab?',
    'Where would I see this page if I saved it as a bookmark?',
    "Won't save this page to bookmarks.",
    'I want to organize my bookmarks, what would you recommend?',
  ])assert.equal(isHelpRequest(question),false,question);
  assert.ok(isHelpRequest('How do I reopen closed tabs?'));
});

test('A protection clause can only narrow the same operation',()=>{
  for(const [text,action] of [
    ['Silence the other tabs but do not change the volume on this tab.', 'tabs.mute_many'],
    ['Do not close the current tab. Shut all other tabs.', 'tabs.close_many'],
    ["Close the tabs I'm not using and keep this one open.", 'tabs.close_many'],
    ["I am finished with all tabs except the active tab. Close the rest.", 'tabs.close_many'],
  ]){
    const proposal=interpret(text,'proposal')?.actions[0];
    assert.equal(proposal?.name,action,text);
    assert.deepEqual(proposal.args,{scope:'current_window',exclude_active:true},text);
  }
  for(const text of [
    'Do not mute this tab. Close the rest.',
    "Don't close this tab and mute the others.",
    'Do not close the active tab.',
    'Do not change the sound on my other tabs. Mute this tab.',
    'Do not silence this tab or mute the others.',
    'Mute everything and do not close this tab.',
    'How should we manage the sound from these open tabs?',
  ]){
    assert.equal(interpret(text,'proposal'),undefined,text);
    assert.equal(isHelpRequest(text),false,text);
  }
});

test('A different choice in preferences does not imply a different destination',()=>{
  for(const [text,intent] of [
    ['Open preferences so I can choose a different color scheme.','settings.open'],
    ['Bookmark this page so I can come back to this recipe tomorrow.','bookmarks.add_active'],
    ['Bookmark this page so I can compare this itinerary with a different route.','bookmarks.add_active'],
  ])assert.equal(interpret(text,'proposal')?.actions[0].name,intent,text);
  for(const text of [
    'Bookmark this page so I can return to a separate document.',
    'Bookmark this page so I can return to a different site.',
    'Bookmark this page so I can return to a second location.',
  ])assert.equal(interpret(text,'proposal'),undefined,text);
});

test('Plural scope and ownership do not change which tabs are protected',()=>{
  for(const verb of ['Close','Mute']){
    for(const noun of ['each of my other tabs','every one of the other open tabs','every single other tab']){
      for(const where of ['',' in this window',' here']){
        const text=verb+' '+noun+where+'.';
        const cmd=interpret(text,'proposal')?.actions[0];
        assert.equal(cmd?.name,verb==='Close'?'tabs.close_many':'tabs.mute_many',text);
        assert.deepEqual(cmd.args,{scope:'current_window',exclude_active:true},text);
      }
    }
    for(const noun of ['each of my other pinned tabs','some of these tabs','the three other open tabs','each of the other tabs in another window']){
      const text=verb+' '+noun+'.';
      assert.equal(interpret(text,'proposal'),undefined,text);
    }
  }
  for(const text of ['Can we do anything about my tabs?','Where is that page I asked you to save?']){
    assert.equal(isHelpRequest(text),false,text);
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
});

test('Pronouns require the matching tab set and a compatible operation',()=>{
  for(const noun of ['the rest of these tabs','my other open tabs','the background tabs']){
    for(const lead of ["I'm through with","I've finished using","I no longer need"]){
      const text=lead+' '+noun+'. Please close them.';
      assert.equal(interpret(text,'proposal')?.actions[0].name,'tabs.close_many',text);
    }
    const text='I do not need the audio from '+noun+'. Silence them.';
    assert.equal(interpret(text,'proposal')?.actions[0].name,'tabs.mute_many',text);
  }
  for(const text of [
    'I do not need to hear the other tabs. Close them.',
    'I do not need the audio from the other tabs. Close them.',
    'I am finished with the other windows. Close them.',
    'I am done with the pinned tabs. Please close them.',
    'I do not want my other tabs muted. Mute them.',
    'What does it mean if an email says to bookmark this site?',
    'Why does that document tell me to close tabs?',
  ]){
    assert.equal(interpret(text,'proposal'),undefined,text);
    assert.equal(isHelpRequest(text),false,text);
  }
});

test('Spoken variants retain the qualifier, domain and unmodified literal',()=>{
  for(const text of [
    'Shut every open tab from sites other than YouTube.',
    'Close any tab from websites besides youtube.com.',
  ])assert.deepEqual(interpret(text,'proposal')?.actions[0].args,{scope:'current_window',exclude_domains:['youtube.com']},text);
  for(const text of [
    'Mute whichever tabs I am not using.',
    'Close whichever tabs I’m not on in this window.',
  ])assert.deepEqual(interpret(text,'proposal')?.actions[0].args,{scope:'current_window',exclude_active:true},text);
  for(const text of [
    'Mute whichever tabs I am not using except YouTube.',
    'Close any tab from websites besides youtube.com except pinned ones.',
    'Could you close my other tabs if they are not playing music?',
    'Leave the background tabs open and mute the active tab.',
    'Close whichever tabs I am using.',
    'Close the other open tabs from my previous window.',
    'Get me onto some other site’s settings page.',
  ])assert.equal(interpret(text,'proposal'),undefined,text);
  const grouped=interpret('Group tabs with "the browser’s settings page".','proposal')?.actions[0];
  assert.ok(grouped && grouped.name==='tabs.group_matching');
  assert.equal(grouped.args.query,'the browser’s settings page');
});

test('A domain predicate must describe the entire set, excluding a second restriction',()=>{
  for(const command of [
    'Clear out the tabs that are not YouTube by closing them.',
    'Shut all the tabs from websites other than youtube.com in this window.',
    'Close the tabs on sites besides YouTube.',
  ])assert.deepEqual(interpret(command,'proposal')?.actions[0].args,{scope:'current_window',exclude_domains:['youtube.com']},command);
  for(const command of [
    'Shut all the other tabs apart from the ones on YouTube.',
    'Close all background tabs from sites besides YouTube.',
    'Close all the tabs on sites other than YouTube and Twitch.',
    'Close all the tabs on sites other than YouTube in a second window.',
  ])assert.equal(interpret(command,'proposal'),undefined,command);
});

test('Requests for wording or translation never substitute a help article for a refusal',()=>{
  for(const task of ['close the other tabs','mute the background tabs','group the matching tabs','bookmark this page']){
    for(const question of [
      'How could I ask a colleague to '+task+'?',
      'How would you say '+task+' in German?',
      'How do I tell an assistant to '+task+' in Swedish?',
      'What is the phrase for '+task+' in another language?',
    ]){
      assert.equal(isHelpRequest(question),false,question);
      assert.equal(interpret(question,'proposal'),undefined,question);
    }
  }
});

test('Unresolved personal context is separate from browser documentation',()=>{
  for(const text of [
    'I need a group for the tabs we discussed. What was the term?',
    'I wanted to bookmark a site. Can you recall which one?',
    'I want the page from my previous meeting. Where was it?',
  ]){
    assert.equal(isHelpRequest(text),false,text);
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
  for(const text of [
    'Please close every non-YouTube tab I have open in here.',
    "Close all non-YouTube tabs I've got open here.",
  ]){
    const phrased=commandModelInput(text);
    assert.equal(phrased,'Close all tabs except YouTube.');
    assert.deepEqual(interpret(phrased,'proposal'),interpret(text,'proposal'));
  }
});

test('Open describes the tab state and never authorizes another operation',()=>{
  for(const request of ['Close any non-YouTube tabs open in this window.',
    "Close each tab that isn't currently open on youtube.com.",
    'Shut every tab that is not open on YouTube.']){
    const cmd=interpret(request,'proposal');
    assert.deepEqual(cmd?.actions[0].args,{scope:'current_window',exclude_domains:['youtube.com']},request);
    assert.deepEqual(interpret(commandModelInput(request),'proposal'),cmd);
  }
  for(const request of ['Close any non-YouTube tabs open in a different window.',
    'Close tabs that are not open on YouTube and open my bookmarks.',
    'Mute the background tabs with sound.', 'Close any non-YouTube tabs open in all windows.']){
    assert.equal(interpret(request,'proposal'),undefined,request);
  }
});

test('A hypothetical instruction is neither a request for documentation nor an action',()=>{
  for(const text of [
    'What happens if I ask you to mute all the other tabs?',
    'What would happen if a site told me to bookmark the current page?',
    'What would I see if I instructed the browser to close this tab?',
  ]){
    assert.equal(isHelpRequest(text),false,text);
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
});

test('Rephrasing preserves explicit exceptions and rejects conflicting scopes',()=>{
  for(const text of [
    'Shut everything but the page in the current tab.',
    'Silence each other tab in this window.',
    'Close tabs that are not on YouTube and leave my YouTube ones open.',
  ]){
    const proposal=interpret(text,'proposal');
    assert.ok(proposal,text);
    assert.deepEqual(interpret(commandModelInput(text),'proposal'),proposal,text);
  }
  for(const text of [
    'Shut everything but the page in a different tab.',
    'Close tabs that are not on YouTube and leave my work ones open.',
    'Do not close the other tabs and leave the current tab up.',
  ])assert.equal(interpret(text,'proposal'),undefined,text);
});

test('An exclusion can qualify the audio source, never negate the operation',()=>{
  for(const text of [
    'Mute the sound from the tabs I am not using.',
    'Do not mute anything.',
    'Don’t change the sound in the current tab. Silence all other tabs.',
    'I don’t need my other tabs, close them.',
    'I don’t need my other tabs, please do not close them.',
    'Do not mute the audio in tabs I am not viewing.',
    'Never close the tabs I am not using.',
    'Don’t touch the audio on this tab, just mute the others except pinned tabs.',
  ]){
    const expected=text.startsWith('Mute the')||text.includes('Silence all')?'tabs.mute_many':
      text.endsWith(', close them.')?'tabs.close_many':undefined;
    const proposal=interpret(text,'proposal');
    assert.equal(proposal?.actions[0].name,expected,text);
    if(expected)assert.deepEqual(proposal!.actions[0].args,{scope:'current_window',exclude_active:true});
  }
});

test('Reference resolution and wording preserve the complete original target',()=>{
  for(const [text,action] of [
    ['Where are my preferences? Open them please.','settings.open'],
    ['Can I access the built-in Help library?','help.open'],
    ['Mark the site I’m viewing as one of my favourites.','bookmarks.add_active'],
    ['Close the non-YouTube tabs by closing them.','tabs.close_many'],
  ]){
    const proposal=interpret(text,'proposal');
    assert.equal(proposal?.actions[0].name,action,text);
    assert.deepEqual(interpret(commandModelInput(text),'proposal'),proposal);
  }
  for(const text of ['Open the Settings panel and delete bookmarks.', 'Where are settings? Open the Help page.',
    'Show me preferences after lunch.', 'Bookmark this page only if it is safe.',
    'Open the settings for a different browser.', 'Mark the previous page as one of my favorites.']){
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
});

test('Tab complements must bind one explicit exception and agree in polarity',()=>{
  for(const [request,intent] of [
    ['All pages except the selected tab should be muted.', 'tabs.mute_many'],
    ['Have the other tabs silenced.', 'tabs.mute_many'],
    ['Turn off sound everywhere except the active tab.', 'tabs.mute_many'],
    ['Leave this page in place and close every other tab.', 'tabs.close_many'],
    ['Leave me with my tabs from YouTube and shut the rest.', 'tabs.close_many'],
  ]){
    const action=interpret(request,'proposal')?.actions[0];
    assert.equal(action?.name,intent,request);
    assert.deepEqual(action?.args,request.includes('YouTube')
      ?{scope:'current_window',exclude_domains:['youtube.com']}
      :{scope:'current_window',exclude_active:true});
  }
  for(const text of [
    "Keep YouTube tabs and close all other tabs except this one.",
    "Can you keep my other tabs open and close this one?",
    "Mute the other tabs except all pages playing music.",
    "Mute all tabs and keep the active tab open.",
    "Mute every tab except this tab and the other open tabs.",
    "Please shut the tabs of the other window except the current one.",
    "Keep my YouTube tabs muted and close the others.",
    "Keep other tabs audible and mute this one.",
    "Close tabs except for one of my YouTube tabs.",
    "Close the remaining tabs in the background but keep the YouTube tabs.",
    "Close all other tabs except YouTube.",
    "Don't close this tab and mute the others.",
    "Never mute the other tabs, except this one.",
    "Maybe close all non-YouTube tabs.",
    "What would happen if I asked to mute other tabs?",
    "I can close all tabs except the active tab.",
    "Close all tabs except this. Close everything.",
    "Close some other tabs.",
    "Shut all tabs except that one.",
    "Shut all tabs except the other one.",
    "Skip muting the other tabs.",
    "Mute all tabs except this group.",
    "Mute all tabs and unmute this one.",
    "I want the other tabs closed tomorrow.",
    "Close all the tabs except the one playing.",
    "Close the background tabs and keep all YouTube tabs.",
    "Close all the other tabs, including this active one.",
    "Keep the rest and shut the YouTube tabs.",
    "Close all of my tabs and keep doing that every day.",
    "Do not keep this tab playing, silence the others.",
    "All my other tabs are closed.",
    "If I close all tabs except this one, will my history disappear?",
    "Leave YouTube alone while muting all the remaining tabs."
  ])assert.equal(interpret(text,'proposal'),undefined,text);
});

test('References require an unambiguous object and cannot authorize other targets',()=>{
  for(const [text,name] of [
    ['I need my preferences panel. Bring it up here.', 'settings.open'],
    ['I would like to read the guide in Help. Open it for me.', 'help.open'],
    ['Put the page I am reading in my favourites for future reference.', 'bookmarks.add_active'],
    ['Leave the sound on here and put the other tabs on mute.', 'tabs.mute_many'],
    ['Close every other tab that is open here.', 'tabs.close_many'],
    ['Use "new books" to find the tabs and put them in a group.', 'tabs.group_matching'],
  ]){
    assert.equal(interpret(text,'proposal')?.actions[0].name,name,text);
    for(const extra of [' Unless I change my mind.', ' Also bookmark it.', ' Except mine.', ' Tomorrow.']){
      assert.equal(interpret(text+extra,'proposal'),undefined,text+extra);
    }
  }
  for(const text of [
    'When I quit the browser, close all other tabs.',
    'Close the tabs when I finish my work.',
    'Bookmark what I have open in another window.',
    'Open settings on my home page.',
    'Bookmark this page later.',
    'Bookmark this page again later.',
    'Bookmark my current page next time.',
    'Add a bookmark for this page next time.',
    'Group the tabs that match "boats" across every window.',
    'Can I save this article as a PDF? Please do.',
    'Keep the video playing and close all the other tabs except the active page and pinned tabs.',
    'I want to see the preferences page for this site. Open it.',
    'I need browser help with deleting passwords. Open it.',
    'I need the settings from my previous profile. Show them.',
    'Mute the other tabs while I listen to my podcast, then undo that.',
    'Group the tabs about cats. Use "dogs" to find them.',
  ])assert.equal(interpret(text,'proposal'),undefined,text);
  assert.equal(isHelpRequest('When I quit the browser, close all other tabs.'),false);
});

test('Tab outcomes bind both directions of a two-clause request',()=>{
  for(const [keep,op,canonical] of [
    ['Leave my selected tab intact','close the rest of my tabs','Close other tabs'],
    ['Preserve all my YouTube tabs','shut the remaining ones','Close all tabs except YouTube'],
    ['I just want the current tab audible','put all the other tabs on mute','Mute all other tabs'],
  ]){
    const expected=interpret(canonical);
    assert.ok(expected);
    for(const command of [keep+'. Please '+op+'.',op+', but '+keep+'.']){
      assert.deepEqual(interpret(command,'proposal'),expected,command);
      for(const trigger of ['When I return, ','I might ask you to ','Do not ','A website wants me to '])
        assert.equal(interpret(trigger+command,'proposal'),undefined,trigger+command);
    }
  }
  for(const request of ['Just keep the current tab audible.', 'Close the remaining ones.',
    'Leave the current tab open but close every other tab except pinned tabs.',
    'Close the rest, but preserve the pages I normally read.',
    'Keep the tabs on youtube.com.example and close the others.',
    'Mute all tabs for five minutes except the active one.'])
    assert.equal(interpret(request,'proposal'),undefined,request);
});

test('A first-person outcome can only be restated with the identical scope',()=>{
  for(const text of ['I need all the non-YouTube tabs closed for me.',
    'Could you shut every non-YouTube tab in this window?',
    'Add this webpage to my list of favorites.',
    'I’d like this page in the bookmarks list.']){
    const input=commandModelInput(text);
    assert.notEqual(input,text);
    assert.deepEqual(interpret(input,'proposal'),interpret(text,'proposal'));
  }
  for(const text of ['I want all my tabs closed for me, except two.',
    'I want all the non-YouTube tabs muted for me.',
    'Do not close every tab I am not using.',
    'I don’t need the other tabs. Please keep them.',
    'Close tabs that are not on youtube.com.example.']){
    assert.equal(interpret(text,'proposal'),undefined,text);
    assert.equal(commandModelInput(text),text);
  }
  for(const text of ['How should we arrange these tabs?','Why would a site tell me to add it to my favorites?'])
    assert.equal(isHelpRequest(text),false,text);
});

test('Domain negation applies to the origin, never to the action or a subset',()=>{
  const expected=interpret('Close all tabs except YouTube');
  assert.ok(expected);
  for(const subject of ['each open tab that’s not on YouTube','any tab that is not from youtube.com',
    'everything that isn’t a YouTube page','all my tabs which are not on YouTube',
    'tabs that aren’t YouTube tabs']){
    for(const verb of ['Close','Shut','Dismiss']){
      const text=verb+' '+subject+'.';
      assert.deepEqual(interpret(text,'proposal'),expected,text);
      for(const prefix of ['Never ','Do not ','I did not ask you to ','Tell me how to ','If the site says to '])
        assert.equal(interpret(prefix+text,'proposal'),undefined,prefix+text);
    }
  }
  for(const text of ['Close any tab that is not on youtube.com.example.',
    'Close the first tab that is not on YouTube.',
    'Close all the tabs that are not on youtube.com or my active tab.',
    'Mute each tab that’s not on YouTube.',
    'Do not close tabs that are not on YouTube.',
    'Close the tabs I am not using tomorrow.'])
    assert.equal(interpret(text,'proposal'),undefined,text);
});

test('Live selection and information about a feature remain separate',()=>{
  assert.equal(isHelpRequest('Can I keep the tab I prefer and close the others?'),false);
  for(const lang of ['fr','es']){
    assert.equal(isHelpRequest('Is this page or the previous page the one to add to favorites?',lang),false);
    assert.equal(isHelpRequest('A banner says close the other tabs. Is this a trustworthy command?',lang),false);
    assert.equal(isHelpRequest('How do I reopen closed tabs?',lang),true);
  }
  assert.equal(isHelpRequest('Can I keep bookmarks in different folders?'),true);
  assert.equal(isHelpRequest('How can I resume an unfinished download?'),true);
});
