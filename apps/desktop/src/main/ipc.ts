import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, shell, type BrowserWindow, type WebContents } from 'electron';
import {
  codexBackupIdSchema,
  codexResolveConflictInputSchema,
  codexSetPathInputSchema,
  codexTakeoverInputSchema
} from '@codex-proxy/contracts/codex-config';
import {
  ipcChannels,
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
import {
  upstreamIdSchema,
  upstreamSaveSchema,
  upstreamTestInputSchema
} from '@codex-proxy/contracts/upstreams';
import { z } from 'zod';
import {
  type CodexConfigManager,
  getDefaultCodexConfigPath
} from './codex/config-manager';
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
import { atomicWriteFileSync } from './utils/atomic-fs';
import { validateCustomProxyUrl, validateUpstreamUrl } from './utils/url-validation';

export interface MainServices {
  dataDir: string;
  store: AppStore;
  logStore: LogStore;
  proxyEngine: ProxyEngine;
  configManager: CodexConfigManager;
  getWindow: () => BrowserWindow | null;
  broadcastProfiles: () => void;
  broadcastUpstreams: () => void;
  broadcastDiscovered: () => void;
  broadcastCodexState: () => void;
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

  const { store, logStore, proxyEngine, configManager } = services;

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
    syncPortToCodex: async () => {
      const status = configManager.syncLocalPort();
      proxyEngine.setPendingPortSync(false);
      services.syncTray();
      return status;
    }
  };

  handle(ipcChannels.proxy.status, optionalSchema, () => proxyApi.status());
  handle(ipcChannels.proxy.start, optionalSchema, () => proxyApi.start());
  handle(ipcChannels.proxy.stop, optionalSchema, () => proxyApi.stop());
  handle(ipcChannels.proxy.restart, optionalSchema, () => proxyApi.restart());
  handle(ipcChannels.proxy.syncPortToCodex, optionalSchema, () => proxyApi.syncPortToCodex());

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
  handle(ipcChannels.profiles.delete, profileIdSchema, (id) => {
    store.deleteProfile(id);
    services.broadcastProfiles();
  });
  handle(ipcChannels.profiles.resetLearned, profileIdSchema, (id) => {
    const updated = store.resetProfileLearned(id);
    services.broadcastProfiles();
    return { ...updated, effectivePreview: computeProfileEffectivePreview(updated) };
  });

  // ---- Upstreams ----
  handle(ipcChannels.upstreams.list, optionalSchema, () => store.listUpstreams());
  handle(ipcChannels.upstreams.save, upstreamSaveSchema, async (input) => {
    const settings = store.getSettings();
    const validation = validateUpstreamUrl(input.baseUrl, settings.host, settings.port);
    if (!validation.ok) {
      throw new Error(validation.error);
    }
    const hadNoUpstream = store.getActiveUpstream() === null;
    const saved = store.saveUpstream({
      ...input,
      normalizedUrl: validation.normalized
    });
    services.broadcastUpstreams();
    if (hadNoUpstream && settings.autoStartProxy && proxyEngine.getStatus().state === 'waiting_upstream') {
      await proxyEngine.start();
    } else {
      proxyEngine.emitStatus();
    }
    services.syncTray();
    return saved;
  });
  handle(ipcChannels.upstreams.delete, upstreamIdSchema, (id) => {
    store.deleteUpstream(id);
    services.broadcastUpstreams();
    proxyEngine.emitStatus();
  });
  handle(ipcChannels.upstreams.setActive, upstreamIdSchema, async (id) => {
    const list = store.setActiveUpstream(id);
    services.broadcastUpstreams();
    if (proxyEngine.getStatus().state === 'waiting_upstream' && store.getSettings().autoStartProxy) {
      await proxyEngine.start();
    } else {
      proxyEngine.emitStatus();
    }
    services.syncTray();
    return list;
  });
  handle(ipcChannels.upstreams.test, upstreamTestInputSchema, async (input) => {
    const settings = store.getSettings();
    let targetUrl = input.baseUrl?.trim() ?? '';
    if (!targetUrl && input.id) {
      const found = store.listUpstreams().find((u) => u.id === input.id);
      if (!found) throw new Error('未找到指定的上游配置');
      targetUrl = found.baseUrl;
    }
    const validation = validateUpstreamUrl(targetUrl, settings.host, settings.port);
    if (!validation.ok) {
      throw new Error(validation.error);
    }
    const check = await testUpstreamConnectivity(
      validation.normalized,
      settings,
      resolveElectronSystemProxy
    );
    if (input.id) {
      store.updateUpstreamCheck(input.id, check);
      services.broadcastUpstreams();
    }
    return check;
  });

  // ---- Codex Config ----
  handle(ipcChannels.codexConfig.inspect, optionalSchema, () => {
    const status = configManager.inspect();
    services.syncTray();
    return status;
  });
  handle(ipcChannels.codexConfig.setPath, codexSetPathInputSchema, (input) => {
    const status = configManager.setCustomPath(input.path);
    services.syncTray();
    return status;
  });
  handle(ipcChannels.codexConfig.takeover, codexTakeoverInputSchema.optional(), async (input) => {
    const status = configManager.takeover({
      syncOriginalToUpstream: input?.syncOriginalToUpstream ?? true
    });
    services.broadcastUpstreams();
    if (proxyEngine.getStatus().state === 'waiting_upstream' && store.getActiveUpstream()) {
      await proxyEngine.start();
    } else {
      proxyEngine.emitStatus();
    }
    services.syncTray();
    return status;
  });
  handle(ipcChannels.codexConfig.restore, optionalSchema, () => {
    const status = configManager.restore();
    proxyEngine.setPendingPortSync(false);
    services.syncTray();
    return status;
  });
  handle(ipcChannels.codexConfig.writeActiveUpstream, optionalSchema, () => {
    const status = configManager.writeActiveUpstreamAndRelease();
    proxyEngine.setPendingPortSync(false);
    services.syncTray();
    return status;
  });
  handle(ipcChannels.codexConfig.resolveConflict, codexResolveConflictInputSchema, (input) => {
    const status = configManager.resolveConflict(input);
    proxyEngine.setPendingPortSync(false);
    services.broadcastUpstreams();
    services.syncTray();
    return status;
  });
  handle(ipcChannels.codexConfig.listBackups, optionalSchema, () => configManager.listBackups());
  handle(ipcChannels.codexConfig.previewBackup, codexBackupIdSchema, (id) =>
    configManager.previewBackup(id)
  );
  handle(ipcChannels.codexConfig.rollbackBackup, codexBackupIdSchema, (id) => {
    const status = configManager.rollbackBackup(id);
    proxyEngine.setPendingPortSync(false);
    services.syncTray();
    return status;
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

    if (patch.outboundProxyMode === 'custom' || (prev.outboundProxyMode === 'custom' && patch.customOutboundProxyUrl !== undefined)) {
      const candidateUrl = patch.customOutboundProxyUrl ?? prev.customOutboundProxyUrl;
      const mode = patch.outboundProxyMode ?? prev.outboundProxyMode;
      if (mode === 'custom') {
        const check = validateCustomProxyUrl(candidateUrl);
        if (!check.ok) throw new Error(check.error);
      }
    }

    const next = store.updateSettings(patch);

    if (patch.logRetentionLimit !== undefined && patch.logRetentionLimit !== prev.logRetentionLimit) {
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
    if (listenChanged) {
      const wasRunning = proxyEngine.getStatus().running;
      if (wasRunning) {
        const restarted = await proxyEngine.restart();
        if (restarted.running) {
          const codexStatus = configManager.inspect();
          if (codexStatus.state === 'TakenOver') {
            if (next.autoSyncPortToCodexConfig) {
              try {
                configManager.syncLocalPort();
                proxyEngine.setPendingPortSync(false);
              } catch {
                proxyEngine.setPendingPortSync(true);
              }
            } else {
              proxyEngine.setPendingPortSync(true);
            }
          }
        }
      } else {
        proxyEngine.emitStatus();
      }
    }

    services.broadcastCodexState();
    services.syncTray();
    return next;
  });

  // ---- System ----
  handle(ipcChannels.system.openPath, openPathInputSchema, async (input) => {
    let targetPath: string;
    if (input.target === 'userData') {
      targetPath = services.dataDir;
    } else if (input.target === 'codexConfigDir') {
      targetPath = path.dirname(configManager.getConfigPath());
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

  handle(ipcChannels.system.pickConfigFile, optionalSchema, async () => {
    const win = services.getWindow();
    const defaultDir = path.dirname(configManager.getConfigPath());
    const opts: Electron.OpenDialogOptions = {
      title: '选择 Codex config.toml 配置文件',
      defaultPath: fs.existsSync(defaultDir) ? defaultDir : undefined,
      properties: ['openFile'],
      filters: [
        { name: 'TOML 配置文件', extensions: ['toml'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    };
    const result = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  handle(ipcChannels.system.getPaths, optionalSchema, (): SystemPathsInfo => ({
    userDataDir: services.dataDir,
    backupsDir: configManager.getBackupsDir(),
    logsDir: logStore.getLogsDir(),
    defaultCodexConfigPath: getDefaultCodexConfigPath()
  }));
}
