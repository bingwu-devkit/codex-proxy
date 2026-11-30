import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyProfileHeaders,
  matchClientRule,
  validateRuleMatchers,
  validateSafeRegex
} from '../proxy/rules-engine.ts';
import { createBuiltInProfiles, createBuiltInRules } from '../storage/store.ts';
import {
  buildMaskedCurlCommand,
  computeHeaderDiff,
  normalizeAndRedactHeaders,
  REDACTED_VALUE
} from '../utils/redact.ts';
import { joinUpstreamPath, validateUpstreamUrl } from '../utils/url-validation.ts';

describe('Rules engine, regex safety, and profile rewriting', () => {
  it('blocks ReDoS-prone nested quantifiers and accepts valid patterns including all built-in rules', () => {
    assert.equal(validateSafeRegex('(a+)+$').ok, false);
    assert.equal(validateSafeRegex('(.*)*foo').ok, false);
    assert.equal(validateSafeRegex('[invalid').ok, false);
    assert.equal(validateSafeRegex('^(?:air-plugin|jetbrains)').ok, true);
    assert.equal(validateSafeRegex('^(?:air-plugin|jetbrains)(?:[:._-][a-z0-9:._-]+)?$').ok, true);

    for (const rule of createBuiltInRules()) {
      const check = validateRuleMatchers(rule.matchers);
      assert.equal(check.ok, true, `Built-in rule "${rule.name}" failed validation`);
    }
  });

  it('matches JetBrains IDE, Codex App, and Codex CLI presets including empty-originator fallback', () => {
    const rules = createBuiltInRules();

    const jbHit = matchClientRule(
      {
        originator: 'air-plugin:pycharm',
        'user-agent': 'air-plugin:pycharm/0.2.0 (Windows 10; x86_64) (air-plugin:pycharm)'
      },
      rules
    );
    assert.equal(jbHit?.name, 'JetBrains IDE');

    const codexHit = matchClientRule(
      {
        originator: '',
        'user-agent': 'Codex Desktop/0.175.0 (Windows 11; x86_64)'
      },
      rules
    );
    assert.equal(codexHit?.name, 'Codex App');

    const cliTuiHit = matchClientRule(
      {
        originator: 'codex-tui',
        'user-agent':
          'codex-tui/0.172.0 (Windows 10.0.26300; x86_64) vscode/1.148.0 (codex-tui; 0.170.0)'
      },
      rules
    );
    assert.equal(cliTuiHit?.name, 'Codex CLI');

    const cliRsFallback = matchClientRule(
      {
        originator: '',
        'user-agent': 'codex_cli_rs/0.170.0 (Linux; x86_64)'
      },
      rules
    );
    assert.equal(cliRsFallback?.name, 'Codex CLI');
  });

  it('ships exactly two built-in core profiles (Codex App & Codex CLI) with override > learned > default priority', () => {
    const profiles = createBuiltInProfiles();
    assert.equal(profiles.length, 2);
    assert.equal(profiles[0].name, 'Codex App');
    assert.equal(profiles[1].name, 'Codex CLI');
    assert.equal(profiles[1].defaultOriginator, 'codex-tui');

    const [profile, cliProfile] = profiles;
    const rewrittenCliDefault = applyProfileHeaders(
      {
        originator: 'air-plugin:pycharm',
        'user-agent':
          'air-plugin:pycharm/0.172.0 (Windows 10.0.26300; x86_64) unknown (air-plugin:pycharm; 263.7307)'
      },
      cliProfile
    );
    assert.equal(rewrittenCliDefault.originator, 'codex-tui');
    assert.equal(
      rewrittenCliDefault['user-agent'],
      'codex-tui/0.172.0 (Windows 10.0.26300; x86_64) unknown (codex-tui; 0.170.0)'
    );

    profile.learned = {
      originator: 'Codex Desktop',
      version: '0.180.0',
      userAgent: 'Codex Desktop/0.180.0 (Windows 11; x86_64) unknown (Codex Desktop; 26.200)',
      openaiBeta: 'responses=v1'
    };

    const rewrittenLearned = applyProfileHeaders(
      {
        originator: 'air-plugin:pycharm',
        'user-agent': 'air-plugin:pycharm/0.1.0 (Windows; x86_64) (air-plugin:pycharm)',
        authorization: 'Bearer sk-secret'
      },
      profile
    );
    assert.equal(rewrittenLearned.originator, 'Codex Desktop');
    assert.equal(rewrittenLearned.version, '0.180.0');
    assert.equal(rewrittenLearned['openai-beta'], 'responses=v1');
    assert.equal(rewrittenLearned.authorization, 'Bearer sk-secret');

    profile.overrides = { originator: 'codex_cli_rs', version: '0.999.0' };
    const rewrittenOverride = applyProfileHeaders(
      {
        originator: 'air-plugin:webstorm',
        'user-agent': 'air-plugin:webstorm/0.1.0'
      },
      profile
    );
    assert.equal(rewrittenOverride.originator, 'codex_cli_rs');
    assert.equal(rewrittenOverride.version, '0.999.0');
  });
});

describe('Redaction, cURL builder, and URL validation', () => {
  it('redacts sensitive headers in logs, diffs, and cURL output', () => {
    const redacted = normalizeAndRedactHeaders({
      Authorization: 'Bearer super-secret-key',
      'X-API-Key': 'key-123',
      Cookie: 'session=abc',
      originator: 'Codex Desktop'
    });
    assert.equal(redacted.authorization, REDACTED_VALUE);
    assert.equal(redacted['x-api-key'], REDACTED_VALUE);
    assert.equal(redacted.cookie, REDACTED_VALUE);
    assert.equal(redacted.originator, 'Codex Desktop');

    const diff = computeHeaderDiff(
      { originator: 'air-plugin:idea', authorization: REDACTED_VALUE },
      { originator: 'Codex Desktop', authorization: REDACTED_VALUE, version: '0.171.0' }
    );
    assert.equal(diff[0].name, 'originator');
    assert.equal(diff[0].status, 'modified');
    assert.equal(diff[1].name, 'version');
    assert.equal(diff[1].status, 'added');

    const curl = buildMaskedCurlCommand({
      method: 'POST',
      url: 'https://relay.example.com/v1/responses',
      headers: { authorization: 'Bearer leaked', originator: 'Codex Desktop' },
      body: '{"model":"gpt-5"}'
    });
    assert.ok(!curl.includes('leaked'));
    assert.ok(curl.includes('[REDACTED]'));
  });

  it('validates upstream URLs and prevents duplicate /v1 path joining', () => {
    assert.equal(validateUpstreamUrl('https://relay.example.com/v1/', '127.0.0.1', 8787).ok, true);
    assert.equal(validateUpstreamUrl('http://relay.example.com/v1', '127.0.0.1', 8787).ok, false);
    assert.equal(validateUpstreamUrl('http://127.0.0.1:8787', '127.0.0.1', 8787).ok, false);
    assert.equal(
      validateUpstreamUrl('https://user:pass@relay.example.com/v1', '127.0.0.1', 8787).ok,
      false
    );

    // Q7 smart path join
    assert.equal(joinUpstreamPath('/codex', '/v1/responses?a=1'), '/codex/v1/responses?a=1');
    assert.equal(joinUpstreamPath('/v1', '/v1/responses?a=1'), '/v1/responses?a=1');
    assert.equal(joinUpstreamPath('/v1', '/responses'), '/v1/responses');
    assert.equal(joinUpstreamPath('', '/v1/models'), '/v1/models');
  });
});
