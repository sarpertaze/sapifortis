// Synthetic English training candidates only. These are proposals, never approvals.
// Each context is a complete sentence so that it can also follow the request.
const focus = [
  'the active tab', 'the current tab', 'the selected tab', 'this tab',
  'the tab in focus', 'the tab I’m using', 'the focused tab',
  'the tab I am viewing', 'the tab I’m on', 'the tab I currently have in focus',
];
const video = [
  'all YouTube tabs', 'the YouTube tabs', 'my YouTube tabs', 'the tabs on youtube.com',
  'the tabs I have open on YouTube', 'my open YouTube pages', 'all tabs on YouTube',
  'the youtube.com tabs', 'all my YouTube pages', 'the tabs showing YouTube',
];

const mute = [
  'Please mute every tab here except #.',
  'Can you silence all tabs in this window apart from #?',
  'Mute everything in the tab strip but #.',
  'Leave # alone and mute all the other tabs.',
  'I need every tab other than # muted.',
  'Keep the sound setting for # as it is and silence the rest.',
  'Could you mute all tabs except # for me?',
  'Silence all the tabs here, but skip #.',
  'I want the other tabs quiet. Leave # as it is.',
  'Mute the rest of my tabs and spare #.',
  'Turn off the audio on all tabs except #.',
  'Make all the tabs in this window quiet apart from #.',
  'Would you mute the other tabs while leaving # alone?',
  'Silence the rest of the window but leave # untouched.',
  'Mute every tab in this window other than #, please.',
  'Keep # as it is. Cut the sound on every other tab.',
  'Can we quiet the entire tab strip except for #?',
  'My only exception is #. Mute all other tabs here.',
  'Please leave # untouched when you mute the rest of the tabs.',
  'Quiet all my tabs in this window, excluding #.',
  'I’d like the sound off for every tab but #.',
  'Keep the audio unchanged on # and mute everything else in this window.',
  'Suggest muting every tab here except #.',
  'Show me a preview of how to silence all tabs other than #.',
  'Prepare a plan to mute the other tabs and leave # untouched.',
  'For my review, propose muting every tab apart from #.',
  'Let me preview a change that would silence every tab but #.',
  'Could you draft a proposal to mute all tabs in this window except #?',
  'Propose a change to mute all the tabs here but leave # alone.',
  'I’d like to review a proposal to quiet all tabs except #.',
];

const close = [
  'Close every tab in this window except #.',
  'Can you shut all the tabs here apart from #?',
  'Please keep # open and close the other tabs.',
  'I want to close all tabs other than # in this window.',
  'Leave # open. Shut the rest of the tabs.',
  'Could you close everything on the tab strip but #?',
  'Clear out the other tabs and keep # open.',
  'Would you close all tabs here except for #?',
  'Spare # and dismiss the rest of the tabs in this window.',
  'I only need #. Please close all the other tabs here.',
  'Keep # and shut every other tab in this window.',
  'Let me preview closing all tabs apart from #.',
  'Draft a proposal to close every tab here but #.',
  'Can you suggest closing the other tabs while keeping # open?',
  'Prepare a preview for me to review. Leave # open and close the rest of the tabs.',
];

// The same situations appear with different actions. A meeting or lesson alone
// should not predict the action, the exception or the user's willingness to act.
const shared = [
  [[
    'I’m getting ready for our @.', 'Our @ is about to start.',
    'I’ll be sharing my screen for the @.', 'I’m helping a colleague run the @.',
    'My cohost is setting up the @.',
  ], [
    'design review', 'weekly check-in', 'reading group', 'team briefing', 'project update',
    'planning session', 'open rehearsal', 'community meeting', 'product demo', 'class discussion',
  ]],
  [[
    'I’m following a lesson on @.', 'My study group is working on @ today.',
    'I’m preparing a presentation about @.', 'My tutor and I are going over @.',
    'I’m walking a friend through the basics of @.',
  ], [
    'watercolor painting', 'street photography', 'geometry', 'music theory', 'urban gardening',
    'bread making', 'bird identification', 'graphic design', 'map reading', 'film editing',
  ]],
];
const audio = [
  [[
    'I can hear @ over my headphones.', 'There’s @ coming from somewhere in the background.',
    'My microphone keeps picking up @.', 'I’m trying to listen but I keep hearing @.',
    'The presenter can hear @ through my speakers.',
  ], [
    'a second conversation', 'an ad playing', 'a burst of music', 'a notification chime', 'a radio show',
    'a sports commentary', 'a news bulletin', 'a video trailer', 'a looping soundtrack', 'a piano tune',
  ]],
  [[
    'I need to hear every word of @.', 'I’m taking notes on @.',
    'I’m checking the captions for @.', 'I’m trying to follow @ over the background noise.',
    'I’m listening to @ through a single earbud.',
  ], [
    'a research interview', 'an economics lecture', 'a recorded debate', 'a poetry reading',
    'a language exercise', 'a technical talk', 'an oral history recording', 'a cooking demonstration',
    'a guided museum tour', 'a panel discussion',
  ]],
  [[
    'I’m recording @ and want clean audio.', 'I’m testing the sound for @.',
    'I’m running an audio check before @.', 'I need to cut down on background noise for @.',
    'My collaborator is helping me set levels for @.',
  ], [
    'a voice lesson', 'a podcast introduction', 'a tutorial', 'a short narration', 'a guitar solo',
    'a remote audition', 'a software walkthrough', 'a training video', 'a commentary track', 'a live reading',
  ]],
];
const finished = [
  [[
    'I’ve finished comparing @.', 'I’m done looking through pages about @.',
    'I have all the notes I need on @.', 'My research on @ is finished for today.',
    'I’ve saved the useful links about @.',
  ], [
    'train routes', 'hotel options', 'camera lenses', 'floor plans', 'exhibition dates',
    'laptop stands', 'workshop venues', 'hiking trails', 'book prices', 'ferry timetables',
  ]],
  [[
    'I’m ready to concentrate on @.', 'I’ve put aside the search results so I can focus on @.',
    'I’m clearing away distractions before I get back to @.', 'I’ve got too many tabs open to focus on @.',
    'I’m switching from research to @.',
  ], [
    'writing my report', 'preparing a lesson', 'editing the draft', 'organizing my notes', 'planning the trip',
    'finishing the slides', 'reviewing the layout', 'sketching the design', 'checking the figures', 'writing the summary',
  ]],
  [[
    'My tab strip is still full of results from @.', 'I’ve finished with the reference pages from @.',
    'There are too many tabs left over from @.', 'I no longer need the extra pages from @.',
    'I’ve already copied the information I need from @.',
  ], [
    'the last workshop', 'my earlier search', 'our planning call', 'yesterday’s class', 'the morning briefing',
    'the first round of revisions', 'my last assignment', 'our study session', 'the practice run', 'my research session',
  ]],
];

function contexts(banks) {
  return banks.flatMap(([frames, topics]) =>
    frames.flatMap(frame => topics.map(topic => frame.replace('@', topic))));
}

export function* examples() {
  for (const [task, templates, choices, banks] of [
    ['tabs.mute_many', mute, focus, audio],
    ['tabs.close_many', close, focus, finished],
    ['tabs.close_many', close, video, finished],
  ]) {
    const scenes = contexts([...shared, ...banks]);
    const domain = choices === video;
    const stem = domain ? 'youtube' : templates === mute ? 'audio' : 'focus';
    for (const [i, template] of templates.entries()) {
      const family = 'tabs-' + stem + '-' + (i + 1);
      for (const [j, choice] of choices.entries()) {
        const command = template.replaceAll('#', choice);
        // Sample 50 of 250 contexts per wording, rotating through all themes.
        for (let k = 0; k < 50; k++) {
          const scene = scenes[(i * 37 + j * 53 + k * 71) % scenes.length];
          const text = (i+j+k) % 3 === 0 ? command + ' ' + scene : scene + ' ' + command;
          const args = {scope:'current_window', ...(domain ? {exclude_domains:['youtube.com']} : {exclude_active:true})};
          yield {text, task, family, target:{schema_version:1, kind:'action', actions:[{name:task,args}]}};
        }
      }
    }
  }
}
