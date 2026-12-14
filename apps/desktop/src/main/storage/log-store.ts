import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { LogEntryDetail, LogQueryInput } from '@codex-proxy/contracts/logs';
import type { ProxyStats } from '@codex-proxy/contracts/proxy';
import { RpcClient } from '../rpc';
import { buildMaskedCurlCommand } from '../utils/redact';
import { toSummary } from './entry';
import type { DatabaseApi } from './worker';
import type { Minute } from './database';

export { BODY_TRUNCATE_BYTES, extractSseSummary, truncateBodyBuffer } from './entry';
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ROWS = 5000;
const session = () => ({
  sessionTotal: 0,
  sessionRewritten: 0,
  sessionSuccess: 0,
  sessionError: 0
});
type Info = ReturnType<DatabaseApi['info']>;
function estimate(entry: LogEntryDetail) {
  const { requestBody, responseBody, sseSummary, ...metadata } = entry;
  return (
    Buffer.byteLength(JSON.stringify(metadata)) +
    2 *
      ((requestBody?.length ?? 0) +
        (responseBody?.length ?? 0) +
        (sseSummary?.errorPayload?.length ?? 0) +
        (sseSummary?.headText.length ?? 0) +
        (sseSummary?.tailText.length ?? 0))
  );
}
type Row = { entry: LogEntryDetail; bytes: number };
export class LogStore {
  private readonly worker: Worker;
  private readonly rpc: RpcClient<DatabaseApi>;
  private cleared = new Set<string>();
  private active = new Map<string, LogEntryDetail>();
  private queue = new Map<string, Row>();
  private minutes = new Map<number, Minute>();
  private bytes = 0;
  private inflight = 0;
  private flushing: Promise<void> | null = null;
  private timer: NodeJS.Timeout;
  private stats = session();
  private info: Info = {
    todayPending: 0,
    todayTotal: 0,
    todayError: 0,
    todaySuccess: 0,
    todayRewritten: 0,
    bytes: 0,
    degraded: false
  };
  onCommit?: () => void;
  private lastCheck = 0;
  private closed = false;
  dropped = 0;
  omitted = 0;
  constructor(
    private dataDir: string,
    limit = 50000,
    workerFile = join(__dirname, 'database.js')
  ) {
    this.worker = new Worker(workerFile, { workerData: { dir: this.getLogsDir(), limit } });
    this.rpc = new RpcClient((msg) => this.worker.postMessage(msg, []), 120000);
    this.worker.on('message', (reply) => this.rpc.receive(reply));
    this.worker.on('error', (error) => console.error('存储进程异常', error));
    this.worker.on('exit', () => {
      this.rpc.disconnect();
      if (!this.closed) {
        this.info.degraded = true;

        process.emitWarning('存储线程退出');
        this.onFailure?.();
      }
    });
    this.timer = setInterval(() => this.flush(), 200);
    this.flush();
  }
  onFailure?: () => void;
  getLogsDir() {
    return join(this.dataDir, 'logs');
  }
  getStats(): ProxyStats {
    const { todaySuccess, todayRewritten, todayError, todayTotal } = this.info;
    return {
      ...this.stats,
      todayPending: this.info.todayPending,
      todaySuccess,
      todayRewritten,
      todayError,
      todayTotal
    };
  }
  get health() {
    return {
      queued: this.queue.size + this.inflight,
      dropped: this.dropped,
      omitted: this.omitted,
      databaseBytes: this.info.bytes,
      degraded: this.info.degraded
    };
  }
  get canRecord() {
    return (
      !this.info.degraded && this.bytes < MAX_BYTES * 0.8 && this.queue.size + this.inflight < 4000
    );
  }
  private count(entry: LogEntryDetail, isNew: boolean) {
    const time = Math.floor(Date.parse(entry.timestamp) / 60000) * 60000;
    let m = this.minutes.get(time);
    if (!m) {
      m = { time, total: 0, rewritten: 0, ok: 0, other: 0, client: 0, server: 0 };
      this.minutes.set(time, m);
    }
    if (isNew) {
      this.stats.sessionTotal++;
      m.total++;
      if (entry.action === 'rewritten') {
        this.stats.sessionRewritten++;
        m.rewritten++;
      }
    }
    if (entry.status === 'pending') return;
    const code = entry.statusCode ?? 0;
    if (entry.status === 'error' || code >= 500) {
      m.server++;
      this.stats.sessionError++;
    } else if (code >= 400) {
      m.client++;
      this.stats.sessionError++;
    } else if (code >= 200 && code < 300) {
      m.ok++;
      this.stats.sessionSuccess++;
    } else m.other++;
  }
  private enqueue(entry: LogEntryDetail) {
    const prior = this.queue.get(entry.id);
    const base = this.bytes - (prior?.bytes ?? 0);
    let bytes = estimate(entry);
    if (base + bytes > MAX_BYTES && entry.bodyRecorded) {
      entry = {
        ...entry,
        requestBody: null,
        responseBody: null,
        sseSummary: null,
        bodyRecorded: false
      };
      this.omitted++;
      bytes = estimate(entry);
    }
    if (base + bytes > MAX_BYTES || (!prior && this.queue.size + this.inflight >= MAX_ROWS)) {
      this.dropped++;
      return;
    }
    this.bytes = base + bytes;
    this.queue.set(entry.id, { entry, bytes });
    if (this.queue.size >= 100) this.flush();
  }
  addEntry(entry: LogEntryDetail) {
    this.count(entry, true);
    if (entry.status === 'pending') this.active.set(entry.id, entry);
    this.enqueue(entry);
    return toSummary(entry);
  }
  updateEntry(id: string, patch: Partial<LogEntryDetail>) {
    const current = this.active.get(id);
    if (!current) return null;
    const entry = { ...current, ...patch };
    if (entry.status !== 'pending') {
      this.active.delete(id);
      this.count(entry, false);
    } else this.active.set(id, entry);
    if (!this.cleared.has(id)) this.enqueue(entry);
    if (entry.status !== 'pending') this.cleared.delete(id);
    return toSummary(entry);
  }
  private flush() {
    if (this.flushing || this.closed) return;
    if (!this.queue.size && !this.minutes.size && Date.now() - this.lastCheck < 3000) return;
    const entries: LogEntryDetail[] = [];
    let bytes = 0;
    for (const [id, row] of this.queue) {
      this.queue.delete(id);
      entries.push(row.entry);
      bytes += row.bytes;
      if (entries.length === 100) break;
    }
    const minutes = [...this.minutes.values()];
    this.minutes.clear();
    this.inflight = entries.length;
    this.lastCheck = Date.now();
    const api = this.rpc.api;
    this.flushing = (
      entries.length || minutes.length ? api.write({ entries, minutes }) : api.info()
    )
      .then((info) => {
        this.info = info;
        if (entries.length) this.onCommit?.();
      })
      .catch((error) => {
        console.error(error);
        this.dropped += entries.length;
        this.info.degraded = true;
      })
      .finally(() => {
        this.inflight = 0;
        this.bytes -= bytes;
        this.flushing = null;
        if (this.queue.size >= 100) this.flush();
      });
  }
  async drain() {
    do {
      this.flush();
      await this.flushing;
    } while (this.flushing || this.queue.size || this.minutes.size);
  }
  async close() {
    clearInterval(this.timer);
    await this.drain();
    this.closed = true;
    try {
      await this.rpc.api.close();
    } finally {
      await this.worker.terminate();
    }
  }
  setRetentionLimit(limit: number) {
    return this.rpc.api.setLimit(limit);
  }
  async clear(stats = false) {
    if (this.info.degraded) throw new Error('数据库暂不可用，无法清空日志');
    if (stats) {
      this.active.clear();
      this.cleared.clear();
    } else for (const id of this.active.keys()) this.cleared.add(id);
    for (const row of this.queue.values()) this.bytes -= row.bytes;
    this.queue.clear();
    if (stats) {
      this.stats = session();
      this.minutes.clear();
    }
    const result = await this.rpc.api.clear(stats);
    this.info = result;
  }
  query(input: Partial<LogQueryInput> = {}) {
    return this.rpc.api.query(input);
  }
  getDetail(id: string) {
    return this.rpc.api.detail(id);
  }
  exportJson(input: Partial<LogQueryInput>, path: string) {
    return this.drain().then(() => this.rpc.api.exportJson(input, path));
  }
  async buildCurl(id: string) {
    const entry = await this.getDetail(id);
    if (!entry) throw new Error('未找到对应的请求日志');
    return buildMaskedCurlCommand({
      method: entry.method,
      url: entry.upstreamUrl,
      headers: entry.requestHeadersAfter,
      body: entry.requestBody
    });
  }
}
