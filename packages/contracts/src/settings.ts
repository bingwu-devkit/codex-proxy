import { z } from 'zod';

export const closeBehaviorSchema = z.enum(['minimize_to_tray', 'quit']);
export const quitTakeoverPolicySchema = z.enum(['auto_restore', 'prompt', 'keep']);
export const themeModeSchema = z.enum(['system', 'light', 'dark']);

export const appSettingsSchema = z.object({
  host: z.string().trim().min(1).default('127.0.0.1'),
  port: z.number().int().min(1).max(65535).default(8787),
  autoSyncPortToCodexConfig: z.boolean().default(true),
  strictPathWhitelist: z.boolean().default(false),
  strictBlockUnknownClients: z.boolean().default(false),
  logRetentionLimit: z.number().int().min(500).max(10000).default(1000),
  recordBodyEnabled: z.boolean().default(false),
  closeBehavior: closeBehaviorSchema.default('minimize_to_tray'),
  quitTakeoverPolicy: quitTakeoverPolicySchema.default('auto_restore'),
  autoLaunch: z.boolean().default(false),
  startMinimizedToTray: z.boolean().default(false),
  autoStartProxy: z.boolean().default(true),
  autoCheckUpdates: z.boolean().default(true),
  themeMode: themeModeSchema.default('system'),
  customCodexConfigPath: z.string().nullable().default(null),
  hasShownTrayHint: z.boolean().default(false)
});

export const appSettingsUpdateSchema = appSettingsSchema.partial();

export type CloseBehavior = z.infer<typeof closeBehaviorSchema>;
export type QuitTakeoverPolicy = z.infer<typeof quitTakeoverPolicySchema>;
export type ThemeMode = z.infer<typeof themeModeSchema>;
export type AppSettings = z.infer<typeof appSettingsSchema>;
export type AppSettingsUpdate = z.infer<typeof appSettingsUpdateSchema>;
