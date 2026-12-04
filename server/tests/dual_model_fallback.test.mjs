import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const aiChatRouter = require('../routes/aiChat');
const { executeTool } = require('../tools/projectTools');

const { getConfiguredProviders, callWithFallback } = aiChatRouter._testHelpers;

test('getConfiguredProviders orders OpenRouter primary before Groq secondary', () => {
  const prevOr = process.env.OPENROUTER_API_KEY;
  const prevOrModel = process.env.OPENROUTER_MODEL;
  const prevGroq = process.env.GROQ_API_KEY;
  const prevGroqModel = process.env.GROQ_MODEL;

  try {
    process.env.OPENROUTER_API_KEY = 'or-test-key';
    delete process.env.OPENROUTER_MODEL;
    process.env.GROQ_API_KEY = 'groq-test-key';
    process.env.GROQ_MODEL = 'openai/gpt-oss-120b';

    const providers = getConfiguredProviders();
    assert.equal(providers.length, 2);
    assert.equal(providers[0].name, 'openrouter');
    assert.equal(providers[0].model, 'nvidia/nemotron-3-ultra-550b-a55b:free');
    assert.equal(providers[1].name, 'groq');
    assert.equal(providers[1].model, 'openai/gpt-oss-120b');
  } finally {
    if (prevOr === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOr;
    if (prevOrModel === undefined) delete process.env.OPENROUTER_MODEL;
    else process.env.OPENROUTER_MODEL = prevOrModel;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
    if (prevGroqModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = prevGroqModel;
  }
});

test('callWithFallback uses primary first, falls back to secondary on 429/timeout/empty, and recovers to primary', async () => {
  const origFetch = globalThis.fetch;
  const providers = [
    { name: 'openrouter', url: 'https://mock.openrouter/v1', apiKey: 'or-k', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', headers: {}, timeoutMs: 5000 },
    { name: 'groq', url: 'https://mock.groq/v1', apiKey: 'gr-k', model: 'openai/gpt-oss-120b', headers: {}, timeoutMs: 5000 },
  ];

  let mode = 'primary_ok';
  const calledUrls = [];

  globalThis.fetch = async (url) => {
    calledUrls.push(url);
    if (url === providers[0].url) {
      if (mode === 'primary_ok') {
        return new Response(JSON.stringify({
          model: providers[0].model,
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Primary reply' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (mode === 'primary_429') {
        return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === 'primary_timeout') {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (mode === 'primary_empty_length') {
        return new Response(JSON.stringify({
          model: providers[0].model,
          choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '' } }],
          usage: { prompt_tokens: 10, completion_tokens: 1300, total_tokens: 1310 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }
    return new Response(JSON.stringify({
      model: providers[1].model,
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Secondary reply' } }],
      usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    // 1. Primary succeeds without calling secondary
    mode = 'primary_ok';
    let res = await callWithFallback(providers, 0, [{ role: 'user', content: 'hi' }], { purpose: 'test_1' });
    assert.equal(res.providerIndex, 0);
    assert.equal(res.fallbackUsed, false);
    assert.equal(res.data.choices[0].message.content, 'Primary reply');
    assert.deepEqual(calledUrls, [providers[0].url]);

    // 2. Primary 429 -> immediate fallback to secondary (no retry on primary)
    calledUrls.length = 0;
    mode = 'primary_429';
    res = await callWithFallback(providers, 0, [{ role: 'user', content: 'hi' }], { purpose: 'test_2' });
    assert.equal(res.providerIndex, 1);
    assert.equal(res.fallbackUsed, true);
    assert.equal(res.data.choices[0].message.content, 'Secondary reply');
    assert.deepEqual(calledUrls, [providers[0].url, providers[1].url]);

    // 3. Primary timeout -> immediate fallback to secondary
    calledUrls.length = 0;
    mode = 'primary_timeout';
    res = await callWithFallback(providers, 0, [{ role: 'user', content: 'hi' }], { purpose: 'test_3' });
    assert.equal(res.providerIndex, 1);
    assert.equal(res.fallbackUsed, true);
    assert.deepEqual(calledUrls, [providers[0].url, providers[1].url]);

    // 4. Primary empty finish_reason=length -> fallback to secondary
    calledUrls.length = 0;
    mode = 'primary_empty_length';
    res = await callWithFallback(providers, 0, [{ role: 'user', content: 'hi' }], { purpose: 'test_4' });
    assert.equal(res.providerIndex, 1);
    assert.equal(res.fallbackUsed, true);
    assert.deepEqual(calledUrls, [providers[0].url, providers[1].url]);

    // 5. Primary recovers -> automatically switches back to primary
    calledUrls.length = 0;
    mode = 'primary_ok';
    res = await callWithFallback(providers, 0, [{ role: 'user', content: 'hi' }], { purpose: 'test_5' });
    assert.equal(res.providerIndex, 0);
    assert.equal(res.fallbackUsed, false);
    assert.equal(res.data.choices[0].message.content, 'Primary reply');
    assert.deepEqual(calledUrls, [providers[0].url]);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('executeTool parses stringified nested JSON array arguments for create_task_plan and propose_file_changes', () => {
  const fileTree = {
    'index.html': { value: '<h1>Hi</h1>' },
    'style.css': { value: 'h1 { color: red; }' },
  };

  const planRes = executeTool('create_task_plan', {
    title: 'Add Dark Mode',
    goal: 'Toggle dark and light theme',
    steps: JSON.stringify([
      {
        id: 'STEP-1',
        title: 'Update styles',
        targetFiles: JSON.stringify(['style.css']),
        dependencies: JSON.stringify([]),
        actionType: 'modify_file',
        verificationCriteria: 'Theme CSS variables added',
      },
      {
        id: 'STEP-2',
        title: 'Update HTML',
        targetFiles: JSON.stringify(['index.html']),
        dependencies: JSON.stringify(['STEP-1']),
        actionType: 'modify_file',
        verificationCriteria: 'Button added',
      },
    ]),
  }, fileTree, 'TEST_ROOM');

  assert.equal(planRes.success, true);
  assert.equal(planRes.taskPlan.steps.length, 2);
  assert.deepEqual(planRes.taskPlan.steps[0].targetFiles, ['style.css']);
  assert.deepEqual(planRes.taskPlan.steps[1].dependencies, ['STEP-1']);

  const propRes = executeTool('propose_file_changes', {
    changes: JSON.stringify([
      { path: 'style.css', content: 'h1 { color: blue; }', explanation: 'Blue heading' },
    ]),
  }, fileTree, 'TEST_ROOM');

  assert.equal(propRes.success, true);
  assert.equal(propRes.proposal.changes.length, 1);
  assert.equal(propRes.proposal.changes[0].path, 'style.css');
});

test('callWithFallback streams SSE delta tokens and falls back before first token on error', async () => {
  const origFetch = globalThis.fetch;
  const providers = [
    { name: 'openrouter', url: 'https://mock.openrouter/v1', apiKey: 'or-k', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', headers: {}, timeoutMs: 5000 },
    { name: 'groq', url: 'https://mock.groq/v1', apiKey: 'gr-k', model: 'openai/gpt-oss-120b', headers: {}, timeoutMs: 5000 },
  ];

  globalThis.fetch = async (url) => {
    if (url === providers[0].url) {
      return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const sseBody = [
      'data: {"model":"openai/gpt-oss-120b","choices":[{"delta":{"content":"Hello "}}]}\n\n',
      'data: {"model":"openai/gpt-oss-120b","choices":[{"delta":{"content":"world"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sseBody));
        controller.close();
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };

  try {
    const tokens = [];
    const res = await callWithFallback(providers, 0, [{ role: 'user', content: 'hi' }], {
      purpose: 'sse_test',
      stream: true,
      onToken: (tok) => tokens.push(tok),
    });
    assert.equal(res.providerIndex, 1);
    assert.equal(res.fallbackUsed, true);
    assert.deepEqual(tokens, ['Hello ', 'world']);
    assert.equal(res.data.choices[0].message.content, 'Hello world');
  } finally {
    globalThis.fetch = origFetch;
  }
});
