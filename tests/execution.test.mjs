import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { AgentRuntime } from '../agent-runtime/runtime.ts';
import { bodyHash } from '../agent-runtime/execution.ts';
import { createNativeBackend } from '../agent-runtime/native/session.ts';
import { requestInputTool } from '../agent-host/input-tool.ts';
import { answer, scriptedProvider, toolTurn } from './fixtures/native-provider.mjs';

const profile = { name: 'assistant', description: 'fixture', instructions: 'Ask for missing information.', tools: ['request_input', 'effect'] };
const question = { message: 'Choose the scope', fields: [{ name: 'scope', label: 'Scope', type: 'string', required: true, choices: ['local', 'fixture'] }] };
async function harness(t, responses, limits = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'execution-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = scriptedProvider(responses);
  const runtime = new AgentRuntime({ directory, cwd: directory });
  let effects = 0;
  const backend = createNativeBackend({ provider: fixture.provider, version: 2, policy: {}, tools: [requestInputTool(),
    { name: 'effect', description: 'Fixture effect', parameters: { type: 'object', additionalProperties: false }, async execute() { effects++; return 'done'; } }] });
  const options = { backend, caller: { principalId: 'local', workspaceId: 'fixture' }, thinking: 'off', selection: { fixture: true }, execution: { maxTurns: 10, executionTimeoutMs: 10000, ...limits } };
  await runtime.prepareSegment('segment', profile, options);
  const identity = { executionId: `exec_${randomUUID()}`, contextId: 'context', principalId: 'local', workspaceId: 'fixture',
    idempotencyKey: 'one', bodyHash: bodyHash({ input: 'inspect' }), acceptedAt: new Date().toISOString(), queueDeadline: new Date(Date.now() + 60000).toISOString(),
    previousContextRevision: 0, nextContextRevision: 1 };
  const submit = () => runtime.enqueue('segment', 'inspect', identity);
  const execute = () => runtime.executeQueued('segment', identity.executionId, profile, options);
  return { ...fixture, runtime, directory, options, identity, submit, execute, effects: () => effects,
    call: () => runtime.inspect('segment').calls[0] };
}

test('acceptance is durable and idempotent before any inference, and events survive reopening', async t => {
  const h = await harness(t, [answer('done')]);
  assert.equal(h.calls.length, 0);
  const queued = h.submit();
  assert.equal(queued.result.status, 'queued');
  assert.deepEqual(h.submit(), queued);
  assert.equal(h.calls.length, 0);
  assert.throws(() => h.runtime.enqueue('segment', 'changed', h.identity), /IDEMPOTENCY_CONFLICT/);
  const seen = [];
  const unsubscribe = h.runtime.subscribe(h.identity.executionId, event => seen.push(event));
  assert.equal((await h.execute()).status, 'completed');
  unsubscribe();
  assert.equal((await h.execute()).reused, true);
  const reopened = new AgentRuntime({ directory: h.directory, cwd: h.directory });
  const [{ call }] = reopened.executions();
  assert.equal(call.result.status, 'completed');
  assert.deepEqual(call.execution.events.map(event => event.seq), [1, 2, 3]);
  assert.deepEqual(seen.map(event => event.type), ['started', 'completed']);
  assert.equal(call.execution.attempts[0].usage.requests, 1);
  assert.equal(h.calls.length, 1);
});

test('queued execution derives caller from its ledger and rejects a conflicting host identity', async t => {
  const good = await harness(t, [answer('authorized')]);
  good.submit();
  const { caller: _caller, ...options } = good.options;
  assert.equal((await good.runtime.executeQueued('segment', good.identity.executionId, profile, options)).status, 'completed');
  const bad = await harness(t, [answer('must not run')]);
  bad.submit();
  const before = readFileSync(bad.runtime.inspect('segment').sessionFile, 'utf8');
  const result = await bad.runtime.executeQueued('segment', bad.identity.executionId, profile,
    { ...bad.options, caller: { principalId: 'other', workspaceId: 'fixture' } });
  assert.equal(result.status, 'failed'); assert.match(result.error, /CALLER_SCOPE_MISMATCH/);
  assert.equal(bad.calls.length, 0);
  assert.equal(readFileSync(bad.runtime.inspect('segment').sessionFile, 'utf8'), before);
});

test('input waiting resumes the same execution without replaying tools and retains per-attempt usage', async t => {
  const first = toolTurn('request_input', question);
  first.message.toolCalls.push({ id: 'should-not-run', name: 'effect', arguments: '{}' });
  const h = await harness(t, [first, answer('accepted')]);
  h.submit();
  assert.equal((await h.execute()).status, 'input_required');
  assert.equal(h.effects(), 0);
  const request = h.call().execution.inputRequest;
  assert.throws(() => h.runtime.provideInput('segment', h.identity.executionId, request.id, { scope: 'remote' }, 'answer', 60000), /Invalid field/);
  assert.throws(() => h.runtime.provideInput('segment', h.identity.executionId, 'wrong', { scope: 'local' }, 'answer', 60000), /INPUT_NOT_PENDING/);
  h.runtime.provideInput('segment', h.identity.executionId, request.id, { scope: 'local' }, 'answer', 60000);
  assert.equal((await h.execute()).status, 'completed');
  assert.equal(h.runtime.provideInput('segment', h.identity.executionId, request.id, { scope: 'local' }, 'answer', 60000).result.status, 'completed');
  assert.throws(() => h.runtime.provideInput('segment', h.identity.executionId, request.id, { scope: 'fixture' }, 'answer', 60000), /IDEMPOTENCY_CONFLICT/);
  const call = h.call();
  assert.equal(h.runtime.inspect('segment').calls.length, 1);
  assert.equal(call.execution.attempts.length, 2);
  assert.deepEqual(call.execution.attempts.map(attempt => attempt.turns), [1, 1]);
  assert.deepEqual(call.execution.attempts.map(attempt => attempt.usage.requests), [1, 1]);
  assert.equal(call.result.usage.requests, 2);
  assert.equal(h.calls[1].messages.filter(message => message.role === 'tool').length, 2);
  assert.match(h.calls[1].messages.at(-1).content, /"scope":"local"/);
  assert.equal(h.effects(), 0);
});

test('additional input cannot reset the execution turn budget', async t => {
  const h = await harness(t, [toolTurn('request_input', question), answer('must not run')], { maxTurns: 1 });
  h.submit(); await h.execute();
  h.runtime.provideInput('segment', h.identity.executionId, h.call().execution.inputRequest.id, { scope: 'local' }, 'answer', 60000);
  const result = await h.execute();
  assert.equal(result.status, 'failed');
  assert.match(result.error, /turn limit/);
  assert.equal(h.call().execution.events.at(-1).data.errorCode, 'TURN_LIMIT');
  assert.equal(h.calls.length, 1);
});

test('cancellation is committed while a provider is pending and completion cannot erase it', async t => {
  let started;
  const pending = new Promise(resolve => { started = resolve; });
  const h = await harness(t, [async ({ signal }) => {
    const aborted = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    started(); await aborted;
    return answer('late text');
  }]);
  h.submit(); const execution = h.execute(); await pending;
  assert.equal(h.runtime.cancel('segment', h.identity.executionId).result.status, 'running');
  const persisted = JSON.parse(readFileSync(join(h.directory, 'segment/task.json'), 'utf8'));
  assert.equal(persisted.calls[0].execution.cancelRequested.reason, 'cancelled');
  assert.equal((await execution).status, 'cancelled');
  assert.equal(h.call().execution.cancelRequested.reason, 'cancelled');
  assert.equal(h.call().execution.events.at(-1).type, 'cancelled');
  assert.equal(h.runtime.cancel('segment', h.identity.executionId).result.status, 'cancelled');
});

test('queued cancellation and queue expiry never invoke a model', async t => {
  const h = await harness(t, []);
  h.submit();
  h.runtime.cancel('segment', h.identity.executionId);
  assert.equal((await h.execute()).status, 'cancelled');
  h.identity.executionId = `exec_${randomUUID()}`;
  h.identity.queueDeadline = new Date(Date.now() - 1).toISOString();
  h.submit();
  assert.equal((await h.execute()).error, 'QUEUE_TIMEOUT');
  const expired = h.runtime.inspect('segment').calls.at(-1).execution.events.at(-1);
  assert.equal(expired.data.stage, 'session');
  assert.equal(expired.data.errorCode, 'QUEUE_TIMEOUT');
  assert.equal(h.calls.length, 0);
});

test('session preparation failures preserve bounded diagnostics in the durable terminal event', async t => {
  const h = await harness(t, []);
  h.submit();
  const result = await h.runtime.executeQueued('segment', h.identity.executionId, profile, {
    ...h.options,
    backend: { ...h.options.backend, async prepare() {
      throw Object.assign(new Error('private preparation details'), {
        diagnostic: { stage: 'model', errorCode: 'MODEL_HTTP_ERROR', httpStatus: 503, secret: 'private metadata' },
      });
    } },
  });
  assert.equal(result.status, 'failed');
  const reopened = new AgentRuntime({ directory: h.directory, cwd: h.directory });
  const event = reopened.executions()[0].call.execution.events.at(-1);
  assert.equal(event.data.stage, 'model');
  assert.equal(event.data.errorCode, 'MODEL_HTTP_ERROR');
  assert.equal(event.data.httpStatus, 503);
  assert.equal(event.data.secret, undefined);
  assert.equal(h.calls.length, 0);
});

test('recovery marks running work interrupted without changing queued or input wait records', async t => {
  const h = await harness(t, []);
  h.submit();
  const path = join(h.directory, 'segment/task.json');
  const record = JSON.parse(readFileSync(path, 'utf8'));
  record.calls[0].result.status = 'running';
  record.calls[0].execution.attempts[0].startedAt = new Date().toISOString();
  writeFileSync(path, JSON.stringify(record));
  const reopened = new AgentRuntime({ directory: h.directory, cwd: h.directory });
  reopened.recover();
  assert.equal(reopened.executions()[0].call.result.status, 'interrupted');
  assert.equal((await reopened.executeQueued('segment', h.identity.executionId, profile, h.options)).reused, true);
  assert.equal(h.calls.length, 0);
});

test('a fully prepared orphan journal can be linked after a crash, but request history cannot be adopted', async t => {
  const h = await harness(t, [answer('done')]);
  const path = join(h.directory, 'segment/task.json');
  let record = JSON.parse(readFileSync(path, 'utf8'));
  delete record.sessionFile;
  writeFileSync(path, JSON.stringify(record));
  await h.runtime.prepareSegment('segment', profile, h.options);
  assert.equal(h.calls.length, 0);
  h.submit(); await h.execute();
  record = JSON.parse(readFileSync(path, 'utf8'));
  delete record.sessionFile;
  writeFileSync(path, JSON.stringify(record));
  await assert.rejects(h.runtime.prepareSegment('segment', profile, h.options), /Unreferenced conversation/);
  assert.equal(h.calls.length, 1);
});

test('tool call counters survive input wait and cannot reset on the next attempt', async t => {
  const first = toolTurn('effect', {}, 'effect-first');
  first.message.toolCalls.push({ id: 'input-first', name: 'request_input', arguments: JSON.stringify(question) });
  const h = await harness(t, [first, toolTurn('effect', {}, 'effect-again'), answer('budget reached')]);
  // A separate bounded backend uses the same fixture provider and records each invocation.
  let count = 0;
  h.options.backend = createNativeBackend({ provider: h.provider, version: 2, policy: {}, tools: [requestInputTool(),
    { name: 'effect', description: 'Fixture effect', parameters: { type: 'object', additionalProperties: false }, policy: { maxCallsPerExecution: 1 },
      async execute() { count++; return 'once'; } }] });
  await h.runtime.prepareSegment('bounded', profile, h.options);
  h.runtime.enqueue('bounded', 'inspect', h.identity);
  await h.runtime.executeQueued('bounded', h.identity.executionId, profile, h.options);
  const waiting = h.runtime.inspect('bounded').calls[0].execution.inputRequest;
  h.runtime.provideInput('bounded', h.identity.executionId, waiting.id, { scope: 'local' }, 'answer', 60000);
  await h.runtime.executeQueued('bounded', h.identity.executionId, profile, h.options);
  assert.equal(count, 1);
  assert.match(h.calls.at(-1).messages.filter(message => message.role === 'tool').at(-1).content, /TOOL_CALL_LIMIT/);
});
