import { z } from 'zod';

export const codexConfigStateSchema = z.enum([
  'Unconfigured',
  'Ready',
  'TakenOver',
  'ExternalModified'
]);

export const codexProviderOverviewSchema = z.object({
  name: z.string(),
  baseUrl: z.string().nullable(),
  isCurrent: z.boolean(),
  hasBaseUrl: z.boolean()
});

export const codexBackupSnapshotSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  createdAt: z.string(),
  reason: z.string(),
  providerName: z.string(),
  originalBaseUrl: z.string(),
  sizeBytes: z.number().int().nonnegative()
});

export const codexExternalDiffSchema = z.object({
  expectedBaseUrl: z.string().nullable(),
  actualBaseUrl: z.string().nullable(),
  expectedProvider: z.string().nullable(),
  actualProvider: z.string().nullable(),
  reason: z.string()
});

export const codexConfigStatusSchema = z.object({
  configPath: z.string(),
  defaultConfigPath: z.string(),
  isCustomPath: z.boolean(),
  state: codexConfigStateSchema,
  fileExists: z.boolean(),
  parseError: z.string().nullable(),
  missingReason: z.string().nullable(),
  activeProvider: z.string().nullable(),
  currentBaseUrl: z.string().nullable(),
  originalBaseUrl: z.string().nullable(),
  expectedLocalBaseUrl: z.string().nullable(),
  takenOverAt: z.string().nullable(),
  providers: z.array(codexProviderOverviewSchema),
  externalDiff: codexExternalDiffSchema.nullable()
});

export const codexSetPathInputSchema = z.object({
  path: z.string().nullable()
});

export const codexTakeoverInputSchema = z.object({
  syncOriginalToUpstream: z.boolean().default(true)
});

export const codexResolveConflictInputSchema = z.object({
  resolution: z.enum(['keep_external', 'force_restore', 'retake_over'])
});

export const codexBackupIdSchema = z.string().min(1);

export const codexBackupPreviewSchema = z.object({
  snapshot: codexBackupSnapshotSchema,
  snapshotContent: z.string(),
  currentContent: z.string().nullable()
});

export type CodexConfigState = z.infer<typeof codexConfigStateSchema>;
export type CodexProviderOverview = z.infer<typeof codexProviderOverviewSchema>;
export type CodexBackupSnapshot = z.infer<typeof codexBackupSnapshotSchema>;
export type CodexExternalDiff = z.infer<typeof codexExternalDiffSchema>;
export type CodexConfigStatus = z.infer<typeof codexConfigStatusSchema>;
export type CodexSetPathInput = z.infer<typeof codexSetPathInputSchema>;
export type CodexTakeoverInput = z.infer<typeof codexTakeoverInputSchema>;
export type CodexResolveConflictInput = z.infer<typeof codexResolveConflictInputSchema>;
export type CodexBackupPreview = z.infer<typeof codexBackupPreviewSchema>;
