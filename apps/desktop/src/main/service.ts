import { monitorEventLoopDelay } from 'node:perf_hooks';
import { ipcEvents } from '@codex-proxy/contracts/ipc';
import type { AppSettingsUpdate } from '@codex-proxy/contracts/settings';
import type { ClientRuleSave, RuleTestInput } from '@codex-proxy/contracts/rules';
import type { ImpersonationProfileSave } from '@codex-proxy/contracts/profiles';
import type { LogEntrySummary } from '@codex-proxy/contracts/logs';
import type { ProxyStatus } from '@codex-proxy/contracts/proxy';
import { AppStore } from './storage/store';
import { LogStore } from './storage/log-store';
import { ProxyEngine } from './proxy/server';
import { testUpstreamConnectivity } from './proxy/outbound-transport';
import {
  computeProfileEffectivePreview,
  evaluateRuleTest,
  validateRuleMatchers
} from './proxy/rules-engine';
import { respond, RpcClient } from './rpc';

const port = process.parentPort;
const post = (message: unknown) => port.postMessage(message);
const resolver = new RpcClient<{ resolve: (url: string) => Promise<string | null> }>(
  (request) => post({ request }),
  30000
);
const resolving = new Map<string, Promise<string | null>>();
function resolveSystemProxy(url: string) {
  const current = resolving.get(url);
  if (current) return current;
  const promise = resolver.api.resolve(url);
  // Coalesce identical PAC lookups briefly without sharing routes across URLs.
  const expire = () => {
    if (resolving.get(url) === promise) resolving.delete(url);
  };
  void promise.then(() => setTimeout(expire, 1000), expire);
  if (resolving.size >= 128) resolving.delete(resolving.keys().next().value!);
  resolving.set(url, promise);
  return promise;
}
const store = new AppStore(process.argv[2]);
const logs = new LogStore(process.argv[2], store.getSettings().logRetentionLimit);
logs.onFailure = () => process.exit(1);
let visible = false;
let dirtyProfiles = false,
  dirtyClients = false;
let lastLog: LogEntrySummary | undefined;
let health: ProxyStatus['health'];
const emit = (event: string, payload: unknown) => post({ event, payload });
let committed = false;
logs.onCommit = () => {
  committed = true;
};
const notifyLog = (entry: LogEntrySummary) => {
  lastLog = entry;
};
let previousState = '';
const engine = new ProxyEngine(store, logs, {
  resolveSystemProxy,
  onStatusChanged: (s) => {
    if (s.state !== previousState) {
      previousState = s.state;
      emit(ipcEvents.proxyStatusChanged, { ...s, health });
    }
  },
  onLogAdded: notifyLog,
  onLogUpdated: notifyLog,
  onDiscoveredUpdated: () => {
    dirtyClients = true;
  },
  onProfileLearned: () => {
    dirtyProfiles = true;
  }
});
const status = () => ({ ...engine.getStatus(), health });
const profiles = () =>
  store.listProfiles().map((p) => ({ ...p, effectivePreview: computeProfileEffectivePreview(p) }));
function broadcastClients() {
  dirtyClients = false;
  emit(ipcEvents.rulesDiscoveredUpdated, store.listDiscoveredClients());
}
function broadcastProfiles() {
  dirtyProfiles = false;
  emit(ipcEvents.profilesUpdated, profiles());
}
const lag = monitorEventLoopDelay({ resolution: 20 });
lag.enable();
let sample = performance.now(),
  requests = 0;
function sampleHealth() {
  const now = performance.now();
  health = {
    rss: process.memoryUsage.rss(),
    active: engine.active,
    streams: engine.streams,
    rps: Math.round(((engine.requests - requests) * 1000) / Math.max(1, now - sample)),
    lag: Math.max(0, Math.round(lag.percentile(95) / 1e6 - 20)),
    uptime: Math.floor(process.uptime()),
    ...logs.health
  };
  lag.reset();
  sample = now;
  requests = engine.requests;
}
const refresh = setInterval(() => {
  if (!visible) return;
  const due = performance.now() - sample >= 3000;
  if (due) sampleHealth();
  if (lastLog || due) emit(ipcEvents.proxyStatusChanged, status());
  if (lastLog && committed) {
    emit(ipcEvents.logsEntryUpdated, lastLog);
    committed = false;
    if (!logs.health.queued) lastLog = undefined;
  }
  if (dirtyClients) broadcastClients();
  if (dirtyProfiles) broadcastProfiles();
}, 250);
let operations = Promise.resolve();
function serial<T>(operation: () => Promise<T>) {
  const result = operations.then(operation);
  operations = result.then(
    () => {},
    () => {}
  );
  return result;
}
const api = {
  init: (start?: boolean) =>
    serial(async () => {
      const settings = store.getSettings();
      if (start ?? settings.autoStartProxy) await engine.start();
      sampleHealth();
      return { settings, status: status() };
    }),
  start: () =>
    serial(async () => {
      await engine.start();
      return status();
    }),
  stop: () =>
    serial(async () => {
      await engine.stop();
      return status();
    }),
  restart: () =>
    serial(async () => {
      await engine.restart();
      return status();
    }),
  status,
  async testConnectivity() {
    const target = store.getSettings().upstreamUrl;
    if (!target) throw new Error('请先设置上游地址');
    const check = await testUpstreamConnectivity(target, resolveSystemProxy);
    if (store.getSettings().upstreamUrl !== target) throw new Error('上游地址已变更，请重新测试');
    engine.setLastConnectivityCheck(check);
    emit(ipcEvents.proxyStatusChanged, status());
    return check;
  },
  listRules: () => store.listRules(),
  saveRule(input: ClientRuleSave) {
    const check = validateRuleMatchers(input.matchers);
    if (!check.ok) throw new Error(check.error);
    const rule = store.saveRule(input);
    broadcastClients();
    return rule;
  },
  deleteRule: (id: string) => store.deleteRule(id),
  reorderRules: (ids: string[]) => store.reorderRules(ids),
  resetBuiltIn(id: string) {
    const rule = store.resetBuiltInRule(id);
    broadcastClients();
    return rule;
  },
  testRule: (input: RuleTestInput) =>
    evaluateRuleTest(
      input,
      store.listRules(),
      store.listProfiles(),
      store.getSettings().strictBlockUnknownClients
    ),
  discovered: () => store.listDiscoveredClients(),
  dismiss(id: string) {
    store.dismissDiscoveredClient(id);
    broadcastClients();
  },
  profiles,
  saveProfile(input: ImpersonationProfileSave) {
    const p = store.saveProfile(input);
    broadcastProfiles();
    return { ...p, effectivePreview: computeProfileEffectivePreview(p) };
  },
  resetProfile(id: string) {
    const p = store.resetProfileLearned(id);
    broadcastProfiles();
    return { ...p, effectivePreview: computeProfileEffectivePreview(p) };
  },
  query: logs.query.bind(logs),
  detail: logs.getDetail.bind(logs),
  curl: logs.buildCurl.bind(logs),
  exportJson: logs.exportJson.bind(logs),
  async clear(stats: boolean) {
    await logs.clear(stats);
    lastLog = undefined;
    emit(ipcEvents.proxyStatusChanged, status());
  },
  updateSettings: (patch: AppSettingsUpdate) =>
    serial(async () => {
      const prev = store.getSettings();
      const next = store.updateSettings(patch);
      const state = engine.getStatus();
      try {
        if (state.running && (prev.host !== next.host || prev.port !== next.port))
          await engine.start();
        else if (next.upstreamUrl && state.state === 'waiting_config' && next.autoStartProxy)
          await engine.start();
      } catch (e) {
        store.updateSettings(prev);
        throw e;
      }
      if (next.upstreamUrl !== prev.upstreamUrl) engine.setLastConnectivityCheck(null);
      if (next.logRetentionLimit !== prev.logRetentionLimit)
        await logs.setRetentionLimit(next.logRetentionLimit);
      emit(ipcEvents.proxyStatusChanged, status());
      return next;
    }),
  shutdown: () =>
    serial(async () => {
      clearInterval(refresh);
      await engine.stop({ forceAfterMs: 1800 });
      try {
        store.flushDiscovery();
        store.flushProfiles();
      } finally {
        await logs.close();
      }
    })
};
export type ServiceApi = typeof api;
port.on('message', ({ data }) => {
  if (data.reply) resolver.receive(data.reply);
  else if ('visible' in data) {
    visible = data.visible;
    if (visible) {
      sampleHealth();
      emit(ipcEvents.proxyStatusChanged, status());
      broadcastClients();
      broadcastProfiles();
    }
  } else void respond(api, data, (reply) => post({ reply }));
});
