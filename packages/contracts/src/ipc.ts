import { z } from 'zod';
import type {
  CodexBackupPreview,
  CodexBackupSnapshot,
  CodexConfigStatus,
  CodexResolveConflictInput,
  CodexSetPathInput,
  CodexTakeoverInput
} from './codex-config';
import type {
  LogEntryDetail,
  LogEntrySummary,
  LogExportResult,
  LogQueryInput,
  LogQueryResult
} from './logs';
import type { ImpersonationProfile, ImpersonationProfileSave } from './profiles';
import type { ProxyStatus } from './proxy';
import type {
  ClientRule,
  ClientRuleSave,
  DiscoveredClient,
  RuleTestInput,
  RuleTestResult
} from './rules';
import type { AppSettings, AppSettingsUpdate } from './settings';
import type { Upstream, UpstreamLastCheck, UpstreamSave, UpstreamTestInput } from './upstreams';

export const emptyInputSchema = z.undefined();
export const openPathInputSchema = z.object({
  target: z.enum(['userData', 'codexConfigDir', 'customPath']),
  path: z.string().optional()
});

export const ipcChannels = {
  proxy: {
    status: 'proxy:status',
    start: 'proxy:start',
    stop: 'proxy:stop',
    restart: 'proxy:restart',
    syncPortToCodex: 'proxy:syncPortToCodex'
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
    delete: 'profiles:delete',
    resetLearned: 'profiles:resetLearned'
  },
  upstreams: {
    list: 'upstreams:list',
    save: 'upstreams:save',
    delete: 'upstreams:delete',
    setActive: 'upstreams:setActive',
    test: 'upstreams:test'
  },
  codexConfig: {
    inspect: 'codexConfig:inspect',
    setPath: 'codexConfig:setPath',
    takeover: 'codexConfig:takeover',
    restore: 'codexConfig:restore',
    writeActiveUpstream: 'codexConfig:writeActiveUpstream',
    resolveConflict: 'codexConfig:resolveConflict',
    listBackups: 'codexConfig:listBackups',
    previewBackup: 'codexConfig:previewBackup',
    rollbackBackup: 'codexConfig:rollbackBackup'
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
    pickConfigFile: 'system:pickConfigFile',
    getPaths: 'system:getPaths'
  }
} as const;

export const ipcEvents = {
  proxyStatusChanged: 'proxy:statusChanged',
  rulesDiscoveredUpdated: 'rules:discoveredUpdated',
  profilesUpdated: 'profiles:updated',
  upstreamsUpdated: 'upstreams:updated',
  codexConfigStateChanged: 'codexConfig:stateChanged',
  logsEntryAdded: 'logs:entryAdded',
  logsEntryUpdated: 'logs:entryUpdated',
  trayMinimizedHint: 'system:trayMinimizedHint'
} as const;

export type Unsubscribe = () => void;

export interface SystemPathsInfo {
  userDataDir: string;
  backupsDir: string;
  logsDir: string;
  defaultCodexConfigPath: string;
}

export interface DesktopApi {
  proxy: {
    status: () => Promise<ProxyStatus>;
    start: () => Promise<ProxyStatus>;
    stop: () => Promise<ProxyStatus>;
    restart: () => Promise<ProxyStatus>;
    syncPortToCodex: () => Promise<CodexConfigStatus>;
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
    delete: (id: string) => Promise<void>;
    resetLearned: (id: string) => Promise<ImpersonationProfile>;
  };
  upstreams: {
    list: () => Promise<Upstream[]>;
    save: (input: UpstreamSave) => Promise<Upstream>;
    delete: (id: string) => Promise<void>;
    setActive: (id: string) => Promise<Upstream[]>;
    test: (input: UpstreamTestInput) => Promise<UpstreamLastCheck>;
  };
  codexConfig: {
    inspect: () => Promise<CodexConfigStatus>;
    setPath: (input: CodexSetPathInput) => Promise<CodexConfigStatus>;
    takeover: (input?: CodexTakeoverInput) => Promise<CodexConfigStatus>;
    restore: () => Promise<CodexConfigStatus>;
    writeActiveUpstream: () => Promise<CodexConfigStatus>;
    resolveConflict: (input: CodexResolveConflictInput) => Promise<CodexConfigStatus>;
    listBackups: () => Promise<CodexBackupSnapshot[]>;
    previewBackup: (id: string) => Promise<CodexBackupPreview>;
    rollbackBackup: (id: string) => Promise<CodexConfigStatus>;
  };
  logs: {
    query: (input?: Partial<LogQueryInput>) => Promise<LogQueryResult>;
    getDetail: (id: string) => Promise<LogEntryDetail | null>;
    clear: () => Promise<void>;
    exportJson: (input?: Partial<LogQueryInput>) => Promise<LogExportResult>;
    buildCurl: (id: string) => Promise<string>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    update: (input: AppSettingsUpdate) => Promise<AppSettings>;
  };
  system: {
    openPath: (input: z.infer<typeof openPathInputSchema>) => Promise<void>;
    pickConfigFile: () => Promise<string | null>;
    getPaths: () => Promise<SystemPathsInfo>;
  };
  events: {
    onProxyStatusChanged: (cb: (status: ProxyStatus) => void) => Unsubscribe;
    onDiscoveredUpdated: (cb: (clients: DiscoveredClient[]) => void) => Unsubscribe;
    onProfilesUpdated: (cb: (profiles: ImpersonationProfile[]) => void) => Unsubscribe;
    onUpstreamsUpdated: (cb: (upstreams: Upstream[]) => void) => Unsubscribe;
    onCodexConfigStateChanged: (cb: (status: CodexConfigStatus) => void) => Unsubscribe;
    onLogEntryAdded: (cb: (entry: LogEntrySummary) => void) => Unsubscribe;
    onLogEntryUpdated: (cb: (entry: LogEntrySummary) => void) => Unsubscribe;
    onTrayMinimizedHint: (cb: () => void) => Unsubscribe;
  };
}
