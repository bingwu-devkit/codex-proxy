import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it, type TestContext } from 'node:test';
import { LogStore } from '../storage/log-store';
import type { LogEntryDetail } from '@codex-proxy/contracts/logs';

function temp(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-db-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function pending(id: string): LogEntryDetail {
  return {
    id,
    timestamp: new Date().toISOString(),
    method: 'POST',
    path: '/responses',
    upstreamUrl: 'http://localhost/responses',
    clientLabel: 'IDE',
    ruleId: null,
    ruleName: null,
    targetProfileId: null,
    targetProfileName: null,
    isUnknownClient: true,
    action: 'passthrough',
    status: 'pending',
    statusCode: 200,
    ttfbMs: 10,
    durationMs: null,
    requestId: null,
    modelBefore: null,
    modelAfter: null,
    errorMessage: null,
    originator: 'IDE',
    userAgent: 'test',
    bodyRecorded: true,
    isSse: true,
    requestHeadersBefore: {},
    requestHeadersAfter: {},
    headerDiff: [],
    responseHeaders: {},
    requestBody: 'test',
    requestBodyTruncated: false,
    responseBody: null,
    responseBodyTruncated: false,
    sseSummary: null
  };
}
it('keeps independent counters after eviction, interrupted streams, and log clearing', async (t) => {
  const dir = temp(t);
  const logs = new LogStore(dir, 500, process.env.TEST_DB_WORKER);
  try {
    for (let i = 0; i < 510; i++) {
      logs.addEntry({ ...pending(String(i)), status: 'completed' });
    }
    logs.addEntry(pending('stream'));
    logs.updateEntry('stream', { status: 'error' });
    assert.equal(logs.updateEntry('stream', { status: 'completed' }), null);
    await logs.drain();
    assert.equal((await logs.query()).total, 500);
    assert.equal(logs.getStats().todayTotal, 511);
    assert.equal(logs.getStats().todayError, 1);
    assert.equal(logs.getStats().todaySuccess, 510);
    const query = await logs.query({ statusGroup: 'error' });
    assert.equal(query.total, 1);
    assert.equal(
      query.buckets.reduce((sum, x) => sum + x.serverErr, 0),
      1
    );
    assert.equal((await logs.getDetail('stream'))?.requestBody, 'test');
    await logs.clear();
    assert.equal((await logs.query()).total, 0);
    assert.equal(logs.getStats().todayTotal, 511);
    await logs.clear(true);
    assert.equal(logs.getStats().todayTotal, 0);
    logs.addEntry(pending('orphan'));
  } finally {
    await logs.close();
  }
  const restored = new LogStore(dir, 500, process.env.TEST_DB_WORKER);
  try {
    await restored.drain();
    assert.equal((await restored.getDetail('orphan'))?.status, 'error');
    assert.equal(restored.getStats().todayError, 1);
    assert.equal(restored.getStats().sessionTotal, 0);
  } finally {
    await restored.close();
  }
});
it('preserves an unreadable database and limits fallback to 500 summaries', async (t) => {
  const dir = temp(t);
  fs.mkdirSync(path.join(dir, 'logs'));
  const file = path.join(dir, 'logs', 'requests.sqlite');
  fs.writeFileSync(file, 'broken database');
  const logs = new LogStore(dir, 50000, process.env.TEST_DB_WORKER);
  try {
    for (let i = 0; i < 510; i++) logs.addEntry({ ...pending(String(i)), status: 'completed' });
    await logs.drain();
    assert.equal(logs.health.degraded, true);
    assert.equal((await logs.query()).total, 500);
    assert.equal((await logs.getDetail('509'))?.requestBody, null);
    assert.equal(fs.readFileSync(file, 'utf8'), 'broken database');
  } finally {
    await logs.close();
  }
});
