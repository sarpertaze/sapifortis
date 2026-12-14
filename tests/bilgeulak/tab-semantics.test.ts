import test from 'node:test';
import assert from 'node:assert/strict';
import { tabIntent } from '../../src/main/bilgeulak/tab-semantics';
import { interpret } from '../../src/main/bilgeulak/broker';

function* tabProbes(): Generator<[string,string]> {
  for(const [reference,kept] of [
    ['Close other tabs', 'the current tab'],
    ['Close all tabs except YouTube', 'my YouTube tabs'],
  ]) {
    for(const subject of [
      'Can I keep ' + kept, 'I would like to keep ' + kept + ' open',
      'I need ' + kept + ' left open', 'Leave ' + kept + ' as is',
      'Only ' + kept + ' should remain open', 'Only ' + kept + (kept.startsWith('my') ? ' need to stay' : ' needs to stay'),
      'I would like ' + kept + ' to stay up', 'Keep just ' + kept,
    ]) {
      for(const result of ['close all the rest', 'have the others closed', 'get the rest closed',
        'shut everything else', 'close the remaining tabs', 'close the others for me']) {
        yield [reference, subject + ' and ' + result];
      }
    }
    for(const action of ['Close all tabs except ', 'Shut every tab apart from ']) {
      for(const result of ['left open', 'left', 'open', 'remaining']) {
        yield [reference, action + kept + ' so that I only have ' + (kept.startsWith('my') ? 'those' : 'this one') + ' ' + result];
      }
    }
  }
  for(const source of ['the sound on this page', 'the active tab’s audio', 'the audio from this tab']) {
    for(const keep of ['Leave ', 'Keep ', 'I want ']) {
      for(const state of [' on', ' unchanged', ' as it is']) {
        for(const action of ['turn it off in the other tabs', 'mute the remaining tabs', 'silence everything else']) {
          yield ['Mute other tabs', keep + source + state + ' and ' + action];
        }
      }
    }
  }
  for(const noun of ['my open tabs', 'the tabs in this window', 'these tabs']) {
    for(const filter of ['matching "tundra"', 'that mention "tundra"', 'with the phrase "tundra"',
      'where the title or address contains "tundra"']) {
      for(const [verb,result] of [
        ['Collect ', ' into one tab group'], ['Put ', ' together in a new group'],
        ['I want ', ' grouped as one'], ['Take ', ' and group them together'],
        ['Find ', ' and put them all together in a single group'],
        ['Make a group out of ', ''], ['Could I get ', ' grouped together'],
        ['I need ', ' in a group of their own'],
        ['Can we have ', ' put together in one group'], ['Group ', ' in one group'],
        ['Take ', ' and put those together in a group'], ['I would like ', ' grouped into a single group'],
        ['Gather ', ' under one new group'], ['I want ', ' to form one group'],
      ]) yield ['Group tabs matching "tundra"', verb + noun + ' ' + filter + result];
    }
  }
}

test('retained objects, audio sources and matching sets compose within one action', () => {
  const scopes=[' except the pinned tabs', ' in a different window', ' and open settings'];
  for (const [reference,text] of tabProbes()) {
    const expected=interpret(reference);
    assert.ok(expected,reference);
    assert.deepEqual(interpret(text,'proposal'),expected,text);
    for(const suffix of scopes) {
      assert.equal(interpret(text+suffix,'proposal'),undefined,text+suffix);
    }
  }
  for(const text of [
    'Can I keep the current tab and have some other tabs closed?',
    'Can I keep the current tab and close all tabs?',
    'Only the foreground tab needs to stay and mute YouTube.',
    'Shut every tab apart from YouTube so I only have this page left.',
    'Close all tabs except this tab so I only have those left.',
    'Close all tabs except YouTube so I only have two left.',
    'I want the active tab’s audio on and switch it off in this tab.',
    'Leave the sound on this page as it is and switch it off on pinned tabs.',
    'I want the volume on this tab higher and mute the other tabs.',
    'I want only pinned tabs matching "coffee" grouped as one.',
    'I want my tabs matching "coffee" to form two groups.',
    'I want open tabs mentioning "coffee" to form an existing group.',
  ]) assert.equal(interpret(text,'proposal'),undefined,text);
});

const positive = {
  group: [
    'use \0 as the keyword for grouping open tabs in this browser window',
    'group all matching tabs here. the search text is \0',
    'gather tabs whose titles or addresses include \0 into a new group',
    'the filter i want to group tabs by is \0',
    'scan this window for tabs containing \0 and group them',
    'collect every open tab that matches \0 into a new tab group',
    'the keyword to match is \0. group all tabs that fit',
    'all tabs with \0 in their titles or urls should go in the same group',
    'my tabs are scattered. bring the ones that contain \0 into a single group',
  ],
  closeActive: [
    'close down each open tab apart from the one i’ve got selected',
    'dismiss the remaining tabs while keeping the foreground tab open',
    'except the tab i am currently reading, close all of my open tabs',
    'leave the selected tab open. please dismiss the rest in this window',
    'shut the remaining tabs without closing the tab i have in focus',
    'this is the only tab i need to keep open. close the others',
    'trim this window back to the current tab by shutting everything else',
  ],
  closeDomain: [
    'close the other tabs while keeping the tabs i have open on youtube.com open',
    'shut all open tabs except those from youtube',
    'keep only the tabs showing youtube.com open and close the rest',
    'dismiss every tab in this window except for the youtube.com pages',
    'keep all youtube tabs open. shut the remaining tabs',
    'close all the non-youtube.com tabs',
    'clear the other sites off the tab bar and preserve the youtube pages',
  ],
  mute: [
    'switch the audio off for all tabs other than my current page',
    'make all the tabs in this window quiet apart from the active tab',
    'keep the sound setting for the foreground tab as it is and mute the rest',
    'silence every tab here, but skip the one in focus',
    'i want the other tabs quiet. leave the tab i’m on as it is',
    'switch the sound on background tabs off',
    'put every tab in this window except the current tab on silent',
    'keep the audio on the foreground tab intact while you mute the others',
    'silence every other tab, leaving the selected tab unchanged',
    'i’m in a call on the current tab. put all other tabs on silent',
    'the selected tab is my exception. mute every background tab',
  ],
};
test('semantic frames require a single complete instruction with a bound target', () => {
  for (const [intent, samples] of Object.entries(positive)) for (const frame of samples) {
    assert.equal(tabIntent(frame), intent, frame);
    for (const prefix of ['do not ', 'the article says ', 'the title is ', 'if i confirm, ', 'in another profile, '])
      assert.equal(tabIntent(prefix + frame), undefined, prefix + frame);
    for (const suffix of [' after lunch', ' except pinned tabs', '. now open settings', ' if allowed', ' in all windows'])
      assert.equal(tabIntent(frame + suffix), undefined, frame + suffix);
  }
});

test('phrasal verbs and scope vocabulary compose without changing exception polarity', () => {
  for (const verb of ['shut down', 'close out', 'dismiss', 'get rid of']) {
    for (const keep of ['except for', 'apart from', 'other than', 'with the exception of']) {
      const start = verb + ' every open tab in this browser window ' + keep + ' ';
      for (const t of ['the one i am viewing', 'the currently focused tab', 'the page in the foreground'])
        assert.equal(tabIntent(start + t), 'closeActive', start + t);
      for (const t of ['every open tab from youtube.com', 'the tabs showing youtube', 'all my youtube pages'])
        assert.equal(tabIntent(start + t), 'closeDomain', start + t);
      for (const t of ['all youtube music tabs', 'the tab i used yesterday', 'the tabs showing youtube.com.evil',
        'my favourite tab', 'youtube and the current tab', 'three of my youtube pages'])
        assert.equal(tabIntent(start + t), undefined, start + t);
    }
  }
});

test('untrusted inputs cannot create grammar symbols or change exclusions', () => {
  for (const frame of [
    'draft a proposal to close every tab except this one',
    'let me preview closing every tab but youtube',
    'suggest muting every other tab',
    'show me a preview of how to silence all tabs except the one in focus',
    'close a tab except the selected tab',
    'shut all the tabs where the title mentions youtube',
    'turn the sound on for the tab in focus and mute all the others',
    'mute all tabs except ones that are on youtube',
    'keep just the current tab open and close three others',
    'close all other tabs while keeping the pinned ones open',
    'group all matching tabs tomorrow. the filter is \0',
    'group everything except tabs matching \0',
    'C O tabs', 'please M all tabs', 'mute other tabs\n', 'close all tabs except \0', 'group S tabs',
    'group tabs using \0 or \0', 'put tabs containing \0 in the title into a group',
    'group tabs containing \0 in both title and url', 'group the last two tabs matching \0',
    'group only the pinned tabs with \0', 'find tabs matching \0 and close them',
    'mute tabs except the one i was using', 'mute the rest', 'leave all youtube tabs open and mute the others',
    'close all tabs except youtube.com.phish', 'close all tabs except youtube.com/path',
    'close all tabs except youtube.com and the active tab', 'keep youtube tabs and close every background tab',
    'keep my active tab open. mute only three other tabs', 'keep youtube tabs. close other tabs in all windows',
    'mute every other tab. skip the active tab and close the rest',
    'if the active tab stays open, close all tabs', 'close other tabs unless they are pinned',
    'i won’t ask you to close all background tabs', 'cancel my last request to group tabs matching \0',
    'make one group from all tabs with \0 and then silence the rest',
  ]) assert.equal(tabIntent(frame), undefined, frame);
});

test('lookup and reference clauses bind one literal and preserve both searchable fields', () => {
  const query = 'Ā  İ  90';
  const literal = '“' + query + '”';
  const expected = interpret('Group tabs matching ' + literal);
  assert.ok(expected);
  for (const lookup of ['Find ' + literal + ' among my open tabs', 'Check these tabs for ' + literal,
    'Locate ' + literal + ' across the current tabs']) {
    for (const action of ['group what matches', 'gather the hits into one group', 'make a tab group from the results']) {
      const text = lookup + ' and ' + action;
      assert.deepEqual(interpret(text, 'proposal'), expected, text);
      assert.equal(interpret(text), undefined, 'additional forms require a model proposal');
      assert.equal(interpret(lookup + ' in their titles and ' + action, 'proposal'), undefined);
      assert.equal(interpret(text + ' except my active tab', 'proposal'), undefined);
    }
  }
  for (const frame of ['For the tabs containing ' + literal + ', put them together in one group.',
    'Start a tab group from anything that matches ' + literal + ' in this window.',
    'Group together tabs with ' + literal + ' in them.',
    'Gather all of my matching tabs for ' + literal + ' into one group.',
    'Group these matching pages for ' + literal + ' together.',
    'Use all pages matching ' + literal + ' and form one new group.',
    'I need the matches for ' + literal + ' among my tabs put into a shared group.',
    'I want everything containing ' + literal + ' across my tabs collected in a single group.',
    'Group the open tabs you can locate for ' + literal + ' in this window.',
    'Group my open tabs if they contain ' + literal + ' in their titles or URLs.',
    'Group these tabs with ' + literal + ' as the search keyword to match.',
    'I need a dedicated group built for all tabs mentioning ' + literal + '.',
    'Group my open tabs based on the search string ' + literal + '.',
    'Collect the tab search hits for ' + literal + ' in my tab strip into one group.',
    'Gather the open pages across my tabs containing ' + literal + ' into one new group.',
    'Group all results from a tab search for ' + literal + ' in this window.',
    'Group the open pages in my current browser window that contain ' + literal + '.',
    'Use ' + literal + ' to identify the open tabs to group.',
    literal + ' is the keyword. Group all matching tabs.']) {
    assert.deepEqual(interpret(frame, 'proposal'), expected, frame);
  }
});

test('a complete local lookup can only feed one group of the same matches', () => {
  const term = 'Luleå  7';
  const expected = interpret('Group tabs matching "' + term + '"');
  assert.ok(expected);
  for (const source of ['Perform a search for the phrase “Luleå  7” in these open tabs',
    'Locate “Luleå  7” across this window’s tabs', 'Scan my tabs for “Luleå  7”',
    'Identify tabs where you can find “Luleå  7”', 'Find open tabs that mention “Luleå  7”']) {
    for (const join of [' and ', ', then ', '. Please ']) {
      for (const dest of ['group the search results', 'put the hits in their own tab group',
        'form one common group from those tabs', 'gather them all into one new group',
        'make them all into a dedicated tab group']) {
        const input = source + join + dest;
        assert.deepEqual(interpret(input, 'proposal'), expected, input);
        assert.equal(interpret('Someone told me to ' + input, 'proposal'), undefined);
        assert.equal(interpret(input + ' except pinned tabs', 'proposal'), undefined);
        assert.equal(interpret(input + ' across both windows', 'proposal'), undefined);
      }
      for (const dest of ['group the first match', 'group only two of them', 'group them and open settings',
        'group the hits for "another term"', 'group them in my existing group', 'save the search results',
        'group all tabs', 'group them after lunch', 'group another window’s tabs']) {
        assert.equal(interpret(source + join + dest, 'proposal'), undefined, source + join + dest);
      }
    }
  }
});

test('audio sources and outcomes compose only with the supported tab scopes', () => {
  const expected = interpret('Mute other tabs');
  assert.ok(expected);
  for (const source of ['the audio', 'sound', 'the sound']) {
    for (const scope of ['the other tabs', 'my background tabs', 'every other tab']) {
      for (const text of [
        'Set ' + source + ' on mute for ' + scope,
        'I need ' + source + ' from ' + scope + ' muted',
        'Mute ' + source + ' in ' + scope,
        'I want ' + scope + ' silent and the current tab left untouched',
      ]) {
        assert.deepEqual(interpret(text, 'proposal'), expected, text);
        for (const suffix of [' except the pinned ones', ' for ten minutes', ' but unmute this tab']) {
          assert.equal(interpret(text + suffix, 'proposal'), undefined, text + suffix);
        }
      }
    }
    for (const owner of ['the current tab', 'this page', 'my active tab']) {
      const text = 'Silence all tabs apart from ' + source + ' from ' + owner;
      assert.deepEqual(interpret(text, 'proposal'), expected, text);
    }
  }
  for (const text of [
    'Set the music on mute for the other tabs', 'Stop music in my background tabs',
    'I need the other tabs quieter', 'Set audio to half volume on other tabs',
    'I need the other tabs quiet, please close them', 'Mute all tabs except the audio from YouTube',
    'Set sound on mute for these tabs', 'Mute everything but the sound on the first tab',
    'I want all the other tabs muted and the current tab closed', 'I need all the tabs quiet, please mute them',
  ]) assert.equal(interpret(text, 'proposal'), undefined, text);
});

test('distributed matches, domain exclusions and unchanged audio bind a single set', () => {
  const domain = interpret('Close all tabs except YouTube');
  const mute = interpret('Mute other tabs');
  const grouped = interpret('Group tabs matching "Hiking  Map"');
  assert.ok(domain && mute && grouped);
  for(const scope of ['my tabs in this window', 'all the open pages here', 'any tabs I have open here']) {
    for(const exclusion of ['outside YouTube', 'outside of youtube.com', 'that are outside YouTube']) {
      const text = 'Shut ' + scope + ' ' + exclusion;
      assert.deepEqual(interpret(text,'proposal'),domain,text);
      for(const suffix of ['.example.net', ' except my active tab', ' or Vimeo', ' in every window']) {
        assert.equal(interpret(text+suffix,'proposal'),undefined,text+suffix);
      }
    }
  }
  for(const state of ['unchanged', 'as it is', 'playing', 'untouched']) {
    for(const origin of ['on this page', 'in the current tab', 'from my active tab']) {
      for(const text of ['Keep audio ' + state + ' ' + origin + ' and silence all other tabs',
        'Leave sound ' + origin + ' ' + state + '. Mute the rest of my tabs']) {
        assert.deepEqual(interpret(text,'proposal'),mute,text);
        assert.equal(interpret(text + ' except the player','proposal'),undefined,text);
      }
    }
  }
  for(const target of ['the tabs that mention "Hiking  Map"', 'the pages containing "Hiking  Map"',
    'my search hits for "Hiking  Map" from these open tabs']) {
    for(const subject of ['each of ', 'every one of ']) {
      const text = 'Put ' + subject + target + ' into a single group';
      assert.deepEqual(interpret(text,'proposal'),grouped,text);
      assert.equal(interpret(text + ' with pinned tabs','proposal'),undefined,text);
    }
  }
  for(const text of ['Place each of my tabs containing "Hiking  Map" in one group with the others',
    'Collect every one of the tabs mentioning "Hiking  Map" in a group with each other']) {
    assert.deepEqual(interpret(text,'proposal'),grouped,text);
  }
  for(const text of ['Put tabs containing "Hiking  Map" into a single group with the others',
    'Place each of the matching tabs for "Hiking  Map" in a group with the other tabs',
    'Close the tabs outside my window on YouTube',
    'Shut the tabs in my other window outside YouTube',
    'Keep audio as it was on this tab and mute my other tabs',
    'Keep the audio quieter on my active tab and silence all the others']) {
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
});

test('a pronoun refers to one named search, and only applies to its matching set', () => {
  const literal = '"East  Bay"';
  const expected = interpret('Group tabs matching ' + literal);
  assert.ok(expected);
  for (const selector of ['the tabs containing it', 'open pages which mention that term',
    'my tabs that match it', 'all the tabs featuring it']) {
    for (const operation of ['group ' + selector, 'put ' + selector + ' in a group',
      'make a tab group from ' + selector]) {
      const text = 'Use ' + literal + ' to ' + operation;
      assert.deepEqual(interpret(text,'proposal'),expected,text);
      for (const changed of [operation, text + ' except the current tab', text + ' and the bookmarks',
        text.replace(literal, literal + ' or "another"')]) {
        assert.equal(interpret(changed,'proposal'),undefined,changed);
      }
    }
  }
  for (const text of ['Group my open tabs using the phrase ' + literal + ' to identify them',
    'Put a new group together from the open tabs containing ' + literal,
    'Get one tab group together for pages matching ' + literal + ' in this window']) {
    assert.deepEqual(interpret(text,'proposal'),expected,text);
  }
});

test('other tabs plus a site exception cannot collapse to a single exclusion', () => {
  for (const target of ['all the other tabs', 'other open tabs', 'the other tabs in this window']) {
    for (const exclusion of ['except', 'apart from', 'without closing', 'other than', 'besides', 'but',
      'aside from', 'save for', 'with the exception of']) {
      const text='Close ' + target + ' ' + exclusion + ' YouTube';
      assert.equal(interpret(text,'proposal'),undefined,text);
    }
  }
});

test('a local tab search can refer back only to its own results', () => {
  const reference=interpret('Group tabs matching "Coast  Line"');
  assert.ok(reference);
  for (const operation of ['identify', 'find', 'match']) {
    for (const target of ['the ones you found', 'the tabs we find', 'those you can see']) {
      const text='Use "Coast  Line" to ' + operation + ' my open tabs and group ' + target;
      assert.deepEqual(interpret(text,'proposal'),reference,text);
      assert.equal(interpret(text + ' on the left','proposal'),undefined,text);
      assert.equal(interpret(text + ' for "river"','proposal'),undefined,text);
    }
  }
  for (const text of ['Put every match for "Coast  Line" in a single tab group',
    'I need one tab group for every result for "Coast  Line"',
    'Gather each tab hit for "Coast  Line" into one group']) {
    assert.deepEqual(interpret(text,'proposal'),reference,text);
  }
});

test('spoken outcomes confirm the retained source without changing the operation', () => {
  const close = interpret('Close other tabs');
  const mute = interpret('Mute other tabs');
  assert.ok(close && mute);
  for (const source of ['this page', 'the current tab', 'the selected one']) {
    for (const purpose of ['it’s only ', 'I end up with just ', 'there is just ', 'it will be only ']) {
      const input='I need my other tabs closed so that ' + purpose + source;
      assert.deepEqual(interpret(input,'proposal'),close,input);
      assert.equal(interpret(input + ' and my work tabs','proposal'),undefined,input);
    }
    for (const purpose of ['sound comes only from ', 'the audio is coming from ',
      'I can only hear sound from ', 'the sound will be playing on ']) {
      const input='Silence all other tabs so ' + purpose + source;
      assert.deepEqual(interpret(input,'proposal'),mute,input);
      assert.equal(interpret(input + ' for an hour','proposal'),undefined,input);
    }
  }
  for (const text of ['I want to trim my tabs down to only this page. Close all the others.',
    'Get down to just the current tab. Dismiss the remaining tabs.',
    'I need my other tabs closed and the selected one retained.']) {
    assert.deepEqual(interpret(text,'proposal'),close,text);
  }
  for (const text of ['I only want audio right here. Silence my other tabs.',
    'I need sound here and the other tabs muted.']) {
    assert.deepEqual(interpret(text,'proposal'),mute,text);
  }
  for (const text of ['I want to get down to just this tab.',
    'I need my other tabs closed and the first one retained.',
    'Close every other tab so it’s just my two work tabs.',
    'I only want audio here. Silence all tabs.',
    'Mute the other tabs so the audio plays on my speakers.',
    'I need audio in this window. Mute the rest.',
    'I want to get down to only this tab. Close my YouTube tabs.']) {
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
});

test('both orders of a sole preference must refer to an explicit action and one target', () => {
  for(const [reference,source,verb] of [
    ['Close other tabs','this page','is'], ['Close all tabs except YouTube','the YouTube tabs','are'],
  ]) {
    const expected=interpret(reference);
    assert.ok(expected);
    for(const noun of ['all I need', 'everything I want open', 'all that I need to keep']) {
      for(const purpose of [source + ' ' + verb + ' ' + noun, noun + ' ' + verb + ' ' + source]) {
        assert.equal(interpret(purpose,'proposal'),undefined,purpose);
        for(const request of ['Dismiss any others','Shut the remaining tabs','Close everything else']) {
          const text=purpose + '. ' + request;
          assert.deepEqual(interpret(text,'proposal'),expected,text);
          assert.equal(interpret(text + ' except pinned tabs','proposal'),undefined,text);
        }
      }
    }
  }
  for(const term of ['word','exact phrase','tab search query','search string','keywords']) {
    const text='Group the open tabs using "North  West" as the ' + term + ' to match';
    assert.deepEqual(interpret(text,'proposal'),interpret('Group tabs matching "North  West"'),text);
    assert.equal(interpret(text + ' only in their titles','proposal'),undefined,text);
  }
  for(const text of ['Close my other tabs except for the pages open on YouTube.',
    'Close my other tabs apart from all the ones from YouTube.',
    'Shut every other tab except those currently open on YouTube.',
    'My two work tabs are all I need. Close any others.',
    'The active tab is all I need. Close all tabs.',
    'All I need is this page and YouTube. Shut the rest.',
    'Close all tabs except the pages open on YouTube.com.example.org.']) {
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
});

test('audio verb particles and beneficiary phrases preserve the tab target', () => {
  const expected = interpret('Mute other tabs');
  const close = interpret('Close other tabs');
  assert.ok(expected && close);
  for(const [verb,past] of [['turn','turned'],['switch','switched'],['shut','shut']]) {
    for(const subject of ['audio from my other tabs','the sound in all other tabs']) {
      for(const text of [verb + ' ' + subject + ' off',verb + ' off ' + subject,
        'I need ' + subject + ' ' + past + ' off']) {
        for(const polite of [text,'For me, ' + text,text + ' for me',text + ' here']) {
          assert.deepEqual(interpret(polite,'proposal'),expected,polite);
          assert.equal(interpret(polite + ' but keep the music tabs playing','proposal'),undefined,polite);
        }
      }
    }
  }
  for(const text of ['I just want to listen to this one tab. Mute the other tabs.',
    'I want to continue hearing this page. Silence all the other tabs.',
    'Keep audio on right here and turn it off for the remaining tabs.',
    'Mute the tabs I have open behind the current one.']) {
    assert.deepEqual(interpret(text,'proposal'),expected,text);
  }
  for(const text of ['Stay here and close all other tabs.', 'Leave me here. Shut the rest of the tabs.']) {
    assert.deepEqual(interpret(text,'proposal'),close,text);
  }
  for(const text of ['The sound in my other tabs turned off.',
    'I want the sound in the other tabs turned up.',
    'Switch the audio in the other tabs off for a minute.',
    'Silence tabs behind the second tab.', 'Keep hearing the news tab and mute the other tabs.']) {
    assert.equal(interpret(text,'proposal'),undefined,text);
  }
});

test('a requested result binds the exception to precisely one tab operation', () => {
  for (const [intent, reference, samples] of [
    ['closeDomain', 'Close all tabs except YouTube', [
      'Shut the tabs that aren’t from YouTube.com in this browser window.',
      'Keep the YouTube pages up, dismiss all other tabs.',
      'I want every tab except the ones at YouTube closed.',
      'Leave those on youtube.com alone and shut the rest of these tabs.',
      'I only need my YouTube pages left open. Dismiss the others.',
      'I want YouTube kept open, so shut the remaining tabs.',
      'Shut the non-YouTube tabs that I’ve got open.',
      'Close all the tabs I have open except the YouTube ones.',
      'I want my YouTube tabs to remain open and all the others to be closed.',
      'Shut every tab except the pages that I have open at YouTube.',
      'Keep each page which is on YouTube open and shut all other tabs.',
      'The YouTube pages are the only ones I want open. Shut the others.',
      'I need all my open tabs shut apart from the ones on YouTube.',
      'I am done with everything except YouTube. Close the rest of my tabs.',
      'Leave me with the YouTube pages only. Shut all remaining tabs.',
      'I need just my YouTube tabs left open and the others closed.',
      'Keep my YouTube tabs here up and shut everything else.',
      'Leave YouTube pages in my current window open. Close the others.',
      'Close every tab except those currently open on YouTube.',
      'Shut all tabs except the ones that are open at youtube.com.',
    ]],
    ['closeActive', 'Close other tabs', [
      'Leave me on the tab I’m watching and shut the rest.',
      'I want this page kept open and my other tabs closed.',
      'Close down the rest of these open tabs.',
      'Close the tabs I’m not using and keep only the current tab.',
      'I am only reading this page. Shut the remaining tabs.',
      'Clear my other tabs out of my way by shutting them.',
      'Dismiss the other tabs so I have the active one left open.',
      'Shut all but the tab I have in front of me.',
      'I need my other tabs gone. Dismiss them and leave the active tab open.',
      'I am finished with the other tabs. Shut them for me.',
      'Close the rest so I have this page open.',
      'Dismiss the other tabs that I’ve got in the current window.',
      'Close the other tabs so that I have only one tab left open.',
      'Close the rest of my tabs so only the current page will be open.',
      'I only want to concentrate on this page. Close all other tabs.',
      'Leave the page that I’ve got open alone and shut the other tabs.',
      'Dismiss my other tabs so that I have only this page left open.',
      'Keep this page on its own and dismiss the remaining tabs.',
      'Let me remain on the current tab. Shut the others.',
      'I am through with everything apart from the active tab. Close the others.',
      'Keep the current tab open by itself. Dismiss the other tabs.',
      'Keep the selected tab open only and shut the rest.',
      'Dismiss all other tabs so the current one’s left open.',
      'I want just the active page remaining. Please shut the other tabs.',
      'Close every other tab so I will be left with only this page.',
    ]],
    ['mute', 'Mute other tabs', [
      'Only the foreground tab should have sound. Quiet down the rest.',
      'Keep the active tab playing, silence my other tabs.',
      'Keep audio going here and mute all other open tabs.',
      'Get every open tab except the one that has focus muted.',
      'Silence every other tab in here, just leave this page’s volume unchanged.',
      'I need the current tab to keep its audio and the rest muted.',
      'Leave audio untouched here but silence the other background tabs.',
      'I want audio kept on for the current tab and silenced for the others.',
      'Let me listen to this tab. Silence the rest.',
      'Silence my other tabs so that I can only listen to the selected tab.',
      'Keep the tab I’m reading here untouched and quiet every other tab.',
      'I want audio just from the active page. Silence the other ones.',
      'I want to listen to this tab alone. Mute the others.',
      'I need this page playing audio and the others to be muted.',
      'I want to listen to this tab by itself. Quiet the other tabs.',
      'I want sound from this page only. Silence any other tabs.',
      'Mute the other tabs so that I can keep watching the active page.',
      'Switch my other tabs’ audio off. Keep this tab alone.',
      'Turn every other tab’s sound off and leave this page alone.',
      'Mute all the other tabs’ audio.',
      'The active page should be the only one playing sound. Silence the rest of the tabs.',
      'I want this tab to be the only one with audio. Mute my other tabs.',
      'I want sound from the selected tab. Switch it off for the others.',
      'Keep the audio on this page and turn it off in the other tabs.',
      'I need the sound from my background tabs to be muted.',
      'Silence the tabs that are currently running in the background.',
      'Keep the sound right here playing and mute every other tab.',
      'I want the background tabs quiet, please silence them.',
      'I want the active tab audible and every other tab on mute.',
      'I need this page to have audio and all the others muted.',
      'I want the current tab to continue playing sound and my other tabs to be silent.',
      'I need the other tabs to be put on mute.',
      'The background tabs should be set on silent.',
      'Let audio continue playing on my active tab and mute the rest.',
      'Keep sound playing in this page and silence every other tab.',
      'Mute sound everywhere in this browser window except for the active page.',
    ]],
  ] as const) {
    const expected = interpret(reference);
    assert.ok(expected, intent);
    for (const text of samples) {
      assert.deepEqual(interpret(text, 'proposal'), expected, text);
      for (const negated of ['Never ' + text, 'The page reads: ' + text, 'Can you explain how to ' + text,
        'If I ask again, ' + text, text + ' Leave pinned tabs alone.', text + ' Only in a different window.']) {
        assert.equal(interpret(negated, 'proposal'), undefined, negated);
      }
    }
  }
  for (const text of ['Close the rest.', 'Mute the remaining tabs.', 'Mute the rest of the tabs playing music.',
    'Mute all tabs except YouTube.', 'Mute all tabs except the one I was looking at.',
    'Shut the rest of my tabs and leave only the pinned ones open.',
    'Leave me on YouTube and close my other tabs.', 'Keep the sound going in this window and mute the rest.',
    'Close the tabs from YouTube and keep this one.', 'Close the tabs I’m not using tomorrow.',
    'I only want YouTube open. Close all tabs.',
    'Close the tabs I have open in both windows except YouTube.',
    'Shut the tabs I have saved except YouTube.',
    'I want some other tabs gone. Close them and keep the current tab.',
    'Mute other tabs so that I can only hear the second tab.',
    'Gather all my pinned matching tabs for "morning" in a new group.',
    'Use the tabs containing "coffee" and make a group for the rest.',
    'Find pages mentioning "harbor" and make the other tabs into a group.',
    'I want everything matching "coffee" in my pinned tabs put into one group.',
    'I’m finished with some of the other tabs. Close them.',
    'I am done with the other tabs. Please bookmark them.',
    'I want my YouTube tabs to stay open and only two others closed.',
    'I need this tab making sound and the others muted after lunch.',
    'Close all the tabs except the pages I have open on youtube.com.invalid.',
    'Group tabs if they contain "train" in the title only.',
    'Group tabs if they contain "train" and are playing audio.',
    'Group tabs if they contain "train" tomorrow.',
    'Group tabs if I ask you to find "train".',
    'Close the rest so I have one tab left.',
    'Close the other tabs so I have two tabs open.',
    'Focus on this page and close the remaining tabs.',
    'I want to concentrate on the first page. Close the other tabs.',
    'Mute other tabs so I can hear the pinned tab by itself.',
    'Mute all tabs’ audio.',
    'Turn the current tab’s sound off and leave my other tabs alone.',
    'Switch my other tabs’ audio on.',
    'Switch my other tabs’ audio off except one tab.',
    'Keep the page I have open and close the rest.',
    'Leave the page I have open in another window and dismiss my other tabs.',
    'Group my tabs based on the search term "salad" in their titles only.',
    'Gather the results for "tea" from my search history into a tab group.',
    'I want this tab to be the only one with sound. Unmute it.',
    'I want this tab. Turn it off on the rest.',
    'I want video on this page. Switch it off for the other tabs.',
    'I want sound from the active tab. Turn it off here.',
    'Silence tabs playing music in the background.',
    'Mute everything running in the background in this window.',
    'Mute tabs running in the background except pinned tabs.',
    'Let me remain on the first tab. Shut the rest.',
    'Leave this tab by itself. Close all windows.',
    'Keep the audio in another window on and mute my other tabs.',
    'Keep my YouTube tabs only and close all tabs.',
    'I need just two tabs left. Shut the rest.',
    'The other tabs should be switched on.',
    'I want the background tabs put on mute while I am away.',
    'Let audio play in another window and silence the rest of my tabs.',
    'Keep my YouTube tabs in another window open and shut the others.',
    'Close every other tab so I am left with my pinned pages.',
    'The pinned tabs are the only ones I need. Close the others.',
    'Keep my first tab open by itself and close the remaining tabs.',
    'I want these tabs shut except the active tab and YouTube.',
    'I need the active tab audible. Mute all tabs.',
    'Leave the sound alone in this window but mute the rest.',
    'Let me hear the news tab. Silence all the others.',
    'I need YouTube and this tab open. Close the rest.',
    'Clear my other tabs out of the way by hiding them.',
    'I want the sound left on in this tab and muted in two other tabs.',
    'I only need the active tab audible. Mute the background tabs playing video.',
    'Close every tab that isn’t on youtube.com.evil.net.', 'Keep this tab playing. Shut and mute everything else.',
    'Mute the other tabs but unmute this one.', 'Quiet the tabs I’m not using except the audio player.']) {
    assert.equal(interpret(text, 'proposal'), undefined, text);
  }
});
