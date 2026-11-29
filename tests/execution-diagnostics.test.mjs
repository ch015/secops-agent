import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executionLog } from '../agent-host/logging.ts';
import { failureDiagnostic, safeDiagnostic } from '../agent-runtime/diagnostics.ts';

const privateText = 'PRIVATE_ERROR_TOKEN_AND_EVIDENCE';

test('queue and input expiry logs keep only known failure categories', () => {
  for (const code of ['QUEUE_TIMEOUT', 'INPUT_EXPIRED', 'INPUT_WAIT_LIMIT', 'EVENT_LIMIT', privateText]) {
    const diagnostic = failureDiagnostic(code, 'session'), logs = [];
    executionLog(entry => logs.push(entry), 'fixture', { at: '2026-11-25T00:00:00Z', type: 'failed',
      executionId: 'exec-fixture', contextId: 'ctx-fixture', agent: 'reader', model: { id: 'fixture', provider: 'fixture' },
      status: 'failed', durationMs: 0, data: { status: 'failed', error: code, ...diagnostic } });
    assert.equal(logs[0].errorCode, code === privateText ? 'EXECUTION_FAILED' : code);
    assert.ok(!JSON.stringify(logs).includes(privateText));
  }
});

test('validation telemetry exposes only bounded durations and schema categories', () => {
  const input = { stage: 'assessment', errorCode: 'ASSESSMENT_SCHEMA_INVALID', validationMs: 2,
    schemaIssueCount: 2000, schemaIssueCode: 'invalid_type', schemaIssuePath: privateText, received: privateText };
  assert.deepEqual(safeDiagnostic(input), { stage: 'assessment', errorCode: 'ASSESSMENT_SCHEMA_INVALID',
    validationMs: 2, schemaIssueCount: 1000, schemaIssueCode: 'invalid_type' });
  assert.deepEqual(safeDiagnostic({ ...input, validationMs: -1, schemaIssueCount: Infinity, schemaIssueCode: privateText }),
    { stage: 'assessment', errorCode: 'ASSESSMENT_SCHEMA_INVALID' });
});

test('JSON telemetry allows syntax codes and bounded locations, never response fragments', () => {
  const base = { stage: 'assessment', errorCode: 'ASSESSMENT_JSON_INVALID' };
  assert.deepEqual(safeDiagnostic({ ...base, jsonReason: 'unexpected_end', jsonOffset: 0, jsonLine: 1, jsonColumn: 1,
    outputChars: 10, finishReason: 'end_turn', fragment: privateText, message: privateText }),
  { ...base, jsonReason: 'unexpected_end', jsonOffset: 0, jsonLine: 1, jsonColumn: 1, outputChars: 10, finishReason: 'end_turn' });
  assert.deepEqual(safeDiagnostic({ ...base, jsonReason: privateText, jsonOffset: -1, jsonLine: 0, jsonColumn: Infinity,
    outputChars: Number.MAX_SAFE_INTEGER, finishReason: privateText }), base);
});

test('provider parse metadata is bounded and applies only to model response failures', () => {
  const base = { stage: 'model', errorCode: 'MODEL_RESPONSE_INVALID' };
  assert.deepEqual(safeDiagnostic({ ...base, responseReason: 'event_json', providerProtocol: 'anthropic', raw: privateText }),
    { ...base, responseReason: 'event_json', providerProtocol: 'anthropic' });
  assert.deepEqual(safeDiagnostic({ ...base, responseReason: privateText, providerProtocol: privateText }), base);
  const assessment = { stage: 'assessment', errorCode: 'ASSESSMENT_JSON_INVALID' };
  assert.deepEqual(safeDiagnostic({ ...assessment, responseReason: 'event_json', providerProtocol: 'anthropic' }), assessment);
});

test('transport diagnostics bound nested causes and discard arbitrary codes and messages', () => {
  const socket = Object.assign(new Error(privateText), { code: 'ECONNRESET' });
  assert.deepEqual(failureDiagnostic(new Error(privateText, { cause: new AggregateError([socket], privateText) }), 'model'),
    { stage: 'model', errorCode: 'MODEL_TRANSPORT_ERROR', transportCode: 'ECONNRESET' });
  const cyclic = Object.assign(new Error(privateText), { code: privateText }); cyclic.cause = cyclic;
  assert.deepEqual(failureDiagnostic(cyclic, 'model'), { stage: 'model', errorCode: 'MODEL_REQUEST_FAILED' });
  assert.deepEqual(safeDiagnostic({ stage: 'model', errorCode: 'MODEL_TRANSPORT_ERROR', transportCode: privateText }),
    { stage: 'model', errorCode: 'MODEL_TRANSPORT_ERROR' });
  assert.deepEqual(safeDiagnostic({ stage: 'budget', errorCode: 'EXECUTION_TIMEOUT', transportCode: 'ECONNRESET' }),
    { stage: 'budget', errorCode: 'EXECUTION_TIMEOUT' });
});
