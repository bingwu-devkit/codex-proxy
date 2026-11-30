import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { appSettingsSchema } from '@codex-proxy/contracts/settings';
import {
  buildReleaseTagUrl,
  createInitialUpdateState,
  formatUpdaterError,
  normalizeReleaseNotes
} from '../updater-helpers.ts';

describe('updater helpers & settings compatibility', () => {
  it('normalizes plain text, HTML, and structured release notes', () => {
    assert.equal(normalizeReleaseNotes(null), null);
    assert.equal(normalizeReleaseNotes('   '), null);
    assert.equal(normalizeReleaseNotes('Fixed proxy startup'), 'Fixed proxy startup');

    const html =
      '<h2>v1.1.0</h2><ul><li>新增 GitHub 地址</li><li>支持自动更新 &amp; 进度条</li></ul>';
    assert.equal(
      normalizeReleaseNotes(html),
      'v1.1.0\n\n- 新增 GitHub 地址\n- 支持自动更新 & 进度条'
    );

    const structured = [
      { version: '1.1.0', note: '<p>First note</p>' },
      { version: 'v1.0.2', note: 'Second note' }
    ];
    assert.equal(normalizeReleaseNotes(structured), 'v1.1.0\nFirst note\n\nv1.0.2\nSecond note');
  });

  it('builds GitHub tag URLs cleanly', () => {
    assert.equal(
      buildReleaseTagUrl('https://github.com/bingwu-devkit/codex-proxy/releases/', '1.2.0'),
      'https://github.com/bingwu-devkit/codex-proxy/releases/tag/v1.2.0'
    );
    assert.equal(
      buildReleaseTagUrl('https://github.com/bingwu-devkit/codex-proxy/releases', 'v1.2.0'),
      'https://github.com/bingwu-devkit/codex-proxy/releases/tag/v1.2.0'
    );
    assert.equal(
      buildReleaseTagUrl('https://github.com/bingwu-devkit/codex-proxy/releases', null),
      'https://github.com/bingwu-devkit/codex-proxy/releases'
    );
  });

  it('formats common network and GitHub errors into readable Chinese messages', () => {
    assert.match(
      formatUpdaterError(new Error('getaddrinfo ENOTFOUND github.com')),
      /无法连接到 GitHub/
    );
    assert.match(formatUpdaterError(new Error('ERR_CONNECTION_TIMED_OUT')), /超时/);
    assert.match(
      formatUpdaterError(new Error('Cannot find latest.yml in the latest release artifacts')),
      /latest\.yml/
    );
    assert.match(formatUpdaterError(new Error('403 API rate limit exceeded')), /频率受限/);
  });

  it('creates initial update states for packaged and dev environments', () => {
    const prod = createInitialUpdateState(
      '1.0.1',
      true,
      'https://github.com/bingwu-devkit/codex-proxy/releases'
    );
    assert.equal(prod.status, 'idle');
    assert.equal(prod.currentVersion, '1.0.1');

    const dev = createInitialUpdateState(
      '1.0.1',
      false,
      'https://github.com/bingwu-devkit/codex-proxy/releases'
    );
    assert.equal(dev.status, 'unsupported');
  });

  it('silently ignores legacy outbound proxy/timeout fields from persisted settings.json', () => {
    const parsed = appSettingsSchema.safeParse({
      host: '127.0.0.1',
      port: 8787,
      outboundProxyMode: 'custom',
      customOutboundProxyUrl: 'http://127.0.0.1:7890',
      connectTimeoutSec: 45
    });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.autoCheckUpdates, true);
      assert.equal('outboundProxyMode' in parsed.data, false);
      assert.equal('customOutboundProxyUrl' in parsed.data, false);
      assert.equal('connectTimeoutSec' in parsed.data, false);
    }
  });
});
