/** Run: npm run test:retry */
import assert from 'node:assert/strict';
import { retryAsync, isRetryableCloudError, cloudErrorCode } from '../src/utils/retry';

let n = 0;
async function test(name: string, fn: () => Promise<void>) { await fn(); n++; console.log('  ok  ' + name); }
const err = (code: string, message = 'boom') => Object.assign(new Error(message), { code });
const noSleep = async () => {};

(async () => {
  await test('a transient failure is retried and the second try succeeds', async () => {
    let calls = 0;
    const r = await retryAsync(async () => { calls++; if (calls === 1) throw err('failed-precondition'); return 'saved'; }, { delaysMs: [600, 1800], sleep: noSleep });
    assert.equal(r, 'saved'); assert.equal(calls, 2);
  });
  await test('it gives up after the delays run out, rethrowing the last error (never a loop)', async () => {
    let calls = 0;
    await assert.rejects(() => retryAsync(async () => { calls++; throw err('aborted', `try ${calls}`); }, { delaysMs: [1, 2], sleep: noSleep }), /try 3/);
    assert.equal(calls, 3, 'one try + two retries');
  });
  await test('the waits between tries are the ones asked for', async () => {
    const waits: number[] = [];
    await assert.rejects(() => retryAsync(async () => { throw err('unavailable'); }, { delaysMs: [600, 1800], sleep: async (ms) => { waits.push(ms); } }));
    assert.deepEqual(waits, [600, 1800]);
  });
  await test('errors that retrying cannot fix are NOT retried (permission, invalid data)', async () => {
    for (const code of ['permission-denied', 'invalid-argument', 'unauthenticated', 'not-found']) {
      let calls = 0;
      await assert.rejects(() => retryAsync(async () => { calls++; throw err(code); }, { delaysMs: [1, 2], sleep: noSleep }));
      assert.equal(calls, 1, code);
    }
  });
  await test('which codes count as transient', async () => {
    for (const code of ['aborted', 'failed-precondition', 'unavailable', 'deadline-exceeded', 'firestore/aborted', 'ABORTED']) assert.equal(isRetryableCloudError(err(code)), true, code);
    assert.equal(isRetryableCloudError(err('permission-denied')), false);
    assert.equal(cloudErrorCode(err('firestore/failed-precondition')), 'failed-precondition');
  });
  await test('a dropped connection with no code is treated as transient; an unrelated error is not', async () => {
    assert.equal(isRetryableCloudError(new Error('net::ERR_NETWORK_CHANGED')), true);
    assert.equal(isRetryableCloudError(new Error('Failed to fetch')), true);
    assert.equal(isRetryableCloudError(new Error('Missing or insufficient permissions')), false);
    assert.equal(isRetryableCloudError(undefined), false);
  });
  await test('a success on the first try makes exactly one call and never waits', async () => {
    let calls = 0; let slept = 0;
    assert.equal(await retryAsync(async () => { calls++; return 1; }, { delaysMs: [5, 5], sleep: async () => { slept++; } }), 1);
    assert.equal(calls, 1); assert.equal(slept, 0);
  });
  console.log(`\n${n} tests passed`);
})();
