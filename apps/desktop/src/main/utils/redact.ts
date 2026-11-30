import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import type { HeaderDiffItem } from '@codex-proxy/contracts/logs';

export const SENSITIVE_HEADER_RE =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key)$/i;

export const REDACTED_VALUE = '[REDACTED]';

export function headerValueToString(value: string | string[] | number | undefined): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.join(', ');
  return '';
}

export function normalizeAndRedactHeaders(
  headers: IncomingHttpHeaders | OutgoingHttpHeaders | Record<string, string | string[] | undefined>
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    if (rawVal === undefined) continue;
    const key = rawKey.toLowerCase();
    result[key] = SENSITIVE_HEADER_RE.test(key) ? REDACTED_VALUE : headerValueToString(rawVal);
  }
  return result;
}

export function computeHeaderDiff(
  before: Record<string, string>,
  after: Record<string, string>
): HeaderDiffItem[] {
  const allKeys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).toSorted(
    (a, b) => a.localeCompare(b)
  );

  const items: HeaderDiffItem[] = [];
  for (const name of allKeys) {
    const hasBefore = Object.prototype.hasOwnProperty.call(before, name);
    const hasAfter = Object.prototype.hasOwnProperty.call(after, name);
    const beforeVal = hasBefore ? before[name] : null;
    const afterVal = hasAfter ? after[name] : null;

    if (hasBefore && hasAfter) {
      items.push({
        name,
        status: beforeVal === afterVal ? 'unchanged' : 'modified',
        before: beforeVal,
        after: afterVal
      });
    } else if (!hasBefore && hasAfter) {
      items.push({
        name,
        status: 'added',
        before: null,
        after: afterVal
      });
    } else if (hasBefore && !hasAfter) {
      items.push({
        name,
        status: 'removed',
        before: beforeVal,
        after: null
      });
    }
  }

  // Sort modified/added/removed before unchanged for high-density troubleshooting
  const rank: Record<HeaderDiffItem['status'], number> = {
    modified: 0,
    added: 1,
    removed: 2,
    unchanged: 3
  };
  items.sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name));
  return items;
}

function shellEscapeSingle(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildMaskedCurlCommand(params: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | null;
}): string {
  const parts: string[] = ['curl'];
  const method = params.method.toUpperCase();
  if (method !== 'GET') {
    parts.push('-X', method);
  }
  parts.push(shellEscapeSingle(params.url));

  const redacted = normalizeAndRedactHeaders(params.headers);
  const ignoredForCurl = new Set(['content-length', 'host']);
  for (const [key, value] of Object.entries(redacted)) {
    if (ignoredForCurl.has(key)) continue;
    parts.push('-H', shellEscapeSingle(`${key}: ${value}`));
  }

  if (params.body && params.body.length > 0) {
    parts.push('--data-raw', shellEscapeSingle(params.body));
  }

  return parts.join(' \\\n  ');
}
