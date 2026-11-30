import { z } from 'zod';

export const upstreamLastCheckSchema = z.object({
  ok: z.boolean(),
  reachable: z.boolean(),
  statusCode: z.number().int().nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  message: z.string(),
  checkedAt: z.string()
});

export const upstreamSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, '上游名称不能为空').max(80),
  baseUrl: z.string().trim().min(1, 'Base URL 不能为空'),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastCheck: upstreamLastCheckSchema.nullable()
});

export const upstreamSaveSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, '上游名称不能为空').max(80),
  baseUrl: z.string().trim().min(1, 'Base URL 不能为空'),
  setActive: z.boolean().optional()
});

export const upstreamIdSchema = z.string().min(1);

export const upstreamTestInputSchema = z.object({
  id: z.string().optional(),
  baseUrl: z.string().optional()
});

export type UpstreamLastCheck = z.infer<typeof upstreamLastCheckSchema>;
export type Upstream = z.infer<typeof upstreamSchema>;
export type UpstreamSave = z.infer<typeof upstreamSaveSchema>;
export type UpstreamTestInput = z.infer<typeof upstreamTestInputSchema>;
