// Both native WebContents and the shell fallback must match the entire chord.
const bindings = {
  downloads: "Ctrl+J", history: "Ctrl+H", bookmarks: "Ctrl+Shift+O", bookmark: "Ctrl+D", "open-file": "Ctrl+O",
  find: "Ctrl+F", "find-next": "Ctrl+G", "find-previous": "Ctrl+Shift+G",
  location: "Ctrl+L", "command-palette": "Ctrl+K", "search-tabs": "Ctrl+Shift+A",
  "new-tab": "Ctrl+T", "close-tab": "Ctrl+W", "reopen-tab": "Ctrl+Shift+T",
  "new-window": "Ctrl+N", "private-window": "Ctrl+Shift+N", "close-window": "Ctrl+Shift+W",
  "next-tab": "Ctrl+Tab", "previous-tab": "Ctrl+Shift+Tab", duplicate: "Ctrl+Shift+K", mute: "Ctrl+M",
  reload: "Ctrl+R", "hard-reload": "Ctrl+Shift+R", "zoom-in": "Ctrl++", "zoom-out": "Ctrl+-",
  "zoom-reset": "Ctrl+0", back: "Alt+ArrowLeft", forward: "Alt+ArrowRight", menu: "Alt+F",
  fullscreen: "F11", devtools: "F12", "open-help": "F1", reader: "F9",
} as const;
export const shortcutLabels: Readonly<Partial<Record<string, string>>> = bindings;
const chords = new Map(Object.entries(bindings).map(([command, chord]) => [chord.toLowerCase(), command]));
for (const [chord, command] of Object.entries({
  "alt+d": "location", "ctrl+e": "location", f4: "location", "alt+e": "menu",
  "ctrl+f4": "close-tab", "ctrl+pagedown": "next-tab", "ctrl+pageup": "previous-tab",
  "ctrl+shift+i": "devtools", "ctrl+=": "zoom-in", f5: "reload", "ctrl+f5": "hard-reload",
  "shift+f5": "hard-reload", f3: "find-next", "shift+f3": "find-previous",
})) chords.set(chord, command);

export function browserShortcut(key: string, ctrl: boolean, alt: boolean, shift: boolean, meta: boolean) {
  if (meta || (ctrl && alt)) return;
  if (ctrl && !shift && /^[1-9]$/.test(key)) return "tab-" + key;
  const chord = (ctrl ? "ctrl+" : alt ? "alt+" : "") + (shift && key !== "+" ? "shift+" : "") + key.toLowerCase();
  return chords.get(chord);
}
