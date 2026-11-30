import { z } from 'zod';

export const ruleMatcherOperatorSchema = z.enum(['contains', 'startsWith', 'equals', 'regex']);

export const ruleMatcherSchema = z.object({
  id: z.string().min(1),
  field: z.string().trim().min(1, 'Header 字段名不能为空'),
  operator: ruleMatcherOperatorSchema,
  value: z.string().min(1, '匹配值不能为空')
});

export const ruleActionSchema = z.enum(['rewrite', 'passthrough', 'block']);
export const ruleMatchLogicSchema = z.enum(['any', 'all']);

export const clientRuleSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, '规则名称不能为空').max(80),
  builtIn: z.boolean(),
  enabled: z.boolean(),
  priority: z.number().int().nonnegative(),
  matchLogic: ruleMatchLogicSchema,
  matchers: z.array(ruleMatcherSchema).min(1, '至少配置一条匹配条件'),
  action: ruleActionSchema,
  targetProfileId: z.string().nullable(),
  captureProfile: z.boolean(),
  captureProfileId: z.string().nullable(),
  modelOverride: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const clientRuleSaveSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, '规则名称不能为空').max(80),
  enabled: z.boolean(),
  matchLogic: ruleMatchLogicSchema,
  matchers: z.array(ruleMatcherSchema).min(1, '至少配置一条匹配条件'),
  action: ruleActionSchema,
  targetProfileId: z.string().nullable(),
  captureProfile: z.boolean().default(false),
  captureProfileId: z.string().nullable().default(null),
  modelOverride: z.string().nullable().default(null)
});

export const ruleIdSchema = z.string().min(1);
export const ruleReorderSchema = z.object({
  orderedIds: z.array(z.string().min(1)).min(1)
});

export const discoveredClientSchema = z.object({
  id: z.string().min(1),
  originator: z.string(),
  userAgent: z.string(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  hitCount: z.number().int().positive(),
  lastStatusCode: z.number().int().nullable(),
  lastPath: z.string()
});

export const ruleTestInputSchema = z.object({
  originator: z.string().default(''),
  userAgent: z.string().default(''),
  version: z.string().default(''),
  customHeaders: z.record(z.string(), z.string()).default({}),
  method: z.string().default('POST'),
  path: z.string().default('/v1/responses'),
  model: z.string().default('')
});

export const ruleTestHeaderChangeSchema = z.object({
  name: z.string(),
  status: z.enum(['modified', 'added', 'removed', 'unchanged']),
  before: z.string().nullable(),
  after: z.string().nullable()
});

export const ruleTestResultSchema = z.object({
  matched: z.boolean(),
  ruleId: z.string().nullable(),
  ruleName: z.string().nullable(),
  action: ruleActionSchema,
  blockedByStrictMode: z.boolean(),
  willCaptureProfile: z.boolean(),
  targetProfileName: z.string().nullable(),
  rewrittenHeaders: z.record(z.string(), z.string()),
  headerChanges: z.array(ruleTestHeaderChangeSchema),
  modelBefore: z.string().nullable(),
  modelAfter: z.string().nullable()
});

export type RuleMatcherOperator = z.infer<typeof ruleMatcherOperatorSchema>;
export type RuleMatcher = z.infer<typeof ruleMatcherSchema>;
export type RuleAction = z.infer<typeof ruleActionSchema>;
export type RuleMatchLogic = z.infer<typeof ruleMatchLogicSchema>;
export type ClientRule = z.infer<typeof clientRuleSchema>;
export type ClientRuleSave = z.infer<typeof clientRuleSaveSchema>;
export type DiscoveredClient = z.infer<typeof discoveredClientSchema>;
export type RuleTestInput = z.infer<typeof ruleTestInputSchema>;
export type RuleTestHeaderChange = z.infer<typeof ruleTestHeaderChangeSchema>;
export type RuleTestResult = z.infer<typeof ruleTestResultSchema>;
