import type { LogEntrySummary } from '@codex-proxy/contracts/logs';
import type { ClientRule } from '@codex-proxy/contracts/rules';
import { matchFingerprint } from '../../../shared/client-matching';

type ClientLabelInput = Pick<
  LogEntrySummary,
  'isUnknownClient' | 'originator' | 'userAgent' | 'clientLabel'
>;

export function currentRuleForUnknown(entry: ClientLabelInput, rules: ClientRule[]) {
  return entry.isUnknownClient ? matchFingerprint(entry, rules) : null;
}

export function logClientLabel(entry: ClientLabelInput, rules: ClientRule[]) {
  const rule = currentRuleForUnknown(entry, rules);
  return rule ? `当前匹配 ${rule.name}（当时未知）` : entry.clientLabel;
}
