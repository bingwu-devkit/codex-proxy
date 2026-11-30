import zlib from 'node:zlib';

type Rgba = readonly [number, number, number, number];
type Point = readonly [number, number];

export type TrayIconVariant = 'running' | 'stopped' | 'warning';

// Pure-Node minimal RGBA -> PNG encoder for deterministic icons with zero native dependencies.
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
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function sdfRoundedRect(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): number {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdfPolygon(px: number, py: number, vertices: ReadonlyArray<Point>): number {
  let minDistSq = Number.POSITIVE_INFINITY;
  let inside = false;
  const n = vertices.length;

  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const [ax, ay] = vertices[i];
    const [bx, by] = vertices[j];

    const ex = bx - ax;
    const ey = by - ay;
    const wx = px - ax;
    const wy = py - ay;

    const lenSq = ex * ex + ey * ey;
    const t = lenSq > 0 ? clamp01((wx * ex + wy * ey) / lenSq) : 0;
    const dx = wx - ex * t;
    const dy = wy - ey * t;
    const distSq = dx * dx + dy * dy;
    if (distSq < minDistSq) {
      minDistSq = distSq;
    }

    const intersects = ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax;
    if (intersects) {
      inside = !inside;
    }
  }

  const dist = Math.sqrt(minDistSq);
  return inside ? -dist : dist;
}

function blendPixel(pixels: Uint8Array, idx: number, color: Rgba, coverage: number): void {
  if (coverage <= 0) return;
  const srcA = (color[3] / 255) * coverage;
  if (srcA <= 0) return;

  const dstA = pixels[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;

  const invSrcA = 1 - srcA;
  pixels[idx] = Math.round((color[0] * srcA + pixels[idx] * dstA * invSrcA) / outA);
  pixels[idx + 1] = Math.round((color[1] * srcA + pixels[idx + 1] * dstA * invSrcA) / outA);
  pixels[idx + 2] = Math.round((color[2] * srcA + pixels[idx + 2] * dstA * invSrcA) / outA);
  pixels[idx + 3] = Math.round(outA * 255);
}

const BRAND_TOP_TRACK: ReadonlyArray<Point> = [
  [16, 25],
  [31, 25],
  [39, 17],
  [48, 17],
  [48, 25],
  [42, 25],
  [34, 33],
  [16, 33]
];

const BRAND_SHARD_TRACK: ReadonlyArray<Point> = [
  [16, 37],
  [30, 37],
  [22, 45],
  [16, 45]
];

const BRAND_BOTTOM_TRACK: ReadonlyArray<Point> = [
  [35, 37],
  [46.5, 37],
  [46.5, 45],
  [27, 45]
];

const TRAY_TOP_TRACK: ReadonlyArray<Point> = [
  [15, 24],
  [31, 24],
  [39, 16],
  [49, 16],
  [49, 25],
  [42, 25],
  [34, 33],
  [15, 33]
];

const TRAY_BOTTOM_TRACK: ReadonlyArray<Point> = [
  [34, 38],
  [49, 38],
  [49, 47],
  [25, 47]
];

const COLOR_SHADOW: Rgba = [16, 13, 22, 255]; // #100D16
const COLOR_TILE_BG: Rgba = [31, 27, 41, 255]; // #1F1B29
const COLOR_TILE_BORDER: Rgba = [70, 64, 79, 255]; // #46404F
const COLOR_WHITE: Rgba = [255, 255, 255, 255]; // #FFFFFF
const COLOR_BLURPLE: Rgba = [117, 83, 255, 255]; // #7553FF
const COLOR_BLURPLE_SHARD: Rgba = [117, 83, 255, 166]; // #7553FF @ 65%
const COLOR_LIVE_GREEN: Rgba = [0, 242, 97, 255]; // #00F261

/**
 * Renders the canonical Option D (Refraction Dual-Track Emblem) app icon as a crisp anti-aliased PNG.
 */
export function renderBrandIconPng(size = 128): Buffer {
  const pixels = new Uint8Array(size * size * 4);
  const scale = size / 64;

  for (let y = 0; y < size; y += 1) {
    const py = (y + 0.5) / scale;
    for (let x = 0; x < size; x += 1) {
      const px = (x + 0.5) / scale;
      const idx = (y * size + x) * 4;

      // 1. Chonk bottom shadow plate
      const shadowSdf = sdfRoundedRect(px, py, 4, 8, 56, 54, 14);
      blendPixel(pixels, idx, COLOR_SHADOW, clamp01(0.5 - shadowSdf * scale));

      // 2. Main dark plum tile fill + border stroke (2 SVG units)
      const tileSdf = sdfRoundedRect(px, py, 4, 4, 56, 54, 14);
      blendPixel(pixels, idx, COLOR_TILE_BG, clamp01(0.5 - tileSdf * scale));

      const borderSdf = Math.abs(tileSdf) - 1;
      blendPixel(pixels, idx, COLOR_TILE_BORDER, clamp01(0.5 - borderSdf * scale));

      // 3. Top-left incoming track (crisp white)
      const topSdf = sdfPolygon(px, py, BRAND_TOP_TRACK);
      blendPixel(pixels, idx, COLOR_WHITE, clamp01(0.5 - topSdf * scale));

      // 4. Bottom-left refraction shard (65% Blurple)
      const shardSdf = sdfPolygon(px, py, BRAND_SHARD_TRACK);
      blendPixel(pixels, idx, COLOR_BLURPLE_SHARD, clamp01(0.5 - shardSdf * scale));

      // 5. Bottom-right rewritten Blurple track
      const bottomSdf = sdfPolygon(px, py, BRAND_BOTTOM_TRACK);
      blendPixel(pixels, idx, COLOR_BLURPLE, clamp01(0.5 - bottomSdf * scale));

      // 6. Live rewritten output pulse block
      const pulseSdf = sdfRoundedRect(px, py, 42, 37, 6, 8, 1.5);
      blendPixel(pixels, idx, COLOR_LIVE_GREEN, clamp01(0.5 - pulseSdf * scale));
    }
  }

  return encodeRgbaPng(size, size, pixels);
}

/**
 * Renders the high-legibility 3-state Option D system tray icon (32x32 for HiDPI 16pt display).
 */
export function renderTrayIconPng(variant: TrayIconVariant, size = 32): Buffer {
  const pixels = new Uint8Array(size * size * 4);
  const scale = size / 64;

  const palette: { bg: Rgba; border: Rgba; topTrack: Rgba; bottomTrack: Rgba } =
    variant === 'running'
      ? {
          bg: COLOR_TILE_BG,
          border: COLOR_BLURPLE,
          topTrack: COLOR_WHITE,
          bottomTrack: COLOR_LIVE_GREEN
        }
      : variant === 'warning'
        ? {
            bg: COLOR_TILE_BG,
            border: [255, 206, 0, 255], // #FFCE00
            topTrack: COLOR_WHITE,
            bottomTrack: [255, 206, 0, 255]
          }
        : {
            bg: [46, 41, 54, 255], // #2E2936
            border: [106, 103, 114, 255], // #6A6772
            topTrack: [164, 158, 174, 255], // #A49EAE
            bottomTrack: [106, 103, 114, 255]
          };

  for (let y = 0; y < size; y += 1) {
    const py = (y + 0.5) / scale;
    for (let x = 0; x < size; x += 1) {
      const px = (x + 0.5) / scale;
      const idx = (y * size + x) * 4;

      // Full-height rounded square tile with thick 4-unit status border for 16px clarity
      const tileSdf = sdfRoundedRect(px, py, 4, 4, 56, 56, 14);
      blendPixel(pixels, idx, palette.bg, clamp01(0.5 - tileSdf * scale));

      const borderSdf = Math.abs(tileSdf) - 2;
      blendPixel(pixels, idx, palette.border, clamp01(0.5 - borderSdf * scale));

      const topSdf = sdfPolygon(px, py, TRAY_TOP_TRACK);
      blendPixel(pixels, idx, palette.topTrack, clamp01(0.5 - topSdf * scale));

      const bottomSdf = sdfPolygon(px, py, TRAY_BOTTOM_TRACK);
      blendPixel(pixels, idx, palette.bottomTrack, clamp01(0.5 - bottomSdf * scale));
    }
  }

  return encodeRgbaPng(size, size, pixels);
}
