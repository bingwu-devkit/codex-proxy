const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export const STRICT_CODEX_PATH_RE =
  /^\/(?:v1\/)?((?:responses|models)(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*)(\?[^#]*)?$/;

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

export function normalizeBaseUrl(raw: string): string {
  const parsed = new URL(raw.trim());
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function formatListenUrl(host: string, port: number): string {
  const displayHost =
    host === '0.0.0.0'
      ? '127.0.0.1'
      : host.includes(':') && !host.startsWith('[')
        ? `[${host}]`
        : host;
  return `http://${displayHost}:${port}`;
}

export function validateUpstreamUrl(
  rawUrl: string,
  listenHost?: string,
  listenPort?: number
): { ok: true; normalized: string; parsed: URL } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: '上游 Base URL 不能为空' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '上游地址格式不合法，请输入完整的 http(s):// URL' };
  }

  if (
    parsed.protocol !== 'https:' &&
    !(parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))
  ) {
    return {
      ok: false,
      error: '上游地址必须使用 HTTPS，或仅在回环地址（localhost / 127.0.0.1 / [::1]）允许使用 HTTP'
    };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: '上游地址不允许包含用户名或密码凭据' };
  }

  if (parsed.search || parsed.hash) {
    return { ok: false, error: '上游地址应为基础路径（Base URL），不能包含查询参数或锚点' };
  }

  if (listenHost && listenPort) {
    const targetPort = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    const targetHost = parsed.hostname.toLowerCase();
    const currentListenHost = listenHost.trim().toLowerCase();
    const sameHost =
      targetHost === currentListenHost ||
      (isLoopbackHost(targetHost) &&
        (isLoopbackHost(currentListenHost) || currentListenHost === '0.0.0.0'));
    if (parsed.protocol === 'http:' && sameHost && targetPort === listenPort) {
      return {
        ok: false,
        error: `上游地址不能指向本代理当前监听端口（${listenHost}:${listenPort}），否则会造成自环转发死循环`
      };
    }
  }

  const normalized = normalizeBaseUrl(trimmed);
  return { ok: true, normalized, parsed };
}

export function validateCustomProxyUrl(
  rawUrl: string
): { ok: true; parsed: URL } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: '自定义出站代理地址不能为空' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '自定义出站代理地址格式不合法，例如 http://127.0.0.1:7890' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '出站代理仅支持 http:// 或 https:// 协议' };
  }

  if (!parsed.hostname) {
    return { ok: false, error: '出站代理缺少主机名' };
  }

  return { ok: true, parsed };
}

/**
 * Join upstream base path with incoming request path+query.
 * Preserves full incoming path by default, while preventing duplicate `/v1/v1/...`
 * when upstreamPath already ends with `/v1` and incoming path starts with `/v1/`.
 */
export function joinUpstreamPath(upstreamBasePath: string, incomingUrl: string): string {
  const cleanBase = upstreamBasePath.replace(/\/+$/, '');
  const normalizedIncoming = incomingUrl.startsWith('/') ? incomingUrl : `/${incomingUrl}`;

  const queryIndex = normalizedIncoming.indexOf('?');
  let incomingPath =
    queryIndex === -1 ? normalizedIncoming : normalizedIncoming.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : normalizedIncoming.slice(queryIndex);

  if (/(?:^|\/)v1$/i.test(cleanBase) && /^\/v1(?:\/|$)/i.test(incomingPath)) {
    incomingPath = incomingPath.replace(/^\/v1(?=\/|$)/i, '') || '/';
  }

  if (!cleanBase) {
    return `${incomingPath}${query}`;
  }

  if (incomingPath === '/') {
    return `${cleanBase}/${query}`;
  }

  return `${cleanBase}${incomingPath}${query}`;
}

export function extractCodexEndpoint(incomingUrl: string): string | null {
  const match = STRICT_CODEX_PATH_RE.exec(incomingUrl);
  return match ? match[1] : null;
}

export function isModelRewriteEndpoint(incomingUrl: string): boolean {
  const endpoint = extractCodexEndpoint(incomingUrl);
  return endpoint === 'responses' || endpoint === 'responses/compact';
}
