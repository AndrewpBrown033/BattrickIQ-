/**
 * Run: npm run test:coachserver
 * Builds the real server the way `npm run build` does (restore from the known-good commit, apply the patches), runs it
 * with a fake OpenRouter behind it, and checks what /api/coach-chat does when OpenRouter misbehaves.
 * Needs network access to raw.githubusercontent.com for the restore; skipped with a note if that is not available.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

let n = 0;
async function test(name: string, fn: () => Promise<void>) { await fn(); n++; console.log('  ok  ' + name); }
import { fileURLToPath } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

type Step = { status: number; body: any };
(async () => {
  // ---- build the server in a temp dir ----
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'coachsrv-'));
  fs.mkdirSync(path.join(work, 'scripts'));
  for (const f of ['restore-server.cjs', 'patch-server-age.cjs', 'patch-coach-chat.cjs', 'coach-chat-handler.txt']) fs.copyFileSync(path.join(repo, 'scripts', f), path.join(work, 'scripts', f));
  fs.copyFileSync(path.join(repo, 'server.ts'), path.join(work, 'server.ts'));
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(work, 'node_modules'));
  const r = spawnSync(process.execPath, [path.join(work, 'scripts', 'restore-server.cjs')], { cwd: work, encoding: 'utf8', timeout: 60_000 });
  const built = fs.readFileSync(path.join(work, 'server.ts'), 'utf8');
  if (!built.includes('/api/coach-chat') || built.length < 5000) {
    console.log('  --  server could not be restored (no network?): skipped\n' + (r.stderr || r.stdout || '').slice(0, 200));
    process.exit(0);
  }

  // ---- fake OpenRouter ----
  const queue: Step[] = [];
  const seen: any[] = [];
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      const step = queue.shift() ?? { status: 200, body: { choices: [{ message: { content: 'default reply' } }] } };
      res.writeHead(step.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(step.body));
    });
  });
  await new Promise<void>((ok) => mock.listen(0, '127.0.0.1', ok));
  const mockPort = (mock.address() as any).port;

  // ---- run the built server ----
  const port = 20000 + Math.floor(Math.random() * 20000);
  const srv = spawn(path.join(repo, 'node_modules', '.bin', 'tsx'), ['server.ts'], {
    cwd: work, env: { ...process.env, PORT: String(port), OPENROUTER_BASE_URL: `http://127.0.0.1:${mockPort}/api/v1`, COACH_RETRY_MS: '20' }, stdio: 'ignore',
  });
  const stop = () => { try { srv.kill(); } catch {} try { mock.close(); } catch {} };
  process.on('exit', stop);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }

  const call = async (body: any, steps: Step[] = []) => {
    queue.length = 0; queue.push(...steps); seen.length = 0;
    const res = await fetch(`http://127.0.0.1:${port}/api/coach-chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'hi', openRouterApiKey: 'sk-test', model: 'm/x', ...body }) });
    return { status: res.status, data: (await res.json()) as any, upstreamCalls: seen.length, seen: [...seen] };
  };
  const ok = (content: any): Step => ({ status: 200, body: { choices: [{ message: { content }, finish_reason: 'stop' }] } });

  await test('the patch was applied to the restored server', async () => {
    assert.match(built, /coach-chat v4/);
    assert.equal((built.match(/app\.post\("\/api\/coach-chat"/g) || []).length, 1, 'exactly one coach-chat route');
    assert.match(built, /app\.post\("\/api\/sync-battrick-step"/, 'the rest of the server is intact');
  });
  await test('a normal reply comes back', async () => {
    const r = await call({}, [ok('Play the keeper at 7.')]);
    assert.equal(r.status, 200); assert.equal(r.data.success, true); assert.equal(r.data.reply, 'Play the keeper at 7.');
    assert.equal(r.seen[0].url, '/api/v1/chat/completions'); assert.equal(r.seen[0].auth, 'Bearer sk-test');
  });
  await test('the caller\'s systemPrompt and maxTokens are used (the old server ignored them)', async () => {
    const r = await call({ systemPrompt: 'LINEUP ONLY', maxTokens: 400 }, [ok('x')]);
    assert.equal(r.seen[0].body.messages[0].content, 'LINEUP ONLY');
    assert.equal(r.seen[0].body.max_tokens, 2500, 'maxTokens is a hint: x2 but never below the 2,500 floor, so a thinking model can still answer');
    assert.equal((await call({ maxTokens: 450 }, [ok('x')])).seen[0].body.max_tokens, 2500);
    assert.equal((await call({ maxTokens: 700 }, [ok('x')])).seen[0].body.max_tokens, 2500);
    assert.equal((await call({ maxTokens: 1500 }, [ok('x')])).seen[0].body.max_tokens, 3000);
    assert.equal((await call({ maxTokens: 2000 }, [ok('x')])).seen[0].body.max_tokens, 4000);
    const capped = await call({ maxTokens: 999999 }, [ok('x')]);
    assert.equal(capped.seen[0].body.max_tokens, 8000, 'capped');
    const none = await call({}, [ok('x')]);
    assert.equal(none.seen[0].body.max_tokens, 2500, 'a cap is always set (no hint = the floor)');
    assert.match(none.seen[0].body.messages[0].content, /Coach Jarvis/, 'default coach prompt');
  });
  await test('OpenRouter answering 200 with an ERROR in the body is reported with its reason, not "Empty response"', async () => {
    const e = { status: 200, body: { error: { code: 502, message: 'Provider returned error', metadata: { raw: 'upstream timeout' } } } };
    const r = await call({}, [e, e]);
    assert.equal(r.status, 502);
    assert.match(r.data.error, /Provider returned error/); assert.match(r.data.error, /upstream timeout/);
    assert.doesNotMatch(r.data.error, /Empty response/);
    assert.equal(r.upstreamCalls, 2, 'retried once');
  });
  await test('a one-off provider hiccup is retried and then succeeds', async () => {
    const r = await call({}, [{ status: 502, body: { error: { message: 'Bad gateway' } } }, ok('second time lucky')]);
    assert.equal(r.status, 200); assert.equal(r.data.reply, 'second time lucky'); assert.equal(r.upstreamCalls, 2);
    const e200 = await call({}, [{ status: 200, body: { error: { code: 503, message: 'overloaded' } } }, ok('ok now')]);
    assert.equal(e200.data.reply, 'ok now');
  });
  await test('a reply with no text says so, including the finish reason', async () => {
    const empty = { status: 200, body: { choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] } };
    const r = await call({}, [empty, empty]);
    assert.equal(r.status, 502); assert.match(r.data.error, /empty reply \(finish reason: content_filter\)/); assert.match(r.data.error, /shorten the briefing context/);
  });
  await test('YOUR CASE: a reasoning model uses its whole budget thinking -> retried once with the maximum, then answers', async () => {
    const thinking = { status: 200, body: { choices: [{ message: { content: '', reasoning: 'hmm...' }, finish_reason: 'length' }] } };
    const r = await call({ maxTokens: 450 }, [thinking, ok('Sign him: he fills your middle-order gap.')]);
    assert.equal(r.status, 200); assert.equal(r.data.reply, 'Sign him: he fills your middle-order gap.');
    assert.deepEqual(r.seen.map((x: any) => x.body.max_tokens), [2500, 8000]);
  });
  await test('still out of budget after the retry: says it is a reasoning model and what to do (and gives up, no loop)', async () => {
    const thinking = { status: 200, body: { choices: [{ message: { content: '', reasoning: 'hmm...' }, finish_reason: 'length' }], usage: { completion_tokens_details: { reasoning_tokens: 2000 } } } };
    const r = await call({ maxTokens: 450 }, [thinking, thinking, thinking, thinking]);
    assert.equal(r.status, 502);
    assert.match(r.data.error, /finish reason: length/); assert.match(r.data.error, /reasoning model/); assert.match(r.data.error, /non-reasoning model/);
    assert.equal(r.upstreamCalls, 2, 'one normal try + one with the maximum, no more');
    const plain = await call({ maxTokens: 450 }, [{ status: 200, body: { choices: [{ message: { content: '' }, finish_reason: 'length' }] } }, { status: 200, body: { choices: [{ message: { content: '' }, finish_reason: 'length' }] } }]);
    assert.match(plain.data.error, /before writing anything/);
  });
  await test('no maxTokens: starts at the floor and a length cut-off still gets the one big retry', async () => {
    const cut = { status: 200, body: { choices: [{ message: { content: '' }, finish_reason: 'length' }] } };
    const r = await call({}, [cut, cut]);
    assert.equal(r.status, 502); assert.equal(r.upstreamCalls, 2);
    assert.deepEqual(r.seen.map((x: any) => x.body.max_tokens), [2500, 8000]);
    assert.equal(r.data.finishReason, 'length', 'the finish reason is also returned as a field');
    // if the first budget was already the ceiling there is nothing bigger to try
    const atCeiling = await call({ maxTokens: 999999 }, [cut]);
    assert.equal(atCeiling.upstreamCalls, 1);
  });
  await test('hidden reasoning is NEVER shown as the answer (a half-finished thought is not advice)', async () => {
    const onlyThoughts = { status: 200, body: { choices: [{ message: { content: '', reasoning: 'First I will consider the batting order...' }, finish_reason: 'stop' }] } };
    const r = await call({}, [onlyThoughts, onlyThoughts]);
    assert.equal(r.status, 502); assert.equal(r.data.reply, undefined);
    assert.doesNotMatch(JSON.stringify(r.data), /consider the batting order/);
  });
  await test('a model refusal is passed on as the reply (it is the answer the model gave)', async () => {
    const r = await call({}, [{ status: 200, body: { choices: [{ message: { content: '', refusal: "I can't help with that." }, finish_reason: 'stop' }] } }]);
    assert.equal(r.status, 200); assert.equal(r.data.reply, "I can't help with that.");
  });
  await test('the default model is Claude Sonnet 4.6', async () => {
    const r = await call({ model: '' }, [ok('x')]);
    assert.equal(r.seen[0].body.model, 'anthropic/claude-sonnet-4.6');
  });
  await test('context: a normal briefing is sent whole; only an absurd one is trimmed (and the question is kept)', async () => {
    const normal = 'B'.repeat(20_000); // bigger than a typical ~12k briefing
    const r1 = await call({ context: normal, message: 'MY QUESTION' }, [ok('x')]);
    assert.ok(r1.seen[0].body.messages[1].content.includes(normal), 'a 20k briefing must NOT be cut');
    assert.doesNotMatch(r1.seen[0].body.messages[1].content, /context truncated/);
    const huge = 'H' + 'x'.repeat(150_000) + 'T';
    const r2 = await call({ context: huge, message: 'MY QUESTION' }, [ok('x')]);
    const sent = r2.seen[0].body.messages[1].content as string;
    assert.match(sent, /context truncated for length/);
    assert.ok(sent.length < 41_000, `sent ${sent.length} chars`);
    assert.ok(sent.endsWith('MY QUESTION'), 'the manager\'s question is never cut');
    assert.ok(sent.includes('T\n\n[MANAGER]') || sent.includes('xT'), 'the tail of the briefing is kept');
  });
  await test('a provider hiccup followed by a budget cut-off is still handled (plain retry, then the bigger budget)', async () => {
    const thinking = { status: 200, body: { choices: [{ message: { content: '', reasoning: 'x' }, finish_reason: 'length' }] } };
    const r = await call({ maxTokens: 450 }, [{ status: 502, body: { error: { message: 'Bad gateway' } } }, thinking, ok('done')]);
    assert.equal(r.status, 200); assert.equal(r.data.reply, 'done'); assert.equal(r.upstreamCalls, 3);
  });
  await test('message content sent as an array of parts is read', async () => {
    const r = await call({}, [ok([{ type: 'text', text: 'Part one. ' }, { type: 'text', text: 'Part two.' }])]);
    assert.equal(r.data.reply, 'Part one. Part two.');
  });
  await test('definite answers pass straight through and are NOT retried (bad key, no credits, rate limit)', async () => {
    for (const [status, msg] of [[401, 'No auth credentials found'], [402, 'Insufficient credits'], [429, 'Rate limit exceeded']] as const) {
      const r = await call({}, [{ status, body: { error: { message: msg } } }]);
      assert.equal(r.status, status); assert.equal(r.data.error, msg); assert.equal(r.upstreamCalls, 1, `${status} must not be retried`);
    }
  });
  await test('missing key or message is rejected before OpenRouter is called', async () => {
    const noKey = await fetch(`http://127.0.0.1:${port}/api/coach-chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'hi' }) });
    assert.equal(noKey.status, 400);
    const noMsg = await call({ message: '  ' });
    assert.equal(noMsg.status, 400); assert.equal(noMsg.upstreamCalls, 0);
  });
  await test('the health check route is still there (the app uses it to tell "server down" from "provider problem")', async () => {
    const h = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
    assert.equal(h.status, 'ok');
  });
  await test('a server already patched with an OLDER handler (comment block and all) is upgraded cleanly, no stale comments', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coachup-'));
    fs.mkdirSync(path.join(dir, 'scripts'));
    for (const f of ['patch-coach-chat.cjs', 'coach-chat-handler.txt']) fs.copyFileSync(path.join(work, 'scripts', f), path.join(dir, 'scripts', f));
    // pretend it carries upstream's v3: older marker and an extra multi-line comment block above the route
    const old = fs.readFileSync(path.join(work, 'server.ts'), 'utf8').replace('/* coach-chat v4 */', '/* coach-chat v3 */\n  // an older note line 1\n  // an older note line 2');
    fs.writeFileSync(path.join(dir, 'server.ts'), old);
    const p = spawnSync(process.execPath, [path.join(dir, 'scripts', 'patch-coach-chat.cjs')], { cwd: dir, encoding: 'utf8' });
    assert.match(p.stdout, /updated to v4/);
    const after = fs.readFileSync(path.join(dir, 'server.ts'), 'utf8');
    assert.equal((after.match(/app\.post\("\/api\/coach-chat"/g) || []).length, 1);
    assert.equal((after.match(/\/\* coach-chat v\d \*\//g) || []).length, 1, 'exactly one version marker');
    assert.doesNotMatch(after, /coach-chat v3|an older note/);
    assert.match(after, /app\.post\("\/api\/sync-battrick-step"/, 'the rest of the server is intact');
  });
  await test('running the patch again changes nothing', async () => {
    const before = fs.readFileSync(path.join(work, 'server.ts'), 'utf8');
    const p = spawnSync(process.execPath, [path.join(work, 'scripts', 'patch-coach-chat.cjs')], { cwd: work, encoding: 'utf8' });
    assert.match(p.stdout, /already v4/);
    assert.equal(fs.readFileSync(path.join(work, 'server.ts'), 'utf8'), before);
  });

  stop();
  console.log(`\n${n} tests passed`);
  process.exit(0);
})();
