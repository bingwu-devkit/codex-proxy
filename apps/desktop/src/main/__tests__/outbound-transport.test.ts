import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resolveEffectiveOutboundProxy } from '../proxy/outbound-transport';

it('honors system DIRECT and applies NO_PROXY when falling back to the environment', async () => {
  const priorHttpsProxy = process.env.HTTPS_PROXY;
  const priorNoProxy = process.env.NO_PROXY;
  process.env.HTTPS_PROXY = 'http://127.0.0.1:7890';
  process.env.NO_PROXY = 'localhost,.example.test:443,[::1]';

  try {
    const target = 'https://service.test/v1';
    assert.equal(await resolveEffectiveOutboundProxy(target, async () => 'DIRECT'), null);
    assert.equal(
      (await resolveEffectiveOutboundProxy(target, async () => null))?.href,
      'http://127.0.0.1:7890/'
    );
    assert.equal(await resolveEffectiveOutboundProxy('https://api.example.test/v1'), null);
    assert.equal(await resolveEffectiveOutboundProxy('https://localhost/v1'), null);
    assert.equal(await resolveEffectiveOutboundProxy('https://[::1]/v1'), null);
    assert.equal(
      (await resolveEffectiveOutboundProxy('https://api.example.test:8443/v1'))?.href,
      'http://127.0.0.1:7890/'
    );
  } finally {
    if (priorHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = priorHttpsProxy;
    if (priorNoProxy === undefined) delete process.env.NO_PROXY;
    else process.env.NO_PROXY = priorNoProxy;
  }
});
