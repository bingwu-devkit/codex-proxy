import type { ClientRule, RuleMatcher } from '@codex-proxy/contracts/rules';

export const BUILTIN_RULE_CODEX_APP_ID = 'builtin-codex-app';
export const BUILTIN_RULE_CODEX_CLI_ID = 'builtin-codex-cli';

const CODEX_APP_UA_FALLBACK_RE = /^(?:Codex Desktop|codex_chatgpt_desktop|codex_desktop)\//i;
const CODEX_CLI_UA_FALLBACK_RE = /^(?:codex-tui|codex_cli_rs|codex_cli|codex_exec)\//i;

// Heuristic guard against catastrophic backtracking (ReDoS) in user-defined regexes
// Only flags repeating outer quantifiers (+, *, {m,n}) wrapping a group that already contains a quantifier.
const NESTED_QUANTIFIER_RE =
  /\([^()]*[+*][^()]*\)(?:[+*]|\{[0-9,]+\})|\([^()]*\{[0-9,]+\}[^()]*\)(?:[+*]|\{[0-9,]+\})/;
const BACKREFERENCE_RE = /\\[1-9]/;

export function validateSafeRegex(
  pattern: string
): { ok: true; regex: RegExp } | { ok: false; error: string } {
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

const compiledMatchers = new WeakMap<RuleMatcher, RegExp>();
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
      let regex = compiledMatchers.get(matcher);
      if (!regex || regex.source !== expected) {
        const compiled = validateSafeRegex(expected);
        if (!compiled.ok) return false;
        regex = compiled.regex;
        compiledMatchers.set(matcher, regex);
      }
      return regex.test(actual.slice(0, 1024));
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

export function matchFingerprint(
  { originator, userAgent }: { originator: string; userAgent: string },
  rules: ClientRule[]
): ClientRule | null {
  if (!originator && !userAgent) return null;
  return matchClientRule({ originator, 'user-agent': userAgent }, rules);
}
