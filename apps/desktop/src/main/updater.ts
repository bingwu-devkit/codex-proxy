import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { autoUpdater, type ProgressInfo, type UpdateInfo } from 'electron-updater';
import type { AppInfo, UpdateState } from '@codex-proxy/contracts/updater';
import {
  buildReleaseTagUrl,
  createInitialUpdateState,
  formatUpdaterError,
  normalizeReleaseNotes
} from './updater-helpers';

export interface AppUpdaterHooks {
  appInfo: AppInfo;
  onStateChanged: (state: UpdateState) => void;
  prepareForInstallQuit: () => Promise<boolean>;
}

export class AppUpdaterService {
  private readonly supported: boolean;
  private state: UpdateState;
  private startupTimer: NodeJS.Timeout | null = null;
  private installing = false;

  constructor(private readonly hooks: AppUpdaterHooks) {
    const devConfigPath = path.join(app.getAppPath(), 'dev-app-update.yml');
    const allowDevUpdater =
      !app.isPackaged &&
      (process.env.CODEX_PROXY_ENABLE_DEV_UPDATER === '1' || fs.existsSync(devConfigPath));

    this.supported = app.isPackaged || allowDevUpdater;
    this.state = createInitialUpdateState(
      hooks.appInfo.version,
      this.supported,
      hooks.appInfo.releasesUrl
    );

    if (this.supported) {
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
      autoUpdater.allowPrerelease = false;
      autoUpdater.allowDowngrade = false;
      autoUpdater.disableWebInstaller = true;
      if (allowDevUpdater) {
        autoUpdater.forceDevUpdateConfig = true;
      }
      this.bindAutoUpdaterEvents();
    }
  }

  getState(): UpdateState {
    return this.state;
  }

  isSupported(): boolean {
    return this.supported;
  }

  scheduleStartupCheck(enabled: boolean, delayMs = 5_000): void {
    this.cancelStartupCheck();
    if (!enabled || !this.supported) return;

    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      void this.checkForUpdates();
    }, delayMs);
  }

  cancelStartupCheck(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
  }

  async checkForUpdates(): Promise<UpdateState> {
    if (!this.supported) {
      return this.state;
    }
    if (['checking', 'downloading', 'downloaded'].includes(this.state.status)) {
      return this.state;
    }

    this.cancelStartupCheck();
    this.setState({
      ...this.state,
      status: 'checking',
      latestVersion: null,
      releaseDate: null,
      releaseNotes: null,
      releaseUrl: this.hooks.appInfo.releasesUrl,
      progress: null,
      errorMessage: null
    });

    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      this.setState({
        ...this.state,
        status: 'error',
        progress: null,
        errorMessage: formatUpdaterError(error),
        lastCheckedAt: new Date().toISOString()
      });
    }

    return this.state;
  }

  async downloadUpdate(): Promise<UpdateState> {
    if (!this.supported) {
      return this.state;
    }
    if (this.state.status === 'downloading' || this.state.status === 'downloaded') {
      return this.state;
    }
    if (
      this.state.status !== 'available' &&
      !(this.state.status === 'error' && this.state.latestVersion)
    ) {
      return this.state;
    }

    this.setState({
      ...this.state,
      status: 'downloading',
      progress: {
        percent: 0,
        bytesPerSecond: 0,
        transferred: 0,
        total: 0
      },
      errorMessage: null
    });

    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      this.setState({
        ...this.state,
        status: 'error',
        progress: null,
        errorMessage: formatUpdaterError(error)
      });
    }

    return this.state;
  }

  async quitAndInstall(): Promise<boolean> {
    if (!this.supported || this.state.status !== 'downloaded' || this.installing) {
      return false;
    }

    this.installing = true;
    try {
      const canProceed = await this.hooks.prepareForInstallQuit();
      if (!canProceed) {
        this.installing = false;
        return false;
      }
      this.setState({ ...this.state, errorMessage: null });
      autoUpdater.quitAndInstall(false, true);
      return this.installing;
    } catch (error) {
      this.installing = false;
      this.setState({
        ...this.state,
        errorMessage: formatUpdaterError(error)
      });
      return false;
    }
  }

  private bindAutoUpdaterEvents(): void {
    autoUpdater.on('checking-for-update', () => {
      this.setState({
        ...this.state,
        status: 'checking',
        progress: null,
        errorMessage: null
      });
    });

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      const latestVersion = info.version || null;
      this.setState({
        ...this.state,
        status: 'available',
        latestVersion,
        releaseDate: info.releaseDate ?? null,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes),
        releaseUrl: buildReleaseTagUrl(this.hooks.appInfo.releasesUrl, latestVersion),
        progress: null,
        errorMessage: null,
        lastCheckedAt: new Date().toISOString()
      });
    });

    autoUpdater.on('update-not-available', (info: UpdateInfo) => {
      this.setState({
        ...this.state,
        status: 'not-available',
        latestVersion: info.version || this.state.currentVersion,
        releaseDate: info.releaseDate ?? null,
        releaseNotes: null,
        releaseUrl: this.hooks.appInfo.releasesUrl,
        progress: null,
        errorMessage: null,
        lastCheckedAt: new Date().toISOString()
      });
    });

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      this.setState({
        ...this.state,
        status: 'downloading',
        progress: {
          percent: Math.max(0, Math.min(100, progress.percent)),
          bytesPerSecond: progress.bytesPerSecond,
          transferred: progress.transferred,
          total: progress.total
        },
        errorMessage: null
      });
    });

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      const latestVersion = info.version || this.state.latestVersion;
      this.setState({
        ...this.state,
        status: 'downloaded',
        latestVersion,
        releaseDate: info.releaseDate ?? this.state.releaseDate,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes) ?? this.state.releaseNotes,
        releaseUrl: buildReleaseTagUrl(this.hooks.appInfo.releasesUrl, latestVersion),
        progress: {
          percent: 100,
          bytesPerSecond: 0,
          transferred: this.state.progress?.total ?? 0,
          total: this.state.progress?.total ?? 0
        },
        errorMessage: null
      });
    });

    autoUpdater.on('error', (error: Error) => {
      if (this.installing) {
        this.installing = false;
        this.setState({ ...this.state, errorMessage: formatUpdaterError(error) });
        return;
      }
      this.setState({
        ...this.state,
        status: 'error',
        progress: null,
        errorMessage: formatUpdaterError(error),
        lastCheckedAt: new Date().toISOString()
      });
    });
  }

  private setState(next: UpdateState): void {
    this.state = next;
    this.hooks.onStateChanged(next);
  }
}
