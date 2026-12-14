import assert from "node:assert/strict";
import test from "node:test";
import { interpret } from "../../src/main/bilgeulak/broker";
import { commandDrafts } from "../../src/renderer/command-drafts";

const placeholders = { en: "news", tr: "haber", sv: "nyheter" };
const languages = ["en", "tr", "sv"] as const;

test("all seven examples retain their input-language order and pass the offline broker", () => {
  for (const language of languages) {
    const samples = commandDrafts(language)!;
    assert.equal(samples.length, 7);
    assert.ok(samples.every(sample => !sample.placeholder));
    const actions = samples.map(({ text }) => interpret(text)?.actions[0]);
    assert.deepEqual(actions.map(action => action?.name), [
      "settings.open", "help.open", "bookmarks.add_active", "tabs.group_matching",
      "tabs.mute_many", "tabs.close_many", "tabs.close_many",
    ]);
    assert.deepEqual(actions[5]?.args, { scope: "current_window", exclude_domains: ["youtube.com"] });
    assert.deepEqual(actions[6]?.args, { scope: "current_window", exclude_active: true });
  }
  assert.equal(commandDrafts("de", "???"), undefined);
});

test("retry copies one balanced literal exactly and changes only the grouping draft", () => {
  const terms = ["İzmir  Åsa", "e\u0301 🐈", "Istanbul’s", "$& $1 $$", "tabs.close_many", "🌙".repeat(32)];
  for (const language of languages) {
    const initial = commandDrafts(language)!;
    for (const term of terms) {
      for (const text of ['??? "' + term + '" ?', "??? “" + term + "” ?"]) {
        const samples = commandDrafts(language, text)!;
        assert.deepEqual(samples.filter((_, i) => i !== 3), initial.filter((_, i) => i !== 3));
        assert.equal(samples[3].placeholder, undefined);
        const action = interpret(samples[3].text)?.actions[0];
        assert.equal(action?.name, "tabs.group_matching");
        assert.equal(action.args.query, term);
      }
    }
    assert.deepEqual(commandDrafts(language), initial);
  }
});

test("missing, ambiguous or rejected terms select only the localized editable placeholder", () => {
  const invalid = ["a\u0000b", "a\nb", "a\rb", "a\tb", "a\u2028b", "a\u2029b", "a\u202eb",
    "a\u2066b", "a\udfff", "a<|b", "a|>b", " ", " spaced", "spaced ", "a".repeat(65), "🌙".repeat(33)];
  const requests = ["???", '""', '“”', '"left', 'right”', '"a”', '“a"', '"a" or “b”', '"a" or "b"', '“a"b"c”',
    ...invalid.map(term => '"' + term + '"')];
  for (const term of invalid) assert.equal(interpret('Group tabs matching "' + term + '"'), undefined);
  for (const language of languages) {
    for (const request of requests) {
      const samples = commandDrafts(language, request)!;
      assert.equal(samples.filter(sample => sample.placeholder).length, 1);
      const { text, placeholder } = samples[3];
      assert.ok(placeholder);
      assert.equal(text.slice(...placeholder), placeholders[language]);
      assert.equal(text, commandDrafts(language)![3].text);
    }
  }
});
