import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, autoUpdater, BrowserWindow, dialog, nativeImage, shell } from 'electron';
import { ipcEvents } from '@codex-proxy/contracts/ipc';
import { getAppInfo } from './app-info';
import { renderBrandIconPng } from './brand-icon';
import { CodexConfigManager } from './codex/config-manager';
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
let isQuitPromptOpen = false;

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
  let configManager: CodexConfigManager;
  let proxyEngine: ProxyEngine;
  let trayManager: TrayManager;
  let updater: AppUpdaterService;
  let isQuittingForUpdate = false;

  const showMainWindow = () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  };

  const syncTray = () => {
    if (!trayManager || !proxyEngine || !configManager) return;
    trayManager.update(proxyEngine.getStatus(), configManager.inspect(), updater?.getState());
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

  const resolveTakeoverBeforeQuit = async (isForUpdate: boolean): Promise<boolean> => {
    if (isQuitting || isQuitPromptOpen) return false;
    const settings = store.getSettings();
    const codexStatus = configManager.inspect();

    if (codexStatus.state !== 'TakenOver') {
      return true;
    }

    if (settings.quitTakeoverPolicy === 'auto_restore') {
      try {
        configManager.restore();
        return true;
      } catch (error) {
        isQuitPromptOpen = true;
        const choice = await dialog.showMessageBox({
          type: 'warning',
          title: isForUpdate
            ? '安装更新前还原 config.toml 遇到冲突'
            : '退出前还原 config.toml 遇到冲突',
          message: '自动还原 Codex 配置失败',
          detail: `${error instanceof Error ? error.message : String(error)}\n\n请选择${isForUpdate ? '安装' : '退出'}方式：`,
          buttons: [
            isForUpdate ? '保留外部修改并继续安装' : '保留外部修改并退出',
            isForUpdate ? '仅还原原始 base_url 并继续安装' : '仅还原原始 base_url 并退出',
            '取消'
          ],
          defaultId: 0,
          cancelId: 2
        });
        isQuitPromptOpen = false;
        if (choice.response === 2) return false;
        if (choice.response === 1) {
          try {
            configManager.resolveConflict({ resolution: 'force_restore' });
          } catch (e) {
            console.error('Force restore failed on quit:', e);
          }
        } else {
          configManager.resolveConflict({ resolution: 'keep_external' });
        }
        return true;
      }
    }

    if (settings.quitTakeoverPolicy === 'prompt') {
      isQuitPromptOpen = true;
      const choice = await dialog.showMessageBox({
        type: 'question',
        title: isForUpdate ? '重启安装 Codex Proxy 更新' : '退出 Codex Proxy',
        message: '当前 ~/.codex/config.toml 仍指向本地代理',
        detail: isForUpdate
          ? '安装更新期间代理将短暂停止。建议先还原原始 base_url 再重启安装，避免安装中途取消导致上游不可达。'
          : '若直接退出而不还原，IDE / Codex 将暂时无法连接上游接口。建议还原原始 base_url 后退出。',
        buttons: [
          isForUpdate ? '还原配置并重启安装' : '还原配置并退出',
          isForUpdate ? '保持接管并重启安装' : '保持接管直接退出',
          '取消'
        ],
        defaultId: 0,
        cancelId: 2
      });
      isQuitPromptOpen = false;
      if (choice.response === 2) return false;
      if (choice.response === 0) {
        try {
          configManager.restore();
        } catch (e) {
          console.error('Restore failed during quit prompt:', e);
        }
      }
      return true;
    }

    return true;
  };

  const cleanupBeforeExit = async () => {
    isQuitting = true;
    updater?.cancelStartupCheck();
    configManager?.stopWatching();
    try {
      await proxyEngine?.stop({ forceAfterMs: 2_000 });
    } catch {
      // ignore stop error during exit
    }
    trayManager?.destroy();
  };

  const requestAppQuit = async () => {
    const canQuit = await resolveTakeoverBeforeQuit(false);
    if (!canQuit) return;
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
      configManager,
      updater,
      getWindow: () => mainWindow,
      openExternal: openExternalHttpsUrl,
      broadcastProfiles,
      broadcastDiscovered,
      broadcastCodexState,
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

  autoUpdater.on('before-quit-for-update', () => {
    isQuittingForUpdate = true;
  });

  app.on('before-quit', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    if (isQuittingForUpdate) {
      void cleanupBeforeExit().then(() => app.quit());
      return;
    }
    void requestAppQuit();
  });

  void app.whenReady().then(async () => {
    app.setAppUserModelId('com.bingwu.codexproxy');
    const dataDir = app.getPath('userData');
    const appInfo = getAppInfo();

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

    updater = new AppUpdaterService({
      appInfo,
      onStateChanged: (state) => {
        sendEventToRenderer(ipcEvents.updaterStateChanged, state);
        syncTray();
      },
      prepareForInstallQuit: () => resolveTakeoverBeforeQuit(true)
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
      onOpenUpdates: openUpdatesViewFromTray,
      onQuitApp: requestAppQuit
    });
    trayManager.init(proxyEngine.getStatus(), configManager.inspect(), updater.getState());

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
