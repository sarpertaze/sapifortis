import assert from "node:assert/strict";
import { test } from "node:test";
import { browserShortcut, shortcutLabels } from "../../src/shared/shortcuts";

test("menu shortcuts resolve to their advertised command", () => {
  for (const [command, label] of Object.entries(shortcutLabels)) {
    const key = label!.replace(/^(Ctrl\+|Alt\+)?(Shift\+)?/, "");
    assert.equal(browserShortcut(key, label!.includes("Ctrl+"), label!.includes("Alt+"), label!.includes("Shift+"), false), command);
  }
});

test("browser shortcuts match modifiers exactly, including AltGr", () => {
  for (const key of ["j", "f", "h", "d", "l"]) {
    assert.equal(browserShortcut(key, true, false, true, false), undefined);
    assert.equal(browserShortcut(key, true, true, false, false), undefined);
    assert.equal(browserShortcut(key, true, false, false, true), undefined);
  }
  assert.equal(browserShortcut("J", true, false, false, false), "downloads");
  assert.equal(browserShortcut("f", true, false, false, false), "find");
  assert.equal(browserShortcut("F3", false, false, true, false), "find-previous");
  assert.equal(browserShortcut("PageDown", true, false, false, false), "next-tab");
  assert.equal(browserShortcut("9", true, false, false, false), "tab-9");
  assert.equal(browserShortcut("+", true, false, true, false), "zoom-in");
});
