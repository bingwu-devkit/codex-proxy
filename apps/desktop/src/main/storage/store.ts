import {
  BUILTIN_RULE_CODEX_APP_ID,
  BUILTIN_RULE_CODEX_CLI_ID,
  matchClientRule,
  matchFingerprint
} from '../../shared/client-matching';
export { BUILTIN_RULE_CODEX_APP_ID, BUILTIN_RULE_CODEX_CLI_ID } from '../../shared/client-matching';
import { validateUpstreamUrl } from '../utils/url-validation';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  ImpersonationProfile,
  ImpersonationProfileLearned,
  ImpersonationProfileSave
} from '@codex-proxy/contracts/profiles';
import type { ClientRule, ClientRuleSave, DiscoveredClient } from '@codex-proxy/contracts/rules';
import {
  appSettingsSchema,
  type AppSettings,
  type AppSettingsUpdate
} from '@codex-proxy/contracts/settings';
import { ensureDir, readJsonFileSync, writeJsonFileSync } from '../utils/atomic-fs';

export const BUILTIN_PROFILE_CODEX_APP_ID = 'builtin-codex-desktop';
export const BUILTIN_PROFILE_CODEX_DESKTOP_ID = BUILTIN_PROFILE_CODEX_APP_ID;
export const BUILTIN_PROFILE_CODEX_CLI_ID = 'builtin-codex-cli';

export const BUILTIN_RULE_JETBRAINS_ID = 'builtin-jetbrains-ide';
export const DEFAULT_CODEX_APP_ORIGINATOR = 'Codex Desktop';
export const DEFAULT_CODEX_APP_VERSION = '0.171.0-alpha.13.2';
export const DEFAULT_CODEX_APP_CLIENT_VERSION = '26.1120.50957';

export const DEFAULT_CODEX_CLI_ORIGINATOR = 'codex-tui';
export const DEFAULT_CODEX_CLI_VERSION = '0.172.0';
export const DEFAULT_CODEX_CLI_CLIENT_VERSION = '0.170.0';

export function createBuiltInProfiles(now = new Date().toISOString()): ImpersonationProfile[] {
  return [
    {
      id: BUILTIN_PROFILE_CODEX_APP_ID,
      name: 'Codex App',
      builtIn: true,
      description:
        '官方 Codex Desktop 桌面客户端伪装档案，支持从真实 Codex App 流量自动学习特征头。',
      defaultOriginator: DEFAULT_CODEX_APP_ORIGINATOR,
      defaultVersion: DEFAULT_CODEX_APP_VERSION,
      defaultClientVersion: DEFAULT_CODEX_APP_CLIENT_VERSION,
      autoLearnEnabled: true,
      learned: {},
      overrides: {},
      createdAt: now,
      updatedAt: now
    },
    {
      id: BUILTIN_PROFILE_CODEX_CLI_ID,
      name: 'Codex CLI',
      builtIn: true,
      description:
        '官方 Codex CLI（codex-tui / codex_cli_rs）伪装档案，支持从本机终端 CLI 流量自动学习特征头。',
      defaultOriginator: DEFAULT_CODEX_CLI_ORIGINATOR,
      defaultVersion: DEFAULT_CODEX_CLI_VERSION,
      defaultClientVersion: DEFAULT_CODEX_CLI_CLIENT_VERSION,
      autoLearnEnabled: true,
      learned: {},
      overrides: {},
      createdAt: now,
      updatedAt: now
    }
  ];
}

const LEGACY_JETBRAINS_ORIGINATOR_REGEX =
  '^(?:air-plugin(?:[:._-][a-z0-9._-]+)*|jetbrains(?:[:._-][a-z0-9._-]+)*)$';
const SAFE_JETBRAINS_ORIGINATOR_REGEX = '^(?:air-plugin|jetbrains)(?:[:._-][a-z0-9:._-]+)?$';

export function createBuiltInRuleById(
  id: string,
  now = new Date().toISOString()
): ClientRule | null {
  if (id === BUILTIN_RULE_JETBRAINS_ID) {
    return {
      id: BUILTIN_RULE_JETBRAINS_ID,
      name: 'JetBrains IDE',
      builtIn: true,
      enabled: true,
      priority: 0,
      matchLogic: 'any',
      matchers: [
        {
          id: 'jb-originator',
          field: 'originator',
          operator: 'regex',
          value: SAFE_JETBRAINS_ORIGINATOR_REGEX
        },
        {
          id: 'jb-ua',
          field: 'user-agent',
          operator: 'regex',
          value: '(?:^(?:air-plugin|jetbrains)(?:[:._/-]|\\b)|\\((?:air-plugin|jetbrains)[^)]*\\))'
        }
      ],
      action: 'rewrite',
      targetProfileId: BUILTIN_PROFILE_CODEX_APP_ID,
      captureProfile: false,
      captureProfileId: null,
      modelOverride: null,
      createdAt: now,
      updatedAt: now
    };
  }

  if (id === BUILTIN_RULE_CODEX_APP_ID) {
    return {
      id: BUILTIN_RULE_CODEX_APP_ID,
      name: 'Codex App',
      builtIn: true,
      enabled: true,
      priority: 1,
      matchLogic: 'any',
      matchers: [
        {
          id: 'codex-originator',
          field: 'originator',
          operator: 'regex',
          value: '^(?:Codex Desktop|codex_chatgpt_desktop|codex_desktop)$'
        }
      ],
      action: 'passthrough',
      targetProfileId: null,
      captureProfile: true,
      captureProfileId: BUILTIN_PROFILE_CODEX_APP_ID,
      modelOverride: null,
      createdAt: now,
      updatedAt: now
    };
  }

  if (id === BUILTIN_RULE_CODEX_CLI_ID) {
    return {
      id: BUILTIN_RULE_CODEX_CLI_ID,
      name: 'Codex CLI',
      builtIn: true,
      enabled: true,
      priority: 2,
      matchLogic: 'any',
      matchers: [
        {
          id: 'codex-cli-originator',
          field: 'originator',
          operator: 'regex',
          value: '^(?:codex-tui|codex_cli_rs|codex_cli|codex_exec)$'
        }
      ],
      action: 'passthrough',
      targetProfileId: null,
      captureProfile: true,
      captureProfileId: BUILTIN_PROFILE_CODEX_CLI_ID,
      modelOverride: null,
      createdAt: now,
      updatedAt: now
    };
  }

  return null;
}

export function createBuiltInRules(now = new Date().toISOString()): ClientRule[] {
  return [
    createBuiltInRuleById(BUILTIN_RULE_JETBRAINS_ID, now)!,
    createBuiltInRuleById(BUILTIN_RULE_CODEX_APP_ID, now)!,
    createBuiltInRuleById(BUILTIN_RULE_CODEX_CLI_ID, now)!
  ];
}

interface RulesFilePayload {
  rules: ClientRule[];
  discovered: DiscoveredClient[];
}

export class AppStore {
  private readonly settingsFile: string;
  private readonly rulesFile: string;
  private readonly profilesFile: string;

  private settings: AppSettings;
  private rules: ClientRule[];
  private discovered: DiscoveredClient[];
  private profiles: ImpersonationProfile[];

  constructor(private readonly dataDir: string) {
    ensureDir(dataDir);
    this.settingsFile = path.join(dataDir, 'settings.json');
    this.rulesFile = path.join(dataDir, 'rules.json');
    this.profilesFile = path.join(dataDir, 'profiles.json');

    this.settings = this.loadSettings();
    this.profiles = this.loadProfiles();
    const rulesState = this.loadRulesState();
    this.rules = rulesState.rules;
    this.discovered = rulesState.discovered;
    if (this.removeMatchedFingerprints()) this.persistRulesState();
  }

  private loadSettings(): AppSettings {
    const raw = readJsonFileSync<Record<string, unknown>>(this.settingsFile);
    const parsed = appSettingsSchema.safeParse(raw ?? {});
    const settings = parsed.success ? parsed.data : appSettingsSchema.parse({});
    if (settings.upstreamUrl) {
      const result = validateUpstreamUrl(settings.upstreamUrl, settings.host, settings.port);
      settings.upstreamUrl = result.ok ? result.normalized : '';
    }
    if (!raw) {
      writeJsonFileSync(this.settingsFile, settings);
    }
    return settings;
  }

  private loadProfiles(): ImpersonationProfile[] {
    const defaults = createBuiltInProfiles();
    const raw = readJsonFileSync<ImpersonationProfile[]>(this.profilesFile);
    if (!Array.isArray(raw) || raw.length === 0) {
      writeJsonFileSync(this.profilesFile, defaults);
      return defaults;
    }

    const rawById = new Map(raw.map((p) => [p.id, p]));
    let migrated = raw.length !== defaults.length;

    const normalized = defaults.map((def) => {
      const existing = rawById.get(def.id);
      if (!existing) {
        migrated = true;
        return def;
      }
      if (existing.name !== def.name || existing.description !== def.description) {
        migrated = true;
      }
      return {
        ...def,
        autoLearnEnabled: existing.autoLearnEnabled,
        learned: existing.learned ?? {},
        overrides: existing.overrides ?? {},
        createdAt: existing.createdAt ?? def.createdAt,
        updatedAt: existing.updatedAt ?? def.updatedAt
      };
    });

    if (migrated) {
      writeJsonFileSync(this.profilesFile, normalized);
    }
    return normalized;
  }

  private loadRulesState(): RulesFilePayload {
    const raw = readJsonFileSync<RulesFilePayload>(this.rulesFile);
    if (!raw || !Array.isArray(raw.rules) || raw.rules.length === 0) {
      const payload: RulesFilePayload = {
        rules: createBuiltInRules(),
        discovered: []
      };
      writeJsonFileSync(this.rulesFile, payload);
      return payload;
    }

    const validProfileIds = new Set([BUILTIN_PROFILE_CODEX_APP_ID, BUILTIN_PROFILE_CODEX_CLI_ID]);
    let changed = false;
    const rules = raw.rules
      .filter((r) => {
        if (r.id === 'builtin-vscode-codex') {
          changed = true;
          return false;
        }
        return true;
      })
      .map((r) => {
        const next = { ...r };
        if (next.targetProfileId && !validProfileIds.has(next.targetProfileId)) {
          next.targetProfileId = BUILTIN_PROFILE_CODEX_APP_ID;
          changed = true;
        }
        if (next.captureProfileId && !validProfileIds.has(next.captureProfileId)) {
          next.captureProfileId = BUILTIN_PROFILE_CODEX_APP_ID;
          changed = true;
        }
        if (Array.isArray(next.matchers)) {
          let matchersChanged = false;
          const migratedMatchers = next.matchers.map((m) => {
            if (m.operator === 'regex' && m.value === LEGACY_JETBRAINS_ORIGINATOR_REGEX) {
              matchersChanged = true;
              return { ...m, value: SAFE_JETBRAINS_ORIGINATOR_REGEX };
            }
            return m;
          });
          if (matchersChanged) {
            next.matchers = migratedMatchers;
            changed = true;
          }
        }
        return next;
      });

    const now = new Date().toISOString();
    for (const builtInId of [
      BUILTIN_RULE_JETBRAINS_ID,
      BUILTIN_RULE_CODEX_APP_ID,
      BUILTIN_RULE_CODEX_CLI_ID
    ]) {
      if (!rules.some((r) => r.id === builtInId)) {
        const builtIn = createBuiltInRuleById(builtInId, now);
        if (builtIn) {
          rules.push(builtIn);
          changed = true;
        }
      }
    }
    rules.sort((a, b) => a.priority - b.priority);
    rules.forEach((r, idx) => {
      r.priority = idx;
    });

    const payload: RulesFilePayload = {
      rules,
      discovered: Array.isArray(raw.discovered)
        ? raw.discovered
            .filter((d) => typeof d?.originator === 'string' && typeof d?.userAgent === 'string')
            .slice(0, 50)
        : []
    };
    if (changed) {
      writeJsonFileSync(this.rulesFile, payload);
    }
    return payload;
  }

  // ---- Settings ----
  getSettings(): AppSettings {
    return { ...this.settings };
  }

  updateSettings(patch: AppSettingsUpdate): AppSettings {
    const next = appSettingsSchema.parse({ ...this.settings, ...patch });
    if (next.upstreamUrl || patch.upstreamUrl !== undefined) {
      const result = validateUpstreamUrl(next.upstreamUrl, next.host, next.port);
      if (!result.ok) throw new Error(result.error);
      next.upstreamUrl = result.normalized;
    }
    writeJsonFileSync(this.settingsFile, next);
    this.settings = next;
    return { ...next };
  }

  // ---- Profiles ----
  listProfiles(): ImpersonationProfile[] {
    return this.profiles.map((p) => ({
      ...p,
      learned: { ...p.learned },
      overrides: { ...p.overrides }
    }));
  }

  getProfileById(id: string | null): ImpersonationProfile | null {
    if (!id) return null;
    return this.profiles.find((p) => p.id === id) ?? null;
  }

  saveProfile(input: ImpersonationProfileSave): ImpersonationProfile {
    const idx = this.profiles.findIndex((p) => p.id === input.id);
    if (idx < 0) {
      throw new Error('仅支持配置内置的 Codex App 与 Codex CLI 伪装档案');
    }

    const now = new Date().toISOString();
    const cleanedOverrides: ImpersonationProfile['overrides'] = {};
    if (input.overrides.originator?.trim()) {
      cleanedOverrides.originator = input.overrides.originator.trim();
    }
    if (input.overrides.userAgent?.trim()) {
      cleanedOverrides.userAgent = input.overrides.userAgent.trim();
    }
    if (input.overrides.version?.trim()) cleanedOverrides.version = input.overrides.version.trim();
    if (input.overrides.clientVersion?.trim()) {
      cleanedOverrides.clientVersion = input.overrides.clientVersion.trim();
    }
    if (input.overrides.openaiBeta?.trim()) {
      cleanedOverrides.openaiBeta = input.overrides.openaiBeta.trim();
    }

    const existing = this.profiles[idx];
    const saved: ImpersonationProfile = {
      ...existing,
      autoLearnEnabled: input.autoLearnEnabled,
      overrides: cleanedOverrides,
      updatedAt: now
    };
    this.profiles[idx] = saved;

    writeJsonFileSync(this.profilesFile, this.profiles);
    return { ...saved, learned: { ...saved.learned }, overrides: { ...saved.overrides } };
  }

  updateProfileLearned(profileId: string, learnedPatch: ImpersonationProfileLearned): boolean {
    const idx = this.profiles.findIndex((p) => p.id === profileId);
    if (idx < 0) return false;
    const profile = this.profiles[idx];
    if (!profile.autoLearnEnabled) return false;

    let changed = false;
    const nextLearned: ImpersonationProfileLearned = { ...profile.learned };
    if (learnedPatch.originator && nextLearned.originator !== learnedPatch.originator) {
      nextLearned.originator = learnedPatch.originator;
      changed = true;
    }
    if (learnedPatch.userAgent && nextLearned.userAgent !== learnedPatch.userAgent) {
      nextLearned.userAgent = learnedPatch.userAgent;
      changed = true;
    }
    if (learnedPatch.version && nextLearned.version !== learnedPatch.version) {
      nextLearned.version = learnedPatch.version;
      changed = true;
    }
    if (learnedPatch.openaiBeta && nextLearned.openaiBeta !== learnedPatch.openaiBeta) {
      nextLearned.openaiBeta = learnedPatch.openaiBeta;
      changed = true;
    }

    if (!changed) return false;
    const now = new Date().toISOString();
    nextLearned.capturedAt = now;
    this.profiles[idx] = {
      ...profile,
      learned: nextLearned,
      updatedAt: now
    };
    this.profilesTimer ??= setTimeout(() => {
      try {
        this.flushProfiles();
      } catch (e) {
        console.error(e);
      }
    }, 500);
    return true;
  }

  resetProfileLearned(id: string): ImpersonationProfile {
    const idx = this.profiles.findIndex((p) => p.id === id);
    if (idx < 0) throw new Error('未找到指定的伪装档案');
    this.profiles[idx] = {
      ...this.profiles[idx],
      learned: {},
      updatedAt: new Date().toISOString()
    };
    writeJsonFileSync(this.profilesFile, this.profiles);
    return { ...this.profiles[idx], learned: {}, overrides: { ...this.profiles[idx].overrides } };
  }

  // ---- Rules & Discovered Clients ----
  matchRule(headers: Record<string, string>) {
    return matchClientRule(headers, this.rules);
  }
  listRules(): ClientRule[] {
    return this.rules.map((r) => ({
      ...r,
      matchers: r.matchers.map((m) => ({ ...m }))
    }));
  }

  saveRule(input: ClientRuleSave): ClientRule {
    const now = new Date().toISOString();
    const idx = input.id ? this.rules.findIndex((r) => r.id === input.id) : -1;
    let saved: ClientRule;

    const normalizedModel = input.modelOverride?.trim() ? input.modelOverride.trim() : null;
    const targetProfileId =
      input.action === 'rewrite' ? input.targetProfileId || BUILTIN_PROFILE_CODEX_DESKTOP_ID : null;
    const captureProfile = input.action === 'passthrough' ? Boolean(input.captureProfile) : false;
    const captureProfileId = captureProfile
      ? input.captureProfileId || BUILTIN_PROFILE_CODEX_DESKTOP_ID
      : null;

    if (idx >= 0) {
      const existing = this.rules[idx];
      saved = {
        ...existing,
        name: input.name.trim(),
        enabled: input.enabled,
        matchLogic: input.matchLogic,
        matchers: input.matchers.map((m) => ({
          id: m.id || randomUUID(),
          field: m.field.trim().toLowerCase(),
          operator: m.operator,
          value: m.value
        })),
        action: input.action,
        targetProfileId,
        captureProfile,
        captureProfileId,
        modelOverride: normalizedModel,
        updatedAt: now
      };
      this.rules[idx] = saved;
    } else {
      saved = {
        id: randomUUID(),
        name: input.name.trim(),
        builtIn: false,
        enabled: input.enabled,
        priority: this.rules.length,
        matchLogic: input.matchLogic,
        matchers: input.matchers.map((m) => ({
          id: m.id || randomUUID(),
          field: m.field.trim().toLowerCase(),
          operator: m.operator,
          value: m.value
        })),
        action: input.action,
        targetProfileId,
        captureProfile,
        captureProfileId,
        modelOverride: normalizedModel,
        createdAt: now,
        updatedAt: now
      };
      this.rules.push(saved);
    }

    this.removeMatchedFingerprints();
    this.persistRulesState();
    return { ...saved, matchers: saved.matchers.map((m) => ({ ...m })) };
  }

  resetBuiltInRule(id: string): ClientRule {
    const idx = this.rules.findIndex((r) => r.id === id);
    if (idx < 0 || !this.rules[idx].builtIn) {
      throw new Error('仅内置预设规则支持恢复默认');
    }
    const defaults = createBuiltInRuleById(id);
    if (!defaults) {
      throw new Error('未找到对应的内置规则定义');
    }
    defaults.priority = this.rules[idx].priority;
    this.rules[idx] = defaults;
    this.removeMatchedFingerprints();
    this.persistRulesState();
    return { ...defaults, matchers: defaults.matchers.map((m) => ({ ...m })) };
  }

  deleteRule(id: string): void {
    const target = this.rules.find((r) => r.id === id);
    if (!target) return;
    if (target.builtIn) {
      throw new Error('内置预设规则不可删除，但可以禁用或编辑参数');
    }
    this.rules = this.rules
      .filter((r) => r.id !== id)
      .map((r, index) => ({ ...r, priority: index }));
    this.persistRulesState();
  }

  reorderRules(orderedIds: string[]): ClientRule[] {
    const map = new Map(this.rules.map((r) => [r.id, r]));
    const next: ClientRule[] = [];
    for (const id of orderedIds) {
      const rule = map.get(id);
      if (rule) {
        next.push(rule);
        map.delete(id);
      }
    }
    for (const remaining of map.values()) {
      next.push(remaining);
    }
    this.rules = next.map((r, index) => ({ ...r, priority: index }));
    this.persistRulesState();
    return this.listRules();
  }

  private removeMatchedFingerprints(): boolean {
    const previousCount = this.discovered.length;
    this.discovered = this.discovered.filter((client) => !matchFingerprint(client, this.rules));
    return previousCount !== this.discovered.length;
  }

  listDiscoveredClients(): DiscoveredClient[] {
    return this.discovered.map((d) => ({ ...d }));
  }

  recordDiscoveredClient(params: {
    originator: string;
    userAgent: string;
    statusCode: number | null;
    path: string;
  }): DiscoveredClient[] {
    const originator = params.originator.trim();
    const userAgent = params.userAgent.trim();
    if (!originator && !userAgent) return this.listDiscoveredClients();

    // The rule may have changed while the upstream response was in flight.
    if (matchFingerprint({ originator, userAgent }, this.rules))
      return this.listDiscoveredClients();

    const fingerprintKey = `${originator.toLowerCase()}||${userAgent.toLowerCase()}`;
    const now = new Date().toISOString();
    const existingIdx = this.discovered.findIndex(
      (d) => `${d.originator.toLowerCase()}||${d.userAgent.toLowerCase()}` === fingerprintKey
    );

    if (existingIdx >= 0) {
      const existing = this.discovered[existingIdx];
      this.discovered.splice(existingIdx, 1);
      this.discovered.unshift({
        ...existing,
        lastSeenAt: now,
        hitCount: existing.hitCount + 1,
        lastStatusCode: params.statusCode ?? existing.lastStatusCode,
        lastPath: params.path
      });
    } else {
      this.discovered.unshift({
        id: randomUUID(),
        originator,
        userAgent,
        firstSeenAt: now,
        lastSeenAt: now,
        hitCount: 1,
        lastStatusCode: params.statusCode,
        lastPath: params.path
      });
    }

    if (this.discovered.length > 50) {
      this.discovered = this.discovered.slice(0, 50);
    }

    this.discoveryTimer ??= setTimeout(() => {
      try {
        this.flushDiscovery();
      } catch (e) {
        console.error(e);
      }
    }, 500);
    return this.listDiscoveredClients();
  }

  dismissDiscoveredClient(id: string): void {
    this.discovered = this.discovered.filter((d) => d.id !== id);
    this.persistRulesState();
  }

  private profilesTimer?: NodeJS.Timeout;
  flushProfiles() {
    if (!this.profilesTimer) return;
    clearTimeout(this.profilesTimer);
    this.profilesTimer = undefined;
    writeJsonFileSync(this.profilesFile, this.profiles);
  }
  private discoveryTimer?: NodeJS.Timeout;
  flushDiscovery() {
    if (!this.discoveryTimer) return;
    clearTimeout(this.discoveryTimer);
    this.discoveryTimer = undefined;
    this.persistRulesState();
  }
  private persistRulesState(): void {
    const payload: RulesFilePayload = {
      rules: this.rules,
      discovered: this.discovered
    };
    writeJsonFileSync(this.rulesFile, payload);
  }
}
