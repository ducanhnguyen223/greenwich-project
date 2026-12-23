import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeepSeek } from '../src/ai/deepseek.ts';

const request = { system: 'Viết tiếng Việt.', input: 'Bàn giao một máy.' };
const reply = (content, finish_reason = 'stop') =>
  Response.json({ choices: [{ finish_reason, message: { role: 'assistant', content } }] });
const provider = transport => createDeepSeek('fixture-only', transport);

test('sends a bounded single request to official Flash and returns untrusted text', async () => {
  const calls = [];
  const ai = provider(async (...args) => { calls.push(args); return reply('Bản nháp'); });
  assert.equal(await ai.generate(request), 'Bản nháp');
  assert.equal(calls.length, 1);
  const [[url, options]] = calls;
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.headers.Authorization, 'Bearer fixture-only');
  assert.deepEqual(JSON.parse(options.body), {
    model: 'deepseek-flash', max_tokens: 2500, stream: false, thinking: { type: 'disabled' },
    messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.input }]
  });
});

test('rejects missing credentials and empty prompts without calling transport', async () => {
  let calls = 0;
  const transport = async () => { calls++; return reply('unexpected'); };
  assert.throws(() => createDeepSeek('  ', transport), { code: 'configuration' });
  await assert.rejects(provider(transport).generate({ ...request, input: ' ' }), { code: 'invalid_input' });
  assert.equal(calls, 0);
});

test('classifies failures without retries or leaking upstream details', async () => {
  for (const [status, code] of [[401,'authentication'],[429,'rate_limit'],[503,'unavailable'],[400,'rejected']]) {
    let calls = 0;
    const ai = provider(async () => { calls++; return new Response('private', { status }); });
    await assert.rejects(ai.generate(request), { code, message: code });
    assert.equal(calls, 1);
  }
  for (const [name, code] of [['TimeoutError','timeout'],['TypeError','network']]) {
    const ai = provider(async () => { throw new DOMException('private', name); });
    await assert.rejects(ai.generate(request), { code, message: code });
    const stream = new ReadableStream({ pull(controller) {
      controller.error(new DOMException('private', name));
    } });
    await assert.rejects(provider(async () => new Response(stream)).generate(request), { code, message: code });
  }
});

test('rejects malformed, incomplete, empty or oversized upstream responses', async () => {
  for (const res of [new Response('not JSON'), Response.json({ choices: [] }),
    reply('partial', 'length'), reply('  '), reply('đ'.repeat(130000))]) {
    await assert.rejects(provider(async () => res).generate(request), { code: 'invalid_response' });
  }
});
