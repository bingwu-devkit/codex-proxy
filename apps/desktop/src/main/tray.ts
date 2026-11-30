import { Menu, nativeImage, Tray, type NativeImage } from 'electron';
import type { CodexConfigStatus } from '@codex-proxy/contracts/codex-config';
import type { ProxyStatus } from '@codex-proxy/contracts/proxy';
import type { UpdateState } from '@codex-proxy/contracts/updater';
import { renderTrayIconPng, type TrayIconVariant } from './brand-icon';

function createStatusTrayIcon(variant: TrayIconVariant): NativeImage {
  const png = renderTrayIconPng(variant, 32);
  return nativeImage.createFromBuffer(png, { width: 32, height: 32, scaleFactor: 2 });
}

function formatUpdateMenuLabel(updateState?: UpdateState): string {
  if (!updateState) return '检查更新';
  if (updateState.status === 'checking') return '正在检查更新...';
  if (updateState.status === 'downloading') {
    const percent = Math.round(updateState.progress?.percent ?? 0);
    return `正在下载更新 (${percent}%)`;
  }
  if (updateState.status === 'downloaded' && updateState.latestVersion) {
    return `更新已就绪 (v${updateState.latestVersion}) · 重启安装`;
  }
  if (updateState.status === 'available' && updateState.latestVersion) {
    return `发现新版本 (v${updateState.latestVersion})`;
  }
  return '检查更新';
}

export interface TrayCallbacks {
  onShowWindow: () => void;
  onStartProxy: () => Promise<void>;
  onStopProxy: () => Promise<void>;
  onTakeoverConfig: () => Promise<void>;
  onRestoreConfig: () => Promise<void>;
  onOpenUpdates: () => void;
  onQuitApp: () => Promise<void>;
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly icons: Record<'running' | 'stopped' | 'warning', NativeImage>;
  private currentVariant: 'running' | 'stopped' | 'warning' = 'stopped';

  constructor(private readonly callbacks: TrayCallbacks) {
    this.icons = {
      running: createStatusTrayIcon('running'),
      stopped: createStatusTrayIcon('stopped'),
      warning: createStatusTrayIcon('warning')
    };
  }

  init(proxyStatus: ProxyStatus, codexStatus: CodexConfigStatus, updateState?: UpdateState): void {
    if (this.tray) return;
    this.tray = new Tray(this.icons.stopped);
    this.tray.on('click', () => this.callbacks.onShowWindow());
    this.tray.on('double-click', () => this.callbacks.onShowWindow());
    this.update(proxyStatus, codexStatus, updateState);
  }

  update(
    proxyStatus: ProxyStatus,
    codexStatus: CodexConfigStatus,
    updateState?: UpdateState
  ): void {
    if (!this.tray) return;

    const isTakenOverStopped = !proxyStatus.running && codexStatus.state === 'TakenOver';
    const isWarning =
      isTakenOverStopped ||
      codexStatus.state === 'ExternalModified' ||
      proxyStatus.state === 'error';

    const variant: 'running' | 'stopped' | 'warning' = isWarning
      ? 'warning'
      : proxyStatus.running
        ? 'running'
        : 'stopped';

    if (variant !== this.currentVariant) {
      this.currentVariant = variant;
      this.tray.setImage(this.icons[variant]);
    }

    const proxyText = proxyStatus.running
      ? `运行中 · ${proxyStatus.host}:${proxyStatus.port}`
      : proxyStatus.state === 'error'
        ? '端口异常'
        : '已停止';

    const configText =
      codexStatus.state === 'TakenOver'
        ? '已接管'
        : codexStatus.state === 'ExternalModified'
          ? '配置冲突'
          : codexStatus.state === 'Ready'
            ? '未接管'
            : '环境未配置';

    const summaryLabel = `${proxyText} · ${configText}`;
    const tooltip = isTakenOverStopped
      ? `Codex Proxy ⚠️ 告警：代理已停止，但 config.toml 仍指向本地代理`
      : `Codex Proxy — ${summaryLabel}`;

    this.tray.setToolTip(tooltip);

    const canTakeover = codexStatus.state === 'Ready';
    const canRestore = codexStatus.state === 'TakenOver';

    const menu = Menu.buildFromTemplate([
      {
        label: summaryLabel,
        enabled: false
      },
      { type: 'separator' },
      {
        label: '打开主窗口',
        click: () => this.callbacks.onShowWindow()
      },
      {
        label: proxyStatus.running ? '停止代理服务' : '启动代理服务',
        click: () => {
          if (proxyStatus.running) {
            void this.callbacks.onStopProxy();
          } else {
            void this.callbacks.onStartProxy();
          }
        }
      },
      {
        label: canRestore
          ? '还原原始 base_url'
          : canTakeover
            ? '启用配置接管'
            : codexStatus.state === 'ExternalModified'
              ? '配置冲突（请在主窗口处理）'
              : '启用配置接管（Codex 环境未配置）',
        enabled: canTakeover || canRestore,
        click: () => {
          if (canRestore) {
            void this.callbacks.onRestoreConfig();
          } else if (canTakeover) {
            void this.callbacks.onTakeoverConfig();
          }
        }
      },
      { type: 'separator' },
      {
        label: formatUpdateMenuLabel(updateState),
        click: () => this.callbacks.onOpenUpdates()
      },
      { type: 'separator' },
      {
        label: '彻底退出',
        click: () => {
          void this.callbacks.onQuitApp();
        }
      }
    ]);

    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}
