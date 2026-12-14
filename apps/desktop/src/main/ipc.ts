import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, shell, type BrowserWindow, type WebContents } from 'electron';
import {
  ipcChannels,
  openExternalInputSchema,
  openPathInputSchema,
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

import type { Supervisor } from './supervisor';
import type { AppUpdaterService } from './updater';
export interface MainServices {
  dataDir: string;
  appInfo: AppInfo;
  proxy: Supervisor;
  updater: AppUpdaterService;
  getWindow: () => BrowserWindow | null;
  openExternal: (url: string) => Promise<void>;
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

  const { proxy, updater } = services;
  handle(ipcChannels.proxy.status, optionalSchema, () => proxy.status);
  for (const method of ['start', 'stop', 'restart'] as const)
    handle(ipcChannels.proxy[method], optionalSchema, () => proxy.control(method));
  handle(ipcChannels.proxy.testConnectivity, optionalSchema, () => proxy.api.testConnectivity());
  handle(ipcChannels.rules.list, optionalSchema, () => proxy.api.listRules());
  handle(ipcChannels.rules.save, clientRuleSaveSchema, (input) => proxy.api.saveRule(input));
  handle(ipcChannels.rules.delete, ruleIdSchema, (id) => proxy.api.deleteRule(id));
  handle(ipcChannels.rules.reorder, ruleReorderSchema, ({ orderedIds }) =>
    proxy.api.reorderRules(orderedIds)
  );
  handle(ipcChannels.rules.resetBuiltIn, ruleIdSchema, (id) => proxy.api.resetBuiltIn(id));
  handle(ipcChannels.rules.test, ruleTestInputSchema, (input) => proxy.api.testRule(input));
  handle(ipcChannels.rules.discoveredList, optionalSchema, () => proxy.api.discovered());
  handle(ipcChannels.rules.dismissDiscovered, ruleIdSchema, (id) => proxy.api.dismiss(id));
  handle(ipcChannels.profiles.list, optionalSchema, () => proxy.api.profiles());
  handle(ipcChannels.profiles.save, impersonationProfileSaveSchema, (input) =>
    proxy.api.saveProfile(input)
  );
  handle(ipcChannels.profiles.resetLearned, profileIdSchema, (id) => proxy.api.resetProfile(id));
  handle(ipcChannels.logs.query, logQueryInputSchema.partial().optional(), (input) =>
    proxy.api.query(input)
  );
  handle(ipcChannels.logs.getDetail, logIdSchema, (id) => proxy.api.detail(id));
  handle(ipcChannels.logs.clear, z.boolean().default(false), (stats) => proxy.api.clear(stats));
  handle(ipcChannels.logs.buildCurl, logIdSchema, (id) => proxy.api.curl(id));
  handle(ipcChannels.logs.exportJson, logQueryInputSchema.partial().optional(), async (input) => {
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
    const count = await proxy.api.exportJson(input ?? {}, result.filePath);
    return { canceled: false, filePath: result.filePath, count };
  });
  handle(ipcChannels.settings.get, optionalSchema, () => proxy.settings);
  handle(ipcChannels.settings.update, appSettingsUpdateSchema, async (patch) => {
    const prev = proxy.settings;
    const next = await proxy.updateSettings(patch);
    if (patch.autoCheckUpdates === false) {
      updater.cancelStartupCheck();
    }

    if (
      next.autoLaunch !== prev.autoLaunch ||
      next.startMinimizedToTray !== prev.startMinimizedToTray
    ) {
      try {
        app.setLoginItemSettings({
          openAtLogin: next.autoLaunch,
          args: next.startMinimizedToTray ? ['--minimized'] : []
        });
      } catch (error) {
        console.warn('Could not update login item settings:', error);
      }
    }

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
    logsDir: path.join(services.dataDir, 'logs')
  }));

  handle(ipcChannels.system.getAppInfo, optionalSchema, (): AppInfo => services.appInfo);

  // ---- Updater ----
  handle(ipcChannels.updater.getState, optionalSchema, () => updater.getState());
  handle(ipcChannels.updater.checkForUpdates, optionalSchema, () => updater.checkForUpdates());
  handle(ipcChannels.updater.downloadUpdate, optionalSchema, () => updater.downloadUpdate());
  handle(ipcChannels.updater.quitAndInstall, optionalSchema, () => updater.quitAndInstall());
}
