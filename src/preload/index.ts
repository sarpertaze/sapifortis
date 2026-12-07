import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { channels, type SapifortisBridge } from '../shared/contracts';

const api: SapifortisBridge = {
  getState: (scope) => ipcRenderer.invoke(channels.getState, scope),
  invoke: (action) => ipcRenderer.invoke(channels.action, action),
  async attachAiVision(file, kind) {
    if (kind !== 'image' && kind !== 'projector') return { ok: false };
    if (file === null && kind === 'image') return ipcRenderer.invoke(channels.aiVision, kind, null);
    if (file === null) return { ok: false };
    let path: string;
    try { path = webUtils.getPathForFile(file); } catch { return { ok: false }; }
    return path ? ipcRenderer.invoke(channels.aiVision, kind, path) : { ok: false };
  },
  subscribe(callback) {
    const receive = (_event: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]) => callback(value);
    ipcRenderer.on(channels.update, receive);
    return () => ipcRenderer.removeListener(channels.update, receive);
  },
  layout: (rect) => ipcRenderer.send(channels.layout, rect),
  onFocus(callback) {
    const receive = (_event: Electron.IpcRendererEvent, target: Parameters<typeof callback>[0]) => callback(target);
    ipcRenderer.on(channels.focus, receive);
    return () => ipcRenderer.removeListener(channels.focus, receive);
  },
  onAiToken(callback) {
    const receive = (_event: Electron.IpcRendererEvent, token: Parameters<typeof callback>[0]) => callback(token);
    ipcRenderer.on(channels.aiToken, receive);
    return () => ipcRenderer.removeListener(channels.aiToken, receive);
  },
  onAiSelection(callback) {
    const receive = (_event: Electron.IpcRendererEvent, selection: Parameters<typeof callback>[0]) => callback(selection);
    ipcRenderer.on(channels.aiSelection, receive);
    return () => ipcRenderer.removeListener(channels.aiSelection, receive);
  },
};

contextBridge.exposeInMainWorld('sapifortis', api);
