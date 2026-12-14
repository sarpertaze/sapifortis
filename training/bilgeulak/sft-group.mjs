// Realistic search spans, with mixed punctuation and capitalization for exact copying.
const topics = [
  'Urban planning','Solar power','Ocean currents','Bird migration','Plant ecology','City maps',
  'Wind turbines','Forest trails','Water quality','Community gardens','Reef conservation','Night skies',
  'Accessible design','Digital archives','Museum exhibits','Color theory','Ceramic art','Jazz piano',
  'Film editing','Street photography','Public transit','Travel writing','Regional history','Ancient pottery',
  'Open data','Browser performance','JavaScript','CSS Grid','Python','Web fonts','SQLite',
  'Cloud storage','Data visualization','3D printing','Audio mixing','Video production','Game design',
  'Bookbinding','Typography','Local libraries','Science fairs','Math puzzles','Language learning',
  'Team retrospectives','Product design','Customer support','Home office','Landscape design',
  'Coffee roasting','Bread baking','Food photography','Train schedules','Cycle routes','Hiking gear',
  'Summer festivals','Student housing','Rain gardens','Green roofs','Tea tasting','Piano lessons',
  'Polar research','Space exploration','Lunar geology','Meteor showers','Garden birds','Public parks',
  'Battery recycling','Glass art','Studio lighting','Watercolor','Digital illustration','Board games',
  'Coastal erosion','Arctic wildlife','Wildflowers','Wetlands','Railway history','Music festivals',
  'Oral history','Remote work','Robotics','UX research','Climate data','River restoration',
  'Fossils','Local markets','Woodworking','School projects','Maps & charts','C++','E-books',
];
const suffixes = ['', ' guide', ' notes', ' resources', ' workshop', ' examples', ' FAQ',
  ' tutorial', ' research', ' references', ' course', ' slides', ' checklist', ' videos',
  ' collection', ' case study', ' PDF', ' 2026', ' overview', ' articles', ' report',
  ' conference', ' images', ' ideas', ' project', ' blog', ' archive', ' podcast',
  ' discussion', ' review', ' events', ' webinar', ' links', ' presentation', ' reading list'];
const patterns = [
  'Group the tabs matching @ in this window.',
  'Can you put the tabs containing @ into one group?',
  'Make a tab group for pages with @ in the title or URL.',
  'Collect the tabs that match @ into a group here.',
  'I need to compare some pages. Group tabs matching @.',
  'In this window, gather tabs with @ in their titles or addresses into a group.',
  'Could you group matching tabs for @?',
  'Create a group from the tabs that contain @.',
  'My tab strip is crowded. Put tabs matching @ together in a group.',
  'Use @ as the search term for grouping tabs in this window.',
  'I am organizing my reading. Group the tabs that match @ here.',
  'Please group tabs by this exact search phrase: @.',
  'Make one group out of the tabs matching @.',
  'Look for @ in tab titles and URLs and group the matches.',
  'For my next session, group tabs matching @ in the current window.',
  'Put matching tabs into a group using the phrase @.',
  'I want a tab group for matches to @ in this window.',
  'Group every tab whose title or address contains @.',
  'The phrase I want to group tabs by is @.',
  'Before I continue, could you group the tabs matching @?',
  'Find tabs matching @ here and place them together in a group.',
  'Set up a tab group using @ as the matching text.',
  'Gather tabs matching @ into a single group in this window.',
  'I have several references open. Group tabs containing @.',
  'Group the matching tabs here. The search text is @.',
];
export function* examples() {
  // Interleave topics and patterns so a prefix of the stream covers every subject.
  const size = topics.length * suffixes.length;
  for (let i = 0; i < size * 8; i++) {
    const n = (i * 137) % size;
    const query = topics[n % topics.length] + suffixes[Math.floor(n / topics.length)];
    const j = (n + 7 * Math.floor(i / size)) % patterns.length;
    const text = patterns[j].replace('@', i % 3 ? '"' + query + '"' : '“' + query + '”');
    yield {text, task:'tabs.group_matching', family:'search-span-' + j,
      target:{schema_version:1, kind:'action', actions:[{name:'tabs.group_matching',
        args:{scope:'current_window',query}}]}};
  }
}
