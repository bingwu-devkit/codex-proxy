import { z } from 'zod';

export const appInfoSchema = z.object({
  version: z.string(),
  isPackaged: z.boolean(),
  githubUrl: z.string(),
  issuesUrl: z.string(),
  releasesUrl: z.string()
});

export const updateStatusSchema = z.enum([
  'idle',
  'checking',
  'available',
  'not-available',
  'downloading',
  'downloaded',
  'error',
  'unsupported'
]);

export const updateProgressSchema = z.object({
  percent: z.number(),
  bytesPerSecond: z.number(),
  transferred: z.number(),
  total: z.number()
});

export const updateStateSchema = z.object({
  status: updateStatusSchema,
  currentVersion: z.string(),
  latestVersion: z.string().nullable(),
  releaseDate: z.string().nullable(),
  releaseNotes: z.string().nullable(),
  releaseUrl: z.string().nullable(),
  progress: updateProgressSchema.nullable(),
  errorMessage: z.string().nullable(),
  lastCheckedAt: z.string().nullable()
});

export type AppInfo = z.infer<typeof appInfoSchema>;
export type UpdateStatus = z.infer<typeof updateStatusSchema>;
export type UpdateProgress = z.infer<typeof updateProgressSchema>;
export type UpdateState = z.infer<typeof updateStateSchema>;
