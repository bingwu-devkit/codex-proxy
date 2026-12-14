import { capturePrefix, Budget, REWRITE_LIMIT, readForRewrite } from './body';
import type { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { pipeline } from 'node:stream';
import type { LogEntryDetail, LogEntrySummary } from '@codex-proxy/contracts/logs';
import type { ConnectivityCheck, ProxyState, ProxyStatus } from '@codex-proxy/contracts/proxy';
import type { DiscoveredClient } from '@codex-proxy/contracts/rules';
import {
  BODY_TRUNCATE_BYTES,
  extractSseSummary,
  type LogStore,
  truncateBodyBuffer
} from '../storage/log-store';
import type { AppStore } from '../storage/store';
import { computeHeaderDiff, headerValueToString, normalizeAndRedactHeaders } from '../utils/redact';
import {
  formatListenUrl,
  isModelRewriteEndpoint,
  joinUpstreamPath,
  STRICT_CODEX_PATH_RE
} from '../utils/url-validation';
import {
  createOutboundHttpRequest,
  DEFAULT_CONNECT_TIMEOUT_MS,
  resolveEffectiveOutboundProxy,
  type SystemProxyResolver
} from './outbound-transport';
import { applyProfileHeaders, extractCapturedProfileHeaders } from './rules-engine';

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
];

function stripHopByHopHeaders(rawHeaders: http.IncomingHttpHeaders): Record<string, string> {
  const result: Record<string, string> = {};
  const connectionHeader = headerValueToString(rawHeaders.connection);
  const dynamicHopByHop = new Set(
    connectionHeader
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean)
  );
  for (const name of HOP_BY_HOP_HEADERS) {
    dynamicHopByHop.add(name);
  }

  for (const [rawKey, rawVal] of Object.entries(rawHeaders)) {
    if (rawVal === undefined) continue;
    const key = rawKey.toLowerCase();
    if (dynamicHopByHop.has(key)) continue;
    result[key] = headerValueToString(rawVal);
  }
  return result;
}

function sendJsonError(response: ServerResponse, statusCode: number, message: string): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8'
  });
  response.end(JSON.stringify({ error: { message } }));
}

function formatBindError(host: string, port: number, error: NodeJS.ErrnoException): string {
  switch (error.code) {
    case 'EADDRINUSE':
      return `端口 ${host}:${port} 已被其他程序占用，请更换端口或关闭占用进程后重试`;
    case 'EACCES':
      return `没有权限绑定端口 ${host}:${port}（Windows/系统可能保留了该端口），请更换高位端口`;
    case 'EADDRNOTAVAIL':
      return `监听地址 ${host} 在本机不可用，请改回 127.0.0.1 或有效的本机网卡地址`;
    default:
      return `无法监听 ${host}:${port}：${error.message}`;
  }
}

export interface ProxyEngineHooks {
  onStatusChanged?: (status: ProxyStatus) => void;
  onLogAdded?: (entry: LogEntrySummary) => void;
  onLogUpdated?: (entry: LogEntrySummary) => void;
  onDiscoveredUpdated?: (clients: DiscoveredClient[]) => void;
  onProfileLearned?: () => void;
  resolveSystemProxy?: SystemProxyResolver;
}

export class ProxyEngine {
  active = 0;
  streams = 0;
  requests = 0;
  private readonly rewriteBudget = new Budget();
  private readonly recordingBudget = new Budget();
  private draining = new Set<http.Server>();
  private server: http.Server | null = null;
  private state: ProxyState = 'stopped';
  private startedAt: string | null = null;
  private errorMessage: string | null = null;
  private errorCode: string | null = null;
  private activeHost: string;
  private activePort: number;
  private lastConnectivityCheck: ConnectivityCheck | null = null;

  constructor(
    private readonly store: AppStore,
    private readonly logStore: LogStore,
    private readonly hooks: ProxyEngineHooks
  ) {
    const settings = store.getSettings();
    this.activeHost = settings.host;
    this.activePort = settings.port;
  }

  setLastConnectivityCheck(check: ConnectivityCheck | null): void {
    this.lastConnectivityCheck = check;
    this.emitStatus();
  }

  getStatus(): ProxyStatus {
    const settings = this.store.getSettings();
    const host = this.server ? this.activeHost : settings.host;
    const port = this.server ? this.activePort : settings.port;

    return {
      running: this.state === 'running' && this.server !== null,
      state: this.state,
      host,
      port,
      listenUrl: formatListenUrl(host, port),
      targetBaseUrl: settings.upstreamUrl || null,
      lastConnectivityCheck: this.lastConnectivityCheck ? { ...this.lastConnectivityCheck } : null,
      startedAt: this.startedAt,
      errorMessage: this.errorMessage,
      errorCode: this.errorCode,
      stats: this.logStore.getStats()
    };
  }

  emitStatus(): void {
    this.hooks.onStatusChanged?.(this.getStatus());
  }

  async start(): Promise<ProxyStatus> {
    const previous = this.server;
    if (
      this.server &&
      this.state === 'running' &&
      this.activeHost === this.store.getSettings().host &&
      this.activePort === this.store.getSettings().port
    ) {
      return this.getStatus();
    }

    if (!this.store.getSettings().upstreamUrl) {
      this.state = 'waiting_config';
      this.errorMessage = null;
      this.errorCode = null;
      this.emitStatus();
      return this.getStatus();
    }

    const settings = this.store.getSettings();
    const host = settings.host.trim() || '127.0.0.1';
    const port = settings.port;

    const server = http.createServer((request, response) => {
      this.active++;
      this.requests++;
      const lifetime = new AbortController();
      response.once('close', () => {
        this.active--;
        lifetime.abort();
      });
      void this.handleRequest(request, response, lifetime.signal).catch((error) => {
        console.error(error);
        if (response.headersSent) response.destroy();
        else sendJsonError(response, 500, '代理处理失败');
      });
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          server.removeListener('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
      });

      const address = server.address();
      this.server = server;
      if (previous) void this.drain(previous, 5000);
      this.activeHost = host;
      this.activePort = typeof address === 'object' && address ? address.port : port;
      this.state = 'running';
      this.startedAt = new Date().toISOString();
      this.errorMessage = null;
      this.errorCode = null;

      server.on('error', (err: NodeJS.ErrnoException) => {
        if (server !== this.server) return;
        this.state = 'error';
        this.errorCode = err.code ?? err.name;
        this.errorMessage = formatBindError(host, port, err);
        this.emitStatus();
      });

      this.emitStatus();
      return this.getStatus();
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      try {
        server.close();
      } catch {
        // ignore close failure
      }
      if (previous) throw new Error(formatBindError(host, port, err), { cause: error });
      this.server = null;
      this.state = 'error';
      this.startedAt = null;
      this.errorCode = err.code ?? err.name ?? 'EUNKNOWN';
      this.errorMessage = formatBindError(host, port, err);
      this.emitStatus();
      return this.getStatus();
    }
  }

  private drain(server: http.Server, ms: number) {
    this.draining.add(server);
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => server.closeAllConnections(), ms);
      server.close(() => {
        clearTimeout(timer);
        this.draining.delete(server);
        resolve();
      });
    });
  }
  async stop({ forceAfterMs = 5000 }: { forceAfterMs?: number } = {}): Promise<ProxyStatus> {
    for (const old of this.draining) old.closeAllConnections();
    if (!this.server) {
      this.state = this.store.getSettings().upstreamUrl ? 'stopped' : 'waiting_config';
      this.startedAt = null;
      this.emitStatus();
      return this.getStatus();
    }

    const closingServer = this.server;
    this.server = null;

    await this.drain(closingServer, forceAfterMs);
    this.state = 'stopped';
    this.startedAt = null;
    this.errorMessage = null;
    this.errorCode = null;
    this.emitStatus();
    return this.getStatus();
  }

  async restart(): Promise<ProxyStatus> {
    await this.stop();
    return this.start();
  }

  private async handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
    lifetime: AbortSignal
  ): Promise<void> {
    const startMs = Date.now();
    const requestIdLocal = randomUUID();
    const method = (request.method ?? 'GET').toUpperCase();
    const incomingUrl = request.url ?? '/';
    const settings = this.store.getSettings();

    const rawBeforeHeaders = normalizeAndRedactHeaders(request.headers);
    const originator = headerValueToString(request.headers.originator).trim();
    const userAgent = headerValueToString(request.headers['user-agent']).trim();

    if (!settings.upstreamUrl) {
      sendJsonError(response, 503, '请先在设置中填写上游地址');
      return;
    }

    let upstreamBase: URL;
    try {
      upstreamBase = new URL(settings.upstreamUrl);
    } catch {
      sendJsonError(response, 500, '上游地址格式无效');
      return;
    }

    // 1. Optional strict path whitelist
    if (settings.strictPathWhitelist && !STRICT_CODEX_PATH_RE.test(incomingUrl)) {
      const targetPath = joinUpstreamPath(upstreamBase.pathname, incomingUrl);
      const fullUpstreamUrl = `${upstreamBase.origin}${targetPath}`;
      const detail: LogEntryDetail = {
        id: requestIdLocal,
        timestamp: new Date(startMs).toISOString(),
        method,
        path: incomingUrl,
        upstreamUrl: fullUpstreamUrl,
        clientLabel: originator || '未知客户端',
        ruleId: null,
        ruleName: null,
        targetProfileId: null,
        targetProfileName: null,
        isUnknownClient: true,
        action: 'blocked',
        status: 'completed',
        statusCode: 404,
        ttfbMs: Date.now() - startMs,
        durationMs: Date.now() - startMs,
        requestId: null,
        modelBefore: null,
        modelAfter: null,
        errorMessage: '路径不在白名单内（已开启仅放行 /responses 与 /models）',
        originator,
        userAgent,
        bodyRecorded: false,
        isSse: false,
        requestHeadersBefore: rawBeforeHeaders,
        requestHeadersAfter: rawBeforeHeaders,
        headerDiff: computeHeaderDiff(rawBeforeHeaders, rawBeforeHeaders),
        responseHeaders: { 'content-type': 'application/json; charset=utf-8' },
        requestBody: null,
        requestBodyTruncated: false,
        responseBody: null,
        responseBodyTruncated: false,
        sseSummary: null
      };
      const summary = this.logStore.addEntry(detail);
      this.hooks.onLogAdded?.(summary);
      sendJsonError(response, 404, 'Use /responses or /models');
      return;
    }

    // 2. Strip hop-by-hop headers & match client rule
    const forwardedHeaders = stripHopByHopHeaders(request.headers);
    delete forwardedHeaders.host;

    const matchedRule = this.store.matchRule(forwardedHeaders);
    const isUnknownClient = matchedRule === null;

    let finalAction: 'rewritten' | 'passthrough' | 'blocked' = 'passthrough';
    let targetProfileId: string | null = null;
    let targetProfileName: string | null = null;
    let clientLabel = '未知客户端';
    let blockMessage: string | null = null;

    if (matchedRule) {
      if (matchedRule.action === 'block') {
        finalAction = 'blocked';
        clientLabel = matchedRule.name;
        blockMessage = `Client blocked by Codex Proxy rule: ${matchedRule.name}`;
      } else if (matchedRule.action === 'rewrite') {
        finalAction = 'rewritten';
        const profile = this.store.getProfileById(matchedRule.targetProfileId);
        if (profile) {
          targetProfileId = profile.id;
          targetProfileName = profile.name;
          clientLabel = `${matchedRule.name} → ${profile.name}`;
          const rewritten = applyProfileHeaders(forwardedHeaders, profile);
          Object.assign(forwardedHeaders, rewritten);
        } else {
          clientLabel = matchedRule.name;
        }
      } else {
        finalAction = 'passthrough';
        clientLabel = matchedRule.name;
        if (matchedRule.captureProfile && matchedRule.captureProfileId) {
          const captured = extractCapturedProfileHeaders(request.headers);
          const learnedChanged = this.store.updateProfileLearned(
            matchedRule.captureProfileId,
            captured
          );
          if (learnedChanged) {
            this.hooks.onProfileLearned?.();
          }
        }
      }
    } else if (settings.strictBlockUnknownClients) {
      finalAction = 'blocked';
      clientLabel = '未知客户端';
      blockMessage = 'Client not allowed by Codex Proxy strict mode';
    } else {
      finalAction = 'passthrough';
      clientLabel = originator ? `未知客户端 (${originator})` : '未知客户端';
    }

    const joinedPath = joinUpstreamPath(upstreamBase.pathname, incomingUrl);
    const targetUrl = new URL(`${upstreamBase.origin}${joinedPath}`);

    // If blocked, log & return 403 immediately
    if (finalAction === 'blocked' && blockMessage) {
      const sanitizedAfter = normalizeAndRedactHeaders(forwardedHeaders);
      const detail: LogEntryDetail = {
        id: requestIdLocal,
        timestamp: new Date(startMs).toISOString(),
        method,
        path: incomingUrl,
        upstreamUrl: targetUrl.href,
        clientLabel,
        ruleId: matchedRule?.id ?? null,
        ruleName: matchedRule?.name ?? null,
        targetProfileId,
        targetProfileName,
        isUnknownClient,
        action: 'blocked',
        status: 'completed',
        statusCode: 403,
        ttfbMs: Date.now() - startMs,
        durationMs: Date.now() - startMs,
        requestId: null,
        modelBefore: null,
        modelAfter: null,
        errorMessage: blockMessage,
        originator,
        userAgent,
        bodyRecorded: false,
        isSse: false,
        requestHeadersBefore: rawBeforeHeaders,
        requestHeadersAfter: sanitizedAfter,
        headerDiff: computeHeaderDiff(rawBeforeHeaders, sanitizedAfter),
        responseHeaders: { 'content-type': 'application/json; charset=utf-8' },
        requestBody: null,
        requestBodyTruncated: false,
        responseBody: null,
        responseBodyTruncated: false,
        sseSummary: null
      };
      const summary = this.logStore.addEntry(detail);
      this.hooks.onLogAdded?.(summary);
      if (isUnknownClient) {
        const discovered = this.store.recordDiscoveredClient({
          originator,
          userAgent,
          statusCode: 403,
          path: incomingUrl
        });
        this.hooks.onDiscoveredUpdated?.(discovered);
      }
      sendJsonError(response, 403, blockMessage);
      return;
    }

    // 3. Optional model override & optional request body recording
    const contentType = forwardedHeaders['content-type'] ?? '';
    const contentEncoding = forwardedHeaders['content-encoding'] ?? '';
    const readableJson =
      /^application\/json(?:\s*;|$)/i.test(contentType) &&
      /^(?:identity)?$/i.test(contentEncoding.trim());

    const needsModelRewrite = Boolean(
      matchedRule?.modelOverride &&
      method === 'POST' &&
      readableJson &&
      isModelRewriteEndpoint(incomingUrl)
    );
    const shouldRecordBody =
      settings.recordBodyEnabled &&
      this.logStore.canRecord &&
      this.recordingBudget.reserve(2 * BODY_TRUNCATE_BYTES, lifetime);
    if (settings.recordBodyEnabled && !shouldRecordBody) this.logStore.omitted++;
    let upload: Readable = request;
    let note: string | null = null;
    const size = Number(forwardedHeaders['content-length'] ?? REWRITE_LIMIT);
    const uploadDone = new AbortController();
    lifetime.addEventListener('abort', () => uploadDone.abort(), { once: true });
    const abort = new AbortController();
    lifetime.addEventListener(
      'abort',
      () => {
        if (!response.writableFinished) abort.abort();
      },
      { once: true }
    );
    request.on('error', () => abort.abort());

    let bufferedRequestBody: Buffer | undefined;
    let requestBodyLog: string | null = null;
    let requestBodyTruncated = false;
    let modelBefore: string | null = null;
    let modelAfter: string | null = null;

    if (
      needsModelRewrite &&
      (size > REWRITE_LIMIT || !this.rewriteBudget.reserve(size, uploadDone.signal))
    ) {
      note = '请求体过大或改写内存已满，已跳过模型改写';
    } else if (needsModelRewrite) {
      try {
        const buffer = await readForRewrite(request);
        if (!Buffer.isBuffer(buffer)) {
          upload = buffer;
          note = '请求体过大，已跳过模型改写';
        } else {
          let finalBuffer = buffer;
          try {
            const parsed = JSON.parse(buffer.toString('utf8')) as Record<string, unknown>;
            if (typeof parsed.model === 'string') {
              modelBefore = parsed.model;
              if (matchedRule?.modelOverride && parsed.model !== matchedRule.modelOverride) {
                parsed.model = matchedRule.modelOverride;
                modelAfter = matchedRule.modelOverride;
                finalBuffer = Buffer.from(JSON.stringify(parsed), 'utf8');
              } else {
                modelAfter = parsed.model;
              }
            }
          } catch {
            // Non-JSON payload, forward original untouched
          }
          bufferedRequestBody = finalBuffer;
          forwardedHeaders['content-length'] = String(finalBuffer.byteLength);
          if (shouldRecordBody) {
            const trunc = truncateBodyBuffer(finalBuffer, BODY_TRUNCATE_BYTES);
            requestBodyLog = trunc.text;
            requestBodyTruncated = trunc.truncated;
          }
        }
      } catch {
        sendJsonError(response, 400, 'Could not read the request body');
        return;
      }
    }

    // Record initial pending log entry
    const sanitizedAfter = normalizeAndRedactHeaders({
      ...forwardedHeaders,
      host: targetUrl.host
    });
    const initialDetail: LogEntryDetail = {
      id: requestIdLocal,
      timestamp: new Date(startMs).toISOString(),
      method,
      path: incomingUrl,
      upstreamUrl: targetUrl.href,
      clientLabel,
      ruleId: matchedRule?.id ?? null,
      ruleName: matchedRule?.name ?? null,
      targetProfileId,
      targetProfileName,
      isUnknownClient,
      action: finalAction,
      status: 'pending',
      statusCode: null,
      ttfbMs: null,
      durationMs: null,
      requestId: null,
      modelBefore,
      modelAfter,
      errorMessage: note,
      originator,
      userAgent,
      bodyRecorded: shouldRecordBody,
      isSse: false,
      requestHeadersBefore: rawBeforeHeaders,
      requestHeadersAfter: sanitizedAfter,
      headerDiff: computeHeaderDiff(rawBeforeHeaders, sanitizedAfter),
      responseHeaders: {},
      requestBody: requestBodyLog,
      requestBodyTruncated,
      responseBody: null,
      responseBodyTruncated: false,
      sseSummary: null
    };
    const pendingSummary = this.logStore.addEntry(initialDetail);
    this.hooks.onLogAdded?.(pendingSummary);

    const cancel = () => {
      const summary = this.logStore.updateEntry(requestIdLocal, {
        status: 'error',
        durationMs: Date.now() - startMs,
        errorMessage: '客户端已断开'
      });
      if (summary) this.hooks.onLogUpdated?.(summary);
    };
    if (response.destroyed || abort.signal.aborted) {
      cancel();
      return;
    }
    abort.signal.addEventListener('abort', cancel, { once: true });
    // 4. Send outbound request
    try {
      const deadline = Date.now() + DEFAULT_CONNECT_TIMEOUT_MS;
      const proxyUrl = await resolveEffectiveOutboundProxy(
        targetUrl.href,
        this.hooks.resolveSystemProxy
      );
      if (abort.signal.aborted) return;
      const connectTimeoutMs = deadline - Date.now();
      if (connectTimeoutMs <= 0)
        throw Object.assign(new Error('系统代理解析超时'), { code: 'ETIMEDOUT' });

      const outbound = await createOutboundHttpRequest({
        signal: abort.signal,
        targetUrl,
        method,
        headers: forwardedHeaders,
        proxyUrl,
        connectTimeoutMs,
        onResponse: (incoming) => {
          const ttfbMs = Date.now() - startMs;
          const statusCode = incoming.statusCode ?? 502;
          const rawReqId = headerValueToString(incoming.headers['x-request-id']).trim();
          const upstreamRequestId = rawReqId && /^[\w.-]{1,120}$/.test(rawReqId) ? rawReqId : null;
          const respContentType = headerValueToString(incoming.headers['content-type']);
          const isSse = respContentType.toLowerCase().includes('text/event-stream');
          if (response.destroyed) {
            incoming.destroy();
            return;
          }
          if (isSse) {
            this.streams++;
            incoming.once('close', () => this.streams--);
            incoming.setTimeout(600000, () => incoming.destroy(new Error('SSE 空闲超时')));
          }
          const responseHeadersForClient = stripHopByHopHeaders(incoming.headers);
          const sanitizedRespHeaders = normalizeAndRedactHeaders(incoming.headers);

          const updatedFirst = this.logStore.updateEntry(requestIdLocal, {
            statusCode,
            ttfbMs,
            requestId: upstreamRequestId,
            isSse,
            responseHeaders: sanitizedRespHeaders
          });
          if (updatedFirst) this.hooks.onLogUpdated?.(updatedFirst);

          if (isUnknownClient) {
            const discovered = this.store.recordDiscoveredClient({
              originator,
              userAgent,
              statusCode,
              path: incomingUrl
            });
            this.hooks.onDiscoveredUpdated?.(discovered);
          }

          response.writeHead(statusCode, responseHeadersForClient);
          response.flushHeaders();

          const captureResponse = shouldRecordBody
            ? capturePrefix(incoming, BODY_TRUNCATE_BYTES)
            : null;

          pipeline(incoming, response, (pipeError) => {
            const durationMs = Date.now() - startMs;
            if (pipeError && !outbound.destroyed) {
              outbound.destroy();
            }

            const { text: responseBodyText, truncated: respTruncated } = captureResponse?.() ?? {
              text: null,
              truncated: false
            };
            let sseSummary = null;
            if (responseBodyText !== null) {
              if (isSse) {
                sseSummary = extractSseSummary(responseBodyText, respTruncated);
                if (!modelBefore && sseSummary.finalModel) {
                  modelBefore = sseSummary.finalModel;
                }
              }
            }

            const finalSummary = this.logStore.updateEntry(requestIdLocal, {
              status: pipeError ? 'error' : 'completed',
              durationMs,
              modelBefore,
              modelAfter,
              errorMessage: pipeError ? pipeError.message : note,
              responseBody: responseBodyText,
              responseBodyTruncated: respTruncated,
              sseSummary
            });
            if (finalSummary) this.hooks.onLogUpdated?.(finalSummary);
          });
        }
      });

      outbound.once('finish', () => uploadDone.abort());
      outbound.on('error', (error: NodeJS.ErrnoException) => {
        const durationMs = Date.now() - startMs;
        const isTimeout = error.code === 'ETIMEDOUT';
        const statusCode = isTimeout ? 504 : 502;
        const message = isTimeout
          ? `Upstream request timed out (${error.message})`
          : `Could not connect to the upstream API (${error.code ?? error.name})`;

        const failedSummary = this.logStore.updateEntry(requestIdLocal, {
          status: 'error',
          statusCode,
          durationMs,
          errorMessage: message
        });
        if (failedSummary) this.hooks.onLogUpdated?.(failedSummary);
        if (response.destroyed) return;
        if (response.headersSent) {
          response.destroy(error);
          return;
        }
        sendJsonError(response, statusCode, message);
      });

      if (abort.signal.aborted) {
        outbound.destroy();
        return;
      }
      upload.on('error', () => {
        if (!outbound.destroyed) outbound.destroy();
      });

      abort.signal.addEventListener('abort', () => outbound.destroy(), { once: true });

      if (bufferedRequestBody !== undefined) {
        outbound.end(bufferedRequestBody);
      } else {
        if (shouldRecordBody && method !== 'GET' && method !== 'HEAD') {
          const captureRequest = capturePrefix(upload, BODY_TRUNCATE_BYTES);
          upload.once('end', () => {
            const { text: fullText, truncated: reqTruncated } = captureRequest();
            let detectedModel: string | null = null;
            if (readableJson && !reqTruncated) {
              try {
                const parsed = JSON.parse(fullText) as Record<string, unknown>;
                if (typeof parsed.model === 'string') detectedModel = parsed.model;
              } catch {
                // ignore
              }
            }
            modelBefore = detectedModel ?? modelBefore;
            const patchSummary = this.logStore.updateEntry(requestIdLocal, {
              requestBody: fullText || null,
              requestBodyTruncated: reqTruncated,
              modelBefore
            });
            if (patchSummary) this.hooks.onLogUpdated?.(patchSummary);
          });
        }

        upload.pipe(outbound);
      }
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      const durationMs = Date.now() - startMs;
      const isTimeout = err.code === 'ETIMEDOUT';
      const statusCode = isTimeout ? 504 : 502;
      const message = err.message || 'Could not connect to the upstream API';

      const failedSummary = this.logStore.updateEntry(requestIdLocal, {
        status: 'error',
        statusCode,
        durationMs,
        errorMessage: message
      });
      if (failedSummary) this.hooks.onLogUpdated?.(failedSummary);
      this.emitStatus();
      sendJsonError(response, statusCode, message);
    }
  }
}
