import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CodexBackupPreview,
  CodexBackupSnapshot,
  CodexConfigStatus,
  CodexResolveConflictInput
} from '@codex-proxy/contracts/codex-config';
import type { AppStore } from '../storage/store';
import {
  atomicWriteFileSync,
  ensureDir,
  readJsonFileSync,
  sha256,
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
  beforeHash: string;
  afterHash: string;
  takenOverAt: string;
  backupId: string;
}

interface BackupIndexFile {
  snapshots: CodexBackupSnapshot[];
}

const MAX_BACKUPS = 20;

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

  private readBackupIndex(): CodexBackupSnapshot[] {
    const data = readJsonFileSync<BackupIndexFile>(this.backupIndexFile);
    if (!data || !Array.isArray(data.snapshots)) return [];
    return data.snapshots.filter((s) => fs.existsSync(path.join(this.backupsDir, s.fileName)));
  }

  private saveBackupSnapshot(params: {
    content: string;
    reason: string;
    providerName: string;
    originalBaseUrl: string;
  }): CodexBackupSnapshot {
    ensureDir(this.backupsDir);
    const id = randomUUID();
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const fileName = `config-${stamp}-${id.slice(0, 8)}.toml`;
    const filePath = path.join(this.backupsDir, fileName);
    atomicWriteFileSync(filePath, params.content);

    const snapshot: CodexBackupSnapshot = {
      id,
      fileName,
      createdAt: now.toISOString(),
      reason: params.reason,
      providerName: params.providerName,
      originalBaseUrl: params.originalBaseUrl,
      sizeBytes: Buffer.byteLength(params.content, 'utf8')
    };

    const existing = this.readBackupIndex();
    const next = [snapshot, ...existing];
    if (next.length > MAX_BACKUPS) {
      const removed = next.splice(MAX_BACKUPS);
      for (const old of removed) {
        fs.rmSync(path.join(this.backupsDir, old.fileName), { force: true });
      }
    }
    writeJsonFileSync(this.backupIndexFile, { snapshots: next });
    return snapshot;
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
          reason: '当前 base_url 已指向本机代理地址，但本地没有对应的接管备份记录；如需恢复原始地址请使用历史快照回滚或手动修改'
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
   * (or from the active takeover backup record when TakenOver).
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

    // 1. Read raw file & persist backup BEFORE modifying
    const beforeContent = fs.readFileSync(configPath, 'utf8');
    const beforeHash = sha256(beforeContent);
    const snapshot = this.saveBackupSnapshot({
      content: beforeContent,
      reason: '接管前自动备份',
      providerName,
      originalBaseUrl: validation.normalized
    });

    // 2. Losslessly replace only base_url inside target provider section
    const afterContent = replaceProviderBaseUrlLossless(
      beforeContent,
      providerName,
      localProxyBaseUrl
    );
    const afterHash = sha256(afterContent);

    // Write takeover state first, then atomically write config.toml
    this.writeTakeoverRecord({
      active: true,
      configPath,
      providerName,
      originalBaseUrl: validation.normalized,
      localProxyBaseUrl,
      beforeHash,
      afterHash,
      takenOverAt: new Date().toISOString(),
      backupId: snapshot.id
    });

    atomicWriteFileSync(configPath, afterContent);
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

    const configPath = record.configPath;
    if (!fs.existsSync(configPath)) {
      throw new Error(`配置文件不存在：${configPath}`);
    }

    const currentContent = fs.readFileSync(configPath, 'utf8');
    const restoredContent = replaceProviderBaseUrlLossless(
      currentContent,
      record.providerName,
      record.originalBaseUrl
    );

    atomicWriteFileSync(configPath, restoredContent);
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

    const currentContent = fs.readFileSync(record.configPath, 'utf8');
    const nextContent = replaceProviderBaseUrlLossless(
      currentContent,
      record.providerName,
      newLocalUrl
    );
    const nextHash = sha256(nextContent);

    atomicWriteFileSync(record.configPath, nextContent);
    this.writeTakeoverRecord({
      ...record,
      localProxyBaseUrl: newLocalUrl,
      afterHash: nextHash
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
        throw new Error('没有可用的接管备份记录，请从历史快照列表中选择回滚');
      }
      const backup = this.readBackupIndex().find((b) => b.id === record.backupId);
      if (backup) {
        return this.rollbackBackup(backup.id);
      }
      return this.restore({ force: true });
    }

    // retake_over based on new external file
    this.writeTakeoverRecord(null);
    return this.takeover();
  }

  listBackups(): CodexBackupSnapshot[] {
    return this.readBackupIndex();
  }

  previewBackup(id: string): CodexBackupPreview {
    const snapshot = this.readBackupIndex().find((b) => b.id === id);
    if (!snapshot) {
      throw new Error('未找到指定的备份快照');
    }
    const snapshotPath = path.join(this.backupsDir, snapshot.fileName);
    const snapshotContent = fs.readFileSync(snapshotPath, 'utf8');
    const configPath = this.getConfigPath();
    const currentContent = fs.existsSync(configPath)
      ? fs.readFileSync(configPath, 'utf8')
      : null;

    return {
      snapshot,
      snapshotContent,
      currentContent
    };
  }

  rollbackBackup(id: string): CodexConfigStatus {
    const snapshot = this.readBackupIndex().find((b) => b.id === id);
    if (!snapshot) {
      throw new Error('未找到指定的备份快照');
    }
    const snapshotPath = path.join(this.backupsDir, snapshot.fileName);
    const snapshotContent = fs.readFileSync(snapshotPath, 'utf8');
    const configPath = this.getConfigPath();

    // Validate snapshot parses before writing
    const parsed = inspectCodexTomlContent(snapshotContent);
    if (parsed.parseError) {
      throw new Error(`快照文件内容损坏，已取消回滚：${parsed.parseError}`);
    }

    atomicWriteFileSync(configPath, snapshotContent);
    this.writeTakeoverRecord(null);
    const nextStatus = this.inspect();
    this.onStateChanged?.(nextStatus);
    return nextStatus;
  }
}
