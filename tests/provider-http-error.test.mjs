import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpProvider } from '../agent-runtime/native/provider.ts';
import { failureDiagnostic, safeDiagnostic } from '../agent-runtime/diagnostics.ts';

const privateText = 'PRIVATE_PROVIDER_BODY_AND_TOKEN';
const input = signal => ({ system: privateText, messages: [{ role: 'user', content: privateText }],
  tools: [], thinking: 'off', signal: signal ?? new AbortController().signal, progress() {} });
const base = { stage: 'model', errorCode: 'MODEL_HTTP_ERROR', httpStatus: 400, providerProtocol: 'anthropic' };

async function rejectsHttp(response, expected = {}, options = {}) {
  let calls = 0;
  const provider = createHttpProvider({ protocol: options.protocol ?? 'anthropic', model: 'fixture',
    baseUrl: 'http://127.0.0.1/v1/', apiKeyEnv: 'TEST_KEY' }, {
    env: { TEST_KEY: privateText }, fetch: async () => { calls++; return response; },
  });
  await assert.rejects(provider.complete(input(options.signal)), error => {
    assert.deepEqual(failureDiagnostic(error, 'model'), { ...base, ...expected });
    assert.equal(error.message, `Provider HTTP ${expected.httpStatus ?? 400}; request was not retried`);
    assert.equal(error.partial.usage, undefined);
    assert.equal(error.partial.message.content, '');
    assert.ok(!JSON.stringify(error).includes(privateText));
    return true;
  });
  assert.equal(calls, 1);
}

for (const [name, error, expected] of [
  ['credit', { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. ' + privateText },
    { providerErrorType: 'invalid_request_error', providerErrorReason: 'credit_balance_low' }],
  ['organization spend', { type: 'invalid_request_error', message: 'You have reached your specified API usage limits. ' + privateText },
    { providerErrorType: 'invalid_request_error', providerErrorReason: 'spend_limit_reached' }],
  ['workspace spend', { type: 'invalid_request_error', message: 'You have reached your specified workspace API usage limits. ' + privateText },
    { providerErrorType: 'invalid_request_error', providerErrorReason: 'spend_limit_reached' }],
  ['structured spend', { type: 'rate_limit_error', details: { error_code: 'enforced_spend_limit_reached' }, message: privateText },
    { providerErrorType: 'rate_limit_error', providerErrorCode: 'enforced_spend_limit_reached', providerErrorReason: 'spend_limit_reached' }],
  ['context', { type: 'invalid_request_error', message: 'prompt is too long: ' + privateText },
    { providerErrorType: 'invalid_request_error', providerErrorReason: 'context_length_exceeded' }],
  ['unknown reason', { type: 'invalid_request_error', message: privateText, param: privateText, code: privateText },
    { providerErrorType: 'invalid_request_error' }],
  ['echoed reason', { type: 'invalid_request_error', message: 'Invalid tool description: Your credit balance is too low to access the Anthropic API.' },
    { providerErrorType: 'invalid_request_error' }],
  ['unknown type', { type: privateText, message: privateText, details: { error_code: privateText } }, {}],
]) test(`HTTP diagnostics classify ${name} without retaining response text`, async () => {
  await rejectsHttp(Response.json({ type: 'error', error, request_id: privateText }, { status: 400 }), expected);
});

for (const protocol of ['openai-chat', 'openai-responses']) test(`${protocol} HTTP errors use known structured codes`, async () => {
  await rejectsHttp(Response.json({ error: { type: 'insufficient_quota', code: 'insufficient_quota', message: privateText } }, { status: 429 }),
    { providerProtocol: protocol, httpStatus: 429, providerErrorType: 'insufficient_quota', providerErrorCode: 'insufficient_quota', providerErrorReason: 'quota_exhausted' }, { protocol });
});

for (const [name, body] of [
  ['HTML', '<html>' + privateText + '</html>'], ['truncated JSON', '{"error":'],
  ['null', 'null'], ['string error', JSON.stringify({ error: privateText })], ['array error', '{"error":[]}'],
  ['oversized JSON', JSON.stringify({ error: { type: 'invalid_request_error' }, extra: privateText.repeat(1000) })],
]) test(`HTTP status survives ${name}`, async () => rejectsHttp(new Response(body, { status: 400 })));

test('HTTP status survives a missing body', async () => rejectsHttp(new Response(null, { status: 400 })));

test('chunked oversized errors stop reading and cancel the body', async () => {
  let pulls = 0, cancelled = false;
  const body = new ReadableStream({ pull(controller) { pulls++; controller.enqueue(new Uint8Array(4096)); }, cancel() { cancelled = true; } });
  await rejectsHttp(new Response(body, { status: 400 }));
  assert.ok(pulls <= 6); assert.equal(cancelled, true);
});

test('broken response bodies retain the original HTTP status', async () => {
  const body = new ReadableStream({ start(controller) { controller.error(new Error(privateText)); } });
  await rejectsHttp(new Response(body, { status: 400 }));
});

test('stalled error bodies and stalled cancellation have a bounded diagnostic deadline', { timeout: 4000 }, async () => {
  let cancelled = false;
  const body = new ReadableStream({ cancel() { cancelled = true; return new Promise(() => {}); } });
  await rejectsHttp(new Response(body, { status: 400 }));
  assert.equal(cancelled, true);
});

test('caller cancellation interrupts error inspection without hiding the observed HTTP status', { timeout: 2000 }, async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10);
  try { await rejectsHttp(new Response(new ReadableStream(), { status: 400 }), {}, { signal: controller.signal }); }
  finally { clearTimeout(timer); }
});

test('HTTP metadata accepts only known constants at diagnostic boundaries', () => {
  assert.deepEqual(safeDiagnostic({ ...base, providerErrorType: privateText, providerErrorCode: privateText,
    providerErrorReason: privateText, requestId: privateText, message: privateText }), base);
  const other = { stage: 'assessment', errorCode: 'ASSESSMENT_JSON_INVALID' };
  assert.deepEqual(safeDiagnostic({ ...other, providerProtocol: 'anthropic', providerErrorType: 'invalid_request_error',
    providerErrorCode: 'enforced_spend_limit_reached', providerErrorReason: 'spend_limit_reached' }), other);
});
