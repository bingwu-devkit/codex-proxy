import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, shell, type BrowserWindow, type WebContents } from 'electron';
import {
  ipcChannels,
  openExternalInputSchema,
  openPathInputSchema,
  type DesktopApi,
  type SystemPathsInfo
} from '@codex-proxy/contracts/ipc';
import { logIdSchema, logQueryInputSchema } from '@codex-proxy/contracts/logs';
import { impersonationProfileSaveSchema, profileIdSchema } from '@codex-proxy/contracts/profiles';
import {
  clientRuleSaveSchema,
  ruleIdSchema,
  ruleReorderSchema,
  ruleTestInputSchema
} from '@codex-proxy/contracts/rules';
import { appSettingsUpdateSchema } from '@codex-proxy/contracts/settings';
import type { AppInfo } from '@codex-proxy/contracts/updater';
import { z } from 'zod';

import { resolveElectronSystemProxy } from './network/system-proxy';
import { testUpstreamConnectivity } from './proxy/outbound-transport';
import {
  computeProfileEffectivePreview,
  evaluateRuleTest,
  validateRuleMatchers
} from './proxy/rules-engine';
import type { ProxyEngine } from './proxy/server';
import type { LogStore } from './storage/log-store';
import type { AppStore } from './storage/store';
import type { AppUpdaterService } from './updater';
import { atomicWriteFileSync } from './utils/atomic-fs';

export interface MainServices {
  dataDir: string;
  appInfo: AppInfo;
  store: AppStore;
  logStore: LogStore;
  proxyEngine: ProxyEngine;
  updater: AppUpdaterService;
  getWindow: () => BrowserWindow | null;
  openExternal: (url: string) => Promise<void>;
  broadcastProfiles: () => void;
  broadcastDiscovered: () => void;
  syncTray: () => void;
}

const optionalSchema = z.unknown().optional();

export function registerIpcHandlers(
  contents: WebContents,
  isRendererUrl: (url: string) => boolean,
  services: MainServices
): void {
  function handle<Input, Result>(
    channel: string,
    schema: { parse: (input: unknown) => Input },
    handler: (input: Input) => Promise<Result> | Result
  ) {
    contents.ipc.handle(channel, async (event, input: unknown) => {
      const frame = event.senderFrame;
      if (!frame || frame !== contents.mainFrame || !isRendererUrl(frame.url)) {
        throw new Error('IPC request from an unexpected frame');
      }
      return handler(schema.parse(input));
    });
  }

  const { store, logStore, proxyEngine, updater } = services;

  const enrichProfiles = () =>
    store.listProfiles().map((p) => ({
      ...p,
      effectivePreview: computeProfileEffectivePreview(p)
    }));

  // ---- Proxy ----
  const proxyApi: DesktopApi['proxy'] = {
    status: async () => proxyEngine.getStatus(),
    start: async () => {
      const status = await proxyEngine.start();
      services.syncTray();
      return status;
    },
    stop: async () => {
      const status = await proxyEngine.stop();
      services.syncTray();
      return status;
    },
    restart: async () => {
      const status = await proxyEngine.restart();
      services.syncTray();
      return status;
    },
    testConnectivity: async () => {
      const target = store.getSettings().upstreamUrl;
      if (!target) {
        throw new Error('请先设置上游地址');
      }
      const check = await testUpstreamConnectivity(target, resolveElectronSystemProxy);
      if (store.getSettings().upstreamUrl !== target) throw new Error('上游地址已变更，请重新测试');
      proxyEngine.setLastConnectivityCheck(check);
      return check;
    }
  };

  handle(ipcChannels.proxy.status, optionalSchema, () => proxyApi.status());
  handle(ipcChannels.proxy.start, optionalSchema, () => proxyApi.start());
  handle(ipcChannels.proxy.stop, optionalSchema, () => proxyApi.stop());
  handle(ipcChannels.proxy.restart, optionalSchema, () => proxyApi.restart());
  handle(ipcChannels.proxy.testConnectivity, optionalSchema, () => proxyApi.testConnectivity());

  // ---- Rules ----
  handle(ipcChannels.rules.list, optionalSchema, () => store.listRules());
  handle(ipcChannels.rules.save, clientRuleSaveSchema, (input) => {
    const check = validateRuleMatchers(input.matchers);
    if (!check.ok) throw new Error(check.error);
    return store.saveRule(input);
  });
  handle(ipcChannels.rules.delete, ruleIdSchema, (id) => {
    store.deleteRule(id);
  });
  handle(ipcChannels.rules.reorder, ruleReorderSchema, ({ orderedIds }) =>
    store.reorderRules(orderedIds)
  );
  handle(ipcChannels.rules.resetBuiltIn, ruleIdSchema, (id) => store.resetBuiltInRule(id));
  handle(ipcChannels.rules.test, ruleTestInputSchema, (input) =>
    evaluateRuleTest(
      input,
      store.listRules(),
      store.listProfiles(),
      store.getSettings().strictBlockUnknownClients
    )
  );
  handle(ipcChannels.rules.discoveredList, optionalSchema, () => store.listDiscoveredClients());
  handle(ipcChannels.rules.dismissDiscovered, ruleIdSchema, (id) => {
    store.dismissDiscoveredClient(id);
    services.broadcastDiscovered();
  });

  // ---- Profiles ----
  handle(ipcChannels.profiles.list, optionalSchema, () => enrichProfiles());
  handle(ipcChannels.profiles.save, impersonationProfileSaveSchema, (input) => {
    const saved = store.saveProfile(input);
    services.broadcastProfiles();
    return { ...saved, effectivePreview: computeProfileEffectivePreview(saved) };
  });
  handle(ipcChannels.profiles.resetLearned, profileIdSchema, (id) => {
    const updated = store.resetProfileLearned(id);
    services.broadcastProfiles();
    return { ...updated, effectivePreview: computeProfileEffectivePreview(updated) };
  });

  // ---- Logs ----
  handle(ipcChannels.logs.query, logQueryInputSchema.partial().optional(), (input) =>
    logStore.query(input ?? {})
  );
  handle(ipcChannels.logs.getDetail, logIdSchema, (id) => logStore.getDetail(id));
  handle(ipcChannels.logs.clear, optionalSchema, () => {
    logStore.clear();
    proxyEngine.emitStatus();
  });
  handle(ipcChannels.logs.buildCurl, logIdSchema, (id) => logStore.buildCurl(id));
  handle(ipcChannels.logs.exportJson, logQueryInputSchema.partial().optional(), async (input) => {
    const entries = logStore.queryDetailsForExport(input ?? {});
    const win = services.getWindow();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const saveOpts = {
      title: '导出请求日志 (已脱敏 JSON)',
      defaultPath: path.join(app.getPath('downloads'), `codex-proxy-logs-${stamp}.json`),
      filters: [{ name: 'JSON 文件', extensions: ['json'] }]
    };
    const result = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);

    if (result.canceled || !result.filePath) {
      return { canceled: true, filePath: null, count: 0 };
    }
    atomicWriteFileSync(result.filePath, `${JSON.stringify(entries, null, 2)}\n`);
    return { canceled: false, filePath: result.filePath, count: entries.length };
  });

  // ---- Settings ----
  handle(ipcChannels.settings.get, optionalSchema, () => store.getSettings());
  handle(ipcChannels.settings.update, appSettingsUpdateSchema, async (patch) => {
    const prev = store.getSettings();
    const next = store.updateSettings(patch);

    if (patch.autoCheckUpdates === false) {
      updater.cancelStartupCheck();
    }

    if (
      patch.logRetentionLimit !== undefined &&
      patch.logRetentionLimit !== prev.logRetentionLimit
    ) {
      logStore.setRetentionLimit(next.logRetentionLimit);
    }

    if (patch.autoLaunch !== undefined && patch.autoLaunch !== prev.autoLaunch) {
      try {
        app.setLoginItemSettings({
          openAtLogin: next.autoLaunch,
          args: next.startMinimizedToTray ? ['--minimized'] : []
        });
      } catch (error) {
        console.warn('Could not update login item settings:', error);
      }
    }

    const listenChanged = next.host !== prev.host || next.port !== prev.port;
    if (next.upstreamUrl !== prev.upstreamUrl) proxyEngine.setLastConnectivityCheck(null);
    const status = proxyEngine.getStatus();
    if (listenChanged && status.running) await proxyEngine.restart();
    else if (next.upstreamUrl && status.state === 'waiting_config' && next.autoStartProxy)
      await proxyEngine.start();
    else proxyEngine.emitStatus();
    services.syncTray();
    return next;
  });

  // ---- System ----
  handle(ipcChannels.system.openPath, openPathInputSchema, async (input) => {
    let targetPath: string;
    if (input.target === 'userData') {
      targetPath = services.dataDir;
    } else {
      targetPath = input.path ?? services.dataDir;
    }

    if (fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      if (stat.isFile()) {
        shell.showItemInFolder(targetPath);
        return;
      }
    } else {
      targetPath = path.dirname(targetPath);
    }

    const err = await shell.openPath(targetPath);
    if (err) {
      throw new Error(`无法打开目录：${err}`);
    }
  });

  handle(ipcChannels.system.openExternal, openExternalInputSchema, async ({ url }) => {
    await services.openExternal(url);
  });

  handle(ipcChannels.system.getPaths, optionalSchema, (): SystemPathsInfo => ({
    userDataDir: services.dataDir,
    logsDir: logStore.getLogsDir()
  }));

  handle(ipcChannels.system.getAppInfo, optionalSchema, (): AppInfo => services.appInfo);

  // ---- Updater ----
  handle(ipcChannels.updater.getState, optionalSchema, () => updater.getState());
  handle(ipcChannels.updater.checkForUpdates, optionalSchema, () => updater.checkForUpdates());
  handle(ipcChannels.updater.downloadUpdate, optionalSchema, () => updater.downloadUpdate());
  handle(ipcChannels.updater.quitAndInstall, optionalSchema, () => updater.quitAndInstall());
}
