import { z } from 'zod';

export const logActionSchema = z.enum(['rewritten', 'passthrough', 'blocked']);
export const logStatusSchema = z.enum(['pending', 'completed', 'error']);
export const logStatusGroupSchema = z.enum(['all', '2xx', '4xx', '5xx', 'error']);

export const headerDiffItemSchema = z.object({
  name: z.string(),
  status: z.enum(['modified', 'added', 'removed', 'unchanged']),
  before: z.string().nullable(),
  after: z.string().nullable()
});

export const sseSummarySchema = z.object({
  eventCount: z.number().int().nonnegative(),
  finalModel: z.string().nullable(),
  finalStatus: z.string().nullable(),
  errorPayload: z.string().nullable(),
  headText: z.string(),
  tailText: z.string(),
  truncated: z.boolean()
});

export const logEntrySummarySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  method: z.string(),
  path: z.string(),
  upstreamUrl: z.string(),
  clientLabel: z.string(),
  ruleId: z.string().nullable(),
  ruleName: z.string().nullable(),
  targetProfileId: z.string().nullable(),
  targetProfileName: z.string().nullable(),
  isUnknownClient: z.boolean(),
  action: logActionSchema,
  status: logStatusSchema,
  statusCode: z.number().int().nullable(),
  ttfbMs: z.number().int().nonnegative().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  requestId: z.string().nullable(),
  modelBefore: z.string().nullable(),
  modelAfter: z.string().nullable(),
  errorMessage: z.string().nullable(),
  originator: z.string(),
  userAgent: z.string(),
  bodyRecorded: z.boolean(),
  isSse: z.boolean()
});

export const logEntryDetailSchema = logEntrySummarySchema.extend({
  requestHeadersBefore: z.record(z.string(), z.string()),
  requestHeadersAfter: z.record(z.string(), z.string()),
  headerDiff: z.array(headerDiffItemSchema),
  responseHeaders: z.record(z.string(), z.string()),
  requestBody: z.string().nullable(),
  requestBodyTruncated: z.boolean(),
  responseBody: z.string().nullable(),
  responseBodyTruncated: z.boolean(),
  sseSummary: sseSummarySchema.nullable()
});

export const logQueryInputSchema = z.object({
  search: z.string().optional(),
  ruleId: z.string().optional(),
  action: z.union([logActionSchema, z.literal('all')]).optional(),
  statusGroup: logStatusGroupSchema.optional(),
  limit: z.number().int().min(1).max(2000).default(200),
  offset: z.number().int().min(0).default(0)
});

export const logTrafficBucketSchema = z.object({
  label: z.string(),
  timestamp: z.number(),
  ok: z.number().int().nonnegative(),
  clientErr: z.number().int().nonnegative(),
  serverErr: z.number().int().nonnegative()
});

export const logQueryResultSchema = z.object({
  items: z.array(logEntrySummarySchema),
  total: z.number().int().nonnegative(),
  buckets: z.array(logTrafficBucketSchema)
});

export const logIdSchema = z.string().min(1);

export const logExportResultSchema = z.object({
  canceled: z.boolean(),
  filePath: z.string().nullable(),
  count: z.number().int().nonnegative()
});

export type LogAction = z.infer<typeof logActionSchema>;
export type LogStatus = z.infer<typeof logStatusSchema>;
export type LogStatusGroup = z.infer<typeof logStatusGroupSchema>;
export type HeaderDiffItem = z.infer<typeof headerDiffItemSchema>;
export type SseSummary = z.infer<typeof sseSummarySchema>;
export type LogEntrySummary = z.infer<typeof logEntrySummarySchema>;
export type LogEntryDetail = z.infer<typeof logEntryDetailSchema>;
export type LogQueryInput = z.infer<typeof logQueryInputSchema>;
export type LogTrafficBucket = z.infer<typeof logTrafficBucketSchema>;
export type LogQueryResult = z.infer<typeof logQueryResultSchema>;
export type LogExportResult = z.infer<typeof logExportResultSchema>;
