// Run with node tests/renderer/local-ai-chat.electron.cjs. Uses only the renderer,
// a stubbed shell bridge and an isolated temporary Electron user-data directory.
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../..");

async function exercise() {
  const events = new Map(), calls = [], chats = new Map();
  const models = ["light", "medium", "pro", "pro-q6", "ultra"].map(id => ({ id, installed: true, ready: true }));
  const settings = { enabled: true, routing: "automatic", selected: "light", mode: "fast" };
  const answer = "**Answer** <script>failure()</script>\n" + "\x60".repeat(3) + "js\n42\n" + "\x60".repeat(3);
  const check = (condition, label) => { if (!condition) throw Error(label); };
  let stop;
  window.sapifortis = {
    on(name, listener) { events.set(name, listener); return () => events.delete(name); },
    async invoke(name, payload) {
      calls.push([name, payload]);
      switch (name) {
        case "ai.settings": Object.assign(settings, payload); break;
        case "ai.models": return { models, settings: { ...settings } };
        case "ai.run": {
          const modelId = payload.modelId || "light";
          events.get("ai.delta")({ modelId, text: "Streaming" });
          if (payload.prompt === "interrupt") await new Promise(resolve => { stop = resolve; });
          return { state: "completed", modelId, text: answer };
        }
        case "ai.stop": stop?.(); return true;
        case "ai.exportChat": return true;
        case "ai.saveChat": chats.set(payload.chat.id, payload.chat); return [...chats.values()];
        case "ai.deleteChat": chats.delete(payload.id); return [...chats.values()];
        case "ai.history": return [...chats.values()];
        default: throw Error("Unexpected bridge action " + name);
      }
    },
  };
  const el = selector => document.querySelector(selector);
  const click = name => {
    const button = [...document.querySelectorAll("button")].find(node => node.textContent.trim() === name && !node.disabled);
    check(button, "Missing button " + name);
    button.click();
  };
  const wait = async fn => {
    for (let i = 0; i < 200; ++i) {
      await new Promise(resolve => setTimeout(resolve, 10));
      if (fn()) return;
    }
    throw Error("Timeout: " + fn + " " + document.body.innerText.slice(0, 250));
  };
  const requests = () => calls.filter(([name]) => name === "ai.run").map(([, value]) => value);
  async function send(prompt) {
    window.dispatchEvent(new CustomEvent("local-ai:compose", { detail: { prompt } }));
    await wait(() => el("textarea").value === prompt && !el("[type=submit]").disabled);
    click("Send");
  }

  renderChat("one");
  await wait(() => el(".local-ai-picker"));
  const select = el(".local-ai-picker");
  for (const model of models) {
    select.value = model.id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => settings.selected === model.id && select.value === model.id && settings.routing === "manual");
  }
  await send("hello");
  await wait(() => chats.size === 1 && el(".local-markdown"));
  check(el(".local-markdown strong")?.textContent === "Answer" && !el(".local-markdown script"), "Unsafe markdown");
  check(el(".local-code code")?.textContent.trim() === "42", "Expected code block");
  await send("again");
  await wait(() => document.querySelectorAll(".local-markdown").length === 2);
  check(requests()[1].history[1].content === answer && requests()[1].modelId === "ultra", "Missing model/history");
  click("Regenerate");
  await wait(() => requests().length === 3 && el("[aria-busy=false]"));
  check(requests()[2].history.length === 2, "Retry duplicated the previous answer");
  click("Edit");
  await wait(() => el("textarea").value === "hello");
  click("Cancel");
  await wait(() => !el("textarea").value);
  click("Export chat");
  await wait(() => calls.some(([name, value]) => name === "ai.exportChat" && value.text.includes("hello")));
  click("Temporary chat");
  await wait(() => !el(".local-log"));
  await send("temporary");
  await wait(() => el(".local-markdown"));
  check(chats.size === 1 && requests().at(-1).history.length === 0, "Temporary chat leaked");
  await send("interrupt");
  await wait(() => el(".local-log")?.innerText.includes("Streaming"));
  click("Stop response");
  await wait(() => el("textarea").value === "interrupt");
  check(calls.some(([name]) => name === "ai.stop"), "No stop request");
  renderChat("two");
  await wait(() => !el(".local-log") && !el("textarea").value);
  renderChat("one");
  await wait(() => el(".local-ai-picker"));
  el("summary").click();
  await wait(() => el(".local-history-row"));
  click("Delete chat");
  await wait(() => el('dialog.app-confirm[open] button[data-action="accept"]'));
  check(chats.size === 1, "Chat deleted before confirmation");
  el('dialog.app-confirm[open] button[data-action="accept"]').click();
  await wait(() => !chats.size && !el(".local-history-row"));
  renderChat("one", false);
  await wait(() => !el("textarea"));
  check(!calls.some(([name]) => name === "ai.download" || name === "ai.import"), "Unexpected model action");
  return requests().length;
}

if (!process.versions.electron) {
  const parent = fs.realpathSync(require("node:os").tmpdir());
  const directory = fs.mkdtempSync(path.join(parent, "sapifortis-chat-mock-"));
  try {
    require("esbuild").buildSync({
      stdin: { resolveDir: root, loader: "tsx", contents: `
        import { createRoot } from 'react-dom/client';
        import { LocalAiProvider, LocalAiComposer } from './src/renderer/local-ai';
        const root = createRoot(document.querySelector('#app'));
        window.renderChat = (profileId, allowed=true) => root.render(
          <LocalAiProvider profileId={profileId} allowed={allowed}>
            <LocalAiComposer openPanel={() => {}} />
          </LocalAiProvider>
        );` },
      bundle: true, jsx: "automatic", outfile: path.join(directory, "test.js"),
    });
    fs.writeFileSync(path.join(directory, "index.html"), '<div id="app"></div><script src="test.js"></script>');
    const binary = path.join(root, ".cache", "electron", require("../../engine-lock.json").electron, "electron.exe");
    const result = require("node:child_process").spawnSync(binary, [__filename, directory], {
      windowsHide: true, timeout: 25000, stdio: "inherit",
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
  } finally {
    const resolved = fs.realpathSync(directory);
    assert.equal(path.dirname(resolved), parent);
    assert.match(path.basename(resolved), /^sapifortis-chat-mock-[a-zA-Z0-9]+$/);
    fs.rmSync(resolved, { recursive: true, maxRetries: 5 });
  }
} else {
  const { app, BrowserWindow } = require("electron");
  app.setPath("userData", process.argv[2]);
  app.disableHardwareAcceleration();
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    await win.loadFile(path.join(process.argv[2], "index.html"));
    const count = await win.webContents.executeJavaScript("(" + exercise.toString() + ")()");
    console.log("PASS isolated local chat renderer with " + count + " mocked requests. No engine or model used.");
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}

