import os from 'node:os';
import type {
  ImpersonationProfile,
  ImpersonationProfileLearned,
  ProfileEffectivePreview
} from '@codex-proxy/contracts/profiles';
import type {
  ClientRule,
  RuleMatcher,
  RuleTestInput,
  RuleTestResult
} from '@codex-proxy/contracts/rules';
import {
  BUILTIN_RULE_CODEX_APP_ID,
  BUILTIN_RULE_CODEX_CLI_ID
} from '../storage/store';
import { computeHeaderDiff, headerValueToString } from '../utils/redact';
import { isModelRewriteEndpoint } from '../utils/url-validation';

const CODEX_APP_UA_FALLBACK_RE = /^(?:Codex Desktop|codex_chatgpt_desktop|codex_desktop)\//i;
const CODEX_CLI_UA_FALLBACK_RE = /^(?:codex-tui|codex_cli_rs|codex_cli|codex_exec)\//i;

// Heuristic guard against catastrophic backtracking (ReDoS) in user-defined regexes
// Only flags repeating outer quantifiers (+, *, {m,n}) wrapping a group that already contains a quantifier.
const NESTED_QUANTIFIER_RE =
  /\([^()]*[+*][^()]*\)(?:[+*]|\{[0-9,]+\})|\([^()]*\{[0-9,]+\}[^()]*\)(?:[+*]|\{[0-9,]+\})/;
const BACKREFERENCE_RE = /\\[1-9]/;

export function validateSafeRegex(pattern: string): { ok: true; regex: RegExp } | { ok: false; error: string } {
  if (!pattern || pattern.length > 256) {
    return { ok: false, error: '正则表达式长度需在 1–256 个字符之间' };
  }
  if (NESTED_QUANTIFIER_RE.test(pattern)) {
    return { ok: false, error: '正则表达式包含可能导致回溯爆炸的嵌套量词，请简化表达式' };
  }
  if (BACKREFERENCE_RE.test(pattern)) {
    return { ok: false, error: '出于性能与安全考虑，暂不支持正则反向引用（\\1 等）' };
  }
  try {
    const regex = new RegExp(pattern, 'i');
    return { ok: true, regex };
  } catch (error) {
    return {
      ok: false,
      error: `正则表达式语法无效：${error instanceof Error ? error.message : String(error)}`
    };
  }
}

export function validateRuleMatchers(matchers: RuleMatcher[]): { ok: true } | { ok: false; error: string } {
  if (!matchers.length) {
    return { ok: false, error: '规则至少需要一条匹配条件' };
  }
  for (const matcher of matchers) {
    if (!matcher.field.trim()) {
      return { ok: false, error: '匹配条件缺少 Header 字段名' };
    }
    if (!matcher.value) {
      return { ok: false, error: `字段 ${matcher.field} 的匹配值不能为空` };
    }
    if (matcher.operator === 'regex') {
      const check = validateSafeRegex(matcher.value);
      if (!check.ok) {
        return { ok: false, error: `字段 ${matcher.field}：${check.error}` };
      }
    }
  }
  return { ok: true };
}

export function extractVersionFromUserAgent(userAgent?: string): string {
  const match = /^[^\s/]+\/([^\s]+)/.exec(userAgent ?? '');
  return match ? match[1] : '';
}

export function buildDefaultUserAgent(
  originator: string,
  version: string,
  clientVersion: string
): string {
  const platform =
    process.platform === 'win32'
      ? `Windows ${os.release()}`
      : process.platform === 'darwin'
        ? `Mac OS ${os.release()}`
        : `Linux ${os.release()}`;
  const arch =
    process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : process.arch;
  return `${originator}/${version} (${platform}; ${arch}) unknown (${originator}; ${clientVersion})`;
}

export function rewriteClientUserAgent(
  originalUserAgent: string,
  targetOriginator: string,
  targetVersion: string,
  targetClientVersion: string
): string {
  if (!originalUserAgent) {
    return buildDefaultUserAgent(targetOriginator, targetVersion, targetClientVersion);
  }
  let rewritten = originalUserAgent.replace(
    /^[^\s/]+\/[^\s]+/,
    `${targetOriginator}/${targetVersion}`
  );
  rewritten = rewritten.replace(
    /\((?:air-plugin|jetbrains)[^)]*\)\s*$/i,
    `(${targetOriginator}; ${targetClientVersion})`
  );
  return rewritten;
}

export function computeProfileEffectivePreview(
  profile: ImpersonationProfile
): ProfileEffectivePreview {
  const hasOverride = Boolean(
    profile.overrides.originator ||
      profile.overrides.userAgent ||
      profile.overrides.version ||
      profile.overrides.clientVersion ||
      profile.overrides.openaiBeta
  );
  const hasLearned = Boolean(
    profile.learned.originator ||
      profile.learned.userAgent ||
      profile.learned.version ||
      profile.learned.openaiBeta
  );

  const originator =
    profile.overrides.originator || profile.learned.originator || profile.defaultOriginator;
  const learnedUaVersion = extractVersionFromUserAgent(profile.learned.userAgent);
  const version =
    profile.overrides.version ||
    profile.learned.version ||
    learnedUaVersion ||
    profile.defaultVersion;
  const clientVersion = profile.overrides.clientVersion || profile.defaultClientVersion;
  const userAgent =
    profile.overrides.userAgent ||
    profile.learned.userAgent ||
    buildDefaultUserAgent(originator, version, clientVersion);
  const openaiBeta = profile.overrides.openaiBeta || profile.learned.openaiBeta || null;

  return {
    source: hasOverride ? 'override' : hasLearned ? 'learned' : 'default',
    originator,
    userAgent,
    version,
    clientVersion,
    openaiBeta,
    capturedAt: profile.learned.capturedAt ?? null
  };
}

export function applyProfileHeaders(
  headers: Record<string, string>,
  profile: ImpersonationProfile
): Record<string, string> {
  const next = { ...headers };
  const targetOriginator =
    profile.overrides.originator || profile.learned.originator || profile.defaultOriginator;
  const learnedUaVersion = extractVersionFromUserAgent(profile.learned.userAgent);
  const targetVersion =
    profile.overrides.version ||
    profile.learned.version ||
    learnedUaVersion ||
    profile.defaultVersion;
  const targetClientVersion = profile.overrides.clientVersion || profile.defaultClientVersion;

  const originalUserAgent = (next['user-agent'] ?? '').trim();
  const targetUserAgent =
    profile.overrides.userAgent ||
    profile.learned.userAgent ||
    rewriteClientUserAgent(originalUserAgent, targetOriginator, targetVersion, targetClientVersion);

  next.originator = targetOriginator;
  next['user-agent'] = targetUserAgent;

  if (profile.overrides.version || profile.learned.version || next.version !== undefined) {
    next.version = targetVersion;
  }

  const targetOpenaiBeta = profile.overrides.openaiBeta || profile.learned.openaiBeta;
  if (!next['openai-beta'] && targetOpenaiBeta) {
    next['openai-beta'] = targetOpenaiBeta;
  }

  return next;
}

export function extractCapturedProfileHeaders(
  headers: Record<string, string | string[] | undefined>
): ImpersonationProfileLearned {
  const originator = headerValueToString(headers.originator).trim();
  const userAgent = headerValueToString(headers['user-agent']).trim();
  const version = headerValueToString(headers.version).trim();
  const openaiBeta = headerValueToString(headers['openai-beta']).trim();

  const patch: ImpersonationProfileLearned = {};
  if (originator) patch.originator = originator;
  if (userAgent) patch.userAgent = userAgent;
  if (version) patch.version = version;
  if (openaiBeta) patch.openaiBeta = openaiBeta;
  return patch;
}

function evaluateMatcher(matcher: RuleMatcher, headers: Record<string, string>): boolean {
  const field = matcher.field.trim().toLowerCase();
  const actual = (headers[field] ?? '').trim();
  if (!actual) return false;

  const expected = matcher.value;
  switch (matcher.operator) {
    case 'contains':
      return actual.toLowerCase().includes(expected.toLowerCase());
    case 'startsWith':
      return actual.toLowerCase().startsWith(expected.toLowerCase());
    case 'equals':
      return actual.toLowerCase() === expected.toLowerCase();
    case 'regex': {
      const compiled = validateSafeRegex(expected);
      if (!compiled.ok) return false;
      // Guard input length for extra safety
      return compiled.regex.test(actual.slice(0, 1024));
    }
    default:
      return false;
  }
}

export function matchClientRule(
  normalizedHeaders: Record<string, string>,
  rules: ClientRule[]
): ClientRule | null {
  const ordered = rules.filter((r) => r.enabled).toSorted((a, b) => a.priority - b.priority);
  const originator = (normalizedHeaders.originator ?? '').trim();
  const userAgent = (normalizedHeaders['user-agent'] ?? '').trim();

  for (const rule of ordered) {
    const matcherHit =
      rule.matchLogic === 'all'
        ? rule.matchers.every((m) => evaluateMatcher(m, normalizedHeaders))
        : rule.matchers.some((m) => evaluateMatcher(m, normalizedHeaders));

    if (matcherHit) {
      return rule;
    }

    // PRD 4.2.2 fallback for built-in Codex App / Codex CLI rules when originator is empty
    if (
      rule.id === BUILTIN_RULE_CODEX_APP_ID &&
      !originator &&
      CODEX_APP_UA_FALLBACK_RE.test(userAgent)
    ) {
      return rule;
    }

    if (
      rule.id === BUILTIN_RULE_CODEX_CLI_ID &&
      !originator &&
      CODEX_CLI_UA_FALLBACK_RE.test(userAgent)
    ) {
      return rule;
    }
  }

  return null;
}

export function evaluateRuleTest(
  input: RuleTestInput,
  rules: ClientRule[],
  profiles: ImpersonationProfile[],
  strictBlockUnknownClients: boolean
): RuleTestResult {
  const before: Record<string, string> = {};
  if (input.originator.trim()) before.originator = input.originator.trim();
  if (input.userAgent.trim()) before['user-agent'] = input.userAgent.trim();
  if (input.version.trim()) before.version = input.version.trim();
  for (const [k, v] of Object.entries(input.customHeaders ?? {})) {
    const key = k.trim().toLowerCase();
    if (key && v.trim()) {
      before[key] = v.trim();
    }
  }

  const matchedRule = matchClientRule(before, rules);
  const modelBefore = input.model.trim() || null;

  if (!matchedRule) {
    const action = strictBlockUnknownClients ? 'block' : 'passthrough';
    return {
      matched: false,
      ruleId: null,
      ruleName: null,
      action,
      blockedByStrictMode: strictBlockUnknownClients,
      willCaptureProfile: false,
      targetProfileName: null,
      rewrittenHeaders: { ...before },
      headerChanges: computeHeaderDiff(before, before),
      modelBefore,
      modelAfter: modelBefore
    };
  }

  let after = { ...before };
  let targetProfileName: string | null = null;
  if (matchedRule.action === 'rewrite') {
    const profile =
      profiles.find((p) => p.id === matchedRule.targetProfileId) ?? profiles[0] ?? null;
    if (profile) {
      targetProfileName = profile.name;
      after = applyProfileHeaders(before, profile);
    }
  }

  const shouldRewriteModel =
    Boolean(matchedRule.modelOverride) &&
    input.method.toUpperCase() === 'POST' &&
    isModelRewriteEndpoint(input.path) &&
    modelBefore !== null;

  return {
    matched: true,
    ruleId: matchedRule.id,
    ruleName: matchedRule.name,
    action: matchedRule.action,
    blockedByStrictMode: false,
    willCaptureProfile: matchedRule.action === 'passthrough' && matchedRule.captureProfile,
    targetProfileName,
    rewrittenHeaders: after,
    headerChanges: computeHeaderDiff(before, after),
    modelBefore,
    modelAfter: shouldRewriteModel ? matchedRule.modelOverride : modelBefore
  };
}
