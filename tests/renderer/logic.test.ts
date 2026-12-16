import assert from "node:assert/strict";
import { test } from "node:test";
import { arithmetic, localizedSearch, terminalCommand, translator, webUrl } from "../../src/renderer/logic";
import { addressSuggestions } from "../../src/main/services/address-suggestions";
import { addressCompletion } from "../../src/renderer/address-completion";

test("inline completion respects the typed host, path case and search intent", () => {
  const visits = [{ url: "https://www.youtube.com/Watch?v=private#time", title: "Video", visitedAt: 42 }];
  const complete = (value: string) => addressCompletion(value, addressSuggestions(visits, [], value, "tr"));
  assert.equal(complete("yo"), "youtube.com");
  assert.equal(complete("You"), "Youtube.com");
  assert.equal(complete("https://www.yo"), "https://www.youtube.com");
  assert.equal(complete("youtube.com/W"), "youtube.com/Watch");
  for (const value of ["youtube.com/w", "video", "you tube", "you?", "youtube.com", "http://www.yo"])
    assert.equal(complete(value), undefined);
  const rows = addressSuggestions(visits, [], "you", "tr");
  assert.equal(addressCompletion("you", [{ ...rows[0], defaultMatch: true }]), undefined);
});

test("calculator evaluates precedence, decimal commas and signed groups", () => {
  assert.equal(arithmetic("(12 + 6) / 3"), 6);
  assert.equal(arithmetic("3 + -2 * (6 % 4)"), -1);
  assert.equal(arithmetic("1,25 + .5"), 1.75);
});

test("calculator rejects executable input, extra tokens and non-finite results", () => {
  for (const input of ["Math.max(1,2)", "2 3", "1 / 0", "1 +", "(", "(".repeat(40) + "1" + ")".repeat(40)]) {
    assert.throws(() => arithmetic(input), input);
  }
});

test("Terminal OS parses only declared commands and ordinary search", () => {
  assert.deepEqual(terminalCommand("/theme Nordic Light"), { kind: "theme", value: "Nordic Light" });
  assert.deepEqual(terminalCommand("/workspace AI Research"), { kind: "workspace", value: "AI Research" });
  assert.deepEqual(terminalCommand("/downloads"), { kind: "panel", panel: "downloads" });
  assert.deepEqual(terminalCommand("/settings arbitrary-value"), { kind: "unknown" });
  assert.deepEqual(terminalCommand("/powershell"), { kind: "unknown" });
  assert.deepEqual(terminalCommand("browser engines"), { kind: "search", query: "browser engines" });
});

test("localized help search and translation preserve Unicode case and placeholders", () => {
  assert.equal(localizedSearch("İNDİRMELER", "tr"), "indirmeler");
  assert.equal(localizedSearch("ÅTERSTÄLL", "sv"), "återställ");
  const t = translator("tr", { renderer: { Close: "Kapat" } }, { renderer: { "Page {current}": "Page {current}" } }, { tr: { Continue: "Devam et" } });
  assert.equal(t("Close"), "Kapat");
  assert.equal(t("Continue"), "Devam et");
  assert.equal(t("Page {current}", { current: 4 }), "Page 4");
});

test("omnibox scopes suggestions, strips query and fragment, and ranks whole prefixes first", () => {
  const entries = [
    { url: "https://example.org/reading", title: "Reference browser engine", visitedAt: 40 },
    { url: "https://example.org/engine?token=secret", title: "Browser engine", visitedAt: 20 },
    { url: "https://example.org/engine#other", title: "Browser engine", visitedAt: 10 },
    { url: "https://someone:password@example.test/", title: "Browser sign in", visitedAt: 10 },
  ];
  assert.deepEqual(addressSuggestions(entries, [], "browser", "en-US").map(({ url }) => url), [
    "https://example.org/engine", "https://example.org/reading",
  ]);
  assert.deepEqual(addressSuggestions(entries, [], "b", "en-US").map(row => row.url), [
    "https://example.org/engine", "https://example.org/reading",
  ]);
  assert.deepEqual(addressSuggestions(entries, [], "w", "en-US"), []);
  assert.deepEqual(addressSuggestions(entries, [], " ", "en-US"), []);
  assert.equal(webUrl("javascript:void(0)"), undefined);
});

test("omnibox keeps bookmark-only matches and Turkish multi-word history", () => {
  const visits = Array.from({ length: 121 }, (_, i) => ({
    url: `https://example.org/${i}`, title: "İstanbul Rehberi Haberleri", visitedAt: i + 20,
  }));
  visits.push({ url: "https://example.org/map", title: "İstanbul Ulaşım Rehberi", visitedAt: 1 });
  const bookmark = { id: "saved", url: "https://example.org/docs?id=42&token=test", title: "İstanbul Rehberi", folder: "", createdAt: 1 };
  const best = addressSuggestions(visits, [bookmark], "istanbul rehberi", "tr")[0];
  assert.equal(best.source, "bookmark");
  assert.equal(best.url, "https://example.org/docs?id=42");
  assert.equal(best.displayUrl, "https://example.org/docs");
  assert.equal(addressSuggestions([], [bookmark], "İstanbul Rehberi", "tr")[0].defaultMatch, true);
  assert.equal(addressSuggestions([visits.at(-1)!], [], "istanbul rehberi", "tr")[0].url, "https://example.org/map");
  assert.equal(addressSuggestions(visits, [bookmark], "istanbul rehberi", "tr").length, 8);
  assert.equal(addressSuggestions([], [{ ...bookmark, title: "s" }], "s", "tr")[0].defaultMatch, false);
});
