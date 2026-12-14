import http, {
  type ClientRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders
} from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { ConnectivityCheck } from '@codex-proxy/contracts/proxy';
import { joinUpstreamPath, validateCustomProxyUrl } from '../utils/url-validation';

export const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
const CONNECTIVITY_PROBE_TIMEOUT_MS = 15_000;

export type SystemProxyResolver = (targetUrl: string) => Promise<string | null>;

function bypassesEnvProxy(target: URL): boolean {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  const hostname = target.hostname.toLowerCase();
  const port = target.port || (target.protocol === 'https:' ? '443' : '80');

  return noProxy
    .toLowerCase()
    .split(/[,\s]+/)
    .some((entry) => {
      if (entry === '*') return true;

      const match = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(entry);
      if (!match) return false;

      const [, host, bypassPort] = match;
      if (bypassPort && bypassPort !== port) return false;
      const domain = host.replace(/^\*?\./, '');
      return hostname === domain || (host !== domain && hostname.endsWith(`.${domain}`));
    });
}

export function resolveEnvProxy(targetUrl: string): string | null {
  const target = URL.parse(targetUrl);
  if (!target || bypassesEnvProxy(target)) return null;

  const envVal =
    target.protocol === 'https:'
      ? process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.HTTP_PROXY ||
        process.env.http_proxy
      : process.env.HTTP_PROXY || process.env.http_proxy;

  if (!envVal?.trim()) return null;
  const trimmed = envVal.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export async function resolveEffectiveOutboundProxy(
  targetUrl: string,
  systemProxyResolver?: SystemProxyResolver
): Promise<URL | null> {
  let resolvedRaw: string | null = null;
  if (systemProxyResolver) {
    try {
      resolvedRaw = await systemProxyResolver(targetUrl);
    } catch {
      resolvedRaw = null;
    }
  }
  if (resolvedRaw === 'DIRECT') return null;
  if (!resolvedRaw) {
    resolvedRaw = resolveEnvProxy(targetUrl);
  }
  if (!resolvedRaw) return null;

  const check = validateCustomProxyUrl(resolvedRaw);
  return check.ok ? check.parsed : null;
}

function buildProxyAuthHeader(proxyUrl: URL): string | null {
  if (!proxyUrl.username && !proxyUrl.password) return null;
  const raw = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`;
  return `Basic ${Buffer.from(raw, 'utf8').toString('base64')}`;
}

function openConnectTunnel(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const proxyPort = Number(proxyUrl.port || (proxyUrl.protocol === 'https:' ? 443 : 80));
    const transport = proxyUrl.protocol === 'https:' ? https : http;
    const headers: OutgoingHttpHeaders = {
      Host: `${targetHost}:${targetPort}`
    };
    const proxyAuth = buildProxyAuthHeader(proxyUrl);
    if (proxyAuth) {
      headers['Proxy-Authorization'] = proxyAuth;
    }

    const req = transport.request({
      host: proxyUrl.hostname,
      port: proxyPort,
      method: 'CONNECT',
      signal,
      path: `${targetHost}:${targetPort}`,
      headers
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy();
      const err = new Error('连接出站代理超时') as NodeJS.ErrnoException;
      err.code = 'ETIMEDOUT';
      reject(err);
    }, timeoutMs);

    req.once('connect', (res, socket, head) => {
      clearTimeout(timer);
      if (settled) {
        socket.destroy();
        return;
      }
      if (res.statusCode !== 200) {
        settled = true;
        socket.destroy();
        const err = new Error(
          `出站代理 CONNECT 握手失败（HTTP ${res.statusCode ?? 0}）`
        ) as NodeJS.ErrnoException;
        err.code = 'EPROXYCONNECT';
        reject(err);
        return;
      }
      if (head.length > 0) {
        socket.unshift(head);
      }
      settled = true;
      resolve(socket);
    });

    req.once('error', (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(error);
    });

    req.end();
  });
}

export interface OutboundRequestParams {
  signal?: AbortSignal;
  targetUrl: URL;
  method: string;
  headers: OutgoingHttpHeaders;
  proxyUrl: URL | null;
  connectTimeoutMs: number;
  onResponse: (incoming: IncomingMessage) => void;
}

/**
 * Create an outbound HTTP/HTTPS request supporting direct connection,
 * HTTP proxy forwarding, and HTTPS over HTTP CONNECT tunnel.
 * Connect/TTFB timeout is strictly cleared once response headers arrive,
 * so long-lived SSE streams are never killed by timeout.
 */
export async function createOutboundHttpRequest(
  params: OutboundRequestParams
): Promise<ClientRequest> {
  const { targetUrl, method, headers, proxyUrl, connectTimeoutMs, onResponse } = params;
  const deadline = Date.now() + connectTimeoutMs;
  const isHttpsTarget = targetUrl.protocol === 'https:';
  const targetPort = Number(targetUrl.port || (isHttpsTarget ? 443 : 80));
  const pathWithQuery = `${targetUrl.pathname}${targetUrl.search}`;

  let req: ClientRequest;
  let timer: NodeJS.Timeout | null = null;

  const wrappedOnResponse = (incoming: IncomingMessage) => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    onResponse(incoming);
  };

  if (!proxyUrl) {
    const transport = isHttpsTarget ? https : http;
    req = transport.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetPort,
        method,
        path: pathWithQuery,
        headers
      },
      wrappedOnResponse
    );
  } else if (!isHttpsTarget) {
    // Plain HTTP target via HTTP/HTTPS proxy: send absolute-URI request
    const proxyPort = Number(proxyUrl.port || (proxyUrl.protocol === 'https:' ? 443 : 80));
    const proxyTransport = proxyUrl.protocol === 'https:' ? https : http;
    const proxiedHeaders: OutgoingHttpHeaders = { ...headers, host: targetUrl.host };
    const proxyAuth = buildProxyAuthHeader(proxyUrl);
    if (proxyAuth) {
      proxiedHeaders['proxy-authorization'] = proxyAuth;
    }
    req = proxyTransport.request(
      {
        hostname: proxyUrl.hostname,
        port: proxyPort,
        method,
        path: targetUrl.href,
        headers: proxiedHeaders
      },
      wrappedOnResponse
    );
  } else {
    // HTTPS target via CONNECT tunnel
    const tunnelSocket = await openConnectTunnel(
      proxyUrl,
      targetUrl.hostname,
      targetPort,
      connectTimeoutMs,
      params.signal
    );
    if (params.signal?.aborted) {
      tunnelSocket.destroy();
      params.signal.throwIfAborted();
    }
    const tlsSocket = tls.connect({
      socket: tunnelSocket,
      servername: targetUrl.hostname
    });

    const singleUseAgent = new https.Agent({ keepAlive: false });
    (singleUseAgent as unknown as { createConnection: () => tls.TLSSocket }).createConnection =
      () => tlsSocket;

    req = https.request(
      {
        hostname: targetUrl.hostname,
        port: targetPort,
        method,
        path: pathWithQuery,
        headers,
        agent: singleUseAgent
      },
      wrappedOnResponse
    );
  }

  timer = setTimeout(
    () => {
      const timeoutErr = new Error(
        `上游连接或首包响应超时（>${Math.round(connectTimeoutMs / 1000)}s）`
      ) as NodeJS.ErrnoException;
      timeoutErr.code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
    },
    Math.max(1, deadline - Date.now())
  );

  req.once('close', () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  });

  req.once('error', () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  });

  return req;
}

export async function testUpstreamConnectivity(
  baseUrl: string,
  systemProxyResolver?: SystemProxyResolver
): Promise<ConnectivityCheck> {
  const checkedAt = new Date().toISOString();
  const startMs = Date.now();

  let probeUrl: URL;
  try {
    const parsedBase = new URL(baseUrl);
    const joinedPath = joinUpstreamPath(parsedBase.pathname, '/models');
    probeUrl = new URL(`${parsedBase.origin}${joinedPath}`);
  } catch {
    return {
      ok: false,
      reachable: false,
      statusCode: null,
      latencyMs: null,
      message: '上游地址格式无效',
      checkedAt
    };
  }

  try {
    const proxyUrl = await resolveEffectiveOutboundProxy(probeUrl.href, systemProxyResolver);
    const timeoutMs = CONNECTIVITY_PROBE_TIMEOUT_MS;

    const result = await new Promise<{ statusCode: number }>((resolve, reject) => {
      void createOutboundHttpRequest({
        targetUrl: probeUrl,
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'Codex-Proxy-HealthCheck/1.0'
        },
        proxyUrl,
        connectTimeoutMs: timeoutMs,
        onResponse: (incoming) => {
          incoming.resume();
          resolve({ statusCode: incoming.statusCode ?? 0 });
        }
      })
        .then((req) => {
          req.once('error', reject);
          req.end();
        })
        .catch(reject);
    });

    const latencyMs = Date.now() - startMs;
    const code = result.statusCode;

    if (code >= 200 && code < 400) {
      return {
        ok: true,
        reachable: true,
        statusCode: code,
        latencyMs,
        message: `连接成功（HTTP ${code}，${latencyMs} ms）`,
        checkedAt
      };
    }

    if (code === 401 || code === 403) {
      return {
        ok: true,
        reachable: true,
        statusCode: code,
        latencyMs,
        message: `网络可达，需客户端鉴权（HTTP ${code}，${latencyMs} ms）`,
        checkedAt
      };
    }

    if (code === 404 || code === 405) {
      return {
        ok: true,
        reachable: true,
        statusCode: code,
        latencyMs,
        message: `服务器可达，但探测路径 /models 返回 HTTP ${code}（${latencyMs} ms）`,
        checkedAt
      };
    }

    return {
      ok: false,
      reachable: true,
      statusCode: code,
      latencyMs,
      message: `上游服务返回异常状态码 HTTP ${code}（${latencyMs} ms）`,
      checkedAt
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const latencyMs = Date.now() - startMs;
    const reason =
      err.code === 'ETIMEDOUT'
        ? '连接或响应超时'
        : err.code === 'ENOTFOUND'
          ? '域名无法解析（DNS 失败）'
          : err.code === 'ECONNREFUSED'
            ? '目标拒绝连接'
            : err.message || '网络不可达';

    return {
      ok: false,
      reachable: false,
      statusCode: null,
      latencyMs,
      message: `探测失败：${reason}`,
      checkedAt
    };
  }
}
