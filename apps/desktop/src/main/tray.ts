import zlib from 'node:zlib';
import { Menu, nativeImage, Tray, type NativeImage } from 'electron';
import type { CodexConfigStatus } from '@codex-proxy/contracts/codex-config';
import type { ProxyStatus } from '@codex-proxy/contracts/proxy';

// Pure-Node minimal RGBA -> PNG encoder so tray status icons render crisp at 32x32 without native deps
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter type None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

type Rgba = [number, number, number, number];

function createStatusTrayIcon(variant: 'running' | 'stopped' | 'warning'): NativeImage {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);

  const bg: Rgba =
    variant === 'running'
      ? [117, 83, 255, 255] // Sentry Blurple #7553FF
      : variant === 'warning'
        ? [213, 150, 0, 255] // Amber warning
        : [70, 64, 79, 255]; // Muted purple-gray #46404F

  const dot: Rgba =
    variant === 'running'
      ? [0, 242, 97, 255] // #00F261
      : variant === 'warning'
        ? [255, 206, 0, 255] // #FFCE00
        : [164, 158, 174, 255]; // #A49EAE

  const glyph: Rgba = [255, 255, 255, 255];
  const border: Rgba = [20, 17, 25, 255];

  const setPixel = (x: number, y: number, color: Rgba) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    pixels[idx] = color[0];
    pixels[idx + 1] = color[1];
    pixels[idx + 2] = color[2];
    pixels[idx + 3] = color[3];
  };

  // Draw rounded square base (2..27)
  for (let y = 2; y <= 27; y += 1) {
    for (let x = 2; x <= 27; x += 1) {
      const dx = x < 7 ? 7 - x : x > 22 ? x - 22 : 0;
      const dy = y < 7 ? 7 - y : y > 22 ? y - 22 : 0;
      const dist = Math.hypot(dx, dy);
      if (dist <= 5.2) {
        setPixel(x, y, dist > 4.2 ? border : bg);
      }
    }
  }

  // Draw clean geometric "C" / relay chevron inside
  for (let y = 8; y <= 21; y += 1) {
    for (let x = 8; x <= 20; x += 1) {
      const cx = x - 14.5;
      const cy = y - 14.5;
      const r = Math.hypot(cx, cy);
      if (r >= 3.2 && r <= 6.2 && !(cx > 1.5 && Math.abs(cy) < 2.6)) {
        setPixel(x, y, glyph);
      }
    }
  }

  // Draw bottom-right status indicator badge (center 24.5, 24.5)
  for (let y = 18; y < 32; y += 1) {
    for (let x = 18; x < 32; x += 1) {
      const dist = Math.hypot(x - 24.5, y - 24.5);
      if (dist <= 6.3) {
        setPixel(x, y, dist > 4.6 ? border : dot);
      }
    }
  }

  const png = encodeRgbaPng(size, size, pixels);
  return nativeImage.createFromBuffer(png, { width: 32, height: 32, scaleFactor: 2 });
}

export interface TrayCallbacks {
  onShowWindow: () => void;
  onStartProxy: () => Promise<void>;
  onStopProxy: () => Promise<void>;
  onTakeoverConfig: () => Promise<void>;
  onRestoreConfig: () => Promise<void>;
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

  init(proxyStatus: ProxyStatus, codexStatus: CodexConfigStatus): void {
    if (this.tray) return;
    this.tray = new Tray(this.icons.stopped);
    this.tray.on('click', () => this.callbacks.onShowWindow());
    this.tray.on('double-click', () => this.callbacks.onShowWindow());
    this.update(proxyStatus, codexStatus);
  }

  update(proxyStatus: ProxyStatus, codexStatus: CodexConfigStatus): void {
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
