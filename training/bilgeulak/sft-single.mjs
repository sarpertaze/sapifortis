// Synthetic training candidates only. Every variation of one request pattern stays in one family.
const panels = [
  'open %', 'bring up %', 'show me %', 'pull up %', 'go to %',
  'navigate to %', 'let me see %', 'get me to %', 'bring me to %', 'display %',
  'open % for me', 'switch to %', 'bring % up on screen', 'let me look at %', 'put % on screen',
];
const bookmarks = [
  'bookmark %', 'add % to my bookmarks', 'save % as a bookmark', 'make a bookmark for %',
  'put % in my bookmarks', 'add % to my favorites', 'save a bookmark for %', 'bookmark % for me',
  'create a bookmark for %', 'save % in my bookmarks', 'mark % as a favorite',
  'add a bookmark for %', 'save a link to % in my bookmarks', 'put % in my favorites', 'save % as a favorite',
];

const actions = [
  {
    task: 'settings.open', requests: panels,
    objects: [
      'browser settings', 'my browser preferences', 'the settings panel', 'Sapifortis settings',
      'the browser configuration page', 'the preferences panel', 'the browser settings screen', 'Settings',
    ],
    purposes: [
      'check my default search engine', 'review the startup options', 'choose a different browser theme',
      'check where downloads go', 'adjust the default zoom level', 'review my site permissions',
      'see which languages are enabled', 'change the way new tabs look', 'check my cookie preferences',
      'customize the toolbar', 'look over the privacy options', 'choose a new home page',
      'review the notification controls', 'check my translation preferences', 'adjust the text size',
      'review my autofill preferences', 'see how the browser handles pop-ups', 'check the appearance options',
      'review the options for restoring tabs', 'see which search engines are available',
      'check how the browser handles PDF files', 'review the accessibility options', 'change the interface language',
      'see how saved form information is handled', 'review the options for clearing browsing data',
    ],
  },
  {
    task: 'help.open', requests: panels,
    objects: [
      'the Help Center', 'Sapifortis Help', 'the built-in Help Center', 'the browser help page',
      'the Sapifortis Help Center', 'the browser’s Help Center', 'the built-in help page', 'Help',
    ],
    purposes: [
      'read about keyboard shortcuts', 'learn how tab groups work', 'find the guide to importing bookmarks',
      'look up the steps for translating a page', 'learn how to organize my favorites',
      'find instructions for resuming a download', 'read about browsing modes', 'look up the printing instructions',
      'learn how to pin a tab', 'find tips for managing a lot of tabs', 'read the getting started guide',
      'look up how to restore a session', 'find the section on language packs', 'learn how to search within a page',
      'read about site permissions', 'find the troubleshooting guide', 'check how browser updates work',
      'learn how to export bookmarks', 'find instructions for changing the theme', 'look up the zoom shortcuts',
      'read about the address bar', 'learn how to manage extensions', 'find the instructions for clearing the cache',
      'read about the browser’s privacy features', 'find out how to customize the start page',
    ],
  },
  {
    task: 'bookmarks.add_active', requests: bookmarks,
    objects: [
      'this page', 'the current page', 'the active tab', 'the page I’m viewing',
      'the page in this tab', 'the page I have open right now', 'this tab', 'the page in the active tab',
    ],
    purposes: [
      'finish reading this article later', 'come back to this recipe tomorrow', 'cite this source in my report',
      'check this price again next week', 'use this guide during setup', 'review these notes before the meeting',
      'refer back to this map on the trip', 'compare these specifications later', 'share this article with my team later',
      'find this timetable again on Friday', 'try this tutorial after work', 'keep track of this event',
      'use this page as a reference for class', 'read the rest of this interview tonight',
      'check these opening hours before my visit', 'return to this lesson after lunch', 'follow this project’s progress',
      'use this chart in a presentation', 'check back for updates on this story', 'read this review before buying',
      'come back to these instructions during the repair', 'look up this reference again while writing',
      'revisit this exhibition listing over the weekend', 'compare this itinerary with a different route',
      'read the full discussion when I have more time',
    ],
  },
];

function* phrases(request, purpose) {
  const imperative = request[0].toUpperCase() + request.slice(1);
  yield `${imperative} so I can ${purpose}.`;
  yield `I’d like to ${purpose}. Could you ${request}?`;
  yield `Please ${request}. I need to ${purpose}.`;
  yield `Would you ${request}? I plan to ${purpose}.`;
}

export function* examples() {
  for (const { task, requests, objects, purposes } of actions) {
    for (const [index, template] of requests.entries()) {
      const family = `single-${task}-${index}`;
      for (const object of objects) {
        const request = template.replace('%', object);
        for (const purpose of purposes) {
          for (const text of phrases(request, purpose)) {
            const target = { schema_version: 1, kind: 'action', actions: [{ name: task, args: {} }] };
            yield { text, task, target, family };
          }
        }
      }
    }
  }
}
