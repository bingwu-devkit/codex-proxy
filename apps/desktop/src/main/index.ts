import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, nativeImage, shell } from 'electron';
import { ipcEvents } from '@codex-proxy/contracts/ipc';
import { renderBrandIconPng } from './brand-icon';
import { CodexConfigManager } from './codex/config-manager';
import { registerIpcHandlers } from './ipc';
import { resolveElectronSystemProxy } from './network/system-proxy';
import { computeProfileEffectivePreview } from './proxy/rules-engine';
import { ProxyEngine } from './proxy/server';
import { LogStore } from './storage/log-store';
import { AppStore } from './storage/store';
import { TrayManager } from './tray';

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;
let isQuitPromptOpen = false;

function openExternal(url: string) {
  if (URL.parse(url)?.protocol !== 'https:') return;
  void shell.openExternal(url).catch((error: unknown) => console.error(error));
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
  let configManager: CodexConfigManager;
  let proxyEngine: ProxyEngine;
  let trayManager: TrayManager;

  const showMainWindow = () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  };

  const syncTray = () => {
    if (!trayManager || !proxyEngine || !configManager) return;
    trayManager.update(proxyEngine.getStatus(), configManager.inspect());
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

  const broadcastCodexState = () => {
    const status = configManager.inspect();
    sendEventToRenderer(ipcEvents.codexConfigStateChanged, status);
    proxyEngine?.emitStatus();
    syncTray();
  };

  const performFinalQuit = async () => {
    isQuitting = true;
    configManager?.stopWatching();
    try {
      await proxyEngine?.stop();
    } catch {
      // ignore stop error during exit
    }
    trayManager?.destroy();
    app.quit();
  };

  const requestAppQuit = async () => {
    if (isQuitting || isQuitPromptOpen) return;
    const settings = store.getSettings();
    const codexStatus = configManager.inspect();

    if (codexStatus.state === 'TakenOver') {
      if (settings.quitTakeoverPolicy === 'auto_restore') {
        try {
          configManager.restore();
          await performFinalQuit();
          return;
        } catch (error) {
          isQuitPromptOpen = true;
          const choice = await dialog.showMessageBox({
            type: 'warning',
            title: '退出前还原 config.toml 遇到冲突',
            message: '自动还原 Codex 配置失败',
            detail: `${error instanceof Error ? error.message : String(error)}\n\n请选择退出方式：`,
            buttons: ['保留外部修改并退出', '仅还原原始 base_url 并退出', '取消退出'],
            defaultId: 0,
            cancelId: 2
          });
          isQuitPromptOpen = false;
          if (choice.response === 2) return;
          if (choice.response === 1) {
            try {
              configManager.resolveConflict({ resolution: 'force_restore' });
            } catch (e) {
              console.error('Force restore failed on quit:', e);
            }
          } else {
            configManager.resolveConflict({ resolution: 'keep_external' });
          }
          await performFinalQuit();
          return;
        }
      }

      if (settings.quitTakeoverPolicy === 'prompt') {
        isQuitPromptOpen = true;
        const choice = await dialog.showMessageBox({
          type: 'question',
          title: '退出 Codex Proxy',
          message: '当前 ~/.codex/config.toml 仍指向本地代理',
          detail:
            '若直接退出而不还原，IDE / Codex 将暂时无法连接上游接口。建议还原原始 base_url 后退出。',
          buttons: ['还原配置并退出', '保持接管直接退出', '取消'],
          defaultId: 0,
          cancelId: 2
        });
        isQuitPromptOpen = false;
        if (choice.response === 2) return;
        if (choice.response === 0) {
          try {
            configManager.restore();
          } catch (e) {
            console.error('Restore failed during quit prompt:', e);
          }
        }
        await performFinalQuit();
        return;
      }
    }

    await performFinalQuit();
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
      store,
      logStore,
      proxyEngine,
      configManager,
      getWindow: () => mainWindow,
      broadcastProfiles,
      broadcastDiscovered,
      broadcastCodexState,
      syncTray
    });

    window.webContents.setWindowOpenHandler(({ url }) => {
      openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event) => {
      if (isRendererUrl(event.url)) return;
      event.preventDefault();
      openExternal(event.url);
    });
    window.webContents.on('will-redirect', (event) => {
      if (!isRendererUrl(event.url)) event.preventDefault();
    });

    window.on('focus', () => {
      broadcastCodexState();
    });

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

  app.on('second-instance', () => {
    showMainWindow();
  });

  app.on('before-quit', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      void requestAppQuit();
    }
  });

  void app.whenReady().then(async () => {
    app.setAppUserModelId('com.bingwu.codexproxy');
    const dataDir = app.getPath('userData');

    store = new AppStore(dataDir);
    const settings = store.getSettings();
    logStore = new LogStore(dataDir, settings.logRetentionLimit);

    configManager = new CodexConfigManager(dataDir, store, (status) => {
      sendEventToRenderer(ipcEvents.codexConfigStateChanged, status);
      proxyEngine?.emitStatus();
      syncTray();
    });

    proxyEngine = new ProxyEngine(store, logStore, {
      getForwardTarget: () => configManager.getForwardTarget(),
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

    configManager.startWatching();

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
      onTakeoverConfig: async () => {
        try {
          configManager.takeover();
          if (
            proxyEngine.getStatus().state === 'waiting_config' &&
            configManager.getForwardTarget()
          ) {
            await proxyEngine.start();
          } else {
            proxyEngine.emitStatus();
          }
        } catch (error) {
          console.error('Tray takeover failed:', error);
          showMainWindow();
        }
        syncTray();
      },
      onRestoreConfig: async () => {
        try {
          configManager.restore();
        } catch (error) {
          console.error('Tray restore failed:', error);
          showMainWindow();
        }
        syncTray();
      },
      onQuitApp: requestAppQuit
    });
    trayManager.init(proxyEngine.getStatus(), configManager.inspect());

    const launchedMinimized =
      process.argv.includes('--minimized') || settings.startMinimizedToTray;
    createWindow(launchedMinimized);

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
