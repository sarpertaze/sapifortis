import { ipcRenderer, webUtils } from 'electron';

// Keep file uploads and ordinary page drag gestures intact. No path or IPC API is exposed to the page.
if (process.isMainFrame) {
  const upload = (event: DragEvent) => event.composedPath().some(node =>
    node instanceof HTMLInputElement && node.type === 'file');
  window.addEventListener('dragover', event => {
    if (event.isTrusted && event.dataTransfer?.types.includes('Files') && !upload(event)) event.preventDefault();
  }, true);
  window.addEventListener('drop', event => {
    if (!event.isTrusted || !event.dataTransfer || upload(event)) return;
    const file = event.dataTransfer.files[0];
    if (!file || !/\.html?$/i.test(file.name)) return;
    const path = webUtils.getPathForFile(file);
    if (!path) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    ipcRenderer.send('sapifortis:html-drop', path);
  }, true);
}
