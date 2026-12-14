import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  ipcChannels,
  ipcEvents,
  type DesktopApi,
  type Unsubscribe
} from '@codex-proxy/contracts/ipc';

function subscribe<T>(channel: string, cb: (payload: T) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const desktop: DesktopApi = {
  proxy: {
    status: () => ipcRenderer.invoke(ipcChannels.proxy.status),
    start: () => ipcRenderer.invoke(ipcChannels.proxy.start),
    stop: () => ipcRenderer.invoke(ipcChannels.proxy.stop),
    restart: () => ipcRenderer.invoke(ipcChannels.proxy.restart),
    testConnectivity: () => ipcRenderer.invoke(ipcChannels.proxy.testConnectivity)
  },
  rules: {
    list: () => ipcRenderer.invoke(ipcChannels.rules.list),
    save: (input) => ipcRenderer.invoke(ipcChannels.rules.save, input),
    delete: (id) => ipcRenderer.invoke(ipcChannels.rules.delete, id),
    reorder: (orderedIds) => ipcRenderer.invoke(ipcChannels.rules.reorder, { orderedIds }),
    resetBuiltIn: (id) => ipcRenderer.invoke(ipcChannels.rules.resetBuiltIn, id),
    test: (input) => ipcRenderer.invoke(ipcChannels.rules.test, input),
    discoveredList: () => ipcRenderer.invoke(ipcChannels.rules.discoveredList),
    dismissDiscovered: (id) => ipcRenderer.invoke(ipcChannels.rules.dismissDiscovered, id)
  },
  profiles: {
    list: () => ipcRenderer.invoke(ipcChannels.profiles.list),
    save: (input) => ipcRenderer.invoke(ipcChannels.profiles.save, input),
    resetLearned: (id) => ipcRenderer.invoke(ipcChannels.profiles.resetLearned, id)
  },
  logs: {
    query: (input) => ipcRenderer.invoke(ipcChannels.logs.query, input),
    getDetail: (id) => ipcRenderer.invoke(ipcChannels.logs.getDetail, id),
    clear: (includeStats = false) => ipcRenderer.invoke(ipcChannels.logs.clear, includeStats),
    exportJson: (input) => ipcRenderer.invoke(ipcChannels.logs.exportJson, input),
    buildCurl: (id) => ipcRenderer.invoke(ipcChannels.logs.buildCurl, id)
  },
  settings: {
    get: () => ipcRenderer.invoke(ipcChannels.settings.get),
    update: (input) => ipcRenderer.invoke(ipcChannels.settings.update, input)
  },
  system: {
    openPath: (input) => ipcRenderer.invoke(ipcChannels.system.openPath, input),
    openExternal: (input) => ipcRenderer.invoke(ipcChannels.system.openExternal, input),
    getPaths: () => ipcRenderer.invoke(ipcChannels.system.getPaths),
    getAppInfo: () => ipcRenderer.invoke(ipcChannels.system.getAppInfo)
  },
  updater: {
    getState: () => ipcRenderer.invoke(ipcChannels.updater.getState),
    checkForUpdates: () => ipcRenderer.invoke(ipcChannels.updater.checkForUpdates),
    downloadUpdate: () => ipcRenderer.invoke(ipcChannels.updater.downloadUpdate),
    quitAndInstall: () => ipcRenderer.invoke(ipcChannels.updater.quitAndInstall)
  },
  events: {
    onProxyStatusChanged: (cb) => subscribe(ipcEvents.proxyStatusChanged, cb),
    onDiscoveredUpdated: (cb) => subscribe(ipcEvents.rulesDiscoveredUpdated, cb),
    onProfilesUpdated: (cb) => subscribe(ipcEvents.profilesUpdated, cb),
    onLogEntryAdded: (cb) => subscribe(ipcEvents.logsEntryAdded, cb),
    onLogEntryUpdated: (cb) => subscribe(ipcEvents.logsEntryUpdated, cb),
    onTrayMinimizedHint: (cb) => subscribe(ipcEvents.trayMinimizedHint, cb),
    onUpdaterStateChanged: (cb) => subscribe(ipcEvents.updaterStateChanged, cb),
    onOpenUpdatesView: (cb) => subscribe(ipcEvents.openUpdatesView, cb)
  }
};

contextBridge.exposeInMainWorld('desktop', desktop);
