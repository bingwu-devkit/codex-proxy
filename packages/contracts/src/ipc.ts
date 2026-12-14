import { z } from 'zod';
import type {
  LogEntryDetail,
  LogEntrySummary,
  LogExportResult,
  LogQueryInput,
  LogQueryResult
} from './logs.js';
import type { ImpersonationProfile, ImpersonationProfileSave } from './profiles.js';
import type { ConnectivityCheck, ProxyStatus } from './proxy.js';
import type {
  ClientRule,
  ClientRuleSave,
  DiscoveredClient,
  RuleTestInput,
  RuleTestResult
} from './rules.js';
import type { AppSettings, AppSettingsUpdate } from './settings.js';
import type { AppInfo, UpdateState } from './updater.js';

export const emptyInputSchema = z.undefined();
export const openPathInputSchema = z.object({
  target: z.enum(['userData', 'customPath']),
  path: z.string().optional()
});
export const openExternalInputSchema = z.object({
  url: z.string().trim().min(1)
});

export const ipcChannels = {
  proxy: {
    status: 'proxy:status',
    start: 'proxy:start',
    stop: 'proxy:stop',
    restart: 'proxy:restart',
    testConnectivity: 'proxy:testConnectivity'
  },
  rules: {
    list: 'rules:list',
    save: 'rules:save',
    delete: 'rules:delete',
    reorder: 'rules:reorder',
    resetBuiltIn: 'rules:resetBuiltIn',
    test: 'rules:test',
    discoveredList: 'rules:discoveredList',
    dismissDiscovered: 'rules:dismissDiscovered'
  },
  profiles: {
    list: 'profiles:list',
    save: 'profiles:save',
    resetLearned: 'profiles:resetLearned'
  },

  logs: {
    query: 'logs:query',
    getDetail: 'logs:getDetail',
    clear: 'logs:clear',
    exportJson: 'logs:exportJson',
    buildCurl: 'logs:buildCurl'
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update'
  },
  system: {
    openPath: 'system:openPath',
    openExternal: 'system:openExternal',
    getPaths: 'system:getPaths',
    getAppInfo: 'system:getAppInfo'
  },
  updater: {
    getState: 'updater:getState',
    checkForUpdates: 'updater:checkForUpdates',
    downloadUpdate: 'updater:downloadUpdate',
    quitAndInstall: 'updater:quitAndInstall'
  }
} as const;

export const ipcEvents = {
  proxyStatusChanged: 'proxy:statusChanged',
  rulesDiscoveredUpdated: 'rules:discoveredUpdated',
  profilesUpdated: 'profiles:updated',
  logsEntryAdded: 'logs:entryAdded',
  logsEntryUpdated: 'logs:entryUpdated',
  trayMinimizedHint: 'system:trayMinimizedHint',
  updaterStateChanged: 'updater:stateChanged',
  openUpdatesView: 'system:openUpdatesView'
} as const;

export type Unsubscribe = () => void;

export interface SystemPathsInfo {
  userDataDir: string;
  logsDir: string;
}

export interface DesktopApi {
  proxy: {
    status: () => Promise<ProxyStatus>;
    start: () => Promise<ProxyStatus>;
    stop: () => Promise<ProxyStatus>;
    restart: () => Promise<ProxyStatus>;
    testConnectivity: () => Promise<ConnectivityCheck>;
  };
  rules: {
    list: () => Promise<ClientRule[]>;
    save: (input: ClientRuleSave) => Promise<ClientRule>;
    delete: (id: string) => Promise<void>;
    reorder: (orderedIds: string[]) => Promise<ClientRule[]>;
    resetBuiltIn: (id: string) => Promise<ClientRule>;
    test: (input: RuleTestInput) => Promise<RuleTestResult>;
    discoveredList: () => Promise<DiscoveredClient[]>;
    dismissDiscovered: (id: string) => Promise<void>;
  };
  profiles: {
    list: () => Promise<ImpersonationProfile[]>;
    save: (input: ImpersonationProfileSave) => Promise<ImpersonationProfile>;
    resetLearned: (id: string) => Promise<ImpersonationProfile>;
  };

  logs: {
    query: (input?: Partial<LogQueryInput>) => Promise<LogQueryResult>;
    getDetail: (id: string) => Promise<LogEntryDetail | null>;
    clear: (includeStats?: boolean) => Promise<void>;
    exportJson: (input?: Partial<LogQueryInput>) => Promise<LogExportResult>;
    buildCurl: (id: string) => Promise<string>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    update: (input: AppSettingsUpdate) => Promise<AppSettings>;
  };
  system: {
    openPath: (input: z.infer<typeof openPathInputSchema>) => Promise<void>;
    openExternal: (input: z.infer<typeof openExternalInputSchema>) => Promise<void>;
    getPaths: () => Promise<SystemPathsInfo>;
    getAppInfo: () => Promise<AppInfo>;
  };
  updater: {
    getState: () => Promise<UpdateState>;
    checkForUpdates: () => Promise<UpdateState>;
    downloadUpdate: () => Promise<UpdateState>;
    quitAndInstall: () => Promise<boolean>;
  };
  events: {
    onProxyStatusChanged: (cb: (status: ProxyStatus) => void) => Unsubscribe;
    onDiscoveredUpdated: (cb: (clients: DiscoveredClient[]) => void) => Unsubscribe;
    onProfilesUpdated: (cb: (profiles: ImpersonationProfile[]) => void) => Unsubscribe;
    onLogEntryAdded: (cb: (entry: LogEntrySummary) => void) => Unsubscribe;
    onLogEntryUpdated: (cb: (entry: LogEntrySummary) => void) => Unsubscribe;
    onTrayMinimizedHint: (cb: () => void) => Unsubscribe;
    onUpdaterStateChanged: (cb: (state: UpdateState) => void) => Unsubscribe;
    onOpenUpdatesView: (cb: () => void) => Unsubscribe;
  };
}
