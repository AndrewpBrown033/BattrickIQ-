/** Run: npm run test:jarvisclient */
import assert from 'node:assert/strict';
import { callJarvisOpenRouter, explainJarvisFailure } from '../src/utils/jarvisChatClient';
import { replyBudget, cutOffByLength, describeEmptyReply, completionText } from '../src/utils/jarvisTokens';

let n = 0;
type Call = { url: string; body: any };
function stubFetch(handlers: Array<(url: string) => Response | Promise<Response> | never>): Call[] {
  const calls: Call[] = [];
  let i = 0;
  (globalThis as any).fetch = async (url: string, init: any) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    return handlers[Math.min(i++, handlers.length - 1)](url);
  };
  return calls;
}
const json = (status: number, body: any) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const html = () => new Response('<html></html>', { status: 404, headers: { 'content-type': 'text/html' } });
const base = { message: 'Pick my XI', context: 'SQUAD...', systemPrompt: 'LINEUP ONLY', openRouterApiKey: 'sk-or-test', model: 'openai/gpt-4o' };
async function test(name: string, fn: () => Promise<void>) { await fn(); n++; console.log('  ok  ' + name); }

(async () => {
  await test('server route is tried first and the lineup instructions travel in the briefing', async () => {
    const calls = stubFetch([() => json(200, { success: true, reply: 'XI: ...' })]);
    const r = await callJarvisOpenRouter({ ...base, direct: true });
    assert.equal(r, 'XI: ...');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/coach-chat');
    assert.ok(calls[0].body.context.includes('LINEUP ONLY'));
    assert.ok(calls[0].body.context.includes('SQUAD...'));
  });
  await test('no API server behind the host (HTML) falls back to OpenRouter directly', async () => {
    const calls = stubFetch([() => html(), () => json(200, { choices: [{ message: { content: 'direct reply' } }] })]);
    assert.equal(await callJarvisOpenRouter(base), 'direct reply');
    assert.equal(calls[1].url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(calls[1].body.messages[0].content, 'LINEUP ONLY');
  });
  await test('server crash (5xx) falls back to direct', async () => {
    stubFetch([() => json(500, { success: false, error: 'boom' }), () => json(200, { choices: [{ message: { content: 'ok' } }] })]);
    assert.equal(await callJarvisOpenRouter(base), 'ok');
  });
  await test('network failure reaching the server falls back to direct', async () => {
    stubFetch([() => { throw new TypeError('Failed to fetch'); }, () => json(200, { choices: [{ message: { content: 'ok2' } }] })]);
    assert.equal(await callJarvisOpenRouter(base), 'ok2');
  });
  await test('a definite server verdict is reported, with no fallback', async () => {
    const calls = stubFetch([() => json(401, { success: false, error: 'No auth credentials found' })]);
    await assert.rejects(() => callJarvisOpenRouter(base), /API key/);
    assert.equal(calls.length, 1);
  });
  await test('unknown model from the server says so', async () => {
    stubFetch([() => json(404, { success: false, error: 'No endpoints found for foo/bar' })]);
    await assert.rejects(() => callJarvisOpenRouter({ ...base, model: 'foo/bar' }), /isn't available.*Jarvis Settings/);
  });
  await test('no API server AND the direct route blocked: says both (it used to only blame the network)', async () => {
    stubFetch([() => html(), () => { throw new TypeError('Failed to fetch'); }, () => html()]);
    await assert.rejects(() => callJarvisOpenRouter(base), (e: any) => /API server isn't working/.test(e.message) && /can't reach openrouter\.ai directly/.test(e.message));
  });
  await test('YOUR CASE: server answers 502, browser cannot reach OpenRouter either -> the server\'s reason is kept', async () => {
    const calls = stubFetch([
      () => json(502, { success: false, error: 'Empty response from OpenRouter' }),
      () => { throw new TypeError('Failed to fetch'); },
      () => json(200, { status: 'ok' }),
    ]);
    await assert.rejects(() => callJarvisOpenRouter(base), (e: any) => {
      assert.match(e.message, /server is running/);
      assert.match(e.message, /answered 502/);
      assert.match(e.message, /Empty response from OpenRouter/);
      assert.match(e.message, /can't reach openrouter\.ai directly/);
      assert.doesNotMatch(e.message, /^Could not reach OpenRouter/);
      return true;
    });
    assert.deepEqual(calls.map((c) => c.url), ['/api/coach-chat', 'https://openrouter.ai/api/v1/chat/completions', '/api/health']);
  });
  await test('server 502 as a web page (hosting error) and the health check fails too -> "server is down"', async () => {
    stubFetch([() => new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }), () => { throw new TypeError('Failed to fetch'); }, () => new Response('bad', { status: 502, headers: { 'content-type': 'text/html' } })]);
    await assert.rejects(() => callJarvisOpenRouter(base), (e: any) => /isn't working \(\/api\/coach-chat answered 502\)/.test(e.message) && /Cloud Run/.test(e.message));
  });
  await test('server unreachable entirely and health check fails -> "server is down"', async () => {
    stubFetch([() => { throw new TypeError('Failed to fetch'); }, () => { throw new TypeError('Failed to fetch'); }, () => { throw new TypeError('Failed to fetch'); }]);
    await assert.rejects(() => callJarvisOpenRouter(base), /API server isn't working/);
  });
  await test('the health check only runs when BOTH routes failed (normal flow unchanged)', async () => {
    const calls = stubFetch([() => json(500, { success: false, error: 'boom' }), () => json(200, { choices: [{ message: { content: 'fine' } }] })]);
    assert.equal(await callJarvisOpenRouter(base), 'fine');
    assert.equal(calls.length, 2);
  });
  await test('direct route: an error carried in a 200 body is reported with its reason (not "Empty response")', async () => {
    stubFetch([() => html(), () => json(200, { error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } })]);
    await assert.rejects(() => callJarvisOpenRouter(base), /rate-limiting/);
    stubFetch([() => html(), () => json(200, { error: { code: 502, message: 'Provider returned error', metadata: { raw: 'upstream timeout' } } })]);
    await assert.rejects(() => callJarvisOpenRouter(base), (e: any) => /Provider returned error/.test(e.message) && /upstream timeout/.test(e.message) && !/Empty response/.test(e.message));
  });
  await test('explainJarvisFailure: with nothing known about the server it keeps the original network hint', async () => {
    assert.match(explainJarvisFailure({ server: null, health: 'unknown', directUnreachable: true }), /^Could not reach OpenRouter\. A VPN, ad-blocker/);
    assert.equal(explainJarvisFailure({ server: null, health: 'unknown', directUnreachable: false }), '');
  });
  await test('missing key is reported before any request', async () => {
    const calls = stubFetch([() => json(200, {})]);
    await assert.rejects(() => callJarvisOpenRouter({ ...base, openRouterApiKey: '' }), /API key required/);
    assert.equal(calls.length, 0);
  });
  // ---- reply budget: the small maxTokens the Watch / Fixtures screens send must not starve a reasoning model ----
  await test('replyBudget: hint x2, never below 2,500, never above 8,000; no hint = 2,500 (a cap is always set)', async () => {
    assert.equal(replyBudget(450), 2500);
    assert.equal(replyBudget(700), 2500);
    assert.equal(replyBudget(1500), 3000);
    assert.equal(replyBudget(2000), 4000);
    assert.equal(replyBudget(5000), 8000);
    for (const v of [undefined, null, 0, -5, NaN]) assert.equal(replyBudget(v as any), 2500);
  });
  await test('direct route: maxTokens 450 is sent as max_tokens 2500, not 450; no hint is 2500 too', async () => {
    const calls = stubFetch([() => html(), () => json(200, { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })]);
    await callJarvisOpenRouter({ ...base, maxTokens: 450 });
    assert.equal(calls[1].body.max_tokens, 2500);
    const none = stubFetch([() => html(), () => json(200, { choices: [{ message: { content: 'ok' } }] })]);
    await callJarvisOpenRouter({ ...base });
    assert.equal(none[1].body.max_tokens, 2500);
  });
  await test('server route: the caller\'s raw hint goes to the server (the server applies the policy, once)', async () => {
    const calls = stubFetch([() => json(200, { success: true, reply: 'fine' })]);
    await callJarvisOpenRouter({ ...base, maxTokens: 450 });
    assert.equal(calls[0].body.maxTokens, 450, 'not pre-multiplied, or the server would multiply it again');
  });
  await test('server route: a length cut-off reported by the server is NOT retried by the browser (the server already did)', async () => {
    const calls = stubFetch([() => json(502, { success: false, error: 'OpenRouter returned an empty reply (finish reason: length). The model used its whole reply budget thinking before it answered (it is a reasoning model).' }), () => { throw new TypeError('Failed to fetch'); }, () => json(200, { status: 'ok' })]);
    await assert.rejects(() => callJarvisOpenRouter({ ...base, maxTokens: 450 }), /reasoning model/);
    assert.equal(calls.filter((c) => c.url === '/api/coach-chat').length, 1, 'exactly one server request');
  });
  await test('direct route: an empty reply cut off by length is retried once with the maximum, and succeeds', async () => {
    const thinking = { choices: [{ message: { content: '', reasoning: 'let me think...' }, finish_reason: 'length' }] };
    const calls = stubFetch([() => html(), () => json(200, thinking), () => json(200, { choices: [{ message: { content: 'Bid up to £60k.' }, finish_reason: 'stop' }] })]);
    assert.equal(await callJarvisOpenRouter({ ...base, maxTokens: 450 }), 'Bid up to £60k.');
    assert.deepEqual(calls.slice(1).map((c) => c.body.max_tokens), [2500, 8000]);
  });
  await test('direct route: still empty after the retry names a reasoning model and what to do', async () => {
    const thinking = { choices: [{ message: { content: '', reasoning: 'thinking...' }, finish_reason: 'length' }] };
    stubFetch([() => html(), () => json(200, thinking)]);
    await assert.rejects(() => callJarvisOpenRouter({ ...base, maxTokens: 450 }), (e: any) => /finish reason: length/.test(e.message) && /reasoning model/.test(e.message) && /non-reasoning model/.test(e.message));
  });
  await test('the same message through the server route (your case) is kept when the browser cannot reach OpenRouter', async () => {
    const msg = 'OpenRouter returned an empty reply (finish reason: length). The model used its whole reply budget thinking before it answered (it is a reasoning model). Pick a non-reasoning model in Jarvis Settings, such as a Claude Sonnet.';
    stubFetch([() => json(502, { success: false, error: msg }), () => { throw new TypeError('Failed to fetch'); }, () => json(200, { status: 'ok' })]);
    await assert.rejects(() => callJarvisOpenRouter({ ...base, maxTokens: 450 }), (e: any) => /reasoning model/.test(e.message) && /server is running/.test(e.message) && /can't reach openrouter\.ai directly/.test(e.message));
  });
  await test('jarvisTokens helpers: reading replies and describing empty ones', async () => {
    assert.equal(completionText({ choices: [{ message: { content: [{ type: 'text', text: 'A ' }, { type: 'text', text: 'B' }] } }] }), 'A B');
    assert.equal(cutOffByLength({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }), true);
    assert.equal(cutOffByLength({ choices: [{ message: { content: 'x' }, finish_reason: 'length' }] }), false, 'a cut-off reply with text is still a reply');
    assert.equal(cutOffByLength({ error: { message: 'x' }, choices: [] }), false);
    assert.match(describeEmptyReply({ choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { completion_tokens_details: { reasoning_tokens: 450 } } }), /reasoning model/);
    assert.match(describeEmptyReply({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }), /before writing anything/);
    assert.match(describeEmptyReply({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] }), /finish reason: content_filter/);
    assert.match(describeEmptyReply({}), /^OpenRouter returned an empty reply\. Try another model/);
  });
  console.log(`\n${n} scenarios passed`);
})();
