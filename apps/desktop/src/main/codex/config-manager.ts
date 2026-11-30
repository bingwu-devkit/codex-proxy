import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CodexBackupSnapshot,
  CodexConfigStatus,
  CodexResolveConflictInput
} from '@codex-proxy/contracts/codex-config';
import type { AppStore } from '../storage/store';
import {
  atomicWriteFileSync,
  ensureDir,
  readJsonFileSync,
  writeJsonFileSync
} from '../utils/atomic-fs';
import { formatListenUrl, normalizeBaseUrl, validateUpstreamUrl } from '../utils/url-validation';
import { inspectCodexTomlContent, replaceProviderBaseUrlLossless } from './toml-rewriter';

interface TakeoverRecord {
  active: boolean;
  configPath: string;
  providerName: string;
  originalBaseUrl: string;
  localProxyBaseUrl: string;
  takenOverAt: string;
  backupId: string;
}

interface LegacyBackupSnapshot {
  id?: unknown;
  createdAt?: unknown;
  reason?: unknown;
  providerName?: unknown;
  originalBaseUrl?: unknown;
  fileName?: unknown;
  sizeBytes?: unknown;
}

interface BackupIndexFile {
  snapshots: LegacyBackupSnapshot[];
}

const MAX_BACKUPS = 20;

function normalizeBaseUrlKey(url: string): string {
  try {
    return normalizeBaseUrl(url).toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

function makeBackupDedupKey(providerName: string, originalBaseUrl: string): string {
  return `${providerName.trim()}::${normalizeBaseUrlKey(originalBaseUrl)}`;
}

export function getDefaultCodexConfigPath(): string {
  return path.join(os.homedir(), '.codex', 'config.toml');
}

export class CodexConfigManager {
  private readonly backupsDir: string;
  private readonly takeoverStateFile: string;
  private readonly backupIndexFile: string;
  private watcher: fs.FSWatcher | null = null;
  private watchDebounce: NodeJS.Timeout | null = null;
  private watchedPath: string | null = null;

  constructor(
    private readonly dataDir: string,
    private readonly store: AppStore,
    private readonly onStateChanged?: (status: CodexConfigStatus) => void
  ) {
    this.backupsDir = path.join(dataDir, 'backups');
    this.takeoverStateFile = path.join(this.backupsDir, 'takeover-state.json');
    this.backupIndexFile = path.join(this.backupsDir, 'backups-index.json');
    ensureDir(this.backupsDir);
    this.migrateLegacyFullFileBackups();
  }

  getBackupsDir(): string {
    return this.backupsDir;
  }

  getConfigPath(): string {
    const custom = this.store.getSettings().customCodexConfigPath;
    return custom?.trim() ? custom.trim() : getDefaultCodexConfigPath();
  }

  private getExpectedLocalBaseUrl(): string {
    const settings = this.store.getSettings();
    return formatListenUrl(settings.host, settings.port);
  }

  private readTakeoverRecord(): TakeoverRecord | null {
    const record = readJsonFileSync<TakeoverRecord>(this.takeoverStateFile);
    if (!record || !record.active) return null;
    return record;
  }

  private writeTakeoverRecord(record: TakeoverRecord | null): void {
    if (!record) {
      if (fs.existsSync(this.takeoverStateFile)) {
        fs.rmSync(this.takeoverStateFile, { force: true });
      }
      return;
    }
    writeJsonFileSync(this.takeoverStateFile, record);
  }

  /**
   * Migrates legacy full-file backup metadata into structured base_url-only records
   * and removes leftover full config-*.toml copies from the backups directory.
   */
  private migrateLegacyFullFileBackups(): void {
    const data = readJsonFileSync<BackupIndexFile>(this.backupIndexFile);
    if (data && Array.isArray(data.snapshots)) {
      let needsRewrite = false;
      const seen = new Set<string>();
      const migrated: CodexBackupSnapshot[] = [];

      for (const raw of data.snapshots) {
        if (
          typeof raw.providerName !== 'string' ||
          !raw.providerName.trim() ||
          typeof raw.originalBaseUrl !== 'string' ||
          !raw.originalBaseUrl.trim()
        ) {
          needsRewrite = true;
          continue;
        }
        if ('fileName' in raw || 'sizeBytes' in raw) {
          needsRewrite = true;
        }

        const providerName = raw.providerName.trim();
        const originalBaseUrl = raw.originalBaseUrl.trim();
        const key = makeBackupDedupKey(providerName, originalBaseUrl);
        if (seen.has(key)) {
          needsRewrite = true;
          continue;
        }
        seen.add(key);

        migrated.push({
          id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : randomUUID(),
          createdAt:
            typeof raw.createdAt === 'string' && raw.createdAt.trim()
              ? raw.createdAt
              : new Date().toISOString(),
          reason:
            typeof raw.reason === 'string' && raw.reason.trim()
              ? raw.reason
              : '接管前自动记录',
          providerName,
          originalBaseUrl
        });

        if (migrated.length >= MAX_BACKUPS) {
          if (data.snapshots.length > MAX_BACKUPS) needsRewrite = true;
          break;
        }
      }

      if (needsRewrite) {
        writeJsonFileSync(this.backupIndexFile, { snapshots: migrated });
      }
    }

    // Remove legacy full-file config-*.toml copies so unrelated config/secrets are never retained
    try {
      const entries = fs.readdirSync(this.backupsDir);
      for (const entry of entries) {
        if (/^config-.*\.toml$/i.test(entry)) {
          fs.rmSync(path.join(this.backupsDir, entry), { force: true });
        }
      }
    } catch {
      // Ignore directory cleanup failures
    }
  }

  private readBackupIndex(): CodexBackupSnapshot[] {
    const data = readJsonFileSync<BackupIndexFile>(this.backupIndexFile);
    if (!data || !Array.isArray(data.snapshots)) return [];
    const results: CodexBackupSnapshot[] = [];
    for (const raw of data.snapshots) {
      if (
        typeof raw.id === 'string' &&
        typeof raw.createdAt === 'string' &&
        typeof raw.reason === 'string' &&
        typeof raw.providerName === 'string' &&
        typeof raw.originalBaseUrl === 'string'
      ) {
        results.push({
          id: raw.id,
          createdAt: raw.createdAt,
          reason: raw.reason,
          providerName: raw.providerName,
          originalBaseUrl: raw.originalBaseUrl
        });
      }
    }
    return results;
  }

  private saveBaseUrlBackup(params: {
    reason: string;
    providerName: string;
    originalBaseUrl: string;
  }): CodexBackupSnapshot {
    ensureDir(this.backupsDir);
    const now = new Date().toISOString();
    const dedupKey = makeBackupDedupKey(params.providerName, params.originalBaseUrl);
    const existing = this.readBackupIndex();
    const prevMatch = existing.find(
      (item) => makeBackupDedupKey(item.providerName, item.originalBaseUrl) === dedupKey
    );

    const snapshot: CodexBackupSnapshot = {
      id: prevMatch?.id ?? randomUUID(),
      createdAt: now,
      reason: params.reason,
      providerName: params.providerName,
      originalBaseUrl: params.originalBaseUrl
    };

    const deduped = existing.filter(
      (item) => makeBackupDedupKey(item.providerName, item.originalBaseUrl) !== dedupKey
    );
    const next = [snapshot, ...deduped].slice(0, MAX_BACKUPS);
    writeJsonFileSync(this.backupIndexFile, { snapshots: next });
    return snapshot;
  }

  /**
   * Strictly updates ONLY `[model_providers.<providerName>].base_url` in place.
   * Never overwrites or recreates the entire config.toml file.
   */
  private writeProviderBaseUrlOnly(
    configPath: string,
    providerName: string,
    targetBaseUrl: string
  ): void {
    if (!fs.existsSync(configPath)) {
      throw new Error(
        `配置文件不存在：${configPath}。为避免重建或覆盖无关配置已中止；记录的原始 base_url 为：${targetBaseUrl}`
      );
    }

    const currentContent = fs.readFileSync(configPath, 'utf8');
    const parsed = inspectCodexTomlContent(currentContent);
    if (parsed.parseError) {
      throw new Error(
        `当前 config.toml 存在 TOML 语法错误（${parsed.parseError}），已中止自动修改；请手动将 [model_providers.${providerName}].base_url 恢复为：${targetBaseUrl}`
      );
    }

    let updatedContent: string;
    try {
      updatedContent = replaceProviderBaseUrlLossless(currentContent, providerName, targetBaseUrl);
    } catch {
      throw new Error(
        `当前 config.toml 中未找到 [model_providers.${providerName}] 的 base_url 行，为避免改动其他配置已中止；请手动恢复为：${targetBaseUrl}`
      );
    }

    atomicWriteFileSync(configPath, updatedContent);
  }

  startWatching(): void {
    const targetPath = this.getConfigPath();
    if (this.watchedPath === targetPath && this.watcher) return;
    this.stopWatching();

    const dir = path.dirname(targetPath);
    const baseName = path.basename(targetPath);
    if (!fs.existsSync(dir)) {
      this.watchedPath = null;
      return;
    }

    try {
      this.watchedPath = targetPath;
      this.watcher = fs.watch(dir, (_eventType, filename) => {
        if (filename && filename.toString().toLowerCase() !== baseName.toLowerCase()) return;
        if (this.watchDebounce) clearTimeout(this.watchDebounce);
        this.watchDebounce = setTimeout(() => {
          const status = this.inspect();
          this.onStateChanged?.(status);
        }, 250);
      });
      this.watcher.on('error', () => {
        this.stopWatching();
      });
    } catch {
      this.stopWatching();
    }
  }

  stopWatching(): void {
    if (this.watchDebounce) {
      clearTimeout(this.watchDebounce);
      this.watchDebounce = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // ignore
      }
      this.watcher = null;
    }
    this.watchedPath = null;
  }

  private isUrlPointingToLocalProxy(candidateUrl: string, recordLocalUrl?: string): boolean {
    try {
      const candidate = normalizeBaseUrl(candidateUrl).toLowerCase();
      const currentLocal = normalizeBaseUrl(this.getExpectedLocalBaseUrl()).toLowerCase();
      if (candidate === currentLocal) return true;
      if (recordLocalUrl && candidate === normalizeBaseUrl(recordLocalUrl).toLowerCase()) {
        return true;
      }
      const parsed = new URL(candidateUrl);
      const settings = this.store.getSettings();
      const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
      const isLoopback = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(
        parsed.hostname.toLowerCase()
      );
      return parsed.protocol === 'http:' && isLoopback && port === settings.port;
    } catch {
      return false;
    }
  }

  inspect(): CodexConfigStatus {
    const defaultConfigPath = getDefaultCodexConfigPath();
    const configPath = this.getConfigPath();
    const isCustomPath = Boolean(this.store.getSettings().customCodexConfigPath?.trim());
    const expectedLocalBaseUrl = this.getExpectedLocalBaseUrl();
    const record = this.readTakeoverRecord();
    const hasMatchingRecord =
      record !== null && path.resolve(record.configPath) === path.resolve(configPath);

    if (!fs.existsSync(configPath)) {
      return {
        configPath,
        defaultConfigPath,
        isCustomPath,
        state: hasMatchingRecord ? 'ExternalModified' : 'Unconfigured',
        fileExists: false,
        parseError: null,
        missingReason: `未找到配置文件：${configPath}`,
        activeProvider: null,
        currentBaseUrl: null,
        originalBaseUrl: hasMatchingRecord ? record.originalBaseUrl : null,
        expectedLocalBaseUrl,
        takenOverAt: hasMatchingRecord ? record.takenOverAt : null,
        providers: [],
        externalDiff: hasMatchingRecord
          ? {
              expectedBaseUrl: record.localProxyBaseUrl,
              actualBaseUrl: null,
              expectedProvider: record.providerName,
              actualProvider: null,
              reason: '已接管的 config.toml 文件在外部被删除或移动'
            }
          : null
      };
    }

    let content: string;
    try {
      content = fs.readFileSync(configPath, 'utf8');
    } catch (error) {
      return {
        configPath,
        defaultConfigPath,
        isCustomPath,
        state: 'Unconfigured',
        fileExists: true,
        parseError: error instanceof Error ? error.message : String(error),
        missingReason: `无法读取配置文件：${error instanceof Error ? error.message : String(error)}`,
        activeProvider: null,
        currentBaseUrl: null,
        originalBaseUrl: hasMatchingRecord ? record.originalBaseUrl : null,
        expectedLocalBaseUrl,
        takenOverAt: hasMatchingRecord ? record.takenOverAt : null,
        providers: [],
        externalDiff: null
      };
    }

    const parsed = inspectCodexTomlContent(content);

    if (hasMatchingRecord) {
      const sameProvider = parsed.activeProvider === record.providerName;
      let baseUrlMatchesRecord = false;
      if (parsed.currentBaseUrl !== null) {
        try {
          baseUrlMatchesRecord =
            normalizeBaseUrl(parsed.currentBaseUrl).toLowerCase() ===
            normalizeBaseUrl(record.localProxyBaseUrl).toLowerCase();
        } catch {
          baseUrlMatchesRecord = parsed.currentBaseUrl.trim() === record.localProxyBaseUrl.trim();
        }
      }

      // Unrelated fields in config.toml (e.g. model, reasoning_effort, [projects.*] written by Codex itself)
      // do not conflict with takeover because lossless restore only edits [model_providers.<name>].base_url.
      if (parsed.valid && sameProvider && baseUrlMatchesRecord) {
        return {
          configPath,
          defaultConfigPath,
          isCustomPath,
          state: 'TakenOver',
          fileExists: true,
          parseError: null,
          missingReason: null,
          activeProvider: parsed.activeProvider,
          currentBaseUrl: parsed.currentBaseUrl,
          originalBaseUrl: record.originalBaseUrl,
          expectedLocalBaseUrl,
          takenOverAt: record.takenOverAt,
          providers: parsed.providers,
          externalDiff: null
        };
      }

      let diffReason = '检测到 config.toml 在接管后被外部修改';
      if (!parsed.valid) {
        diffReason = parsed.missingReason ?? 'config.toml 外部修改后校验失败';
      } else if (!sameProvider) {
        diffReason = `model_provider 已在外部从「${record.providerName}」变更为「${parsed.activeProvider}」`;
      } else if (!baseUrlMatchesRecord) {
        diffReason = `base_url 已在外部从 ${record.localProxyBaseUrl} 变更为 ${parsed.currentBaseUrl}`;
      }

      return {
        configPath,
        defaultConfigPath,
        isCustomPath,
        state: 'ExternalModified',
        fileExists: true,
        parseError: parsed.parseError,
        missingReason: parsed.missingReason,
        activeProvider: parsed.activeProvider,
        currentBaseUrl: parsed.currentBaseUrl,
        originalBaseUrl: record.originalBaseUrl,
        expectedLocalBaseUrl,
        takenOverAt: record.takenOverAt,
        providers: parsed.providers,
        externalDiff: {
          expectedBaseUrl: record.localProxyBaseUrl,
          actualBaseUrl: parsed.currentBaseUrl,
          expectedProvider: record.providerName,
          actualProvider: parsed.activeProvider,
          reason: diffReason
        }
      };
    }

    if (!parsed.valid || !parsed.activeProvider || !parsed.currentBaseUrl) {
      return {
        configPath,
        defaultConfigPath,
        isCustomPath,
        state: 'Unconfigured',
        fileExists: true,
        parseError: parsed.parseError,
        missingReason: parsed.missingReason,
        activeProvider: parsed.activeProvider,
        currentBaseUrl: parsed.currentBaseUrl,
        originalBaseUrl: null,
        expectedLocalBaseUrl,
        takenOverAt: null,
        providers: parsed.providers,
        externalDiff: null
      };
    }

    // Check if config already points to local proxy without an active record (e.g. external manual setup)
    if (this.isUrlPointingToLocalProxy(parsed.currentBaseUrl)) {
      return {
        configPath,
        defaultConfigPath,
        isCustomPath,
        state: 'ExternalModified',
        fileExists: true,
        parseError: null,
        missingReason: null,
        activeProvider: parsed.activeProvider,
        currentBaseUrl: parsed.currentBaseUrl,
        originalBaseUrl: null,
        expectedLocalBaseUrl,
        takenOverAt: null,
        providers: parsed.providers,
        externalDiff: {
          expectedBaseUrl: null,
          actualBaseUrl: parsed.currentBaseUrl,
          expectedProvider: parsed.activeProvider,
          actualProvider: parsed.activeProvider,
          reason: '当前 base_url 已指向本机代理地址，但本地没有对应的接管记录；可在设置页从 base_url 历史备份记录还原或手动修改'
        }
      };
    }

    return {
      configPath,
      defaultConfigPath,
      isCustomPath,
      state: 'Ready',
      fileExists: true,
      parseError: null,
      missingReason: null,
      activeProvider: parsed.activeProvider,
      currentBaseUrl: parsed.currentBaseUrl,
      originalBaseUrl: parsed.currentBaseUrl,
      expectedLocalBaseUrl,
      takenOverAt: null,
      providers: parsed.providers,
      externalDiff: null
    };
  }

  /**
   * Resolves the sole upstream forwarding target directly from ~/.codex/config.toml
   * (or from the active takeover record when TakenOver).
   */
  getForwardTarget(): { provider: string; baseUrl: string } | null {
    const status = this.inspect();
    const settings = this.store.getSettings();

    const tryCandidate = (provider: string | null, rawUrl: string | null) => {
      if (!provider || !rawUrl) return null;
      const check = validateUpstreamUrl(rawUrl, settings.host, settings.port);
      if (!check.ok) return null;
      return { provider, baseUrl: check.normalized };
    };

    if (status.state === 'TakenOver') {
      return tryCandidate(status.activeProvider, status.originalBaseUrl);
    }
    if (status.state === 'Ready') {
      return tryCandidate(status.activeProvider, status.currentBaseUrl);
    }
    if (status.state === 'ExternalModified') {
      return (
        tryCandidate(status.activeProvider, status.originalBaseUrl) ??
        tryCandidate(status.activeProvider, status.currentBaseUrl)
      );
    }
    return null;
  }

  setCustomPath(newPath: string | null): CodexConfigStatus {
    this.store.updateSettings({
      customCodexConfigPath: newPath?.trim() ? newPath.trim() : null
    });
    this.startWatching();
    const status = this.inspect();
    this.onStateChanged?.(status);
    return status;
  }

  takeover(): CodexConfigStatus {
    const currentStatus = this.inspect();

    if (currentStatus.state !== 'Ready') {
      throw new Error(
        currentStatus.missingReason ?? '当前 Codex 配置状态不允许直接接管，请先检查配置状态'
      );
    }

    const configPath = currentStatus.configPath;
    const providerName = currentStatus.activeProvider!;
    const originalBaseUrl = currentStatus.currentBaseUrl!;
    const settings = this.store.getSettings();

    const validation = validateUpstreamUrl(originalBaseUrl, settings.host, settings.port);
    if (!validation.ok) {
      throw new Error(`config.toml 中的原始 base_url 校验失败：${validation.error}`);
    }

    const localProxyBaseUrl = this.getExpectedLocalBaseUrl();

    // 1. Persist structured base_url backup record BEFORE modifying config.toml
    const snapshot = this.saveBaseUrlBackup({
      reason: '接管前自动备份',
      providerName,
      originalBaseUrl: validation.normalized
    });

    // 2. Write takeover state first, then losslessly replace ONLY base_url inside target provider section
    this.writeTakeoverRecord({
      active: true,
      configPath,
      providerName,
      originalBaseUrl: validation.normalized,
      localProxyBaseUrl,
      takenOverAt: new Date().toISOString(),
      backupId: snapshot.id
    });

    try {
      this.writeProviderBaseUrlOnly(configPath, providerName, localProxyBaseUrl);
    } catch (error) {
      this.writeTakeoverRecord(null);
      throw error;
    }

    const nextStatus = this.inspect();
    this.onStateChanged?.(nextStatus);
    return nextStatus;
  }

  restore(options: { force?: boolean } = {}): CodexConfigStatus {
    const record = this.readTakeoverRecord();
    if (!record) {
      throw new Error('当前没有活跃的接管记录');
    }

    const status = this.inspect();
    if (status.state === 'ExternalModified' && !options.force) {
      throw new Error(
        status.externalDiff?.reason ??
          '检测到 config.toml 已被外部修改，已阻止静默覆盖；请先处理冲突'
      );
    }

    this.writeProviderBaseUrlOnly(record.configPath, record.providerName, record.originalBaseUrl);
    this.writeTakeoverRecord(null);
    const nextStatus = this.inspect();
    this.onStateChanged?.(nextStatus);
    return nextStatus;
  }

  syncLocalPort(): CodexConfigStatus {
    const record = this.readTakeoverRecord();
    if (!record) {
      return this.inspect();
    }

    const status = this.inspect();
    if (status.state !== 'TakenOver') {
      throw new Error('检测到 config.toml 已在外部变更，已中止自动同步端口，请先手动处理冲突');
    }

    const newLocalUrl = this.getExpectedLocalBaseUrl();
    if (normalizeBaseUrl(newLocalUrl) === normalizeBaseUrl(record.localProxyBaseUrl)) {
      return status;
    }

    this.writeProviderBaseUrlOnly(record.configPath, record.providerName, newLocalUrl);
    this.writeTakeoverRecord({
      ...record,
      localProxyBaseUrl: newLocalUrl
    });

    const nextStatus = this.inspect();
    this.onStateChanged?.(nextStatus);
    return nextStatus;
  }

  resolveConflict(input: CodexResolveConflictInput): CodexConfigStatus {
    const record = this.readTakeoverRecord();

    if (input.resolution === 'keep_external') {
      this.writeTakeoverRecord(null);
      const nextStatus = this.inspect();
      this.onStateChanged?.(nextStatus);
      return nextStatus;
    }

    if (input.resolution === 'force_restore') {
      if (!record) {
        throw new Error('没有可用的接管备份记录，请从设置页的 base_url 历史备份记录中选择还原');
      }
      // Strictly restores ONLY [model_providers.<providerName>].base_url without overwriting other fields
      return this.restore({ force: true });
    }

    // retake_over based on new external file
    this.writeTakeoverRecord(null);
    return this.takeover();
  }

  listBackups(): CodexBackupSnapshot[] {
    return this.readBackupIndex();
  }

  rollbackBackup(id: string): CodexConfigStatus {
    const snapshot = this.readBackupIndex().find((b) => b.id === id);
    if (!snapshot) {
      throw new Error('未找到指定的 base_url 备份记录');
    }

    const configPath = this.getConfigPath();
    this.writeProviderBaseUrlOnly(configPath, snapshot.providerName, snapshot.originalBaseUrl);

    const record = this.readTakeoverRecord();
    if (
      record &&
      path.resolve(record.configPath) === path.resolve(configPath) &&
      record.providerName === snapshot.providerName
    ) {
      this.writeTakeoverRecord(null);
    }

    const nextStatus = this.inspect();
    this.onStateChanged?.(nextStatus);
    return nextStatus;
  }
}
