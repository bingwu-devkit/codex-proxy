import { z } from 'zod';

export const proxyStatsSchema = z.object({
  sessionTotal: z.number().int().nonnegative(),
  sessionRewritten: z.number().int().nonnegative(),
  sessionSuccess: z.number().int().nonnegative(),
  sessionError: z.number().int().nonnegative(),
  todayTotal: z.number().int().nonnegative(),
  todayRewritten: z.number().int().nonnegative(),
  todaySuccess: z.number().int().nonnegative(),
  todayError: z.number().int().nonnegative()
});

export const proxyStateSchema = z.enum(['running', 'stopped', 'waiting_upstream', 'error']);

export const proxyStatusSchema = z.object({
  running: z.boolean(),
  state: proxyStateSchema,
  host: z.string(),
  port: z.number().int().min(1).max(65535),
  listenUrl: z.string(),
  activeUpstreamId: z.string().nullable(),
  activeUpstreamName: z.string().nullable(),
  activeUpstreamUrl: z.string().nullable(),
  startedAt: z.string().nullable(),
  errorMessage: z.string().nullable(),
  errorCode: z.string().nullable(),
  pendingPortSync: z.boolean(),
  stats: proxyStatsSchema
});

export type ProxyStats = z.infer<typeof proxyStatsSchema>;
export type ProxyState = z.infer<typeof proxyStateSchema>;
export type ProxyStatus = z.infer<typeof proxyStatusSchema>;
