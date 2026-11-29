import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createService } from '../agent-host/service.ts';
import { ProviderError } from '../agent-runtime/native/types.ts';
import { answer, scriptedProvider, toolTurn } from './fixtures/native-provider.mjs';

const config = { packages: ['dev-agents'], schemaVersion: 2, providers: { local: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/v1/', anonymous: true } }, models: {
  general: { provider: 'local', model: 'first', thinking: 'off', supportedThinking: ['off'], supportsTools: true },
  deep: { provider: 'local', model: 'second', thinking: 'off', supportedThinking: ['off'], supportsTools: true },
}, routing: { default: 'general' } };

test('registered artifacts survive source edits and restart; ownership applies to downloads and input references', async t => {
  const h = await harness(t);
  const context = await h.service.createContext('alice', 'audit', {}, 'artifact-context');
  const output = join(h.directory, 'artifacts/audit/principals/alice/contexts', context.contextId), source = join(output, 'report.md'); mkdirSync(output, { recursive: true });
  writeFileSync(source, 'original evidence draft');
  h.fixtures.general.responses.push(toolTurn('artifact_register', { path: source, mediaType: 'text/markdown', evidenceRefs: ['finding:unverified-1'] }, 'register'), answer('draft registered'));
  const submitted = await h.service.submit('alice', 'audit', { message: 'register draft', contextId: context.contextId, contextRevision: context.revision }, 'artifact');
  const done = await h.wait(submitted.executionId), ref = done.artifacts[0];
  assert.equal(done.artifacts.length, 1);
  assert.deepEqual(ref.evidenceRefs, ['finding:unverified-1']);
  assert.ok(h.service.events('alice', 'audit', done.executionId).some(event => event.type === 'artifact.available'));
  writeFileSync(source, 'changed');
  assert.equal(h.service.getArtifact('alice', 'audit', done.executionId, ref.id).bytes.toString(), 'original evidence draft');
  assert.throws(() => h.service.getArtifact('bob', 'audit', done.executionId, ref.id), /NOT_FOUND/);
  await assert.rejects(h.service.submit('bob', 'audit', { message: 'use draft', artifactIds: [ref.id] }, 'stolen'), /NOT_FOUND/);
  await h.reopen();
  h.fixtures.general.responses.push(input => {
    assert.match(input.messages.at(-1).content, new RegExp(ref.id)); return toolTurn('artifact_read', { artifactId: ref.id }, 'read');
  }, input => { assert.match(input.messages.at(-1).content, /original evidence draft/); return answer('read original'); });
  const next = await h.service.submit('alice', 'audit', { message: 'use draft', artifactIds: [ref.id] }, 'attachment');
  assert.equal((await h.wait(next.executionId)).output, 'read original');
});

test('event capacity stops before a new provider call and keeps a terminal event', async t => {
  const h = await harness(t, {}, { autoStart: false });
  const queued = await h.service.submit('alice', 'audit', { message: 'queued' }, 'events');
  const path = join(h.options.directory, 'workspaces/audit/tasks', queued.segmentId, 'task.json');
  const saved = JSON.parse(readFileSync(path, 'utf8')), first = saved.calls[0].execution.events[0];
  saved.calls[0].execution.events = Array.from({ length: 19991 }, (_, index) => ({ ...first, seq: index + 1 }));
  writeFileSync(path, JSON.stringify(saved));
  h.service.wake(); const done = await h.wait(queued.executionId, 'failed');
  assert.match(done.error, /EVENT_LIMIT/); assert.equal(h.fixtures.general.calls.length, 0);
  const events = h.service.events('alice', 'audit', done.executionId);
  assert.ok(events.length <= 20000); assert.equal(events.at(-1).type, 'failed');
});

test('corrupt referenced journals prevent readiness without changing their bytes', async t => {
  const h = await harness(t, {}, { autoStart: false });
  const context = await h.service.createContext('alice', 'audit', {}, 'corrupt');
  const path = join(h.options.directory, 'workspaces/audit/tasks', context.segmentId, 'conversation.jsonl');
  writeFileSync(path, 'truncated');
  await assert.rejects(h.reopen(), /SESSION_CORRUPT/);
  assert.equal(readFileSync(path, 'utf8'), 'truncated');
});
async function harness(t, responses = {}, extra = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'service-'));
  const fixtures = Object.fromEntries(['general', 'deep'].map(alias => [alias, scriptedProvider(responses[alias] ?? [])]));
  const principals = ['alice', 'bob'].map(id => ({ id, workspaces: ['audit'], roles: ['assistant', 'explorer', 'worker', 'reviewer'], models: ['general', 'deep'], allowModelOverride: true }));
  const options = { directory: join(directory, 'store'), workspaces: [{ id: 'audit', cwd: directory, config }], principals,
    providerFactory: (_config, snapshot) => ({ ...fixtures[snapshot.alias].provider, identity: { provider: 'fixture', id: snapshot.alias }, binding: { model: snapshot.alias } }), ...extra };
  let service = await createService(options);
  t.after(async () => { await service.close(1000); rmSync(directory, { recursive: true, force: true }); });
  const wait = async (id, status = 'completed', principal = 'alice') => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const result = service.getExecution(principal, 'audit', id);
      if (result.status === status) return result;
      if (['failed', 'rejected', 'interrupted', 'cancelled'].includes(result.status) && result.status !== status) assert.fail(JSON.stringify(result));
      await sleep(5);
    }
    assert.fail(`Timed out: ${JSON.stringify(service.getExecution(principal, 'audit', id))}; ${service.failure}`);
  };
  return { directory, options, fixtures, wait, get service() { return service; }, async reopen(overrides = {}) {
    assert.equal(await service.close(1000), true); service = await createService({ ...options, ...overrides }); return service;
  } };
}

test('execution polling preserves terminal diagnostics across restart without exposing another principal', async t => {
  const diagnostic = { stage: 'model', errorCode: 'MODEL_RESPONSE_INVALID', providerProtocol: 'anthropic', responseReason: 'tool_input_json' };
  const h = await harness(t, { general: [() => { throw new ProviderError('private provider error', undefined, diagnostic); }] });
  const accepted = await h.service.submit('alice', 'audit', { message: 'inspect fixture' }, 'diagnostic');
  const failed = await h.wait(accepted.executionId, 'failed');
  assert.deepEqual(failed.diagnostic, diagnostic);
  assert.throws(() => h.service.getExecution('bob', 'audit', accepted.executionId), /NOT_FOUND/);
  await h.reopen();
  assert.deepEqual(h.service.getExecution('alice', 'audit', accepted.executionId).diagnostic, diagnostic);
  assert.equal(h.fixtures.general.calls.length, 1);
  h.fixtures.general.responses.push(answer('new execution'));
  const next = await h.service.submit('alice', 'audit', { message: 'fresh task' }, 'diagnostic-success');
  assert.equal((await h.wait(next.executionId)).diagnostic, null);
});

test('service deadline caps bind before preparation and reach delegates and restarted follow-ups', async t => {
  const h = await harness(t, { general: [
    toolTurn('agent_run', { tasks: [{ id: 'child', agent: 'explorer', task: 'inspect fixture' }] }, 'delegate'),
    answer('child result'), answer('first result'), answer('follow-up result'),
  ] }, { limits: { executionTimeoutMs: 60000 } });
  const first = await h.service.submit('alice', 'audit', { message: 'delegate' }, 'first');
  assert.equal((await h.wait(first.executionId)).output, 'first result');
  const tasks = join(h.options.directory, 'workspaces/audit/tasks');
  const taskRoot = join(tasks, first.segmentId);
  for (const path of [join(taskRoot, 'task.json'), join(tasks, first.contextId, 'delegates/child/task.json')]) {
    const record = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(record.executionPolicy.executionTimeoutMs, 60000);
  }
  const header = readFileSync(join(taskRoot, 'conversation.jsonl'), 'utf8').split('\n')[0];
  await h.reopen({ limits: { executionTimeoutMs: 120000 } });
  const next = await h.service.submit('alice', 'audit', {
    contextId: first.contextId, contextRevision: first.contextRevision, message: 'continue',
  }, 'next');
  assert.equal((await h.wait(next.executionId)).output, 'follow-up result');
  assert.equal(JSON.parse(readFileSync(join(taskRoot, 'task.json'), 'utf8')).executionPolicy.executionTimeoutMs, 60000);
  assert.equal(readFileSync(join(taskRoot, 'conversation.jsonl'), 'utf8').split('\n')[0], header);
  assert.equal(h.fixtures.general.calls.length, 4);
});

test('standby metadata makes no model calls, enforces store ownership, and hides other callers', async t => {
  const h = await harness(t);
  const context = await h.service.createContext('alice', 'audit', {}, 'context');
  assert.deepEqual(await h.service.createContext('alice', 'audit', {}, 'context'), context);
  assert.equal(h.fixtures.general.calls.length, 0);
  assert.equal(h.service.status, 'ready');
  assert.equal(h.service.listModels('alice', 'audit').length, 2);
  assert.equal(h.service.listRoles('alice', 'audit').length, 4);
  assert.ok(!h.service.listRoles('alice', 'audit')[0].tools.includes('bash'));
  assert.throws(() => h.service.getContext('bob', 'audit', context.contextId), /NOT_FOUND/);
  assert.throws(() => h.service.listModels('alice', 'missing'), /NOT_FOUND/);
  await assert.rejects(createService(h.options), /STORE_IN_USE/);
  await assert.rejects(h.service.createContext('alice', 'audit', { role: 'explorer' }, 'context'), /IDEMPOTENCY_CONFLICT/);
});

test('concurrent submissions share durable idempotency and preserve context revision', async t => {
  const h = await harness(t, { general: [answer('done')] }, { autoStart: false });
  const request = { message: 'analyze fixture' };
  const [first, retry] = await Promise.all([h.service.submit('alice', 'audit', request, 'submission'), h.service.submit('alice', 'audit', request, 'submission')]);
  assert.equal(first.executionId, retry.executionId);
  assert.equal(retry.reused, true);
  assert.equal(first.status, 'queued');
  assert.equal(h.fixtures.general.calls.length, 0);
  await assert.rejects(h.service.submit('alice', 'audit', { message: 'changed' }, 'submission'), /IDEMPOTENCY_CONFLICT/);
  await assert.rejects(h.service.submit('alice', 'audit', { contextId: first.contextId, contextRevision: first.contextRevision, message: 'another' }, 'busy'), /CONTEXT_BUSY/);
  h.service.wake(); await h.wait(first.executionId);
  assert.equal(h.fixtures.general.calls.length, 1);
  const events = h.service.events('alice', 'audit', first.executionId);
  assert.equal(events[0].type, 'accepted'); assert.equal(events.at(-1).type, 'completed');
  assert.equal(h.service.events('alice', 'audit', first.executionId, events.length).length, 0);
  assert.throws(() => h.service.getExecution('bob', 'audit', first.executionId), /NOT_FOUND/);
  assert.throws(() => h.service.events('bob', 'audit', first.executionId), /NOT_FOUND/);
  await h.reopen({ autoStart: false });
  assert.equal((await h.service.submit('alice', 'audit', request, 'submission')).executionId, first.executionId);
  assert.equal(h.fixtures.general.calls.length, 1);
});

test('model switch preserves source bytes, transfers context, and has no inference until a new execution', async t => {
  const h = await harness(t, { general: [answer('first result')], deep: [answer('second result')] },
    { limits: { executionTimeoutMs: 60000 } });
  const first = await h.service.submit('alice', 'audit', { message: 'first message' }, 'first'); await h.wait(first.executionId);
  const source = join(h.options.directory, 'workspaces/audit/tasks', first.segmentId, 'conversation.jsonl');
  const before = readFileSync(source, 'utf8');
  const request = { modelAlias: 'deep', thinking: 'off', expectedRevision: first.contextRevision };
  const switched = await h.service.switchModel('alice', 'audit', first.contextId, request, 'switch');
  assert.notEqual(switched.segmentId, first.segmentId);
  assert.equal(switched.model.alias, 'deep');
  assert.equal(h.fixtures.deep.calls.length, 0);
  assert.deepEqual(await h.service.switchModel('alice', 'audit', first.contextId, request, 'switch'), switched);
  const second = await h.service.submit('alice', 'audit', { contextId: first.contextId, contextRevision: switched.revision, message: 'continue' }, 'second');
  await h.wait(second.executionId);
  assert.deepEqual(h.fixtures.deep.calls[0].messages.map(message => message.content), ['first message', 'first result', 'continue']);
  assert.equal(readFileSync(source, 'utf8'), before);
  assert.equal(h.service.getExecution('alice', 'audit', first.executionId).model.alias, 'general');
  assert.equal(h.service.getExecution('alice', 'audit', second.executionId).usage[0].receipt.requests, 1);
});

test('a new parent model can continue its existing child using the original child model', async t => {
  const h = await harness(t, {
    general: [toolTurn('agent_run', { tasks: [{ id: 'child', agent: 'explorer', task: 'inspect fixture' }] }, 'delegate-first'), answer('child evidence'), answer('parent done'), answer('child follow-up')],
    deep: [toolTurn('agent_continue', { id: 'child', requestId: 'followup', message: 'check prior evidence' }, 'delegate-next'), answer('new parent done')],
  }, { limits: { maxConcurrentModelRequests: 1, maxConcurrentTools: 1 } });
  const first = await h.service.submit('alice', 'audit', { message: 'delegate' }, 'first'); await h.wait(first.executionId);
  const switched = await h.service.switchModel('alice', 'audit', first.contextId, { modelAlias: 'deep', expectedRevision: first.contextRevision }, 'switch');
  const second = await h.service.submit('alice', 'audit', { contextId: first.contextId, contextRevision: switched.revision, message: 'continue child' }, 'second'); await h.wait(second.executionId);
  assert.equal(h.fixtures.general.calls.length, 4);
  assert.equal(h.fixtures.deep.calls.length, 2);
  assert.ok(h.fixtures.general.calls[3].messages.some(message => message.content === 'child evidence'));
  assert.ok(h.fixtures.deep.calls[1].messages.some(message => message.role === 'tool' && message.content.includes('child follow-up')));
});

test('input wait releases the root slot and schema-checked answers resume without replay', async t => {
  const question = { message: 'Provide scope', fields: [{ name: 'scope', label: 'Scope', type: 'string', required: true }] };
  const h = await harness(t, { general: [toolTurn('request_input', question), answer('other request'), answer('resumed')] },
    { limits: { maxActiveExecutions: 1, executionTimeoutMs: 60000 } });
  const first = await h.service.submit('alice', 'audit', { message: 'ask me' }, 'first');
  const waiting = await h.wait(first.executionId, 'input_required');
  const other = await h.service.submit('bob', 'audit', { message: 'independent' }, 'other'); await h.wait(other.executionId, 'completed', 'bob');
  await assert.rejects(h.service.provideInput('alice', 'audit', first.executionId, { inputRequestId: waiting.inputRequest.id, answers: {} }, 'answer'), /Invalid field/);
  await h.service.provideInput('alice', 'audit', first.executionId, { inputRequestId: waiting.inputRequest.id, answers: { scope: 'src' } }, 'answer');
  const result = await h.wait(first.executionId);
  assert.equal(result.usage.length, 2);
  assert.equal(h.fixtures.general.calls.length, 3);
});

test('queued cancellation is durable and a cancel key cannot target another execution', async t => {
  const h = await harness(t, {}, { autoStart: false });
  const first = await h.service.submit('alice', 'audit', { message: 'queued' }, 'first');
  assert.equal(h.service.cancel('alice', 'audit', first.executionId, 'cancel').status, 'cancelled');
  const second = await h.service.submit('alice', 'audit', { message: 'queued two' }, 'second');
  assert.throws(() => h.service.cancel('alice', 'audit', second.executionId, 'cancel'), /IDEMPOTENCY_CONFLICT/);
  await h.reopen({ autoStart: false });
  assert.equal(h.service.cancel('alice', 'audit', first.executionId, 'cancel').status, 'cancelled');
  assert.equal(h.fixtures.general.calls.length, 0);
});

test('startup repairs an acceptance metadata gap and interrupts running work without replay', async t => {
  const h = await harness(t, {}, { autoStart: false });
  const first = await h.service.submit('alice', 'audit', { message: 'accepted' }, 'first');
  assert.equal(await h.service.close(1000), true);
  const contextPath = join(h.options.directory, 'workspaces/audit/contexts', `${first.contextId}.json`);
  const context = JSON.parse(readFileSync(contextPath, 'utf8')); context.revision--; writeFileSync(contextPath, JSON.stringify(context));
  const taskPath = join(h.options.directory, 'workspaces/audit/tasks', first.segmentId, 'task.json');
  const task = JSON.parse(readFileSync(taskPath, 'utf8')); task.calls[0].result.status = 'running'; writeFileSync(taskPath, JSON.stringify(task));
  await h.reopen({ autoStart: false });
  assert.equal(h.service.getContext('alice', 'audit', first.contextId).revision, first.contextRevision);
  assert.equal(h.service.getExecution('alice', 'audit', first.executionId).status, 'interrupted');
  assert.equal(h.fixtures.general.calls.length, 0);
  await assert.rejects(h.service.submit('alice', 'audit', { contextId: first.contextId, contextRevision: first.contextRevision, message: 'silent resume' }, 'invalid'), /CONTINUATION_REFERENCE_REQUIRED/);
});

test('role routing affects future children, respects revisions, and cannot bypass model-switch policy', async t => {
  const h = await harness(t);
  const context = await h.service.createContext('alice', 'audit', {}, 'context');
  const updated = await h.service.updateRouting('alice', 'audit', context.contextId, { roles: { explorer: 'deep' }, expectedRevision: context.revision }, 'routing');
  assert.equal(h.service.listRoles('alice', 'audit', context.contextId).find(role => role.role === 'explorer').model.alias, 'deep');
  await assert.rejects(h.service.updateRouting('alice', 'audit', context.contextId, { roles: { assistant: 'deep' }, expectedRevision: updated.revision }, 'invalid'), /MODEL_SWITCH_REQUIRED/);
  await assert.rejects(h.service.updateRouting('alice', 'audit', context.contextId, { roles: { explorer: null }, expectedRevision: context.revision }, 'stale'), /REVISION_CONFLICT/);
  assert.equal(h.fixtures.general.calls.length + h.fixtures.deep.calls.length, 0);
});
