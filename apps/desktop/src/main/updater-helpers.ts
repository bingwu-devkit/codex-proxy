import type { UpdateState } from '@codex-proxy/contracts/updater';

export type RawReleaseNotes =
  | string
  | Array<{ version?: string | null; note?: string | null }>
  | null
  | undefined;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function htmlToPlainText(raw: string): string {
  const looksLikeHtml = /<\/?[a-z][\s\S]*>/i.test(raw);
  if (!looksLikeHtml) {
    return raw.trim();
  }

  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|tr)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(text)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeReleaseNotes(raw: RawReleaseNotes): string | null {
  if (!raw) return null;

  if (typeof raw === 'string') {
    const cleaned = htmlToPlainText(raw);
    return cleaned || null;
  }

  if (Array.isArray(raw)) {
    const sections = raw
      .map((item) => {
        const body = item.note ? htmlToPlainText(item.note) : '';
        if (!body) return '';
        const heading = item.version?.trim();
        return heading ? `v${heading.replace(/^v/i, '')}\n${body}` : body;
      })
      .filter(Boolean);
    return sections.length > 0 ? sections.join('\n\n') : null;
  }

  return null;
}

export function buildReleaseTagUrl(releasesUrl: string, version: string | null): string {
  const cleanBase = releasesUrl.replace(/\/+$/, '');
  if (!version?.trim()) return cleanBase;
  const normalizedTag = version.trim().replace(/^v/i, '');
  return `${cleanBase}/tag/v${normalizedTag}`;
}

export function formatUpdaterError(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('err_internet_disconnected') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again')
  ) {
    return '无法连接到 GitHub，请检查本机网络或系统代理设置后重试。';
  }
  if (lower.includes('etimedout') || lower.includes('err_connection_timed_out')) {
    return '连接 GitHub 超时，请稍后重试或前往 Releases 页面手动下载。';
  }
  if (lower.includes('err_connection_refused') || lower.includes('econnrefused')) {
    return '连接被拒绝，请检查系统代理配置或稍后重试。';
  }
  if (lower.includes('403') && lower.includes('rate limit')) {
    return 'GitHub 接口请求频率受限，请稍后重试或前往 Releases 页面查看。';
  }
  if (lower.includes('404') || lower.includes('cannot find latest.yml')) {
    return '当前版本发布信息尚未就绪（缺少 latest.yml），请稍后再试或前往 Releases 页面查看。';
  }

  const firstLine = rawMessage.split(/\r?\n/)[0]?.trim();
  return firstLine ? `检查或下载更新失败：${firstLine}` : '检查或下载更新失败，请稍后重试。';
}

export function createInitialUpdateState(
  currentVersion: string,
  supported: boolean,
  releasesUrl: string
): UpdateState {
  return {
    status: supported ? 'idle' : 'unsupported',
    currentVersion,
    latestVersion: null,
    releaseDate: null,
    releaseNotes: null,
    releaseUrl: releasesUrl,
    progress: null,
    errorMessage: null,
    lastCheckedAt: null
  };
}
