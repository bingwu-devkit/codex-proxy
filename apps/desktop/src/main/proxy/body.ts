import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';

export const REWRITE_LIMIT = 16 * 1024 * 1024;
const TOTAL = 64 * 1024 * 1024;
export class Budget {
  private reserved = 0;
  reserve(bytes: number, signal: AbortSignal) {
    if (bytes + this.reserved > TOTAL) return false;
    this.reserved += bytes;
    signal.addEventListener(
      'abort',
      () => {
        this.reserved -= bytes;
      },
      { once: true }
    );
    return true;
  }
}

// Preserve the prefix when a chunked upload exceeds the rewrite budget.
export async function readForRewrite(request: IncomingMessage): Promise<Buffer | Readable> {
  const it = request[Symbol.asyncIterator]();
  const chunks: Buffer[] = [];
  let bytes = 0;
  for (;;) {
    const next = await it.next();
    if (next.done) return Buffer.concat(chunks, bytes);
    chunks.push(next.value);
    bytes += next.value.length;
    if (bytes > REWRITE_LIMIT) {
      return Readable.from(
        (async function* () {
          yield* chunks;
          chunks.length = 0;
          for (;;) {
            const more = await it.next();
            if (more.done) return;
            yield more.value;
          }
        })(),
        { objectMode: false }
      );
    }
  }
}

// Retain a bounded prefix even if an SSE peer sends millions of tiny events.
export function capturePrefix(stream: Readable, limit: number) {
  let data: Buffer | undefined;
  let size = 0;
  let truncated = false;
  const collect = (chunk: Buffer | string) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const count = Math.min(limit - size, buf.length);
    if (!data || data.length < size + count) {
      const next = Buffer.allocUnsafe(Math.min(limit, Math.max(4096, size * 2, size + count)));
      data?.copy(next, 0, 0, size);
      data = next;
    }
    buf.copy(data, size, 0, count);
    size += count;
    if (count < buf.length) {
      truncated = true;
      stream.off('data', collect);
    }
  };
  stream.on('data', collect);
  return () => {
    stream.off('data', collect);
    const text = data?.toString('utf8', 0, size) ?? '';
    data = undefined;
    return { text, truncated };
  };
}
