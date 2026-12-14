import { it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { capturePrefix, readForRewrite, REWRITE_LIMIT, Budget } from '../proxy/body.ts';

it('captures only the bounded prefix and keeps forwarding subsequent chunks', () => {
  const source = new PassThrough();
  const capture = capturePrefix(source, 7);
  const chunks: Buffer[] = [];
  source.on('data', (chunk) => chunks.push(chunk));
  for (const text of ['ab', 'cdefg', 'hi', 'j']) source.write(text);
  source.end();
  assert.deepEqual(capture(), { text: 'abcdefg', truncated: true });
  assert.equal(Buffer.concat(chunks).toString(), 'abcdefghij');
});

it('replays every byte once when a chunked rewrite exceeds the limit', async () => {
  const chunks = [Buffer.alloc(REWRITE_LIMIT, 42), Buffer.from('crosses'), Buffer.from('limit')];
  const body = await readForRewrite(Readable.from(chunks) as IncomingMessage);
  assert.ok(!Buffer.isBuffer(body));
  const received: Buffer[] = [];
  for await (const part of body) received.push(part);
  assert.ok(Buffer.concat(received).equals(Buffer.concat(chunks)));
});

it('allows a new rewrite as soon as another upload releases its reservation', () => {
  const budget = new Budget();
  const controller = new AbortController();
  for (let i = 0; i < 4; i++) assert.ok(budget.reserve(REWRITE_LIMIT, controller.signal));
  assert.equal(budget.reserve(1, controller.signal), false);
  controller.abort();
  assert.ok(budget.reserve(REWRITE_LIMIT, new AbortController().signal));
});
