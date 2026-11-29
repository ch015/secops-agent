import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SensitiveDataView, maskSensitiveText, maskSensitiveValue, REDACTED } from '../packages/agent-protocol/sensitive-data.ts';
import { createNativeBackend } from '../agent-runtime/native/session.ts';
import { modelMessageView } from '../agent-runtime/native/model-view.ts';
import { publicEvent } from '../agent-host/api/server.ts';
import { emitLog } from '../agent-host/logging.ts';
import { scriptedProvider, answer, toolTurn } from './fixtures/native-provider.mjs';

const key = 'AKIA' + 'AB' + 'C'.repeat(10) + 'WXYZ', masked = 'AKIAAB**********WXYZ';
const secret = 'fixture-only-private-value';

test('native wire replay masks visible text/arguments without altering signed or encrypted reasoning', () => {
  const thinking = { type: 'thinking', thinking: 'provider-owned reasoning', signature: 'opaque.signature' };
  const encrypted = { type: 'reasoning', id: 'reasoning-1', encrypted_content: 'opaque.encrypted' };
  for (const wire of [
    [thinking, { type: 'text', text: `Observed ${key}` }, { type: 'tool_use', id: 'call-1', name: 'lookup', input: { accessKeyId: key, password: secret } }],
    { protocol: 'openai-responses', output: [encrypted, { type: 'function_call', call_id: 'call-1', name: 'lookup', arguments: JSON.stringify({ accessKeyId: key }) }] },
    { protocol: 'openai-chat', message: { role: 'assistant', content: key, reasoning_content: `password=${secret}`,
      tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'lookup', arguments: JSON.stringify({ accessKeyId: key }) } }] } },
  ]) {
    const message = { role: 'assistant', content: key, wire }, original = structuredClone(message);
    const result = modelMessageView(message, new SensitiveDataView());
    assert.ok(!JSON.stringify(result).includes(key)); assert.ok(!JSON.stringify(result).includes(secret));
    assert.deepEqual(message, original);
    if (Array.isArray(wire)) assert.deepEqual(result.wire[0], thinking);
    if (wire.protocol === 'openai-responses') assert.deepEqual(result.wire.output[0], encrypted);
  }
});

test('credential IDs expose only six/four characters; secrets and personal fields are fully masked', () => {
  const input = { accessKeyId: key, aws_access_key: key, nested: [{ 'cim.userIdentity.accessKeyId': key,
    secretAccessKey: secret, session_token: secret, apiKey: secret, password: secret, authorization: `Bearer ${secret}`,
    cookie: `session=${secret}`, email: 'person@example.invalid', phoneNumber: '+82-10-1234-5678' }],
    userIdentity: { principalId: 'AROAEXAMPLE:session', arn: 'arn:aws:iam::123456789012:role/eks', type: 'AssumedRole' },
    sourceIPAddress: '15.165.169.203', evidenceId: 'E1', requestId: 'request-1', tokenLimit: 1000000 };
  const output = maskSensitiveValue(input);
  assert.equal(output.accessKeyId, masked); assert.equal(output.aws_access_key, masked);
  assert.equal(output.nested[0]['cim.userIdentity.accessKeyId'], masked);
  for (const field of ['secretAccessKey', 'session_token', 'apiKey', 'password', 'authorization', 'cookie', 'email', 'phoneNumber']) assert.equal(output.nested[0][field], REDACTED);
  for (const field of ['userIdentity', 'sourceIPAddress', 'evidenceId', 'requestId', 'tokenLimit']) assert.deepEqual(output[field], input[field]);
  assert.equal(input.accessKeyId, key); assert.equal(input.nested[0].password, secret);
  assert.deepEqual(maskSensitiveValue(output), output);
  assert.equal(maskSensitiveValue({ accessKeyId: 'short' }).accessKeyId, REDACTED);
});

test('JSON strings, header/fact pairs, query secrets, PEM, JWT and plain text cannot bypass masking', () => {
  const nested = JSON.stringify({ message: JSON.stringify({ accessKeyId: key, secretAccessKey: secret }),
    headers: [{ name: 'Authorization', value: `Basic ${Buffer.from(secret).toString('base64')}` }],
    facts: [{ title: 'AWS Secret Access Key', value: secret }, { title: 'AWS Access Key ID', value: key }] });
  const value = JSON.parse(maskSensitiveText(nested));
  assert.deepEqual(JSON.parse(value.message), { accessKeyId: masked, secretAccessKey: REDACTED });
  assert.equal(value.headers[0].value, REDACTED); assert.equal(value.facts[0].value, REDACTED);
  assert.equal(value.facts[1].value, masked);
  const cases = [
    `AccessKeyId: ${key}; AWS Secret Access Key: "${secret} with spaces"`,
    `url: https://example.invalid/path?api_key=${secret}&X-Amz-Security-Token=${secret}&X-Amz-Signature=${secret}`,
    `postgres://user:${secret}@db.example.invalid/db`,
    `-----BEGIN RSA PRIVATE KEY-----\n${secret}\n-----END RSA PRIVATE KEY-----`,
    `password='${secret}'`, `Bearer ${secret}`, `Authorization: Basic ${secret}`,
    `Cookie: session=${secret}; another=${secret}\nSet-Cookie: session=${secret}; Secure`,
  ];
  for (const input of cases) {
    const output = maskSensitiveText(input);
    assert.ok(!output.includes(secret), output); assert.ok(!output.includes(key), output);
    assert.equal(maskSensitiveText(output), output);
  }
  assert.equal(maskSensitiveText('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmaXh0dXJlIn0.fixtureSignature'), REDACTED);
  assert.equal(maskSensitiveText(`Observed ${key} and ${key.replace('AKIA', 'ASIA')}`), `Observed ${masked} and ${masked.replace('AKIA', 'ASIA')}`);
});

test('only observed unambiguous IDs can resolve in a query, never secret values', () => {
  const view = new SensitiveDataView();
  assert.throws(() => view.restoreQuery(masked), /unknown/);
  view.text(JSON.stringify({ accessKeyId: key, password: secret }));
  assert.equal(view.restoreQuery(`userIdentity.accessKeyId="${masked}"`), `userIdentity.accessKeyId="${key}"`);
  assert.equal(view.restoreQuery(REDACTED), REDACTED);
  assert.equal(view.restoreValue(JSON.parse(JSON.stringify({ key: masked }).replaceAll('*', '\\u002a'))).key, key);
  const collision = key.slice(0, 6) + 'D'.repeat(10) + key.slice(-4);
  view.text(collision);
  assert.throws(() => view.restoreQuery(masked), /ambiguous/);
  assert.throws(() => new SensitiveDataView().restoreQuery(masked), /unknown/);
  const untrusted = new SensitiveDataView();
  modelMessageView({ role: 'assistant', content: key }, untrusted);
  assert.throws(() => untrusted.restoreQuery(masked), /unknown/);
});

test('provider sees masked input/evidence, tools and guard replay retain exact IDs, public results are masked', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'masking-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [], replay = [];
  const fixture = scriptedProvider([toolTurn('lookup', { key: masked }), answer(`Observed ${masked}`)]);
  const backend = createNativeBackend({ provider: fixture.provider, policy: {}, tools: [{ name: 'lookup', description: 'fixture',
    parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
    async execute(args) { calls.push(args.key); return JSON.stringify({ accessKeyId: args.key, password: secret, requestId: 'request-1' }); } }],
    guard: { binding: {}, create({ messages }) { replay.push(messages); return {
      prepareTool() { return invoke => invoke(); }, finalize(text) { assert.ok(text.includes(key)); return text; }, incomplete() { return 'incomplete'; },
    }; } } });
  const options = { cwd: directory, directory, systemPrompt: 'fixture', thinking: 'off', allowedTools: ['lookup'] };
  const prepared = await backend.prepare(options), session = await prepared.open();
  t.after(() => session.dispose());
  const output = await session.prompt(`Investigate ${key}; password=${secret}`);
  assert.equal(output.status, 'completed'); assert.equal(output.output, `Observed ${masked}`);
  assert.deepEqual(calls, [key]);
  for (const call of fixture.calls) {
    assert.ok(!JSON.stringify(call.messages).includes(key)); assert.ok(!JSON.stringify(call.messages).includes(secret));
  }
  assert.match(fixture.calls[1].messages.find(m => m.role === 'tool').content, /request-1/);
  const journal = readFileSync(prepared.sessionFile, 'utf8').trim().split('\n').map(JSON.parse);
  const recorded = journal.find(entry => entry.message?.toolCalls)?.message.toolCalls[0];
  assert.equal(JSON.parse(recorded.arguments).key, key);
  fixture.responses.push(answer(`Still ${masked}`));
  const reopened = await (await backend.prepare({ ...options, sessionFile: prepared.sessionFile })).open();
  t.after(() => reopened.dispose());
  assert.equal((await reopened.prompt('continue')).status, 'completed');
  assert.equal(JSON.parse(replay[1].find(m => m.toolCalls)?.toolCalls[0].arguments).key, key);
});

test('SSE legacy results and structured log sinks mask secrets without changing diagnostic or correlation IDs', () => {
  const event = publicEvent('exec_fixture', { seq: 1, type: 'completed', at: '2026-11-26T00:00:00Z',
    data: { output: JSON.stringify({ accessKeyId: key, password: secret }), analysisKey: 'a'.repeat(64), errorCode: 'INVESTIGATION_INCOMPLETE' } });
  assert.equal(JSON.parse(event.data.output).accessKeyId, masked);
  assert.ok(!JSON.stringify(event).includes(secret)); assert.equal(event.data.analysisKey, 'a'.repeat(64));
  const logs = []; emitLog(entry => logs.push(entry), { executionId: 'exec_fixture', detail: `key=${key} password=${secret}` });
  assert.ok(!JSON.stringify(logs).includes(key)); assert.ok(!JSON.stringify(logs).includes(secret));
});

test('an unresolved masked lookup is refused before tool execution with safe corrective guidance', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'masking-rejected-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const invalid = toolTurn('lookup', { key: masked });
  invalid.message.toolCalls[0].arguments = invalid.message.toolCalls[0].arguments.replaceAll('*', '\\u002a');
  const fixture = scriptedProvider([invalid, answer('Use an event reference')]);
  const backend = createNativeBackend({ provider: fixture.provider, policy: {}, tools: [{ name: 'lookup', description: 'fixture',
    parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
    async execute() { assert.fail('A masked wildcard must never reach the API'); } }] });
  const session = await (await backend.prepare({ cwd: directory, directory, systemPrompt: 'fixture', thinking: 'off', allowedTools: ['lookup'] })).open();
  t.after(() => session.dispose());
  assert.equal((await session.prompt('Investigate the alert')).status, 'completed');
  const rejected = fixture.calls[1].messages.find(message => message.role === 'tool');
  assert.equal(rejected.isError, true); assert.match(rejected.content, /ambiguous or was not observed/);
  assert.ok(!rejected.content.includes(key));
});
