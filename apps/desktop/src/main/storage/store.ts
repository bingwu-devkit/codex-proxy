import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  ImpersonationProfile,
  ImpersonationProfileLearned,
  ImpersonationProfileSave
} from '@codex-proxy/contracts/profiles';
import type {
  ClientRule,
  ClientRuleSave,
  DiscoveredClient
} from '@codex-proxy/contracts/rules';
import { appSettingsSchema, type AppSettings, type AppSettingsUpdate } from '@codex-proxy/contracts/settings';
import type { Upstream, UpstreamLastCheck, UpstreamSave } from '@codex-proxy/contracts/upstreams';
import { ensureDir, readJsonFileSync, writeJsonFileSync } from '../utils/atomic-fs';

export const BUILTIN_PROFILE_CODEX_DESKTOP_ID = 'builtin-codex-desktop';
export const BUILTIN_RULE_JETBRAINS_ID = 'builtin-jetbrains-ide';
export const BUILTIN_RULE_CODEX_APP_ID = 'builtin-codex-app';

export const DEFAULT_CODEX_APP_ORIGINATOR = 'Codex Desktop';
export const DEFAULT_CODEX_APP_VERSION = '0.171.0-alpha.13.2';
export const DEFAULT_CODEX_APP_CLIENT_VERSION = '26.1120.50957';

export function createBuiltInProfiles(now = new Date().toISOString()): ImpersonationProfile[] {
  return [
    {
      id: BUILTIN_PROFILE_CODEX_DESKTOP_ID,
      name: 'Codex Desktop',
      builtIn: true,
      description: '官方 Codex Desktop 桌面客户端伪装档案，支持从真实 Codex App 流量自动学习特征头。',
      defaultOriginator: DEFAULT_CODEX_APP_ORIGINATOR,
      defaultVersion: DEFAULT_CODEX_APP_VERSION,
      defaultClientVersion: DEFAULT_CODEX_APP_CLIENT_VERSION,
      autoLearnEnabled: true,
      learned: {},
      overrides: {},
      createdAt: now,
      updatedAt: now
    }
  ];
}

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
          value: '^(?:air-plugin(?:[:._-][a-z0-9._-]+)*|jetbrains(?:[:._-][a-z0-9._-]+)*)$'
        },
        {
          id: 'jb-ua',
          field: 'user-agent',
          operator: 'regex',
          value: '(?:^(?:air-plugin|jetbrains)(?:[:._/-]|\\b)|\\((?:air-plugin|jetbrains)[^)]*\\))'
        }
      ],
      action: 'rewrite',
      targetProfileId: BUILTIN_PROFILE_CODEX_DESKTOP_ID,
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
      captureProfileId: BUILTIN_PROFILE_CODEX_DESKTOP_ID,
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
    createBuiltInRuleById(BUILTIN_RULE_CODEX_APP_ID, now)!
  ];
}

interface RulesFilePayload {
  rules: ClientRule[];
  discovered: DiscoveredClient[];
}

export class AppStore {
  private readonly settingsFile: string;
  private readonly upstreamsFile: string;
  private readonly rulesFile: string;
  private readonly profilesFile: string;

  private settings: AppSettings;
  private upstreams: Upstream[];
  private rules: ClientRule[];
  private discovered: DiscoveredClient[];
  private profiles: ImpersonationProfile[];

  constructor(private readonly dataDir: string) {
    ensureDir(dataDir);
    this.settingsFile = path.join(dataDir, 'settings.json');
    this.upstreamsFile = path.join(dataDir, 'upstreams.json');
    this.rulesFile = path.join(dataDir, 'rules.json');
    this.profilesFile = path.join(dataDir, 'profiles.json');

    this.settings = this.loadSettings();
    this.profiles = this.loadProfiles();
    const rulesState = this.loadRulesState();
    this.rules = rulesState.rules;
    this.discovered = rulesState.discovered;
    this.upstreams = this.loadUpstreams();
  }

  private loadSettings(): AppSettings {
    const raw = readJsonFileSync<Record<string, unknown>>(this.settingsFile);
    const parsed = appSettingsSchema.safeParse(raw ?? {});
    const settings = parsed.success ? parsed.data : appSettingsSchema.parse({});
    if (!raw) {
      writeJsonFileSync(this.settingsFile, settings);
    }
    return settings;
  }

  private loadProfiles(): ImpersonationProfile[] {
    const raw = readJsonFileSync<ImpersonationProfile[]>(this.profilesFile);
    if (!Array.isArray(raw) || raw.length === 0) {
      const defaults = createBuiltInProfiles();
      writeJsonFileSync(this.profilesFile, defaults);
      return defaults;
    }

    const hasBuiltIn = raw.some((p) => p.id === BUILTIN_PROFILE_CODEX_DESKTOP_ID);
    if (!hasBuiltIn) {
      const merged = [...createBuiltInProfiles(), ...raw];
      writeJsonFileSync(this.profilesFile, merged);
      return merged;
    }
    return raw;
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

    const rules = [...raw.rules];
    const now = new Date().toISOString();
    for (const builtInId of [BUILTIN_RULE_JETBRAINS_ID, BUILTIN_RULE_CODEX_APP_ID]) {
      if (!rules.some((r) => r.id === builtInId)) {
        const builtIn = createBuiltInRuleById(builtInId, now);
        if (builtIn) rules.push(builtIn);
      }
    }
    rules.sort((a, b) => a.priority - b.priority);
    rules.forEach((r, idx) => {
      r.priority = idx;
    });

    return {
      rules,
      discovered: Array.isArray(raw.discovered) ? raw.discovered.slice(0, 50) : []
    };
  }

  private loadUpstreams(): Upstream[] {
    const raw = readJsonFileSync<Upstream[]>(this.upstreamsFile);
    if (!Array.isArray(raw)) {
      writeJsonFileSync(this.upstreamsFile, []);
      return [];
    }
    return raw;
  }

  // ---- Settings ----
  getSettings(): AppSettings {
    return { ...this.settings };
  }

  updateSettings(patch: AppSettingsUpdate): AppSettings {
    const next = appSettingsSchema.parse({ ...this.settings, ...patch });
    this.settings = next;
    writeJsonFileSync(this.settingsFile, next);
    return { ...next };
  }

  // ---- Upstreams ----
  listUpstreams(): Upstream[] {
    return this.upstreams.map((item) => ({
      ...item,
      lastCheck: item.lastCheck ? { ...item.lastCheck } : null
    }));
  }

  getActiveUpstream(): Upstream | null {
    return this.upstreams.find((u) => u.isActive) ?? null;
  }

  findUpstreamByUrl(normalizedUrl: string): Upstream | null {
    const target = normalizedUrl.replace(/\/+$/, '').toLowerCase();
    return this.upstreams.find((u) => u.baseUrl.replace(/\/+$/, '').toLowerCase() === target) ?? null;
  }

  saveUpstream(input: UpstreamSave & { normalizedUrl: string }): Upstream {
    const now = new Date().toISOString();
    const existingIndex = input.id ? this.upstreams.findIndex((u) => u.id === input.id) : -1;
    let saved: Upstream;

    if (existingIndex >= 0) {
      const existing = this.upstreams[existingIndex];
      saved = {
        ...existing,
        name: input.name.trim(),
        baseUrl: input.normalizedUrl,
        updatedAt: now
      };
      this.upstreams[existingIndex] = saved;
    } else {
      const shouldActivate = input.setActive ?? this.upstreams.length === 0;
      if (shouldActivate) {
        this.upstreams = this.upstreams.map((u) => ({ ...u, isActive: false }));
      }
      saved = {
        id: randomUUID(),
        name: input.name.trim(),
        baseUrl: input.normalizedUrl,
        isActive: shouldActivate,
        createdAt: now,
        updatedAt: now,
        lastCheck: null
      };
      this.upstreams.push(saved);
    }

    if (input.setActive) {
      this.upstreams = this.upstreams.map((u) => ({ ...u, isActive: u.id === saved.id }));
      saved = { ...saved, isActive: true };
    }

    writeJsonFileSync(this.upstreamsFile, this.upstreams);
    return { ...saved };
  }

  setActiveUpstream(id: string): Upstream[] {
    const exists = this.upstreams.some((u) => u.id === id);
    if (!exists) {
      throw new Error('未找到指定的上游配置');
    }
    this.upstreams = this.upstreams.map((u) => ({
      ...u,
      isActive: u.id === id,
      updatedAt: u.id === id ? new Date().toISOString() : u.updatedAt
    }));
    writeJsonFileSync(this.upstreamsFile, this.upstreams);
    return this.listUpstreams();
  }

  updateUpstreamCheck(id: string, check: UpstreamLastCheck): void {
    const idx = this.upstreams.findIndex((u) => u.id === id);
    if (idx < 0) return;
    this.upstreams[idx] = {
      ...this.upstreams[idx],
      lastCheck: check
    };
    writeJsonFileSync(this.upstreamsFile, this.upstreams);
  }

  deleteUpstream(id: string): void {
    const target = this.upstreams.find((u) => u.id === id);
    if (!target) return;
    if (target.isActive && this.upstreams.length > 1) {
      throw new Error('不能直接删除当前激活的上游，请先切换到其他上游后再删除');
    }
    if (target.isActive && this.upstreams.length === 1) {
      throw new Error('当前仅剩唯一激活上游，不能删除；如需更换请直接编辑或新增后切换');
    }
    this.upstreams = this.upstreams.filter((u) => u.id !== id);
    writeJsonFileSync(this.upstreamsFile, this.upstreams);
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
    const now = new Date().toISOString();
    const cleanedOverrides: ImpersonationProfile['overrides'] = {};
    if (input.overrides.originator?.trim()) cleanedOverrides.originator = input.overrides.originator.trim();
    if (input.overrides.userAgent?.trim()) cleanedOverrides.userAgent = input.overrides.userAgent.trim();
    if (input.overrides.version?.trim()) cleanedOverrides.version = input.overrides.version.trim();
    if (input.overrides.clientVersion?.trim()) {
      cleanedOverrides.clientVersion = input.overrides.clientVersion.trim();
    }
    if (input.overrides.openaiBeta?.trim()) cleanedOverrides.openaiBeta = input.overrides.openaiBeta.trim();

    const idx = input.id ? this.profiles.findIndex((p) => p.id === input.id) : -1;
    let saved: ImpersonationProfile;

    if (idx >= 0) {
      const existing = this.profiles[idx];
      saved = {
        ...existing,
        name: input.name.trim(),
        description: input.description?.trim() ?? existing.description,
        defaultOriginator: input.defaultOriginator.trim(),
        defaultVersion: input.defaultVersion.trim(),
        defaultClientVersion: input.defaultClientVersion.trim(),
        autoLearnEnabled: input.autoLearnEnabled,
        overrides: cleanedOverrides,
        updatedAt: now
      };
      this.profiles[idx] = saved;
    } else {
      saved = {
        id: randomUUID(),
        name: input.name.trim(),
        builtIn: false,
        description: input.description?.trim() || undefined,
        defaultOriginator: input.defaultOriginator.trim(),
        defaultVersion: input.defaultVersion.trim(),
        defaultClientVersion: input.defaultClientVersion.trim(),
        autoLearnEnabled: input.autoLearnEnabled,
        learned: {},
        overrides: cleanedOverrides,
        createdAt: now,
        updatedAt: now
      };
      this.profiles.push(saved);
    }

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
    writeJsonFileSync(this.profilesFile, this.profiles);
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

  deleteProfile(id: string): void {
    const profile = this.profiles.find((p) => p.id === id);
    if (!profile) return;
    if (profile.builtIn) {
      throw new Error('内置伪装档案不可删除');
    }
    const referencing = this.rules.filter(
      (r) => r.targetProfileId === id || r.captureProfileId === id
    );
    if (referencing.length > 0) {
      const names = referencing.map((r) => `「${r.name}」`).join('、');
      throw new Error(`该档案正被规则 ${names} 引用，请先解除绑定后再删除`);
    }
    this.profiles = this.profiles.filter((p) => p.id !== id);
    writeJsonFileSync(this.profilesFile, this.profiles);
  }

  // ---- Rules & Discovered Clients ----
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
      input.action === 'rewrite'
        ? input.targetProfileId || BUILTIN_PROFILE_CODEX_DESKTOP_ID
        : null;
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

    const fingerprintKey = `${originator.toLowerCase()}||${userAgent.toLowerCase()}`;
    const now = new Date().toISOString();
    const existingIdx = this.discovered.findIndex(
      (d) => `${d.originator.toLowerCase()}||${d.userAgent.toLowerCase()}` === fingerprintKey
    );

    if (existingIdx >= 0) {
      const existing = this.discovered[existingIdx];
      this.discovered[existingIdx] = {
        ...existing,
        lastSeenAt: now,
        hitCount: existing.hitCount + 1,
        lastStatusCode: params.statusCode ?? existing.lastStatusCode,
        lastPath: params.path
      };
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

    this.discovered.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
    if (this.discovered.length > 50) {
      this.discovered = this.discovered.slice(0, 50);
    }

    this.persistRulesState();
    return this.listDiscoveredClients();
  }

  dismissDiscoveredClient(id: string): void {
    this.discovered = this.discovered.filter((d) => d.id !== id);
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
