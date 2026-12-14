import { appSettingsUpdateSchema } from '@codex-proxy/contracts/settings';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ProxyEngine } from '../proxy/server.ts';
import { LogStore } from '../storage/log-store.ts';
import {
  AppStore,
  BUILTIN_PROFILE_CODEX_CLI_ID,
  BUILTIN_RULE_JETBRAINS_ID
} from '../storage/store.ts';

async function httpRequest(options: {
  port: number;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        path: options.path,
        method: options.method ?? 'GET',
        headers: options.headers
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

describe('ProxyEngine end-to-end HTTP + SSE forwarding', () => {
  it('rewrites JetBrains headers, auto-learns from Codex App, overrides model, redacts logs, and enforces strict mode', async () => {
    const capturedUpstreamRequests: Array<{
      url: string;
      headers: http.IncomingHttpHeaders;
      body: string;
    }> = [];

    const mockUpstream = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      capturedUpstreamRequests.push({
        url: req.url ?? '',
        headers: req.headers,
        body: bodyStr
      });

      if ((req.url ?? '').includes('stream=1')) {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'x-request-id': 'req_sse_001'
        });
        res.write(
          'event: response.created\ndata: {"response":{"model":"gpt-5-codex","status":"in_progress"}}\n\n'
        );
        res.write(
          'event: response.completed\ndata: {"response":{"model":"gpt-5-codex","status":"completed"}}\n\n'
        );
        res.end('data: [DONE]\n\n');
        return;
      }

      res.writeHead(200, {
        'content-type': 'application/json',
        'x-request-id': 'req_json_001'
      });
      res.end(JSON.stringify({ ok: true, echoPath: req.url }));
    });

    await new Promise<void>((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = (mockUpstream.address() as { port: number }).port;

    // Allocate a valid ephemeral port (>= 1) for ProxyEngine
    const probeServer = http.createServer();
    await new Promise<void>((resolve) => probeServer.listen(0, '127.0.0.1', resolve));
    const freeProxyPort = (probeServer.address() as { port: number }).port;
    await new Promise<void>((resolve) => probeServer.close(() => resolve()));

    let engine: ProxyEngine | null = null;

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-proxy-e2e-'));
    const logStore = new LogStore(dataDir, 1000, process.env.TEST_DB_WORKER);
    try {
      const store = new AppStore(dataDir);
      store.updateSettings({ host: '127.0.0.1', port: freeProxyPort, recordBodyEnabled: true });

      // Enable modelOverride on JetBrains built-in rule
      const jbRule = store.listRules().find((r) => r.id === BUILTIN_RULE_JETBRAINS_ID)!;
      store.saveRule({
        ...jbRule,
        modelOverride: 'gpt-5-codex-override'
      });

      engine = new ProxyEngine(store, logStore, {});
      assert.equal((await engine.start()).state, 'waiting_config');
      store.updateSettings({ upstreamUrl: 'http://127.0.0.1:' + upstreamPort + '/v1' });
      const started = await engine.start();
      assert.equal(started.running, true);
      const proxyPort = started.port;
      // 1. Real Codex App request -> passthrough + auto-learn headers
      const codexResp = await httpRequest({
        port: proxyPort,
        path: '/v1/models',
        headers: {
          originator: 'Codex Desktop',
          'user-agent':
            'Codex Desktop/0.199.0 (Windows 11; x86_64) unknown (Codex Desktop; 26.999)',
          version: '0.199.0',
          'openai-beta': 'codex-responses=v2',
          authorization: 'Bearer top-secret-token'
        }
      });
      assert.equal(codexResp.statusCode, 200);
      // Verify /v1 dedup worked: upstream /v1 + /v1/models -> /v1/models
      assert.equal(capturedUpstreamRequests[0].url, '/v1/models');

      // 2. JetBrains SSE POST /v1/responses -> reuses newly learned Codex App headers & overrides model
      const jbResp = await httpRequest({
        port: proxyPort,
        method: 'POST',
        path: '/v1/responses?stream=1',
        headers: {
          originator: 'air-plugin:pycharm',
          'user-agent': 'air-plugin:pycharm/0.1.0 (Windows 11; x86_64) (air-plugin:pycharm)',
          'content-type': 'application/json',
          authorization: 'Bearer jb-secret-token'
        },
        body: JSON.stringify({ model: 'gpt-4.1', input: 'hi' })
      });
      assert.equal(jbResp.statusCode, 200);
      assert.ok(jbResp.body.includes('response.completed'));

      const forwardedJb = capturedUpstreamRequests[1];
      assert.equal(forwardedJb.url, '/v1/responses?stream=1');
      assert.equal(forwardedJb.headers.originator, 'Codex Desktop');
      assert.equal(forwardedJb.headers.version, '0.199.0');
      assert.equal(forwardedJb.headers['openai-beta'], 'codex-responses=v2');
      assert.equal(JSON.parse(forwardedJb.body).model, 'gpt-5-codex-override');

      // 2b. Real Codex CLI (codex-tui) request -> passthrough + auto-learn into Codex CLI profile,
      // then switch JetBrains rule target to Codex CLI and verify rewrite uses learned CLI headers
      const cliResp = await httpRequest({
        port: proxyPort,
        path: '/v1/models',
        headers: {
          originator: 'codex-tui',
          'user-agent':
            'codex-tui/0.172.0 (Windows 10.0.26300; x86_64) vscode/1.148.0 (codex-tui; 0.170.0)'
        }
      });
      assert.equal(cliResp.statusCode, 200);
      assert.equal(
        store.getProfileById(BUILTIN_PROFILE_CODEX_CLI_ID)?.learned.originator,
        'codex-tui'
      );

      store.saveRule({
        ...store.listRules().find((r) => r.id === BUILTIN_RULE_JETBRAINS_ID)!,
        targetProfileId: BUILTIN_PROFILE_CODEX_CLI_ID
      });
      const jbAsCliResp = await httpRequest({
        port: proxyPort,
        path: '/v1/models',
        headers: {
          originator: 'air-plugin:pycharm',
          'user-agent': 'air-plugin:pycharm/0.172.0 (Windows 10.0.26300; x86_64)'
        }
      });
      assert.equal(jbAsCliResp.statusCode, 200);
      const forwardedJbCli = capturedUpstreamRequests[3];
      assert.equal(forwardedJbCli.headers.originator, 'codex-tui');
      assert.equal(
        forwardedJbCli.headers['user-agent'],
        'codex-tui/0.172.0 (Windows 10.0.26300; x86_64) vscode/1.148.0 (codex-tui; 0.170.0)'
      );

      // 3. Unknown client -> discovered, blocked when strict mode enabled
      const unknownPass = await httpRequest({
        port: proxyPort,
        path: '/v1/models',
        headers: { originator: 'custom-ide-client', 'user-agent': 'custom-ide/1.0' }
      });
      assert.equal(unknownPass.statusCode, 200);
      assert.equal(store.listDiscoveredClients().length, 1);

      store.updateSettings({ strictBlockUnknownClients: true });
      const unknownBlocked = await httpRequest({
        port: proxyPort,
        path: '/v1/models',
        headers: { originator: 'custom-ide-client', 'user-agent': 'custom-ide/1.0' }
      });
      assert.equal(unknownBlocked.statusCode, 403);

      // 4. Optional strict path whitelist -> 404 for arbitrary path
      store.updateSettings({ strictPathWhitelist: true });
      const blockedPath = await httpRequest({
        port: proxyPort,
        path: '/v1/chat/completions',
        headers: { originator: 'Codex Desktop' }
      });
      assert.equal(blockedPath.statusCode, 404);

      const nextUrl = 'http://127.0.0.1:' + upstreamPort + '/next';
      store.updateSettings({ upstreamUrl: nextUrl + '/' });
      assert.throws(() => store.updateSettings({ upstreamUrl: 'http://localhost:' + proxyPort }));
      assert.throws(() => store.updateSettings({ port: upstreamPort }));
      assert.throws(() => store.updateSettings({ upstreamUrl: '' }));
      store.updateSettings(appSettingsUpdateSchema.parse({ themeMode: 'dark' }));
      assert.equal(new AppStore(dataDir).getSettings().upstreamUrl, nextUrl);
      assert.equal(engine.getStatus().targetBaseUrl, nextUrl);
      const switched = await httpRequest({
        port: proxyPort,
        path: '/v1/models',
        headers: { originator: 'Codex Desktop', authorization: 'Bearer top-secret-token' }
      });
      assert.equal(switched.statusCode, 200);
      assert.equal(capturedUpstreamRequests.at(-1)?.url, '/next/v1/models');
      assert.equal(
        capturedUpstreamRequests.at(-1)?.headers.authorization,
        'Bearer top-secret-token'
      );

      await httpRequest({
        port: proxyPort,
        path: '/v1/responses',
        method: 'POST',
        headers: { originator: 'Codex Desktop', 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'passthrough-model' })
      });
      await logStore.drain();
      const filtered = await logStore.query({ search: 'passthrough-model' });
      assert.equal(filtered.items[0].modelBefore, 'passthrough-model');
      assert.equal(
        filtered.buckets.reduce((sum, b) => sum + b.ok, 0),
        1
      );
      // Validate both disk and exported records.
      await logStore.drain();
      const exported = path.join(dataDir, 'export.json');
      assert.ok(await logStore.exportJson({}, exported));
      const diskLogs = fs.readFileSync(exported, 'utf8');
      assert.equal(JSON.parse(diskLogs).length, (await logStore.query()).total);
      assert.equal(logStore.health.degraded, false);
      assert.ok(!diskLogs.includes('top-secret-token'));
      assert.ok(!diskLogs.includes('jb-secret-token'));
      assert.ok(diskLogs.includes('[REDACTED]'));
      for (const name of fs.readdirSync(logStore.getLogsDir())) {
        const bytes = fs.readFileSync(path.join(logStore.getLogsDir(), name));
        assert.ok(!bytes.includes('top-secret-token') && !bytes.includes('jb-secret-token'));
      }
      store.flushProfiles();
      store.flushDiscovery();
    } finally {
      if (engine) await engine.stop();

      await logStore.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      mockUpstream.closeAllConnections?.();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
    }
  });
});
