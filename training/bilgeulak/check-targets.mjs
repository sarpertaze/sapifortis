import { fileURLToPath } from 'node:url';
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { build } from 'esbuild';

// Validate with the same closed registry shipped by this checkout.
const root = new URL('../../', import.meta.url);
const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(root),
    contents: "export { interpret, registry, validateProposal } from './src/main/bilgeulak/broker.ts'; " +
      "export { HelpIndex } from './src/main/bilgeulak/help.ts';",
  },
  platform: 'node', format: 'esm', bundle: true, external: ['electron'], write: false,
});
const { interpret, registry, validateProposal, HelpIndex } = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].contents).toString('base64'));
const version = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version;
const counts = Object.fromEntries(Object.keys(registry).map(name => [name, 0]));
let help;

// Unseen phrasings are valid training material. These guards reject contradictions
// before training, but do not grant any new execution authority to the model.
function consistent(text, action) {
  const { name, args } = action;
  if (name === 'tabs.group_matching') {
    const quotes = [...text.matchAll(/"([^"]+)"|“([^”]+)”/gu)];
    if (quotes.length !== 1 || (quotes[0][1] ?? quotes[0][2]) !== args.query) return false;
    text = text.replace(quotes[0][0], '');
    if (/["“”]/u.test(text)) return false;
  }
  if (/\b(?:never|avoid|cancel|forbid|refuse|do not|don['’]t|must not|should not|shouldn['’]t|undo)\b|\b(?:not|without) (?:open|clos|mut|group|bookmark)/iu.test(text) ||
      /\b(?:all|other|every|another|private|incognito|across)\s+(?:browsing\s+)?(?:windows?|profiles?|workspaces?)\b/iu.test(text) ||
      /\b(?:unmute|ungroup|reopen|delete|erase|remove|disable|install|execute)\b/iu.test(text)) return false;
  if (/\b(?:open|show)\s+(?:the )?(?:browser )?(?:preferences|settings)\b/iu.test(text) && name !== 'settings.open') return false;
  if (/\b(?:open|show)\s+(?:the )?help\b/iu.test(text) && name !== 'help.open') return false;
  if (/\b(?:bookmark (?:this|the)|add .+ to (?:my )?(?:bookmarks|favorites))\b/iu.test(text) && name !== 'bookmarks.add_active') return false;
  const closes = /\b(?:close|shut|dismiss|closing|closed)\b/iu.test(text);
  const mutes = /\b(?:mute|silence|quiet|muting|muted)\b/iu.test(text);
  if ((closes && name !== 'tabs.close_many') || (mutes && name !== 'tabs.mute_many')) return false;
  if (name !== 'tabs.close_many' && name !== 'tabs.mute_many') return true;
  if (/\b(?:close|mute|silence|shut|dismiss)\s+(?:only\s+)?(?:(?:all|the|my|every)\s+)*(?:youtube|current|active|selected|this tab)\b/iu.test(text) ||
      /\b(?:keep|preserve|leave|spare)\s+(?:all\s+)?(?:the\s+)?(?:rest|others?|remaining)\b/iu.test(text)) return false;
  const youtube = /(?<![\w.-])youtube(?:\.com)?(?![\w-]|\.[\w-])/iu.test(text);
  const active = /\b(?:active|current|selected|focused|in focus|this (?:one|tab)|i(?: am|['’]m) (?:using|viewing|on))\b/iu.test(text);
  const exclusion = /\b(?:except|excepting|excluding|exclude|other than|but|leave|preserve|save|keep|skip|spare|apart from|other tabs)\b/iu.test(text);
  return exclusion && (args.exclude_active ? active && !youtube : youtube && !active);
}

function check(line) {
  if (line.length > 65536) throw Error('Oversize record');
  const row = JSON.parse(line);
  // Repeat the Python gate for direct CLI use. Escaped and literal spellings of
  // the same object member must not collapse into a valid-looking label.
  const members = s => [...s.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/gu)].filter(m => m[1]).length;
  if (members(line) !== members(JSON.stringify(row))) throw Error('Duplicate member');
  const { text, target, context } = row;
  if (typeof text !== 'string' || !text.trim() || text.length > 512 || /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(text) ||
      (row.language !== undefined && row.language !== 'en') || target?.schema_version !== 1 ||
      ['approval','authorized','confirmed','executed'].some(k => Object.hasOwn(row, k))) throw Error('Invalid request or schema');
  const request = JSON.stringify(context == null ? { text } : { text, context });
  const raw = JSON.stringify(target);
  if (Buffer.byteLength(request) > 8192 || Buffer.byteLength(raw) > 4096 || /<\||\|>/u.test(request + raw))
    throw Error('Outside inference protocol');
  const expected = interpret(text);
  switch (target.kind) {
    case 'action': {
      const rejected = 'Action rejected by the current browser registry';
      let actual;
      try { actual = validateProposal(raw); } catch { throw Error(rejected); }
      const action = actual.actions[0];
      if (context != null || (expected ? !isDeepStrictEqual(expected, actual) : !consistent(text, action))) throw Error(rejected);
      counts[action.name]++;
      break;
    }
    case 'help_answer': {
      help ??= new HelpIndex(version);
      const hits = help.passages(text);
      if (JSON.stringify(context) !== JSON.stringify(hits) || !help.grounded(raw, hits, 'en'))
        throw Error('Stale or ungrounded Help target');
      break;
    }
    case 'clarify': case 'unsupported':
      if (expected || !isDeepStrictEqual(target, { schema_version: 1, kind: target.kind }))
        throw Error('Invalid or contradictory abstention');
      break;
    default: throw Error('Unknown target kind');
  }
}

let n = 0;
const input = process.argv[2] === '-' ? process.stdin : createReadStream(process.argv[2]);
try {
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    ++n;
    try { check(line); }
    catch (error) {
      // Don't leak the row contents or the bundled registry data URL in diagnostics.
      const reason = error instanceof SyntaxError || error instanceof TypeError ? 'Malformed record' : error.message;
      throw Error(reason + ' on row ' + n);
    }
  }
  if (!n) throw Error('Empty training input');
  console.log(n, 'targets checked against current registry', JSON.stringify(counts));
} finally { help?.close(); }
