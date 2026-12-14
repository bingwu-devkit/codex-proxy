import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, nativeImage, shell } from 'electron';
import { ipcEvents } from '@codex-proxy/contracts/ipc';
import { getAppInfo } from './app-info';
import { renderBrandIconPng } from './brand-icon';
import { registerIpcHandlers } from './ipc';
import { resolveElectronSystemProxy } from './network/system-proxy';
import { computeProfileEffectivePreview } from './proxy/rules-engine';
import { ProxyEngine } from './proxy/server';
import { LogStore } from './storage/log-store';
import { AppStore } from './storage/store';
import { TrayManager } from './tray';
import { AppUpdaterService } from './updater';

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

async function openExternalHttpsUrl(url: string): Promise<void> {
  const parsed = URL.parse(url);
  if (!parsed || parsed.protocol !== 'https:') {
    throw new Error('仅允许在外部浏览器打开 HTTPS 链接');
  }
  await shell.openExternal(parsed.href);
}

function openExternalSafe(url: string) {
  void openExternalHttpsUrl(url).catch((error: unknown) => console.error(error));
}

function sendEventToRenderer(channel: string, payload?: unknown) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

// Enforce single instance lock (PRD 4.7)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  let store: AppStore;
  let logStore: LogStore;
  let proxyEngine: ProxyEngine;
  let trayManager: TrayManager;
  let updater: AppUpdaterService;

  const showMainWindow = () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  };

  const syncTray = () => {
    if (!trayManager || !proxyEngine) return;
    trayManager.update(proxyEngine.getStatus(), updater?.getState());
  };

  const broadcastProfiles = () => {
    const profiles = store.listProfiles().map((p) => ({
      ...p,
      effectivePreview: computeProfileEffectivePreview(p)
    }));
    sendEventToRenderer(ipcEvents.profilesUpdated, profiles);
  };

  const broadcastDiscovered = () => {
    sendEventToRenderer(ipcEvents.rulesDiscoveredUpdated, store.listDiscoveredClients());
  };

  const cleanupBeforeExit = async () => {
    isQuitting = true;
    updater?.cancelStartupCheck();
    try {
      await proxyEngine?.stop({ forceAfterMs: 2_000 });
    } catch {
      // ignore stop error during exit
    }
    trayManager?.destroy();
  };

  const requestAppQuit = async () => {
    if (isQuitting) return;
    await cleanupBeforeExit();
    app.quit();
  };

  const createWindow = (startHidden: boolean) => {
    const rendererFile = join(__dirname, '../renderer/index.html');
    const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
    const rendererUrl = new URL(devUrl ?? pathToFileURL(rendererFile));

    function isRendererUrl(url: string): boolean {
      const candidate = URL.parse(url);
      if (!candidate) return false;
      candidate.hash = '';
      return candidate.href === rendererUrl.href;
    }

    const windowIcon = nativeImage.createFromBuffer(renderBrandIconPng(128));

    const window = new BrowserWindow({
      width: 1360,
      height: 860,
      minWidth: 1024,
      minHeight: 680,
      show: false,
      title: 'Codex Proxy',
      icon: windowIcon,
      autoHideMenuBar: true,
      backgroundColor: '#2E2936',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    mainWindow = window;

    registerIpcHandlers(window.webContents, isRendererUrl, {
      dataDir: app.getPath('userData'),
      appInfo: getAppInfo(),
      store,
      logStore,
      proxyEngine,
      updater,
      getWindow: () => mainWindow,
      openExternal: openExternalHttpsUrl,
      broadcastProfiles,
      broadcastDiscovered,
      syncTray
    });

    window.webContents.setWindowOpenHandler(({ url }) => {
      openExternalSafe(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event) => {
      if (isRendererUrl(event.url)) return;
      event.preventDefault();
      openExternalSafe(event.url);
    });
    window.webContents.on('will-redirect', (event) => {
      if (!isRendererUrl(event.url)) event.preventDefault();
    });

    window.on('focus', () => {});

    window.on('close', (event) => {
      if (isQuitting) return;
      const settings = store.getSettings();
      if (settings.closeBehavior === 'minimize_to_tray') {
        event.preventDefault();
        window.hide();
        if (!settings.hasShownTrayHint) {
          store.updateSettings({ hasShownTrayHint: true });
          sendEventToRenderer(ipcEvents.trayMinimizedHint);
        }
        return;
      }
      event.preventDefault();
      void requestAppQuit();
    });

    window.once('ready-to-show', () => {
      if (!startHidden) {
        window.show();
      }
    });

    const load = devUrl ? window.loadURL(devUrl) : window.loadFile(rendererFile);
    void load.catch((error: unknown) => console.error(error));
  };

  const openUpdatesViewFromTray = () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow(false);
      mainWindow?.webContents.once('did-finish-load', () => {
        sendEventToRenderer(ipcEvents.openUpdatesView);
      });
    } else {
      showMainWindow();
      sendEventToRenderer(ipcEvents.openUpdatesView);
    }

    const currentStatus = updater.getState().status;
    if (
      updater.isSupported() &&
      (currentStatus === 'idle' || currentStatus === 'not-available' || currentStatus === 'error')
    ) {
      void updater.checkForUpdates();
    }
  };

  app.on('second-instance', () => {
    showMainWindow();
  });

  app.on('before-quit', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    void requestAppQuit();
  });

  void app.whenReady().then(async () => {
    app.setAppUserModelId('com.bingwu.codexproxy');
    const dataDir = app.getPath('userData');
    const appInfo = getAppInfo();

    store = new AppStore(dataDir);
    const settings = store.getSettings();
    logStore = new LogStore(dataDir, settings.logRetentionLimit);

    proxyEngine = new ProxyEngine(store, logStore, {
      onStatusChanged: (status) => {
        sendEventToRenderer(ipcEvents.proxyStatusChanged, status);
        syncTray();
      },
      onLogAdded: (entry) => {
        sendEventToRenderer(ipcEvents.logsEntryAdded, entry);
      },
      onLogUpdated: (entry) => {
        sendEventToRenderer(ipcEvents.logsEntryUpdated, entry);
      },
      onDiscoveredUpdated: (clients) => {
        sendEventToRenderer(ipcEvents.rulesDiscoveredUpdated, clients);
      },
      onProfileLearned: () => {
        broadcastProfiles();
      },
      resolveSystemProxy: resolveElectronSystemProxy
    });

    updater = new AppUpdaterService({
      appInfo,
      onStateChanged: (state) => {
        sendEventToRenderer(ipcEvents.updaterStateChanged, state);
        syncTray();
      }
    });

    if (settings.autoStartProxy) {
      await proxyEngine.start();
    }

    trayManager = new TrayManager({
      onShowWindow: showMainWindow,
      onStartProxy: async () => {
        await proxyEngine.start();
        syncTray();
      },
      onStopProxy: async () => {
        await proxyEngine.stop();
        syncTray();
      },
      onOpenUpdates: openUpdatesViewFromTray,
      onQuitApp: requestAppQuit
    });
    trayManager.init(proxyEngine.getStatus(), updater.getState());

    const launchedMinimized = process.argv.includes('--minimized') || settings.startMinimizedToTray;
    createWindow(launchedMinimized);

    updater.scheduleStartupCheck(settings.autoCheckUpdates, 5_000);

    app.on('activate', () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow(false);
      } else {
        showMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (isQuitting && process.platform !== 'darwin') {
      app.quit();
    }
  });
}
