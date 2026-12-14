import { z } from 'zod';

export const closeBehaviorSchema = z.enum(['minimize_to_tray', 'quit']);
export const themeModeSchema = z.enum(['system', 'light', 'dark']);

const fields = {
  upstreamUrl: z.string().trim(),
  host: z.string().trim().min(1),
  port: z.number().int().min(1).max(65535),
  strictPathWhitelist: z.boolean(),
  strictBlockUnknownClients: z.boolean(),
  logRetentionLimit: z.number().int().min(500).max(50000),
  recordBodyEnabled: z.boolean(),
  closeBehavior: closeBehaviorSchema,
  autoLaunch: z.boolean(),
  startMinimizedToTray: z.boolean(),
  autoStartProxy: z.boolean(),
  autoCheckUpdates: z.boolean(),
  themeMode: themeModeSchema,
  hasShownTrayHint: z.boolean()
};

export const appSettingsSchema = z.object({
  upstreamUrl: fields.upstreamUrl.default(''),
  host: fields.host.default('127.0.0.1'),
  port: fields.port.default(8787),
  strictPathWhitelist: fields.strictPathWhitelist.default(false),
  strictBlockUnknownClients: fields.strictBlockUnknownClients.default(false),
  logRetentionLimit: fields.logRetentionLimit.default(50000),
  recordBodyEnabled: fields.recordBodyEnabled.default(false),
  closeBehavior: fields.closeBehavior.default('minimize_to_tray'),
  autoLaunch: fields.autoLaunch.default(false),
  startMinimizedToTray: fields.startMinimizedToTray.default(false),
  autoStartProxy: fields.autoStartProxy.default(true),
  autoCheckUpdates: fields.autoCheckUpdates.default(true),
  themeMode: fields.themeMode.default('system'),
  hasShownTrayHint: fields.hasShownTrayHint.default(false)
});

export const appSettingsUpdateSchema = z.object(fields).partial();

export type CloseBehavior = z.infer<typeof closeBehaviorSchema>;
export type ThemeMode = z.infer<typeof themeModeSchema>;
export type AppSettings = z.infer<typeof appSettingsSchema>;
export type AppSettingsUpdate = z.infer<typeof appSettingsUpdateSchema>;
