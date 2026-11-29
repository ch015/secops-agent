import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createHttpProvider } from '../agent-runtime/native/provider.ts';
import { failureDiagnostic } from '../agent-runtime/diagnostics.ts';

const input = () => ({ system: 'System policy', messages: [{ role: 'user', content: 'hello' }], tools: [], thinking: 'off',
  signal: new AbortController().signal, progress() {} });
const chunk = (delta = {}, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
const event = value => `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\r\n\r\n`;
async function server(t, handle) {
  const requests = [], errors = [];
  const listener = createServer(async (req, res) => {
    try {
      let body = ''; for await (const part of req) body += part;
      const request = { url: req.url, headers: req.headers, body: JSON.parse(body) }; requests.push(request);
      await handle(request, res);
    } catch (error) { errors.push(error); if (!res.destroyed) res.destroy(error); }
  });
  listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  t.after(async () => { listener.closeAllConnections(); await new Promise(resolve => listener.close(resolve)); assert.deepEqual(errors, []); });
  return { url: `http://127.0.0.1:${listener.address().port}/v1/`, requests };
}
const stream = (res, values) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(values.map(event).join('')); };

for (const [cause, diagnostic] of [
  [Object.assign(new Error('private DNS hostname'), { code: 'ENOTFOUND' }), { errorCode: 'MODEL_TRANSPORT_ERROR', transportCode: 'ENOTFOUND' }],
  [Object.assign(new Error('private socket'), { code: 'UND_ERR_SOCKET' }), { errorCode: 'MODEL_TRANSPORT_ERROR', transportCode: 'UND_ERR_SOCKET' }],
  [Object.assign(new Error('private TLS hostname'), { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' }), { errorCode: 'MODEL_TRANSPORT_ERROR', transportCode: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' }],
  [Object.assign(new Error('private timeout details'), { code: 'UND_ERR_CONNECT_TIMEOUT' }), { errorCode: 'MODEL_TIMEOUT', transportCode: 'UND_ERR_CONNECT_TIMEOUT' }],
  [new DOMException('private timeout details', 'TimeoutError'), { errorCode: 'MODEL_TIMEOUT' }],
]) test(`provider preserves bounded ${diagnostic.transportCode ?? diagnostic.errorCode} metadata without retry`, async () => {
  let requests = 0;
  const original = typeof cause.code === 'string' ? new TypeError('fetch failed', { cause }) : cause;
  const provider = createHttpProvider({ protocol: 'anthropic', model: 'fixture', baseUrl: 'http://127.0.0.1/v1/', anonymous: true }, {
    fetch: async () => { requests++; throw original; },
  });
  await assert.rejects(provider.complete(input()), error => {
    assert.deepEqual(failureDiagnostic(error, 'model'), { stage: 'model', ...diagnostic });
    assert.equal(error.partial.finish, 'incomplete'); assert.equal(error.partial.usage, undefined);
    assert.ok(!JSON.stringify(error.diagnostic).includes('private'));
    return true;
  });
  assert.equal(requests, 1);
});

test('malformed streamed tool JSON preserves final usage and exposes only its parse location', async t => {
  const http = await server(t, (_req, res) => stream(res, [
    { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call-fixture', name: 'get_signal', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"private":"fixture-key"' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 25 } }, { type: 'message_stop' },
  ]));
  const provider = createHttpProvider({ protocol: 'anthropic', model: 'fixture', baseUrl: http.url, apiKeyEnv: 'TEST_KEY' }, { env: { TEST_KEY: 'fixture-key' } });
  await assert.rejects(provider.complete(input()), error => {
    assert.deepEqual(failureDiagnostic(error, 'model'), { stage: 'model', errorCode: 'MODEL_RESPONSE_INVALID',
      providerProtocol: 'anthropic', responseReason: 'tool_input_json', finishReason: 'tool_use' });
    assert.equal(error.partial.usage.tokens.input, 10);
    assert.equal(error.partial.usage.tokens.output, 25);
    assert.equal(error.partial.message.toolCalls, undefined);
    assert.equal(error.partial.finish, 'incomplete');
    assert.equal(error.correction, 'tool_input_json');
    assert.ok(!error.message.includes('fixture-key'));
    return true;
  });
  assert.equal(http.requests.length, 1);
});

for (const terminal of ['max_tokens', 'missing']) test(`truncated tool JSON retains ${terminal} terminal outcome`, async t => {
  const http = await server(t, (_req, res) => stream(res, [
    { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'Partial analysis' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call-fixture', name: 'get_signal', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":"unfinished' } },
    { type: 'content_block_stop', index: 1 },
    ...(terminal === 'max_tokens' ? [
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 32 } }, { type: 'message_stop' },
    ] : []),
  ]));
  const provider = createHttpProvider({ protocol: 'anthropic', model: 'fixture', baseUrl: http.url, anonymous: true });
  if (terminal === 'max_tokens') {
    const result = await provider.complete(input());
    assert.equal(result.finish, 'incomplete'); assert.equal(result.reason, 'max_tokens');
    assert.equal(result.message.content, 'Partial analysis');
    assert.equal(result.message.toolCalls, undefined);
    assert.equal(result.usage.tokens.total, 42);
  } else {
    await assert.rejects(provider.complete(input()), error => {
      assert.equal(error.diagnostic.errorCode, 'MODEL_STREAM_ERROR');
      assert.equal(error.correction, undefined);
      assert.equal(error.partial.message.toolCalls, undefined);
      return true;
    });
  }
  assert.equal(http.requests.length, 1);
});

for (const [events, responseReason] of [
  [['{"PRIVATE_RESPONSE":"unfinished'], 'event_json'],
  [['null'], 'event_shape'],
  [['[]'], 'event_shape'],
  [[{ type: 'content_block_start', index: -1, content_block: { type: 'text', text: 'PRIVATE_RESPONSE' } }], 'content_block_index'],
  [[{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'PRIVATE_RESPONSE' } }], 'missing_content_block'],
]) test(`provider identifies ${responseReason} without exposing the event`, async t => {
  const http = await server(t, (_req, res) => stream(res, events));
  const provider = createHttpProvider({ protocol: 'anthropic', model: 'fixture', baseUrl: http.url, anonymous: true });
  await assert.rejects(provider.complete(input()), error => {
    assert.deepEqual(error.diagnostic, { stage: 'model', errorCode: 'MODEL_RESPONSE_INVALID', providerProtocol: 'anthropic', responseReason });
    assert.ok(!JSON.stringify(error.diagnostic).includes('PRIVATE_RESPONSE'));
    return true;
  });
  assert.equal(http.requests.length, 1);
});

test('OpenAI-compatible streaming assembles fragmented tool calls, passes auth and preserves usage/cost evidence', async t => {
  const http = await server(t, (_request, res) => stream(res, [chunk({ content: 'Checking' }),
    chunk({ tool_calls: [{ index: 0, id: 'call-1', function: { name: 'read', arguments: '{"pa' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: 'th":"a"}' } }] }), chunk({}, 'tool_calls'),
    { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 50 }, vendorField: 'preserved' } }, '[DONE]']));
  const provider = createHttpProvider({ protocol: 'openai-chat', model: 'fixture', baseUrl: http.url, apiKeyEnv: 'TEST_KEY',
    prices: { input: 2, output: 4, cacheRead: 1 } }, { env: { TEST_KEY: 'fixture-key' } });
  const result = await provider.complete({ ...input(), thinking: 'high', tools: [{ name: 'read', description: 'Read', parameters: { type: 'object' } }] });
  assert.equal(result.finish, 'tools'); assert.deepEqual(result.message.toolCalls, [{ id: 'call-1', name: 'read', arguments: '{"path":"a"}' }]);
  assert.equal(result.usage.raw.vendorField, 'preserved'); assert.equal(result.usage.cost.usd, 0.00023);
  assert.equal(result.usage.tokens.total, 120); // Cached input is already included in prompt_tokens.
  assert.equal(http.requests[0].headers.authorization, 'Bearer fixture-key');
  assert.equal(http.requests[0].url, '/v1/chat/completions'); assert.equal(http.requests[0].body.reasoning_effort, 'high');
  assert.equal(http.requests[0].body.stream_options.include_usage, true);
});

for (const caching of [false, true]) test(`Anthropic signed thinking and tool results survive follow-up with caching=${caching}`, async t => {
  const http = await server(t, (_request, res) => stream(res, [
    { type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 0, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'fixture thinking' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'signed-fixture' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tool-1', name: 'read', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":"a"}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 12 } }, { type: 'message_stop' },
  ]));
  const provider = createHttpProvider({ protocol: 'anthropic', model: 'fixture', baseUrl: http.url, apiKeyEnv: 'TEST_KEY', ...(caching ? { promptCaching: 'ephemeral' } : {}) }, { env: { TEST_KEY: 'fixture-key' } });
  const result = await provider.complete({ ...input(), thinking: 'medium' });
  assert.equal(result.finish, 'tools'); assert.equal(result.message.wire[0].signature, 'signed-fixture');
  assert.equal(result.message.content, ''); assert.equal(result.usage.raw.output_tokens, 12); assert.equal(result.usage.cost.usd, null);
  assert.equal(result.usage.tokens.total, 124);
  const originalWire = structuredClone(result.message.wire);
  await provider.complete({ ...input(), thinking: 'medium', messages: [...input().messages, result.message, { role: 'tool', toolCallId: 'tool-1', content: 'evidence' }] });
  await provider.complete({ ...input(), thinking: 'medium', allowTools: false,
    tools: [{ name: 'read', description: 'Read', parameters: { type: 'object' } }] });
  assert.deepEqual(result.message.wire, originalWire);
  assert.deepEqual(http.requests[1].body.messages[1].content, originalWire);
  for (const { body } of http.requests) {
    assert.deepEqual(body.cache_control, caching ? { type: 'ephemeral' } : undefined);
    assert.deepEqual(body.output_config, { effort: 'medium' });
  }
  assert.deepEqual(http.requests[2].body.tool_choice, { type: 'none' });
  assert.equal(http.requests[0].url, '/v1/messages'); assert.equal(http.requests[0].headers['x-api-key'], 'fixture-key');
  assert.equal(http.requests[0].body.thinking.type, 'adaptive');
  assert.equal(http.requests[1].body.messages[1].content[0].signature, 'signed-fixture');
  assert.equal(http.requests[1].body.messages[2].content[0].tool_use_id, 'tool-1');
});

for (const protocol of ['openai-chat', 'anthropic']) test(`${protocol} final-only mode retains tool definitions and disables new calls`, async t => {
  const http = await server(t, (_request, res) => stream(res, protocol === 'openai-chat'
    ? [chunk({ content: 'done' }), chunk({}, 'stop'), { choices: [], usage: { prompt_tokens: 2, completion_tokens: 1 } }, '[DONE]']
    : [{ type: 'message_start', message: { usage: { input_tokens: 2, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done' } },
      { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }, { type: 'message_stop' }]));
  const provider = createHttpProvider({ protocol, model: 'fixture', baseUrl: http.url, anonymous: true });
  const result = await provider.complete({ ...input(), allowTools: false,
    tools: [{ name: 'get_signal', description: 'Read', parameters: { type: 'object' } }] });
  assert.equal(result.finish, 'stop'); assert.equal(http.requests[0].body.tools.length, 1);
  assert.deepEqual(http.requests[0].body.tool_choice, protocol === 'anthropic' ? { type: 'none' } : 'none');
});

for (const mode of ['http-error', 'truncated', 'stream-error', 'length', 'missing-usage']) test(`provider ${mode} is explicit and never automatically retried`, async t => {
  const http = await server(t, (_request, res) => {
    if (mode === 'http-error') { res.writeHead(429); res.end('fixture-key must not appear in an error'); return; }
    if (mode === 'truncated') { stream(res, [chunk({ content: 'partial' })]); return; }
    if (mode === 'stream-error') { stream(res, [chunk({ content: 'partial' }), { error: { message: 'fixture-key' } }]); return; }
    stream(res, [chunk({ content: 'text' }), chunk({}, mode === 'length' ? 'length' : 'stop'), '[DONE]']);
  });
  const provider = createHttpProvider({ protocol: 'openai-chat', model: 'fixture', baseUrl: http.url, apiKeyEnv: 'TEST_KEY' }, { env: { TEST_KEY: 'fixture-key' } });
  if (['http-error', 'truncated', 'stream-error'].includes(mode)) {
    await assert.rejects(provider.complete(input()), error => { assert.ok(!error.message.includes('fixture-key')); if (mode !== 'http-error') assert.equal(error.partial.message.content, 'partial'); return true; });
  } else {
    const result = await provider.complete(input());
    assert.equal(result.finish, mode === 'length' ? 'incomplete' : 'stop'); assert.equal(result.usage, undefined);
  }
  assert.equal(http.requests.length, 1);
});

test('SSE handles UTF-8 and CRLF across arbitrary byte boundaries', async t => {
  const http = await server(t, (request, res) => {
    assert.equal(request.headers.authorization, undefined);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const bytes = Buffer.from([chunk({ content: '진단' }), chunk({}, 'stop'), '[DONE]'].map(event).join(''));
    for (const byte of bytes) res.write(Buffer.from([byte])); res.end();
  });
  const provider = createHttpProvider({ protocol: 'openai-chat', model: 'fixture', baseUrl: http.url, anonymous: true }, { env: { OPENAI_API_KEY: 'must-not-leak' } });
  assert.equal((await provider.complete(input())).message.content, '진단');
});

test('credentials, redirects and timeout have explicit failure boundaries', async t => {
  let forwarded = 0;
  const destination = await server(t, (_request, res) => { forwarded++; res.end(); });
  const redirect = await server(t, (_request, res) => { res.writeHead(307, { location: destination.url }); res.end(); });
  const config = { protocol: 'openai-chat', model: 'fixture', baseUrl: redirect.url, apiKeyEnv: 'TEST_KEY' };
  await assert.rejects(createHttpProvider(config, { env: {} }).complete(input()), /Set TEST_KEY/);
  assert.equal(redirect.requests.length, 0);
  await assert.rejects(createHttpProvider(config, { env: { TEST_KEY: 'fixture' } }).complete(input()));
  assert.equal(forwarded, 0);
  assert.throws(() => createHttpProvider({ ...config, baseUrl: 'http://example.com' }), /HTTPS/);
  assert.throws(() => createHttpProvider({ ...config, baseUrl: 'https://user:password@example.com' }), /credentials/);
  const silent = await server(t, () => {});
  await assert.rejects(createHttpProvider({ ...config, baseUrl: silent.url, anonymous: true, timeoutMs: 30 }).complete(input()), /timeout|aborted/i);
});

test('malformed usage remains preserved as incomplete evidence, never fabricated zero cost', async t => {
  const http = await server(t, (_request, res) => stream(res, [chunk({ content: 'text' }), chunk({}, 'stop'),
    { choices: [], usage: { prompt_tokens: -1, completion_tokens: 4, trace: 'keep-this' } }, '[DONE]']));
  const result = await createHttpProvider({ protocol: 'openai-chat', model: 'fixture', baseUrl: http.url, anonymous: true }).complete(input());
  assert.equal(result.usage.raw.trace, 'keep-this'); assert.equal(result.usage.complete, false); assert.equal(result.usage.cost.usd, null);
});

test('Responses preserves encrypted reasoning, tool call IDs and assistant phase across stateless tool rounds', async t => {
  const output = [
    { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'encrypted-fixture' },
    { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', phase: 'commentary', content: [{ type: 'output_text', text: 'Checking', annotations: [] }] },
    { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read', arguments: '{"path":"a"}', status: 'completed' },
  ];
  const usage = { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 50 }, output_tokens_details: { reasoning_tokens: 12 }, vendor: 'keep' };
  const http = await server(t, (_request, res) => stream(res, [
    { type: 'response.output_text.delta', output_index: 1, delta: 'Checking' },
    ...output.map((item, output_index) => ({ type: 'response.output_item.done', output_index, item })),
    { type: 'response.completed', response: { status: 'completed', output, usage } },
  ]));
  const provider = createHttpProvider({ protocol: 'openai-responses', model: 'codex-fixture', baseUrl: http.url,
    prices: { input: 2, output: 4, cacheRead: 1 } }, { env: { OPENAI_API_KEY: 'selected-openai-key', ANTHROPIC_API_KEY: 'unused', KIMI_API_KEY: 'unused' } });
  const tools = [{ name: 'read', description: 'Read', parameters: { type: 'object', properties: { path: { type: 'string' }, optional: { type: 'boolean' } }, required: ['path'] } }];
  const result = await provider.complete({ ...input(), tools, thinking: 'low' });
  assert.equal(result.finish, 'tools'); assert.equal(result.message.content, 'Checking');
  assert.deepEqual(result.message.toolCalls, [{ id: 'call_1', name: 'read', arguments: '{"path":"a"}' }]);
  assert.deepEqual(result.message.wire.output, output);
  assert.deepEqual(result.usage.raw, usage); assert.equal(result.usage.tokens.total, 120); assert.equal(result.usage.cost.usd, 0.00023);
  // JSON round trip represents the native transcript on disk, including private provider wire.
  await provider.complete({ ...input(), tools, thinking: 'low', allowTools: false,
    messages: [...input().messages, JSON.parse(JSON.stringify(result.message)), { role: 'tool', toolCallId: 'call_1', content: 'evidence' }] });
  const first = http.requests[0], second = http.requests[1];
  assert.equal(first.url, '/v1/responses'); assert.equal(first.headers.authorization, 'Bearer selected-openai-key');
  assert.equal(first.body.store, false); assert.deepEqual(first.body.include, ['reasoning.encrypted_content']);
  assert.deepEqual(first.body.reasoning, { effort: 'low' }); assert.equal(first.body.instructions, input().system);
  assert.equal(first.body.max_output_tokens, 8192); assert.equal(first.body.messages, undefined);
  assert.equal(first.body.tools[0].strict, false); assert.deepEqual(first.body.tools[0].parameters, tools[0].parameters);
  assert.deepEqual(second.body.input, [...input().messages, ...output, { type: 'function_call_output', call_id: 'call_1', output: 'evidence' }]);
  assert.equal(second.body.tool_choice, 'none'); assert.equal(second.body.previous_response_id, undefined);
});

for (const mode of ['completed', 'incomplete', 'failed', 'truncated', 'stream-error', 'missing-usage', 'unsupported-output']) {
  test(`Responses ${mode} retains evidence without retries or executing partial tools`, async t => {
    const status = ['incomplete', 'failed'].includes(mode) ? mode : 'completed';
    const text = { type: 'message', id: 'msg', role: 'assistant', status: status === 'completed' ? 'completed' : 'incomplete', content: [{ type: 'output_text', text: 'partial', annotations: [] }] };
    const http = await server(t, (_request, res) => {
      const values = [{ type: 'response.output_text.delta', delta: 'partial' }];
      if (mode === 'stream-error') values.push({ type: 'error', message: 'fixture-key' });
      else if (mode !== 'truncated') values.push({ type: `response.${status}`, response: { status,
        output: [text, ...(mode === 'unsupported-output' ? [{ type: 'web_search_call' }] : []),
          ...(status !== 'completed' ? [{ type: 'function_call', call_id: 'partial-call', name: 'read', arguments: '{', status: 'incomplete' }] : [])],
        ...(mode !== 'missing-usage' ? { usage: { input_tokens: 8, output_tokens: 3 } } : {}) } });
      stream(res, values);
    });
    const provider = createHttpProvider({ protocol: 'openai-responses', model: 'fixture', baseUrl: http.url }, { env: { OPENAI_API_KEY: 'fixture-key' } });
    if (['truncated', 'stream-error'].includes(mode)) {
      await assert.rejects(provider.complete(input()), error => {
        assert.equal(error.partial.message.content, 'partial'); assert.equal(error.partial.finish, 'incomplete');
        assert.ok(!error.message.includes('fixture-key')); return true;
      });
    } else {
      const result = await provider.complete(input());
      assert.equal(result.finish, ['completed', 'missing-usage'].includes(mode) ? 'stop' : 'incomplete');
      assert.equal(result.message.content, 'partial');
      if (status !== 'completed') assert.equal(result.message.toolCalls[0].arguments, '{');
      assert.equal(result.usage?.tokens?.total, mode === 'missing-usage' ? undefined : 11);
    }
    assert.equal(http.requests.length, 1);
  });
}

test('Kimi thinking deltas survive tool-result and user follow-ups without entering final text', async t => {
  const http = await server(t, (_request, res) => stream(res, [
    chunk({ reasoning_content: 'reasoning ' }), chunk({ reasoning_content: 'fixture', content: 'Checking' }),
    chunk({ tool_calls: [{ index: 0, id: 'call-kimi', function: { name: 'read', arguments: '{}' } }] }), chunk({}, 'tool_calls'),
    { choices: [], usage: { prompt_tokens: 8, completion_tokens: 7 } }, '[DONE]',
  ]));
  const provider = createHttpProvider({ protocol: 'openai-chat', model: 'kimi-k3', baseUrl: http.url, apiKeyEnv: 'KIMI_API_KEY' },
    { env: { KIMI_API_KEY: 'selected-kimi-key', OPENAI_API_KEY: 'unused', ANTHROPIC_API_KEY: 'unused' } });
  const first = await provider.complete({ ...input(), thinking: 'low' });
  assert.equal(first.message.content, 'Checking'); assert.equal(first.finish, 'tools');
  const history = [...input().messages, JSON.parse(JSON.stringify(first.message)), { role: 'tool', toolCallId: 'call-kimi', content: 'evidence' }];
  await provider.complete({ ...input(), messages: history, thinking: 'low' });
  await provider.complete({ ...input(), messages: [...history, { role: 'user', content: 'continue' }], thinking: 'low' });
  for (const request of http.requests) {
    assert.equal(request.headers.authorization, 'Bearer selected-kimi-key'); assert.equal(request.body.reasoning_effort, 'low');
    assert.equal(request.body.max_completion_tokens, 8192);
  }
  for (const request of http.requests.slice(1)) {
    assert.deepEqual(request.body.messages[2], { role: 'assistant', content: 'Checking', reasoning_content: 'reasoning fixture',
      tool_calls: [{ id: 'call-kimi', type: 'function', function: { name: 'read', arguments: '{}' } }] });
    assert.deepEqual(request.body.messages[3], { role: 'tool', tool_call_id: 'call-kimi', content: 'evidence' });
  }
});


test('prompt caching is explicit, protocol checked and part of the persisted provider binding', () => {
  const config = { protocol: 'anthropic', model: 'fixture' };
  const original = createHttpProvider(config).binding;
  assert.deepEqual(original, { protocol: 'anthropic', model: 'fixture',
    endpoint: 'https://api.anthropic.com/v1/messages', maxTokens: 8192, prices: null });
  assert.deepEqual(createHttpProvider({ ...config, promptCaching: 'ephemeral' }).binding,
    { ...original, promptCaching: 'ephemeral' });
  for (const protocol of ['openai-chat', 'openai-responses']) {
    assert.throws(() => createHttpProvider({ ...config, protocol, promptCaching: 'ephemeral' }), /promptCaching/);
  }
  assert.throws(() => createHttpProvider({ ...config, promptCaching: 'unknown' }), /promptCaching/);
});
