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

      // Takeover writes ONLY structured base_url backup metadata (never a full .toml copy)
      const takenOver = manager.takeover();
      assert.equal(takenOver.state, 'TakenOver');
      assert.equal(takenOver.currentBaseUrl, 'http://127.0.0.1:8787');
      assert.equal(takenOver.originalBaseUrl, 'https://upstream.example.com/v1');
      assert.deepEqual(manager.getForwardTarget(), {
        provider: 'myrelay',
        baseUrl: 'https://upstream.example.com/v1'
      });
      assert.equal(manager.listBackups().length, 1);
      const backupFiles = fs
        .readdirSync(manager.getBackupsDir())
        .filter((f) => f.endsWith('.toml'));
      assert.equal(backupFiles.length, 0, 'Must never store full config.toml copies');

      // Unrelated edits by Codex CLI/App (e.g. changing model or adding [projects.*]) MUST stay TakenOver
      // and be preserved on restore/rollback without triggering false ExternalModified conflicts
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

      // Conflict force_restore ONLY restores base_url and preserves newly added [projects.*]
      const forceRestored = manager.resolveConflict({ resolution: 'force_restore' });
      assert.equal(forceRestored.state, 'Ready');
      assert.equal(forceRestored.currentBaseUrl, 'https://upstream.example.com/v1');
      assert.ok(
        fs.readFileSync(configPath, 'utf8').includes('trust_level = "trusted"'),
        'force_restore must not wipe unrelated sections added after takeover'
      );

      // Re-takeover with same provider+base_url deduplicates backup history instead of duplicating
      manager.takeover();
      assert.equal(manager.listBackups().length, 1);

      // Switch to a second upstream URL externally, then retake_over creates a 2nd distinct backup entry
      const secondUpstreamToml = fs
        .readFileSync(configPath, 'utf8')
        .replace('http://127.0.0.1:9898', 'https://manual-edit.example.com/v1');
      fs.writeFileSync(configPath, secondUpstreamToml, 'utf8');
      const retaken = manager.resolveConflict({ resolution: 'retake_over' });
      assert.equal(retaken.state, 'TakenOver');
      assert.equal(manager.listBackups().length, 2);
      assert.deepEqual(manager.getForwardTarget(), {
        provider: 'myrelay',
        baseUrl: 'https://manual-edit.example.com/v1'
      });

      // Historical rollback ONLY replaces [model_providers.myrelay].base_url, preserving [projects.*]
      const initialBackup = manager
        .listBackups()
        .find((b) => b.originalBaseUrl === 'https://upstream.example.com/v1')!;
      const rolledBack = manager.rollbackBackup(initialBackup.id);
      assert.equal(rolledBack.state, 'Ready');
      assert.equal(rolledBack.currentBaseUrl, 'https://upstream.example.com/v1');
      const finalDisk = fs.readFileSync(configPath, 'utf8');
      assert.ok(finalDisk.includes('trust_level = "trusted"'));
      assert.ok(finalDisk.includes('# User comments must stay'));
      assert.ok(finalDisk.includes('\r\n'));

      // If target provider section is removed externally, rollback aborts safely with recorded URL
      fs.writeFileSync(
        configPath,
        'model_provider = "other"\n[model_providers.other]\nbase_url = "https://other.example.com/v1"\n',
        'utf8'
      );
      assert.throws(
        () => manager.rollbackBackup(initialBackup.id),
        /https:\/\/upstream\.example\.com\/v1/
      );
    } finally {
      manager.stopWatching();
    }
  });

  it('migrates legacy full-file backup index and deletes leftover config-*.toml files on startup', () => {
    const dataDir = createTempDir('codex-proxy-migrate-');
    const backupsDir = path.join(dataDir, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });

    const legacyTomlFile = path.join(backupsDir, 'config-2026-01-01-deadbeef.toml');
    fs.writeFileSync(legacyTomlFile, 'secret_key = "should-not-remain"\n', 'utf8');
    fs.writeFileSync(
      path.join(backupsDir, 'backups-index.json'),
      JSON.stringify({
        snapshots: [
          {
            id: 'old-1',
            fileName: 'config-2026-01-01-deadbeef.toml',
            createdAt: '2026-01-02T00:00:00.000Z',
            reason: '接管前自动备份',
            providerName: 'relay',
            originalBaseUrl: 'https://relay.example.com/v1',
            sizeBytes: 128
          },
          {
            id: 'old-dup',
            fileName: 'config-2026-01-01-aaaaaaaa.toml',
            createdAt: '2026-01-01T00:00:00.000Z',
            reason: '接管前自动备份',
            providerName: 'relay',
            originalBaseUrl: 'https://relay.example.com/v1/',
            sizeBytes: 128
          }
        ]
      }),
      'utf8'
    );

    const store = new AppStore(dataDir);
    const manager = new CodexConfigManager(dataDir, store);
    try {
      assert.equal(fs.existsSync(legacyTomlFile), false, 'Legacy .toml backup must be cleaned up');
      const migrated = manager.listBackups();
      assert.equal(migrated.length, 1);
      assert.equal(migrated[0].providerName, 'relay');
      assert.equal(migrated[0].originalBaseUrl, 'https://relay.example.com/v1');
      assert.equal('fileName' in migrated[0], false);
    } finally {
      manager.stopWatching();
    }
  });
});
