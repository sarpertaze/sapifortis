import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesSearch, searchItems, type SearchItem } from "../../src/renderer/browser-search";
import { dockTools, toolAvailable } from "../../src/renderer/panel-tools";

test("tab search combines Turkish group, domain and title across word boundaries", () => {
  const fields = ["Araştırma", "https://ornek.test/yayin", "İstanbul Üniversitesi"];
  assert.equal(matchesSearch("istanbul arastirma ornek", "tr", fields), true);
  assert.equal(matchesSearch("istanbul ankara", "tr", fields), false);
  assert.equal(matchesSearch("  ", "tr", fields), true);
});

test("browser search ranks titles, finds localized setting aliases and filters by scope", () => {
  const rows: SearchItem[] = [
    { scope: "history", title: "Site", detail: "https://ornek.test/tema" },
    { scope: "tabs", title: "Temalar" },
    { scope: "bookmarks", title: "Tema" },
    { scope: "settings", title: "Görünüm", aliases: ["Tema", "Kabuk ölçeği"] },
    { scope: "downloads", title: "Tema.zip" },
    { scope: "commands", title: "Temayı değiştir" },
    { scope: "workspaces", title: "Tema notları" },
  ];
  const results = searchItems(rows, "tema", "tr");
  assert.equal(results.length, 7);
  assert.equal(results[0].scope, "bookmarks");
  assert.equal(searchItems(rows, "gorunum olcegi", "tr")[0].scope, "settings");
  assert.deepEqual(searchItems(rows, "tema", "tr", "downloads"), [rows[4]]);
  assert.equal(searchItems([{ scope: "tabs", title: "Söka i Örebro" }], "soka orebro", "sv").length, 1);
});

test("slash queries only match registered Terminal OS aliases", () => {
  const rows: SearchItem[] = [
    { scope: "history", title: "/settings", detail: "https://ornek.test/settings" },
    { scope: "commands", title: "Ayarlar", terminal: "/settings" },
    { scope: "workspaces", title: "Araştırma", terminal: "/workspace Araştırma" },
  ];
  assert.deepEqual(searchItems(rows, "/set", "tr"), [rows[1]]);
  assert.deepEqual(searchItems(rows, "/workspace arastirma", "tr"), [rows[2]]);
  assert.deepEqual(searchItems(rows, "/settings arbitrary-value", "tr"), []);
  assert.deepEqual(searchItems(rows, "/unknown", "en-US"), []);
});

test("private and isolated dock tools do not expose profile stores", () => {
  assert.deepEqual(dockTools.filter(tool => toolAvailable(tool.id, true)).map(tool => tool.id), ["translation", "tabs"]);
  assert.deepEqual(dockTools.filter(tool => toolAvailable(tool.id, false)).map(tool => tool.id),
    ["bookmarks", "history", "downloads", "notes", "translation", "ai", "local-ai", "sources", "tabs"]);
});
