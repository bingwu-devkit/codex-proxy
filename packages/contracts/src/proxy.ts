import { z } from 'zod';

export const connectivityCheckSchema = z.object({
  ok: z.boolean(),
  reachable: z.boolean(),
  statusCode: z.number().int().nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  message: z.string(),
  checkedAt: z.string()
});

export const proxyStatsSchema = z.object({
  sessionTotal: z.number().int().nonnegative(),
  sessionRewritten: z.number().int().nonnegative(),
  sessionSuccess: z.number().int().nonnegative(),
  sessionError: z.number().int().nonnegative(),
  todayPending: z.number().int().nonnegative().optional(),
  todayTotal: z.number().int().nonnegative(),
  todayRewritten: z.number().int().nonnegative(),
  todaySuccess: z.number().int().nonnegative(),
  todayError: z.number().int().nonnegative()
});

export const proxyStateSchema = z.enum(['running', 'stopped', 'waiting_config', 'error']);

export const proxyStatusSchema = z.object({
  running: z.boolean(),
  state: proxyStateSchema,
  host: z.string(),
  port: z.number().int().min(1).max(65535),
  listenUrl: z.string(),
  targetBaseUrl: z.string().nullable(),
  lastConnectivityCheck: connectivityCheckSchema.nullable(),
  startedAt: z.string().nullable(),
  errorMessage: z.string().nullable(),
  errorCode: z.string().nullable(),
  health: z
    .object({
      rss: z.number(),
      active: z.number(),
      streams: z.number(),
      rps: z.number(),
      lag: z.number(),
      queued: z.number(),
      dropped: z.number(),
      omitted: z.number(),
      databaseBytes: z.number(),
      degraded: z.boolean(),
      uptime: z.number()
    })
    .optional(),
  stats: proxyStatsSchema
});

export type ConnectivityCheck = z.infer<typeof connectivityCheckSchema>;
export type ProxyStats = z.infer<typeof proxyStatsSchema>;
export type ProxyState = z.infer<typeof proxyStateSchema>;
export type ProxyStatus = z.infer<typeof proxyStatusSchema>;
