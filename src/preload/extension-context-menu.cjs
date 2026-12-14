// This preload runs only in extension origins registered for a regular browser profile.
const { contextBridge, ipcRenderer } = require('electron');

const channel = 'sapifortis:extension-compat';
const calls = `${channel}:call`;
const clicks = `${channel}:click`;
const installs = `${channel}:installed`;
const auxiliaryEvents = `${channel}:auxiliary`;
const browserEvents = `${channel}:browser-event`;
const endpoint = '__sapifortisExtensionCompat';

function install(capabilities) {
  const chrome = globalThis.chrome;
  const client = globalThis.__sapifortisExtensionCompat;
  if (!chrome?.runtime?.id || !client) return;
  let commandGesture;

  function callbackError(callback, message) {
    if (typeof callback !== 'function') throw new Error(message);
    queueMicrotask(() => {
      const runtime = chrome.runtime;
      const descriptor = Object.getOwnPropertyDescriptor(runtime, 'lastError');
      if (descriptor && !descriptor.configurable) {
        callback();
        return;
      }
      Object.defineProperty(runtime, 'lastError', { configurable: true, value: { message } });
      try { callback(); }
      finally {
        if (descriptor) Object.defineProperty(runtime, 'lastError', descriptor);
        else delete runtime.lastError;
      }
    });
  }

  function sync(method, args) {
    const reply = client.sync(method, args);
    if (!reply?.ok) throw new Error(reply?.error ?? 'The browser rejected the extension action.');
    return reply.value;
  }

  function change(method, args, callback, apply) {
    const promise = client.call(method, args, commandGesture).then((reply) => {
      if (!reply?.ok) throw new Error(reply?.error ?? 'The browser rejected the extension action.');
      if (typeof reply.closeAcknowledgement === 'string') {
        // Let the extension finish the close callback's promise continuations before dispatching another command.
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          port1.close();
          port2.close();
          void client.call('browserEvents.panelCloseAcknowledged', [reply.closeAcknowledgement]).catch(() => {});
        };
        port2.postMessage(null);
      }
      apply?.();
      return reply.value;
    });
    if (typeof callback !== 'function') return promise;
    promise.then((value) => callback(value), (error) => callbackError(callback, error.message));
  }

  if (capabilities.installEvents && chrome.runtime.onInstalled && typeof client.subscribeInstall === 'function') {
    const event = chrome.runtime.onInstalled;
    const add = event.addListener.bind(event);
    const remove = event.removeListener.bind(event);
    const has = event.hasListener.bind(event);
    const subscriptions = new Map();
    Object.defineProperties(event, {
      addListener: { value(listener) {
        if (typeof listener !== 'function') { add(listener); return; }
        if (subscriptions.has(listener)) return;
        if (subscriptions.size >= 96) throw new Error('Too many extension install listeners.');
        const received = new Set();
        const deliver = (details) => {
          const reason = details?.reason;
          if (reason === 'install' || reason === 'update') {
            const key = `${reason}:${details.previousVersion ?? ''}`;
            if (received.has(key)) return;
            received.add(key);
          }
          listener(details);
        };
        add(deliver);
        subscriptions.set(listener, deliver);
      } },
      removeListener: { value(listener) {
        remove(subscriptions.get(listener) ?? listener);
        subscriptions.delete(listener);
      } },
      hasListener: { value(listener) { return has(subscriptions.get(listener) ?? listener); } },
    });
    client.subscribeInstall((details) => {
      for (const deliver of subscriptions.values()) queueMicrotask(() => deliver(details));
    });
  }

  if (capabilities.sidePanelPort && chrome.runtime.onConnect) {
    const event = chrome.runtime.onConnect;
    const add = event.addListener.bind(event);
    const remove = event.removeListener.bind(event);
    const has = event.hasListener.bind(event);
    const subscriptions = new Map();
    Object.defineProperties(event, {
      addListener: { value(listener) {
        if (typeof listener !== 'function') { add(listener); return; }
        if (subscriptions.has(listener)) return;
        const deliver = (port) => {
          const source = port.sender;
          const kernel = capabilities.kernelPort && port.name.startsWith(capabilities.kernelPort);
          if ((!kernel && port.name !== capabilities.sidePanelPort) || !source?.tab) { listener(port); return; }
          let panel = false;
          try {
            panel = sync(kernel ? 'runtime.kernelPortSender' : 'runtime.sidePanelPortSender', [port.name, { tabId: source.tab.id, frameId: source.frameId,
              id: source.id, url: source.url, origin: source.origin, documentId: source.documentId,
              documentLifecycle: source.documentLifecycle }]);
          } catch { /* An unknown source keeps its original browser metadata. */ }
          if (!panel) { listener(port); return; }
          const { tab: _stockTab, ...sender } = source;
          listener({ sender, name: port.name, onMessage: port.onMessage, onDisconnect: port.onDisconnect,
            disconnect: port.disconnect.bind(port), postMessage: port.postMessage.bind(port) });
        };
        add(deliver);
        subscriptions.set(listener, deliver);
      } },
      removeListener: { value(listener) {
        remove(subscriptions.get(listener) ?? listener);
        subscriptions.delete(listener);
      } },
      hasListener: { value(listener) { return has(subscriptions.get(listener) ?? listener); } },
    });
  }

  if (capabilities.contextMenus && !chrome.contextMenus) {
    const listeners = new Set();
    const itemCallbacks = new Map();
    const parents = new Map();
    const onClicked = Object.freeze({
      addListener(listener) { if (typeof listener === 'function' && listeners.size < 96) listeners.add(listener); },
      removeListener(listener) { listeners.delete(listener); },
      hasListener(listener) { return listeners.has(listener); },
      hasListeners() { return listeners.size > 0; },
    });
    const checkedCallback = (value) => {
      if (value === undefined) return;
      if (typeof value !== 'function' || !globalThis.document) throw new Error('Use contextMenus.onClicked in an extension service worker.');
      return value;
    };
    const remove = (id) => {
      itemCallbacks.delete(id);
      parents.delete(id);
      for (const [child, parent] of parents) if (parent === id) remove(child);
    };
    client.subscribe((info, tab) => {
      const handler = itemCallbacks.get(info.menuItemId);
      if (handler) queueMicrotask(() => handler(info, tab));
      for (const listener of listeners) queueMicrotask(() => listener(info, tab));
    });
    Object.defineProperty(chrome, 'contextMenus', { value: Object.freeze({
      onClicked,
      create(properties, callback) {
        const { onclick, ...item } = properties;
        const handler = checkedCallback(onclick);
        try {
          const id = sync('contextMenus.create', [item]);
          if (handler) itemCallbacks.set(id, handler);
          if (item.parentId !== undefined) parents.set(id, item.parentId);
          if (typeof callback === 'function') queueMicrotask(() => callback());
          return id;
        } catch (error) {
          callbackError(callback, error.message);
          return item.id;
        }
      },
      update(id, properties, callback) {
        const { onclick, ...item } = properties;
        const handler = checkedCallback(onclick);
        return change('contextMenus.update', [id, item], callback, () => {
          if (handler) itemCallbacks.set(id, handler);
          if (item.parentId !== undefined) parents.set(id, item.parentId);
        });
      },
      remove(id, callback) { return change('contextMenus.remove', [id], callback, () => remove(id)); },
      removeAll(callback) {
        return change('contextMenus.removeAll', [], callback, () => { itemCallbacks.clear(); parents.clear(); });
      },
    }) });
  }

  if (capabilities.tabs) {
    if (!chrome.tabs) Object.defineProperty(chrome, 'tabs', { value: {} });
    if (typeof chrome.tabs.getCurrent !== 'function') Object.defineProperty(chrome.tabs, 'getCurrent', {
      value(callback) { return change('tabs.getCurrent', [], callback); },
    });
    if (capabilities.createTab && typeof chrome.tabs.create !== 'function') Object.defineProperty(chrome.tabs, 'create', {
      value(properties, callback) { return change('tabs.create', [properties], callback); },
    });
    if (capabilities.tabLookup) {
      for (const name of ['get', 'query']) Object.defineProperty(chrome.tabs, name, { value: method(`tabs.${name}`) });
    }
  }

  function method(name) {
    return (...args) => {
      const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined;
      return change(name, args, callback);
    };
  }
  if (capabilities.commands || capabilities.windows || capabilities.webNavigation || capabilities.downloads || capabilities.sidePanel) {
    const browserListeners = new Map();
    const event = (name) => {
      const listeners = new Map();
      browserListeners.set(name, listeners);
      return Object.freeze({
        addListener(listener, filter) {
          if (typeof listener !== 'function') throw new TypeError('Provide a browser event listener.');
          if (listeners.has(listener)) return;
          if (listeners.size >= 96) throw new Error('Too many browser event listeners.');
          const savedFilter = filter === undefined ? null : structuredClone(filter);
          sync('browserEvents.add', [name, savedFilter]);
          listeners.set(listener, savedFilter);
        },
        removeListener(listener) {
          if (!listeners.has(listener)) return;
          sync('browserEvents.remove', [name, listeners.get(listener)]);
          listeners.delete(listener);
        },
        hasListener(listener) { return listeners.has(listener); },
        hasListeners() { return listeners.size > 0; },
      });
    };
    client.subscribeBrowser((name, args, proof) => {
      const listeners = browserListeners.get(name);
      if (!listeners) return;
      for (const [listener, filter] of listeners) {
        if (filter) {
          let url;
          try { url = new URL(args[0]?.url); } catch { continue; }
          if (!filter.url.some((item) => (!item.hostEquals || url.hostname === item.hostEquals.toLowerCase()) &&
              (!item.urlPrefix || url.href.startsWith(item.urlPrefix)))) continue;
        }
        queueMicrotask(() => {
          commandGesture = proof;
          try { listener(...args); }
          finally { commandGesture = undefined; }
        });
      }
    });
    if (capabilities.windows && !chrome.windows) Object.defineProperty(chrome, 'windows', { value: Object.freeze({
      get: method('windows.get'), getAll: method('windows.getAll'), getCurrent: method('windows.getCurrent'),
      onFocusChanged: event('windows.onFocusChanged'), WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2,
    }) });
    if (capabilities.webNavigation && !chrome.webNavigation) Object.defineProperty(chrome, 'webNavigation', { value: Object.freeze({
      ...(capabilities.readNavigation ? {
        getFrame: method('webNavigation.getFrame'), getAllFrames: method('webNavigation.getAllFrames'),
      } : {}),
      onCommitted: event('webNavigation.onCommitted'), onCompleted: event('webNavigation.onCompleted'),
      onCreatedNavigationTarget: event('webNavigation.onCreatedNavigationTarget'),
    }) });
    if (capabilities.downloads && !chrome.downloads) Object.defineProperty(chrome, 'downloads', { value: Object.freeze({
      onCreated: event('downloads.onCreated'), onChanged: event('downloads.onChanged'),
    }) });
    if (capabilities.commands && !chrome.commands) Object.defineProperty(chrome, 'commands', { value: Object.freeze({
      onCommand: event('commands.onCommand'),
    }) });
    if (capabilities.sidePanel && !chrome.sidePanel) {
      const methods = ['open', 'close', 'setOptions', 'getOptions', 'setPanelBehavior', 'getPanelBehavior'];
      const sidePanel = Object.fromEntries(methods.map((name) => [name, method(`sidePanel.${name}`)]));
      Object.defineProperty(chrome, 'sidePanel', { value: Object.freeze({ ...sidePanel,
        onOpened: event('sidePanel.onOpened'), onClosed: event('sidePanel.onClosed'),
      }) });
    }
  }
  if (capabilities.history && !chrome.history) {
    Object.defineProperty(chrome, 'history', { value: Object.freeze({ search: method('history.search') }) });
  }
  if (capabilities.bookmarks && !chrome.bookmarks) {
    Object.defineProperty(chrome, 'bookmarks', { value: Object.freeze({
      get: method('bookmarks.get'), getTree: method('bookmarks.getTree'),
    }) });
  }
  if (capabilities.debugger && !chrome.debugger) {
    const handlers = new Map([['onEvent', new Set()], ['onDetach', new Set()]]);
    const buildEvent = (name) => {
      const listeners = handlers.get(name);
      return Object.freeze({
        addListener(listener) { if (typeof listener === 'function' && listeners.size < 96) listeners.add(listener); },
        removeListener(listener) { listeners.delete(listener); },
        hasListener(listener) { return listeners.has(listener); },
        hasListeners() { return listeners.size > 0; },
      });
    };
    client.subscribeDebugger((event, args) => {
      for (const listener of handlers.get(event) ?? []) queueMicrotask(() => listener(...args));
    });
    Object.defineProperty(chrome, 'debugger', { value: Object.freeze({
      attach: method('debugger.attach'), detach: method('debugger.detach'), getTargets: method('debugger.getTargets'),
      sendCommand: method('debugger.sendCommand'), onEvent: buildEvent('onEvent'), onDetach: buildEvent('onDetach'),
    }) });
  }
}

const boot = ipcRenderer.sendSync(channel, 'bootstrap', []);
if (boot?.ok) {
  let subscriber;
  let installSubscriber;
  let debuggerSubscriber;
  let browserSubscriber;
  const browserEventEnabled = boot.value.commands || boot.value.windows || boot.value.webNavigation || boot.value.downloads || boot.value.sidePanel;
  ipcRenderer.on(clicks, (_event, info, tab) => subscriber?.(info, tab));
  if (boot.value.installEvents) ipcRenderer.on(installs, (_event, details) => installSubscriber?.(details));
  if (boot.value.debugger) ipcRenderer.on(auxiliaryEvents, (_event, event, args) => debuggerSubscriber?.(event, args));
  if (browserEventEnabled) ipcRenderer.on(browserEvents, (_event, event, args, proof) => browserSubscriber?.(event, args, proof));
  contextBridge.exposeInMainWorld(endpoint, {
    sync: (method, args) => ipcRenderer.sendSync(channel, method, args),
    call: (method, args, proof) => ipcRenderer.invoke(calls, method, args,
      typeof proof === 'string' ? proof : globalThis.navigator?.userActivation?.isActive === true),
    subscribe(callback) { subscriber ??= callback; },
    ...(boot.value.installEvents ? { subscribeInstall(callback) { installSubscriber ??= callback; } } : {}),
    ...(boot.value.debugger ? { subscribeDebugger(callback) { debuggerSubscriber ??= callback; } } : {}),
    ...(browserEventEnabled ? { subscribeBrowser(callback) { browserSubscriber ??= callback; } } : {}),
  });
  contextBridge.executeInMainWorld({ func: install, args: [boot.value] });
}
