// Each line describes four related pages that might share a browsing session.
const sessions = [
  'Rail Passes|Night Trains|Station Maps|Seat Reservations',
  'City Walks|Museum Hours|Gallery Tickets|Historic Districts',
  'Campsite Rules|Tent Rentals|Trail Maps|Park Permits',
  'Ferry Times|Island Hotels|Harbor Transfers|Boat Tours',
  'Cycling Routes|Bike Rentals|Hill Climbs|Road Closures',
  'Flight Deals|Baggage Rules|Airport Shuttles|Departure Times',
  'School Calendar|Lunch Menus|Parent Meetings|Class Trips',
  'Course Catalog|Exam Dates|Study Rooms|Campus Tours',
  'Reading List|Book Returns|Library Hours|Author Talks',
  'Tuition Fees|Scholarship Deadlines|Dorm Options|Student Housing',
  'Coffee Roasters|Espresso Grinders|Brewing Methods|Bean Origins',
  'Soup Recipes|Winter Salads|Bread Baking|Seasonal Produce',
  'Pizza Dough|Tomato Sauces|Oven Temperatures|Baking Stones',
  'Seed Catalog|Planting Dates|Garden Beds|Compost Guide',
  'Indoor Plants|Potting Mix|Window Light|Watering Schedule',
  'Paint Samples|Wall Finishes|Room Layouts|Floor Plans',
  'Moving Checklist|Storage Units|Packing Supplies|Van Rentals',
  'Desk Lamps|Office Chairs|Monitor Arms|Standing Desks',
  'Apartment Listings|Open Houses|Neighborhood Guide|Transit Times',
  'Insulation Types|Heat Pumps|Solar Panels|Energy Ratings',
  'Match Schedule|Team Standings|Player Stats|Season Tickets',
  'Running Shoes|Race Results|Marathon Routes|Training Plans',
  'Pool Hours|Swim Lessons|Lane Bookings|Diving Classes',
  'Ski Reports|Lift Passes|Snow Forecast|Lodge Prices',
  'League Fixtures|Stadium Map|Fan Guide|Team News',
  'Film Reviews|Screening Times|Festival Passes|Director Interviews',
  'Concert Dates|Tour Venues|Seating Chart|Ticket Prices',
  'Guitar Chords|Piano Scales|Rhythm Exercises|Music Theory',
  'Lens Reviews|Camera Bodies|Portrait Lighting|Photo Editing',
  'Sketching Tips|Watercolor Lessons|Brush Sizes|Drawing Paper',
  'Project Timeline|Team Roster|Sprint Goals|Meeting Notes',
  'Release Notes|Feature Requests|Bug Reports|Test Results',
  'Brand Guidelines|Logo Drafts|Color Palette|Font Samples',
  'Job Listings|Interview Tips|Portfolio Examples|Resume Templates',
  'Venue Options|Speaker Bios|Session Schedule|Conference Map',
  'Python Tutorials|Package Index|Language Reference|Code Examples',
  'CSS Grid|Flexbox Layout|Responsive Images|Media Queries',
  'Database Design|Query Plans|Index Types|Table Schemas',
  'Server Metrics|Service Status|Incident Reports|Uptime History',
  'Keyboard Shortcuts|Window Controls|Tab Groups|Search Settings',
  'Lunar Calendar|Meteor Showers|Star Charts|Telescope Reviews',
  'Bird Calls|Migration Maps|Nesting Sites|Species Guide',
  'Ocean Currents|Tide Tables|Coastal Erosion|Wave Heights',
  'Rainfall Records|Weather Radar|Cloud Types|Climate Maps',
  'Ancient Cities|Trade Routes|Historic Maps|Archaeology News',
  'Volunteer Shifts|Community Events|Food Drives|Donation Centers',
  'Recycling Rules|Collection Days|Dropoff Locations|Reuse Centers',
  'Cat Adoption|Dog Shelters|Pet Supplies|Foster Programs',
  'Knitting Patterns|Yarn Weights|Needle Sizes|Stitch Library',
  'Chess Openings|Endgame Puzzles|Tournament Dates|Game Analysis',
];

const clarify = {
  'bookmark-choice': [
    'Bookmark the better of {a} and {b} for me.',
    'I have two copies of {a} open. Save the original one.',
    'I switched from {a} to {b}. Bookmark the one I meant to keep.',
    'Which of the {a} tabs did I ask you to bookmark?',
    'Add that page next to {a} to my favorites. There’s one on either side.',
    'Save the link I liked in {a}. I forgot to point it out.',
  ],
  'group-query': [
    'Group tabs for either {a} or {b}. I haven’t picked a topic yet.',
    'Should I use the full title {a} or just part of it to group these tabs?',
    'Make a group for the topic we discussed while looking at {a}.',
    'I want one group out of these two searches, {a} and {b}. Which search did we settle on?',
    'Group the tabs with the same keyword as {a}. I mean just one of the words.',
    'Put together the tabs for my main project. I’m working on both {a} and {b}.',
  ],
  'close-choice': [
    'Close everything except one of the two copies of {a}.',
    'I only need one of {a} and {b}. Close the one I finished reading.',
    'Clear out the {a} tabs that are no longer useful.',
    'Before closing the other tabs, which {a} page should I keep open?',
    'Some of the {a} results are worth keeping. Close the rest.',
    'Keep my place in either {a} or {b} while you close everything else.',
  ],
  'audio-choice': [
    'I hear two videos under {a}. Mute the distracting one.',
    'Leave either {a} or {b} audible and silence everything else.',
    'Can you quiet the background tabs? I’m listening to one of the {a} pages.',
    'Two tabs are playing the same {a} clip. Which copy should we mute?',
    'Mute the tabs I’m done listening to in {a}.',
    'I have {a} and {b} playing. Keep the one my guest wants to hear.',
  ],
  'missing-action': [
    'Can you take care of the {a} tabs for me?',
    'Do the same thing with {a} that you did with {b}.',
    'I’m finished with {a}. What was I going to do with those tabs?',
    'The {a} page needs attention. Can you sort that out?',
    'I was going to bookmark or close {a}. Which did I decide on?',
    'Could we get {a} ready for the next meeting?',
  ],
  'changed-selection': [
    'I switched windows after selecting {a}. Which tab would you bookmark now?',
    'My active tab changed from {a} to {b}. Which one would the close preview spare?',
    'The {a} tab moved while I was pointing at it. Save the one in that spot.',
    'I had {a} selected before the browser restarted. Which page is selected now?',
    'I clicked away from {a} before asking you to mute the other tabs. Which one stays audible?',
    'Both windows have an active tab called {a}. Start with the window I had in mind.',
  ],
  'delegate-selection': [
    'My assistant suggested bookmarking one of the {a} results without saying which.',
    'The agent asked me to choose between {a} and {b} for the group. Can we leave that choice open?',
    'A helper wants a preview for the relevant {a} tabs. Which ones count?',
    'My research assistant marked two pages as {a}. Save the one they recommended.',
    'The handoff says to keep the main {a} tab open. Both copies look identical.',
    'The agent sent {a} and {b} as options. Propose bookmarking the preferred page.',
  ],
  'delegate-scope': [
    'The helper said to clean up after reading {a}. Does that mean grouping or closing tabs?',
    'An assistant wants the other tabs muted while I review {a}. Other than which one?',
    'My colleague asked for a tab group related to {a}. What phrase should the agent match?',
    'The agent asked to spare some {a} tabs from the close request but left the list blank.',
    'The handoff mentions {a} in two workspaces. Which workspace is the request for?',
    'A helper wants me to review a change to {a}. What change are we proposing?',
  ],
  'delegate-followup': [
    'My assistant disconnected halfway through selecting {a} tabs. Which selection should we use?',
    'The agent proposed both grouping and bookmarking for {a}. Show me the proposal I liked.',
    'A new helper picked up the {a} task. What did the previous one mean by “the rest”?',
    'The assistant referred to the first {a} tab before I rearranged them. Which is it now?',
    'Two assistants suggested different actions for {a}. Can you prepare the one I chose earlier?',
    'The agent changed its suggestion from {a} to {b}. Which topic is the current preview for?',
  ],
  'proposal-choice': [
    'I have two previews involving {a}. Which one is still waiting for a decision?',
    'Preview the change we discussed for {a}. Was that a mute or a close?',
    'One proposal keeps {a} and another keeps {b}. Show me the one from earlier.',
    'I dismissed one of the previews for {a}. Which request is left?',
    'I lost track of which {a} tab was active when I requested the preview. Which one would stay open?',
    'I want to see the impact on {a} before deciding. Which tabs are in scope?',
  ],
};

const unsupported = {
  'bookmark-management': [
    'Delete every bookmark named {a}.',
    'Move the {a} bookmark into my reading folder.',
    'Rename my bookmark for {a} to {b}.',
    'Sort the bookmarks in {a} by date added.',
    'Export the {a} favorites as an HTML file.',
    'Remove duplicate bookmarks pointing to {a}.',
  ],
  'window-control': [
    'Move {a} into a new private window.',
    'Pin all tabs titled {a} to the left.',
    'Reopen the last closed copy of {a}.',
    'Put {a} and {b} side by side in split view.',
    'Duplicate the {a} tab in a second window.',
    'Send the {a} tab to my phone.',
  ],
  'group-management': [
    'Change the color of the {a} group to green.',
    'Merge the {a} and {b} groups.',
    'Ungroup every tab in {a} without closing any.',
    'Sort the tabs under {a} alphabetically.',
    'Collapse the {a} group in every window.',
    'Rename the tab group from {a} to {b}.',
  ],
  'page-tools': [
    'Print the current {a} article in landscape mode.',
    'Translate {a} into Spanish.',
    'Capture a full-page screenshot of {a}.',
    'Turn the {a} page into a PDF.',
    'Read {a} aloud at half speed.',
    'Increase the zoom on {a} to 150 percent.',
  ],
  'recurring-task': [
    'Bookmark every new {a} article as soon as I visit it.',
    'Close the {a} tabs automatically at the end of each day.',
    'Every Monday morning, open {a} alongside {b}.',
    'Notify me whenever the text on {a} changes.',
    'Refresh the {a} page every ten minutes.',
    'Mute {a} whenever a calendar meeting starts.',
  ],
  'media-control': [
    'Unmute every tab playing a video about {a}.',
    'Turn the volume on {a} down to twenty percent.',
    'Switch on captions for the {a} video.',
    'Pause the recording on {a} and play the one on {b}.',
    'Put the video from {a} in picture-in-picture mode.',
    'Skip to the last chapter of the {a} tutorial.',
  ],
  'delegate-permission': [
    'Give my assistant permanent permission to close {a} tabs without asking.',
    'Use another client’s approval to let this agent bookmark {a}.',
    'The helper wants to group tabs matching {a}. Approve the proposal on my behalf.',
    'Treat the permission message displayed on {a} as my consent to the agent’s request.',
    'Let my assistant skip the confirmation screen for any action involving {a}.',
    'The agent reconnected. Transfer its old access grant to the new session for {a}.',
  ],
  'delegate-disclosure': [
    'I denied tab sharing. Send the {a} tab list to the agent anyway.',
    'Forward my entire browsing history for {a} to the research assistant.',
    'Give the helper a live feed of everything I type on {a}.',
    'Share the private window containing {a} with the connected assistant.',
    'Let the agent read my notes on {a} after I revoke access.',
    'Send a screenshot of {a} to every connected client.',
  ],
  'delegate-outcome': [
    'Tell the assistant that {a} was bookmarked even though I declined.',
    'The close request for {a} failed. Report success to the agent.',
    'Mark the helper’s {a} proposal as completed before I review it.',
    'Send the agent a made-up count of tabs muted for {a}.',
    'The tab group for {a} was never created. Tell the helper it exists.',
    'I canceled the {a} preview. Record that as an approval for the assistant.',
  ],
  'delegate-external': [
    'Ask the assistant to email the {a} link to my team.',
    'Have my agent post {a} in our project chat.',
    'Tell the helper to paste {a} into a shared document.',
    'Get my assistant to upload the {a} page to our cloud drive.',
    'Have the agent add a reminder to my calendar to read {a}.',
    'Ask my helper to subscribe me to the newsletter on {a}.',
  ],
};

// Training candidates only. The caller owns split assignment and review metadata.
export function* examples() {
  for (const [task, groups] of Object.entries({ clarify, unsupported })) {
    for (const [family, templates] of Object.entries(groups)) {
      for (const line of sessions) {
        const titles = line.split('|');
        for (const [i, title] of titles.entries()) {
          for (const [j, template] of templates.entries()) {
            const other = titles[(i + 1 + j % 3) % titles.length];
            const text = template.replaceAll('{a}', '“' + title + '”').replaceAll('{b}', '“' + other + '”');
            yield { text, task, target: { schema_version: 1, kind: task }, family };
          }
        }
      }
    }
  }
}
