import { z } from 'zod';

export const impersonationProfileLearnedSchema = z.object({
  originator: z.string().optional(),
  userAgent: z.string().optional(),
  version: z.string().optional(),
  openaiBeta: z.string().optional(),
  capturedAt: z.string().optional()
});

export const impersonationProfileOverridesSchema = z.object({
  originator: z.string().optional(),
  userAgent: z.string().optional(),
  version: z.string().optional(),
  clientVersion: z.string().optional(),
  openaiBeta: z.string().optional()
});

export const profileEffectivePreviewSchema = z.object({
  source: z.enum(['override', 'learned', 'default']),
  originator: z.string(),
  userAgent: z.string(),
  version: z.string(),
  clientVersion: z.string(),
  openaiBeta: z.string().nullable(),
  capturedAt: z.string().nullable()
});

export const impersonationProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  builtIn: z.boolean(),
  description: z.string().optional(),
  defaultOriginator: z.string().min(1),
  defaultVersion: z.string().min(1),
  defaultClientVersion: z.string().min(1),
  autoLearnEnabled: z.boolean(),
  learned: impersonationProfileLearnedSchema,
  overrides: impersonationProfileOverridesSchema,
  effectivePreview: profileEffectivePreviewSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export const impersonationProfileSaveSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, '档案名称不能为空').max(80),
  description: z.string().max(240).optional(),
  defaultOriginator: z.string().trim().min(1, '默认 originator 不能为空'),
  defaultVersion: z.string().trim().min(1, '默认版本号不能为空'),
  defaultClientVersion: z.string().trim().min(1, '默认客户端版本不能为空'),
  autoLearnEnabled: z.boolean(),
  overrides: impersonationProfileOverridesSchema
});

export const profileIdSchema = z.string().min(1);

export type ImpersonationProfileLearned = z.infer<typeof impersonationProfileLearnedSchema>;
export type ImpersonationProfileOverrides = z.infer<typeof impersonationProfileOverridesSchema>;
export type ProfileEffectivePreview = z.infer<typeof profileEffectivePreviewSchema>;
export type ImpersonationProfile = z.infer<typeof impersonationProfileSchema>;
export type ImpersonationProfileSave = z.infer<typeof impersonationProfileSaveSchema>;
