import fs from 'node:fs';
import path from 'node:path';
import type {
  LogEntryDetail,
  LogEntrySummary,
  LogQueryInput,
  LogQueryResult,
  LogTrafficBucket,
  SseSummary
} from '@codex-proxy/contracts/logs';
import type { ProxyStats } from '@codex-proxy/contracts/proxy';
import { atomicWriteFileSync, ensureDir } from '../utils/atomic-fs';
import { buildMaskedCurlCommand, normalizeAndRedactHeaders } from '../utils/redact';

export const BODY_TRUNCATE_BYTES = 256 * 1024; // 256 KB

export function truncateBodyBuffer(
  buffer: Buffer,
  maxBytes = BODY_TRUNCATE_BYTES
): {
  text: string;
  truncated: boolean;
} {
  if (buffer.byteLength <= maxBytes) {
    return { text: buffer.toString('utf8'), truncated: false };
  }
  return {
    text: buffer.subarray(0, maxBytes).toString('utf8'),
    truncated: true
  };
}

export function extractSseSummary(rawText: string, truncated: boolean): SseSummary {
  const lines = rawText.split(/\r?\n/);
  let eventCount = 0;
  let finalModel: string | null = null;
  let finalStatus: string | null = null;
  let errorPayload: string | null = null;

  for (const line of lines) {
    if (line.startsWith('event:')) {
      eventCount += 1;
      continue;
    }
    if (!line.startsWith('data:')) continue;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr || payloadStr === '[DONE]') {
      if (payloadStr === '[DONE]') {
        finalStatus = finalStatus ?? 'completed';
      }
      continue;
    }
    if (eventCount === 0) eventCount += 1;
    try {
      const parsed = JSON.parse(payloadStr) as Record<string, unknown>;
      const responseObj = parsed.response as Record<string, unknown> | undefined;
      if (typeof parsed.model === 'string') finalModel = parsed.model;
      if (typeof responseObj?.model === 'string') finalModel = responseObj.model;
      if (typeof responseObj?.status === 'string') finalStatus = responseObj.status;
      if (typeof parsed.status === 'string') finalStatus = parsed.status;
      if (parsed.type === 'error' || parsed.error) {
        errorPayload = JSON.stringify(parsed.error ?? parsed, null, 2);
      }
    } catch {
      // Ignore non-JSON SSE chunks
    }
  }

  const headText = rawText.slice(0, 2000);
  const tailText = rawText.length > 2000 ? rawText.slice(-2000) : '';

  return {
    eventCount,
    finalModel,
    finalStatus,
    errorPayload,
    headText,
    tailText,
    truncated
  };
}

function toSummary(detail: LogEntryDetail): LogEntrySummary {
  return {
    id: detail.id,
    timestamp: detail.timestamp,
    method: detail.method,
    path: detail.path,
    upstreamUrl: detail.upstreamUrl,
    clientLabel: detail.clientLabel,
    ruleId: detail.ruleId,
    ruleName: detail.ruleName,
    targetProfileId: detail.targetProfileId,
    targetProfileName: detail.targetProfileName,
    isUnknownClient: detail.isUnknownClient,
    action: detail.action,
    status: detail.status,
    statusCode: detail.statusCode,
    ttfbMs: detail.ttfbMs,
    durationMs: detail.durationMs,
    requestId: detail.requestId,
    modelBefore: detail.modelBefore,
    modelAfter: detail.modelAfter,
    errorMessage: detail.errorMessage,
    originator: detail.originator,
    userAgent: detail.userAgent,
    bodyRecorded: detail.bodyRecorded,
    isSse: detail.isSse
  };
}

export class LogStore {
  private readonly logsDir: string;
  private readonly jsonlPath: string;
  private entries: LogEntryDetail[] = [];
  private retentionLimit: number;
  private sessionStartedAt: string;
  private dirtyCount = 0;

  constructor(dataDir: string, retentionLimit = 1000) {
    this.logsDir = path.join(dataDir, 'logs');
    this.jsonlPath = path.join(this.logsDir, 'requests.jsonl');
    this.retentionLimit = Math.min(10000, Math.max(500, retentionLimit));
    this.sessionStartedAt = new Date().toISOString();
    ensureDir(this.logsDir);
    this.loadFromDisk();
  }

  getLogsDir(): string {
    return this.logsDir;
  }

  setRetentionLimit(limit: number): void {
    this.retentionLimit = Math.min(10000, Math.max(500, limit));
    if (this.entries.length > this.retentionLimit) {
      this.entries = this.entries.slice(0, this.retentionLimit);
      this.compactToDisk();
    }
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.jsonlPath)) return;
    try {
      const content = fs.readFileSync(this.jsonlPath, 'utf8');
      const map = new Map<string, LogEntryDetail>();
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const entry = JSON.parse(trimmed) as LogEntryDetail;
          if (entry && typeof entry.id === 'string') {
            // Re-enforce redaction on load for defense in depth
            entry.requestHeadersBefore = normalizeAndRedactHeaders(
              entry.requestHeadersBefore ?? {}
            );
            entry.requestHeadersAfter = normalizeAndRedactHeaders(entry.requestHeadersAfter ?? {});
            entry.responseHeaders = normalizeAndRedactHeaders(entry.responseHeaders ?? {});
            map.set(entry.id, entry);
          }
        } catch {
          // Ignore malformed line
        }
      }
      this.entries = Array.from(map.values())
        .toSorted((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, this.retentionLimit);
    } catch {
      this.entries = [];
    }
  }

  addEntry(entry: LogEntryDetail): LogEntrySummary {
    const sanitized: LogEntryDetail = {
      ...entry,
      requestHeadersBefore: normalizeAndRedactHeaders(entry.requestHeadersBefore),
      requestHeadersAfter: normalizeAndRedactHeaders(entry.requestHeadersAfter),
      responseHeaders: normalizeAndRedactHeaders(entry.responseHeaders)
    };
    this.entries.unshift(sanitized);

    if (this.entries.length > this.retentionLimit) {
      this.entries = this.entries.slice(0, this.retentionLimit);
      this.compactToDisk();
    } else {
      this.appendLine(sanitized);
    }

    return toSummary(sanitized);
  }

  updateEntry(id: string, patch: Partial<LogEntryDetail>): LogEntrySummary | null {
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx < 0) return null;

    const current = this.entries[idx];
    const updated: LogEntryDetail = {
      ...current,
      ...patch,
      requestHeadersBefore: patch.requestHeadersBefore
        ? normalizeAndRedactHeaders(patch.requestHeadersBefore)
        : current.requestHeadersBefore,
      requestHeadersAfter: patch.requestHeadersAfter
        ? normalizeAndRedactHeaders(patch.requestHeadersAfter)
        : current.requestHeadersAfter,
      responseHeaders: patch.responseHeaders
        ? normalizeAndRedactHeaders(patch.responseHeaders)
        : current.responseHeaders
    };

    this.entries[idx] = updated;
    this.dirtyCount += 1;

    if (this.dirtyCount >= 200) {
      this.compactToDisk();
    } else {
      this.appendLine(updated);
    }

    return toSummary(updated);
  }

  private appendLine(entry: LogEntryDetail): void {
    try {
      ensureDir(this.logsDir);
      fs.appendFileSync(this.jsonlPath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (error) {
      console.error('Failed to append request log:', error);
    }
  }

  private compactToDisk(): void {
    this.dirtyCount = 0;
    try {
      const lines = this.entries
        .toReversed()
        .map((e) => JSON.stringify(e))
        .join('\n');
      atomicWriteFileSync(this.jsonlPath, lines ? `${lines}\n` : '');
    } catch (error) {
      console.error('Failed to compact request logs:', error);
    }
  }

  getDetail(id: string): LogEntryDetail | null {
    const found = this.entries.find((e) => e.id === id);
    return found ? structuredClone(found) : null;
  }

  buildCurl(id: string): string {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) {
      throw new Error('未找到对应的请求日志');
    }
    return buildMaskedCurlCommand({
      method: entry.method,
      url: entry.upstreamUrl,
      headers: entry.requestHeadersAfter,
      body: entry.requestBody
    });
  }

  clear(): void {
    this.entries = [];
    this.dirtyCount = 0;
    atomicWriteFileSync(this.jsonlPath, '');
  }

  private filterEntries(input: Partial<LogQueryInput>): LogEntryDetail[] {
    const search = input.search?.trim().toLowerCase() ?? '';
    const ruleId = input.ruleId && input.ruleId !== 'all' ? input.ruleId : null;
    const action = input.action && input.action !== 'all' ? input.action : null;
    const statusGroup = input.statusGroup && input.statusGroup !== 'all' ? input.statusGroup : null;

    return this.entries.filter((entry) => {
      if (ruleId) {
        if (ruleId === '__unknown__') {
          if (!entry.isUnknownClient) return false;
        } else if (entry.ruleId !== ruleId) {
          return false;
        }
      }
      if (action && entry.action !== action) return false;

      if (statusGroup) {
        const code = entry.statusCode;
        if (statusGroup === '2xx' && !(code !== null && code >= 200 && code < 300)) return false;
        if (statusGroup === '4xx' && !(code !== null && code >= 400 && code < 500)) return false;
        if (statusGroup === '5xx' && !(code !== null && code >= 500)) return false;
        if (
          statusGroup === 'error' &&
          !(entry.status === 'error' || (code !== null && code >= 400))
        ) {
          return false;
        }
      }

      if (search) {
        const haystack = [
          entry.path,
          entry.upstreamUrl,
          entry.clientLabel,
          entry.ruleName ?? '',
          entry.modelBefore ?? '',
          entry.modelAfter ?? '',
          entry.requestId ?? '',
          entry.originator,
          entry.userAgent,
          entry.errorMessage ?? ''
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }

      return true;
    });
  }

  query(input: Partial<LogQueryInput> = {}): LogQueryResult {
    const filtered = this.filterEntries(input);
    const offset = Math.max(0, input.offset ?? 0);
    const limit = Math.min(2000, Math.max(1, input.limit ?? 200));
    const items = filtered.slice(offset, offset + limit).map(toSummary);

    return {
      items,
      total: filtered.length,
      buckets: this.buildTrafficBuckets(filtered)
    };
  }

  queryDetailsForExport(input: Partial<LogQueryInput> = {}): LogEntryDetail[] {
    return this.filterEntries(input).map((e) => structuredClone(e));
  }

  buildTrafficBuckets(sourceEntries?: LogEntryDetail[], bucketCount = 24): LogTrafficBucket[] {
    const list = sourceEntries ?? this.entries;
    const nowMs = Date.now();
    // Use 5-minute buckets over the last 2 hours (24 buckets) for crisp Sentry-style histogram
    const bucketMs = 5 * 60 * 1000;
    const alignedEnd = Math.ceil(nowMs / bucketMs) * bucketMs;
    const startMs = alignedEnd - bucketCount * bucketMs;

    const buckets: LogTrafficBucket[] = Array.from({ length: bucketCount }, (_, idx) => {
      const ts = startMs + idx * bucketMs;
      const d = new Date(ts);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return {
        label: `${hh}:${mm}`,
        timestamp: ts,
        ok: 0,
        clientErr: 0,
        serverErr: 0
      };
    });

    for (const entry of list) {
      const ts = Date.parse(entry.timestamp);
      if (Number.isNaN(ts) || ts < startMs || ts > alignedEnd) continue;
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ts - startMs) / bucketMs)));
      const code = entry.statusCode;
      if (entry.status === 'error' || (code !== null && code >= 500)) {
        buckets[idx].serverErr += 1;
      } else if (code !== null && code >= 400) {
        buckets[idx].clientErr += 1;
      } else if (code !== null && code >= 200 && code < 400) {
        buckets[idx].ok += 1;
      }
    }

    return buckets;
  }

  getStats(): ProxyStats {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();

    let sessionTotal = 0;
    let sessionRewritten = 0;
    let sessionSuccess = 0;
    let sessionError = 0;
    let todayTotal = 0;
    let todayRewritten = 0;
    let todaySuccess = 0;
    let todayError = 0;

    for (const entry of this.entries) {
      const isSuccess =
        entry.statusCode !== null && entry.statusCode >= 200 && entry.statusCode < 300;
      const isError =
        entry.status === 'error' || (entry.statusCode !== null && entry.statusCode >= 400);
      const isRewritten = entry.action === 'rewritten';

      if (entry.timestamp >= this.sessionStartedAt) {
        sessionTotal += 1;
        if (isRewritten) sessionRewritten += 1;
        if (isSuccess) sessionSuccess += 1;
        if (isError) sessionError += 1;
      }

      if (entry.timestamp >= todayStart) {
        todayTotal += 1;
        if (isRewritten) todayRewritten += 1;
        if (isSuccess) todaySuccess += 1;
        if (isError) todayError += 1;
      }
    }

    return {
      sessionTotal,
      sessionRewritten,
      sessionSuccess,
      sessionError,
      todayTotal,
      todayRewritten,
      todaySuccess,
      todayError
    };
  }
}
