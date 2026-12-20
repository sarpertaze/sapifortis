import './html-drop';
import { contextBridge, ipcRenderer } from 'electron';
import { isBridgeAction, isBridgeChannel, type SapifortisBridge } from '../shared/bridge';

const bridge: SapifortisBridge = {
  invoke(action, payload = {}) {
    if (!isBridgeAction(action)) return Promise.reject(new Error('Unknown Sapifortis action'));
    return ipcRenderer.invoke('sapifortis:invoke', action, payload);
  },
  on(channel, callback) {
    if (!isBridgeChannel(channel) || typeof callback !== 'function') throw new Error('Unknown Sapifortis event');
    const name = `sapifortis:event:${channel}`;
    const listener = (_event: unknown, value: Parameters<typeof callback>[0]) => callback(value);
    ipcRenderer.on(name, listener);
    return () => ipcRenderer.removeListener(name, listener);
  },
};

contextBridge.exposeInMainWorld('sapifortis', Object.freeze(bridge));
