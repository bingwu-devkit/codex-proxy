import { contextBridge, ipcRenderer } from 'electron';
import { ipcChannels, type DesktopApi } from '@codex-proxy/contracts/ipc';

const desktop: DesktopApi = {
  products: {
    list: (filters) => ipcRenderer.invoke(ipcChannels.products.list, filters),
    get: (id) => ipcRenderer.invoke(ipcChannels.products.get, id),
    create: (values) => ipcRenderer.invoke(ipcChannels.products.create, values),
    update: (input) => ipcRenderer.invoke(ipcChannels.products.update, input),
    delete: (id) => ipcRenderer.invoke(ipcChannels.products.delete, id)
  },
  users: {
    list: (filters) => ipcRenderer.invoke(ipcChannels.users.list, filters),
    create: (values) => ipcRenderer.invoke(ipcChannels.users.create, values),
    update: (input) => ipcRenderer.invoke(ipcChannels.users.update, input),
    delete: (id) => ipcRenderer.invoke(ipcChannels.users.delete, id)
  }
};

contextBridge.exposeInMainWorld('desktop', desktop);
