import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('weak signal: the saved copy is shown without waiting for the network', async () => {
  const on = {};
  vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
    self: { addEventListener: (type, fn) => (on[type] = fn) },
    location: { origin: 'https://x' }, URL, Promise,
    setTimeout: fn => setTimeout(fn, 10),
    fetch: () => new Promise(() => {}),
    caches: { match: async () => 'saved copy' },
  });
  let answer;
  on.fetch({ request: { method: 'GET', url: 'https://x/app.js' }, respondWith: p => (answer = p), waitUntil() {} });
  assert.equal(await Promise.race([answer, new Promise(r => setTimeout(r, 500, 'blank screen'))]), 'saved copy');
});
