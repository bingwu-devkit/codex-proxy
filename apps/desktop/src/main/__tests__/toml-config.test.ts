import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CodexConfigManager } from '../codex/config-manager.ts';
import {
  inspectCodexTomlContent,
  replaceProviderBaseUrlLossless
} from '../codex/toml-rewriter.ts';
import { AppStore } from '../storage/store.ts';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('TOML inspection and lossless base_url replacement', () => {
  it('preserves comments, blank lines, inline comments, other providers, and CRLF line endings', () => {
    const original = [
      '# Top level comment',
      'model_provider = "relay"',
      '',
      '[model_providers.other]',
      'base_url = "https://other.example.com/v1" # untouched',
      '',
      '[model_providers.relay] # active section',
      'name = "Relay"',
      '  base_url = "https://relay.example.com/v1"  # keep this comment',
      'wire_api = "responses"',
      ''
    ].join('\r\n');

    const replaced = replaceProviderBaseUrlLossless(
      original,
      'relay',
      'http://127.0.0.1:8787'
    );

    assert.ok(replaced.includes('\r\n'), 'CRLF line endings must be preserved');
    assert.ok(replaced.includes('# Top level comment'));
    assert.ok(replaced.includes('base_url = "https://other.example.com/v1" # untouched'));
    assert.ok(
      replaced.includes('  base_url = "http://127.0.0.1:8787"  # keep this comment')
    );

    const parsed = inspectCodexTomlContent(replaced);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.activeProvider, 'relay');
    assert.equal(parsed.currentBaseUrl, 'http://127.0.0.1:8787');
  });

  it('marks config without base_url or model_provider as invalid', () => {
    const missingUrl = [
      'model_provider = "relay"',
      '[model_providers.relay]',
      'name = "Relay"'
    ].join('\n');

    const parsed = inspectCodexTomlContent(missingUrl);
    assert.equal(parsed.valid, false);
    assert.ok(parsed.missingReason?.includes('base_url'));
  });
});

describe('CodexConfigManager takeover state machine', () => {
  it('never creates or modifies missing config.toml', () => {
    const dataDir = createTempDir('codex-proxy-data-');
    const configDir = createTempDir('codex-proxy-cfg-');
    const missingPath = path.join(configDir, 'config.toml');

    const store = new AppStore(dataDir);
    const manager = new CodexConfigManager(dataDir, store);
    try {
      manager.setCustomPath(missingPath);

      const status = manager.inspect();
      assert.equal(status.state, 'Unconfigured');
      assert.equal(fs.existsSync(missingPath), false);
      assert.throws(() => manager.takeover());
      assert.equal(fs.existsSync(missingPath), false);
    } finally {
      manager.stopWatching();
    }
  });

  it('supports takeover, backup, external conflict detection, port sync, restore, and rollback', () => {
    const dataDir = createTempDir('codex-proxy-data-');
    const configDir = createTempDir('codex-proxy-cfg-');
    const configPath = path.join(configDir, 'config.toml');

    const initialToml = [
      '# User comments must stay',
      'model_provider = "myrelay"',
      '',
      '[model_providers.myrelay]',
      'base_url = "https://upstream.example.com/v1"',
      'wire_api = "responses"',
      ''
    ].join('\r\n');
    fs.writeFileSync(configPath, initialToml, 'utf8');

    const store = new AppStore(dataDir);
    const manager = new CodexConfigManager(dataDir, store);
    try {
      manager.setCustomPath(configPath);

      // Forward target comes directly from Ready config.toml without modifying it
      assert.deepEqual(manager.getForwardTarget(), {
        provider: 'myrelay',
        baseUrl: 'https://upstream.example.com/v1'
      });
      assert.equal(fs.readFileSync(configPath, 'utf8'), initialToml);

      // Takeover
      const takenOver = manager.takeover();
      assert.equal(takenOver.state, 'TakenOver');
      assert.equal(takenOver.currentBaseUrl, 'http://127.0.0.1:8787');
      assert.equal(takenOver.originalBaseUrl, 'https://upstream.example.com/v1');
      assert.deepEqual(manager.getForwardTarget(), {
        provider: 'myrelay',
        baseUrl: 'https://upstream.example.com/v1'
      });
      assert.equal(manager.listBackups().length, 1);

      // Unrelated edits by Codex CLI/App (e.g. changing model or adding [projects.*]) MUST stay TakenOver
      // and be preserved on restore without triggering false ExternalModified conflicts
      const codexRuntimeUpdated = `${fs.readFileSync(configPath, 'utf8')}\r\n[projects."D:\\\\demo"]\r\ntrust_level = "trusted"\r\n`;
      fs.writeFileSync(configPath, codexRuntimeUpdated, 'utf8');
      assert.equal(manager.inspect().state, 'TakenOver');

      // Sync new port preserves Codex's newly added [projects.*] section
      store.updateSettings({ port: 9898 });
      const synced = manager.syncLocalPort();
      assert.equal(synced.state, 'TakenOver');
      assert.equal(synced.currentBaseUrl, 'http://127.0.0.1:9898');
      assert.equal(synced.originalBaseUrl, 'https://upstream.example.com/v1');
      assert.ok(fs.readFileSync(configPath, 'utf8').includes('trust_level = "trusted"'));

      // External edit changing base_url -> ExternalModified, blocks silent restore
      const externalToml = fs
        .readFileSync(configPath, 'utf8')
        .replace('http://127.0.0.1:9898', 'https://manual-edit.example.com/v1');
      fs.writeFileSync(configPath, externalToml, 'utf8');

      const conflicted = manager.inspect();
      assert.equal(conflicted.state, 'ExternalModified');
      assert.throws(() => manager.restore());

      // One-click retake_over picks up new external base_url as the new forward target
      const retaken = manager.resolveConflict({ resolution: 'retake_over' });
      assert.equal(retaken.state, 'TakenOver');
      assert.deepEqual(manager.getForwardTarget(), {
        provider: 'myrelay',
        baseUrl: 'https://manual-edit.example.com/v1'
      });

      // Rollback from initial backup snapshot restores exact original file byte-for-byte
      const initialBackup = manager.listBackups().at(-1)!;
      const rolledBack = manager.rollbackBackup(initialBackup.id);
      assert.equal(rolledBack.state, 'Ready');
      assert.equal(fs.readFileSync(configPath, 'utf8'), initialToml);
    } finally {
      manager.stopWatching();
    }
  });
});
