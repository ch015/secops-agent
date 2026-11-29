import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { AgentRuntime } from '../agent-runtime/runtime.ts';
import { createNativeBackend } from '../agent-runtime/native/session.ts';
import { scriptedProvider, answer, toolTurn } from './fixtures/native-provider.mjs';

const profiles = [{ name: 'reader', description: 'Fixture', instructions: 'Use only assigned scope.', tools: ['read'] }];
const task = { id: 'one', agent: 'reader', task: 'initial' };
function harness(t, responses = [], limits = {}, tools = []) {
  const directory = mkdtempSync(join(tmpdir(), 'native-runtime-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = scriptedProvider(responses);
  const config = { directory, cwd: directory, ...limits };
  const backend = createNativeBackend({ provider: fixture.provider, tools, policy: { readOnly: true } });
  return { ...fixture, directory, config, backend, options: { backend, thinking: 'off' }, runtime: new AgentRuntime(config) };
}

test('native conversations isolate history, preserve usage and reuse results across processes/runtime instances', async t => {
  const h = harness(t, [answer('first'), answer('second'), answer('follow-up')], { concurrency: 1 });
  const results = await h.runtime.run([task, { ...task, id: 'two', task: 'another' }], profiles, h.options);
  assert.deepEqual(results.map(r => r.status), ['completed', 'completed']);
  assert.notEqual(results[0].sessionFile, results[1].sessionFile);
  assert.deepEqual(h.calls.map(c => c.messages.map(m => m.content)), [['initial'], ['another']]);
  const reopened = new AgentRuntime(h.config);
  assert.equal((await reopened.run([task], profiles, h.options))[0].reused, true);
  assert.equal(h.calls.length, 2);
  const next = await reopened.continue('one', 'next', 'continue', profiles, h.options);
  assert.equal(next.status, 'completed'); assert.equal(next.usage.requests, 2);
  assert.equal(next.usage.receipts[0].usage.cost.usd, null);
  assert.deepEqual(h.calls[2].messages.map(m => m.content), ['initial', 'first', 'continue']);
});

test('native writes the assistant call before effects and enforces role and schema boundaries', async t => {
  let executed = 0, h;
  const tool = { name: 'read', description: 'Fixture read', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    async execute() {
      executed++;
      const record = h.runtime.inspect('one');
      assert.ok(readFileSync(record.sessionFile, 'utf8').includes('call-valid'));
      return 'evidence';
    } };
  h = harness(t, [toolTurn('write', { path: 'no' }, 'call-denied'), toolTurn('read', { extra: true }, 'call-invalid'),
    toolTurn('read', { path: 'yes' }, 'call-valid'), answer('finished')], {}, [tool]);
  const [result] = await h.runtime.run([task], profiles, h.options);
  assert.equal(result.status, 'completed', result.error); assert.equal(executed, 1);
  const history = h.calls.at(-1).messages;
  assert.match(history.find(m => m.toolCallId === 'call-denied').content, /not permitted/);
  assert.match(history.find(m => m.toolCallId === 'call-invalid').content, /Invalid tool arguments/);
  assert.equal(history.find(m => m.toolCallId === 'call-valid').content, 'evidence');
});

test('native cancellation aborts active requests and prevents queued provider calls', async t => {
  const controller = new AbortController();
  const h = harness(t, [async ({ signal }) => {
    const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    controller.abort(); return aborted;
  }], { concurrency: 1 });
  const results = await h.runtime.run([task, { ...task, id: 'queued' }], profiles, { ...h.options, signal: controller.signal });
  assert.deepEqual(results.map(r => r.status), ['cancelled', 'cancelled']); assert.equal(h.calls.length, 1);
  assert.equal(existsSync(join(h.directory, 'one/owner.lock')), false);
});

test('native errors, truncation and missing usage never become successful or fully accounted calls', async t => {
  const h = harness(t, [() => { throw new Error('fixture outage'); }, { ...answer('partial'), finish: 'incomplete', reason: 'length' },
    { ...answer('text only'), usage: undefined }], { concurrency: 1 });
  const results = await h.runtime.run([task, { ...task, id: 'length' }, { ...task, id: 'no-usage' }], profiles, h.options);
  assert.deepEqual(results.map(r => r.status), ['failed', 'failed', 'completed']);
  assert.deepEqual(results.map(r => r.usageComplete), [false, false, false]);
  assert.equal(results[1].output, 'partial');
});

for (const boundary of ['turn limit', 'idle timeout']) test(`native obeys ${boundary}`, async t => {
  const tool = { name: 'read', description: 'read', parameters: { type: 'object', properties: {}, additionalProperties: false }, async execute() { return 'read'; } };
  const response = boundary === 'turn limit' ? toolTurn('read', {}) : ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('idle')), { once: true }));
  const h = harness(t, [response], { maxTurns: 1, idleTimeoutMs: 30 }, [tool]);
  const [result] = await h.runtime.run([task], profiles, h.options);
  assert.equal(result.status, 'failed'); assert.equal(result.error, boundary); assert.equal(h.calls.length, 1);
});

test('native blocks configuration/policy/model changes and missing or corrupt transcripts', async t => {
  const h = harness(t, [answer('saved')]);
  const [first] = await h.runtime.run([task], profiles, h.options);
  const saved = readFileSync(first.sessionFile, 'utf8');
  const changed = createNativeBackend({ provider: h.provider, tools: [], policy: { readOnly: false } });
  const result = await h.runtime.continue('one', 'changed', 'continue', profiles, { ...h.options, backend: changed });
  assert.equal(result.status, 'failed'); assert.match(result.error, /permissions changed/);
  assert.equal(readFileSync(first.sessionFile, 'utf8'), saved); assert.equal(h.calls.length, 1);
  appendFileSync(first.sessionFile, '{broken');
  const corrupt = await h.runtime.continue('one', 'corrupt', 'continue', profiles, h.options);
  assert.equal(corrupt.status, 'failed'); assert.match(corrupt.error, /Incomplete session journal/);
  assert.ok(readFileSync(first.sessionFile, 'utf8').endsWith('{broken'));
  rmSync(first.sessionFile);
  await assert.rejects(h.runtime.continue('one', 'missing', 'continue', profiles, h.options), /conversation is missing/);
});

test('legacy Pi records remain inspectable and are rejected by native continuation without rewriting', async t => {
  const h = harness(t, [answer('saved')]);
  await h.runtime.run([task], profiles, h.options);
  const file = join(h.directory, 'one/task.json'), record = h.runtime.inspect('one');
  record.version = 1; delete record.backend;
  record.calls[0].result.usage = { legacy: { preserve: true } };
  writeFileSync(file, JSON.stringify(record));
  const before = readFileSync(file, 'utf8');
  assert.equal(h.runtime.list()[0].status, 'completed');
  assert.deepEqual(h.runtime.inspect('one').calls[0].result.usage, { legacy: { preserve: true } });
  await assert.rejects(h.runtime.continue('one', 'new', 'continue', profiles, h.options), /different backend/);
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('native concurrency is bounded and provider calls see the selected thinking level', async t => {
  let active = 0, maximum = 0;
  const respond = async input => {
    assert.equal(input.thinking, 'high'); active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 15)); active--; return answer('done');
  };
  const h = harness(t, [respond, respond, respond, respond], { concurrency: 2 });
  const results = await h.runtime.run([1, 2, 3, 4].map(n => ({ ...task, id: `task-${n}` })), profiles, { ...h.options, thinking: 'high' });
  assert.equal(maximum, 2); assert.ok(results.every(r => r.status === 'completed'));
});

test('changed model, role instructions and reused request input are rejected before new provider calls', async t => {
  const h = harness(t, [answer('saved')]);
  await h.runtime.run([task], profiles, h.options);
  const file = join(h.directory, 'one/task.json'), before = readFileSync(file, 'utf8');
  await assert.rejects(h.runtime.continue('one', 'next', 'more', [{ ...profiles[0], instructions: 'Changed policy' }], h.options), /instructions changed/);
  const otherModel = createNativeBackend({ provider: { ...h.provider, identity: { provider: 'fixture', id: 'different' } }, tools: [], policy: { readOnly: true } });
  await assert.rejects(h.runtime.continue('one', 'next', 'more', profiles, { ...h.options, backend: otherModel }), /original model/);
  const [mismatch] = await h.runtime.run([{ ...task, task: 'different initial input' }], profiles, h.options);
  assert.equal(mismatch.status, 'failed'); assert.match(mismatch.error, /different input/);
  assert.equal(readFileSync(file, 'utf8'), before); assert.equal(h.calls.length, 1);
});
