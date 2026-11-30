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
    syncPortToCodex: () => ipcRenderer.invoke(ipcChannels.proxy.syncPortToCodex)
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
    delete: (id) => ipcRenderer.invoke(ipcChannels.profiles.delete, id),
    resetLearned: (id) => ipcRenderer.invoke(ipcChannels.profiles.resetLearned, id)
  },
  upstreams: {
    list: () => ipcRenderer.invoke(ipcChannels.upstreams.list),
    save: (input) => ipcRenderer.invoke(ipcChannels.upstreams.save, input),
    delete: (id) => ipcRenderer.invoke(ipcChannels.upstreams.delete, id),
    setActive: (id) => ipcRenderer.invoke(ipcChannels.upstreams.setActive, id),
    test: (input) => ipcRenderer.invoke(ipcChannels.upstreams.test, input)
  },
  codexConfig: {
    inspect: () => ipcRenderer.invoke(ipcChannels.codexConfig.inspect),
    setPath: (input) => ipcRenderer.invoke(ipcChannels.codexConfig.setPath, input),
    takeover: (input) => ipcRenderer.invoke(ipcChannels.codexConfig.takeover, input),
    restore: () => ipcRenderer.invoke(ipcChannels.codexConfig.restore),
    writeActiveUpstream: () => ipcRenderer.invoke(ipcChannels.codexConfig.writeActiveUpstream),
    resolveConflict: (input) => ipcRenderer.invoke(ipcChannels.codexConfig.resolveConflict, input),
    listBackups: () => ipcRenderer.invoke(ipcChannels.codexConfig.listBackups),
    previewBackup: (id) => ipcRenderer.invoke(ipcChannels.codexConfig.previewBackup, id),
    rollbackBackup: (id) => ipcRenderer.invoke(ipcChannels.codexConfig.rollbackBackup, id)
  },
  logs: {
    query: (input) => ipcRenderer.invoke(ipcChannels.logs.query, input),
    getDetail: (id) => ipcRenderer.invoke(ipcChannels.logs.getDetail, id),
    clear: () => ipcRenderer.invoke(ipcChannels.logs.clear),
    exportJson: (input) => ipcRenderer.invoke(ipcChannels.logs.exportJson, input),
    buildCurl: (id) => ipcRenderer.invoke(ipcChannels.logs.buildCurl, id)
  },
  settings: {
    get: () => ipcRenderer.invoke(ipcChannels.settings.get),
    update: (input) => ipcRenderer.invoke(ipcChannels.settings.update, input)
  },
  system: {
    openPath: (input) => ipcRenderer.invoke(ipcChannels.system.openPath, input),
    pickConfigFile: () => ipcRenderer.invoke(ipcChannels.system.pickConfigFile),
    getPaths: () => ipcRenderer.invoke(ipcChannels.system.getPaths)
  },
  events: {
    onProxyStatusChanged: (cb) => subscribe(ipcEvents.proxyStatusChanged, cb),
    onDiscoveredUpdated: (cb) => subscribe(ipcEvents.rulesDiscoveredUpdated, cb),
    onProfilesUpdated: (cb) => subscribe(ipcEvents.profilesUpdated, cb),
    onUpstreamsUpdated: (cb) => subscribe(ipcEvents.upstreamsUpdated, cb),
    onCodexConfigStateChanged: (cb) => subscribe(ipcEvents.codexConfigStateChanged, cb),
    onLogEntryAdded: (cb) => subscribe(ipcEvents.logsEntryAdded, cb),
    onLogEntryUpdated: (cb) => subscribe(ipcEvents.logsEntryUpdated, cb),
    onTrayMinimizedHint: (cb) => subscribe(ipcEvents.trayMinimizedHint, cb)
  }
};

contextBridge.exposeInMainWorld('desktop', desktop);
