import { parse as parseToml } from 'smol-toml';
import type { CodexProviderOverview } from '@codex-proxy/contracts/codex-config';

export interface ParsedCodexConfig {
  valid: boolean;
  parseError: string | null;
  activeProvider: string | null;
  currentBaseUrl: string | null;
  providers: CodexProviderOverview[];
  missingReason: string | null;
}

export function inspectCodexTomlContent(content: string): ParsedCodexConfig {
  let doc: Record<string, unknown>;
  try {
    doc = parseToml(content) as Record<string, unknown>;
  } catch (error) {
    return {
      valid: false,
      parseError: error instanceof Error ? error.message : String(error),
      activeProvider: null,
      currentBaseUrl: null,
      providers: [],
      missingReason: `config.toml 解析失败：${error instanceof Error ? error.message : String(error)}`
    };
  }

  const rawProvider = doc.model_provider;
  const activeProvider =
    typeof rawProvider === 'string' && rawProvider.trim() ? rawProvider.trim() : null;

  const rawProvidersTable = doc.model_providers;
  const providersMap =
    rawProvidersTable && typeof rawProvidersTable === 'object' && !Array.isArray(rawProvidersTable)
      ? (rawProvidersTable as Record<string, unknown>)
      : {};

  const providers: CodexProviderOverview[] = Object.entries(providersMap).map(([name, val]) => {
    const table =
      val && typeof val === 'object' && !Array.isArray(val)
        ? (val as Record<string, unknown>)
        : null;
    const rawBaseUrl = table?.base_url;
    const baseUrl = typeof rawBaseUrl === 'string' && rawBaseUrl.trim() ? rawBaseUrl.trim() : null;
    return {
      name,
      baseUrl,
      isCurrent: activeProvider === name,
      hasBaseUrl: baseUrl !== null
    };
  });

  if (!activeProvider) {
    return {
      valid: false,
      parseError: null,
      activeProvider: null,
      currentBaseUrl: null,
      providers,
      missingReason: '顶层未配置有效的 model_provider 字段'
    };
  }

  const activeEntry = providers.find((p) => p.name === activeProvider);
  if (!activeEntry) {
    return {
      valid: false,
      parseError: null,
      activeProvider,
      currentBaseUrl: null,
      providers,
      missingReason: `未找到对应的 [model_providers.${activeProvider}] 配置区块`
    };
  }

  if (!activeEntry.baseUrl) {
    return {
      valid: false,
      parseError: null,
      activeProvider,
      currentBaseUrl: null,
      providers,
      missingReason: `当前 provider「${activeProvider}」未显式配置 base_url`
    };
  }

  return {
    valid: true,
    parseError: null,
    activeProvider,
    currentBaseUrl: activeEntry.baseUrl,
    providers,
    missingReason: null
  };
}

function parseSectionHeader(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('[') || trimmed.startsWith('[[')) return null;

  // Find closing bracket outside of quotes
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let closeIdx = -1;
  for (let i = 1; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inDouble && ch === ']') {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) return null;

  // After closing bracket, only whitespace or comment allowed
  const trailing = trimmed.slice(closeIdx + 1).trim();
  if (trailing && !trailing.startsWith('#')) return null;

  const inner = trimmed.slice(1, closeIdx).trim();
  const segments: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let esc = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (esc) {
      current += ch;
      esc = false;
      continue;
    }
    if (quote === '"' && ch === '\\') {
      esc = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '.') {
      segments.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  segments.push(current.trim());
  return segments;
}

function escapeTomlBasicString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function replaceBaseUrlInLine(line: string, newBaseUrl: string): string | null {
  const keyMatch = /^(\s*base_url\s*=\s*)(.+)$/.exec(line);
  if (!keyMatch) return null;

  const prefix = keyMatch[1];
  const rest = keyMatch[2];
  const quote = rest[0];

  if (quote === '"') {
    let escaped = false;
    for (let i = 1; i < rest.length; i += 1) {
      const ch = rest[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        const suffix = rest.slice(i + 1);
        return `${prefix}"${escapeTomlBasicString(newBaseUrl)}"${suffix}`;
      }
    }
    return null;
  }

  if (quote === "'") {
    const endIdx = rest.indexOf("'", 1);
    if (endIdx === -1) return null;
    const suffix = rest.slice(endIdx + 1);
    if (!newBaseUrl.includes("'")) {
      return `${prefix}'${newBaseUrl}'${suffix}`;
    }
    return `${prefix}"${escapeTomlBasicString(newBaseUrl)}"${suffix}`;
  }

  return null;
}

/**
 * Losslessly replaces ONLY `base_url = "..."` inside `[model_providers.<providerName>]`,
 * preserving all comments, blank lines, indentation, line endings (\r\n or \n),
 * and every other TOML table/key untouched.
 */
export function replaceProviderBaseUrlLossless(
  content: string,
  providerName: string,
  newBaseUrl: string
): string {
  // Split while preserving exact line endings
  const lineParts = content.split(/(\r\n|\n)/);
  let inTargetSection = false;
  let replaced = false;

  for (let i = 0; i < lineParts.length; i += 2) {
    const line = lineParts[i];
    const section = parseSectionHeader(line);
    if (section) {
      inTargetSection =
        section.length === 2 && section[0] === 'model_providers' && section[1] === providerName;
      continue;
    }

    if (inTargetSection) {
      const updated = replaceBaseUrlInLine(line, newBaseUrl);
      if (updated !== null) {
        lineParts[i] = updated;
        replaced = true;
        break;
      }
    }
  }

  if (!replaced) {
    throw new Error(
      `未能定位 [model_providers.${providerName}] 中的 base_url 行，为防止破坏配置已中止改写`
    );
  }

  const nextContent = lineParts.join('');
  // Verify the rewritten content parses cleanly and resolves to the exact newBaseUrl
  const verification = inspectCodexTomlContent(nextContent);
  if (verification.parseError) {
    throw new Error(`改写后 TOML 校验失败：${verification.parseError}`);
  }
  const verifiedProvider = verification.providers.find((p) => p.name === providerName);
  if (verifiedProvider?.baseUrl !== newBaseUrl) {
    throw new Error('改写后 base_url 校验结果不一致，已中止写入');
  }

  return nextContent;
}
