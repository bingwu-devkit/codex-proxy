import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { logClientLabel } from '../../renderer/src/lib/log-client.ts';
import { AppStore } from '../storage/store.ts';

it('removes covered fingerprints on conversion and ignores late responses', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-proxy-discovery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AppStore(dir);
  const client = { originator: 'T3 Code', userAgent: 'T3/1', path: '/responses', statusCode: 200 };
  store.recordDiscoveredClient(client);
  store.recordDiscoveredClient({ ...client, userAgent: 'T3/2' });
  store.recordDiscoveredClient({ ...client, originator: 'Other' });
  const rule = store.saveRule({
    name: 'T3 Code',
    enabled: false,
    matchLogic: 'any',
    action: 'rewrite',
    matchers: [{ id: 'origin', field: 'originator', operator: 'contains', value: 't3 code' }],
    targetProfileId: null,
    captureProfile: false,
    captureProfileId: null,
    modelOverride: null
  });
  assert.equal(store.listDiscoveredClients().length, 3);
  const historical = { ...client, isUnknownClient: true, clientLabel: '未知客户端' };
  assert.equal(logClientLabel(historical, store.listRules()), '未知客户端');
  const rulesPath = path.join(dir, 'rules.json');
  const legacy = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  store.saveRule({ ...rule, enabled: true });
  assert.equal(logClientLabel(historical, store.listRules()), '当前匹配 T3 Code（当时未知）');
  assert.equal(
    logClientLabel(
      { ...historical, isUnknownClient: false, clientLabel: 'Old rule' },
      store.listRules()
    ),
    'Old rule'
  );
  assert.deepEqual(
    store.listDiscoveredClients().map((d) => d.originator),
    ['Other']
  );
  assert.equal(store.recordDiscoveredClient(client).length, 1);
  const saved = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  assert.equal(saved.discovered.length, 1);
  fs.writeFileSync(rulesPath, JSON.stringify({ ...saved, discovered: legacy.discovered }));
  assert.equal(new AppStore(dir).listDiscoveredClients().length, 1);
  assert.equal(JSON.parse(fs.readFileSync(rulesPath, 'utf8')).discovered.length, 1);
  store.deleteRule(rule.id);
  assert.equal(store.recordDiscoveredClient(client).length, 2);
  store.flushDiscovery();
});
