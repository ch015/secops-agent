import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentRuntime } from '../agent-runtime/runtime.ts';
import { collectAgents, registerAgents, validateProfiles } from '../agent-runtime/profiles.ts';
import { devProfiles } from '../packages/dev-agents/agents.ts';
import { securityProfiles } from '../packages/pen-agent/agents.ts';
import { fixtureBackend } from './fixtures/session-backend.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const profiles = [{ name: 'reader', description: 'Fixture', instructions: 'Return evidence.', tools: ['read'] }];
const task = { id: 'one', agent: 'reader', task: 'first request' };
function harness(t, limits = {}, backendOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'pentest-runtime-core-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = fixtureBackend(backendOptions);
  const config = { directory, cwd: directory, ...limits };
  return { ...fixture, directory, config, runtime: new AgentRuntime(config),
    options: { backend: fixture.backend, thinking: 'fixture-effort' } };
}

test('core owns history reuse without a Pi provider or loader', async t => {
  const h = harness(t);
  const [first] = await h.runtime.run([task], profiles, h.options);
  assert.equal(first.status, 'completed');
  assert.deepEqual(h.requests[0].allowedTools, ['read']);
  assert.equal(h.requests[0].thinking, 'fixture-effort');
  assert.match(h.requests[0].systemPrompt, /Return evidence/);
  const reopened = new AgentRuntime(h.config);
  assert.equal((await reopened.run([task], profiles, h.options))[0].reused, true);
  assert.equal(h.calls.length, 1);
  const next = await reopened.continue('one', 'next', 'follow-up', profiles, { ...h.options, thinking: 'changed' });
  assert.equal(next.status, 'completed');
  assert.equal(next.sessionFile, first.sessionFile);
  assert.equal(next.usage.assistantMessages, 2);
  assert.deepEqual(next.usage.backendDetail, { preserve: true });
  assert.equal(h.requests[1].thinking, 'fixture-effort');
  assert.equal(h.calls[1].history[0].input, 'first request');
  assert.deepEqual(h.state, { opened: 2, disposed: 2, aborted: 0 });
  const record = JSON.parse(readFileSync(join(h.directory, 'one/task.json'), 'utf8'));
  assert.equal(record.version, 2); // Old Pi-only readers must reject foreign transcripts.
  assert.equal(record.backend, 'fixture');
  assert.deepEqual(record.calls[0].result.usage, first.usage);
});

test('backend switch preserves completed results but cannot reinterpret a saved conversation', async t => {
  const h = harness(t);
  await h.runtime.run([task], profiles, h.options);
  const before = readFileSync(join(h.directory, 'one/task.json'), 'utf8');
  const other = fixtureBackend({ id: 'different-format' });
  const options = { ...h.options, backend: other.backend };
  assert.equal((await h.runtime.run([task], profiles, options))[0].reused, true);
  await assert.rejects(h.runtime.continue('one', 'new-call', 'more', profiles, options), /different backend/);
  assert.equal(other.requests.length, 0);
  assert.equal(readFileSync(join(h.directory, 'one/task.json'), 'utf8'), before);
});

test('backend cannot silently replace a saved transcript with a new one', async t => {
  const h = harness(t);
  const [first] = await h.runtime.run([task], profiles, h.options);
  const before = readFileSync(first.sessionFile, 'utf8');
  const options = { ...h.options, backend: { ...h.backend, prepare: async () => ({
    sessionFile: join(h.directory, 'replacement.json'), open: () => assert.fail('must not execute'),
  }) } };
  const next = await h.runtime.continue('one', 'next', 'more', profiles, options);
  assert.equal(next.status, 'failed');
  assert.match(next.error, /changed the saved conversation reference/);
  assert.equal(readFileSync(first.sessionFile, 'utf8'), before);
  assert.equal(JSON.parse(readFileSync(join(h.directory, 'one/task.json'))).sessionFile, first.sessionFile);
  assert.equal(existsSync(join(h.directory, 'one/owner.lock')), false);
});

test('cancellation reaches the backend and queued tasks never open a session', async t => {
  const controller = new AbortController();
  const h = harness(t, { concurrency: 1 }, { respond: async ({ signal }) => {
    const aborted = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    controller.abort();
    await aborted;
    return { status: 'aborted', output: 'partial' };
  } });
  const results = await h.runtime.run([task, { ...task, id: 'queued' }], profiles, { ...h.options, signal: controller.signal });
  assert.deepEqual(results.map(r => r.status), ['cancelled', 'cancelled']);
  assert.equal(results[0].output, 'partial');
  assert.equal(h.state.opened, 1);
  assert.equal(h.state.disposed, 1);
  assert.equal(h.state.aborted, 1);
});

for (const reason of ['turn limit', 'idle timeout']) {
  test(`core enforces ${reason} on an independent backend`, async t => {
    const h = harness(t, { maxTurns: 1, idleTimeoutMs: 30 }, { respond: async ({ signal, emit }) => {
      const aborted = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      if (reason === 'turn limit') emit({ type: 'turn_end', needsFollowup: true });
      await aborted;
      return { status: 'aborted', output: '' };
    } });
    const [result] = await h.runtime.run([task], profiles, h.options);
    assert.equal(result.status, 'failed');
    assert.equal(result.error, reason);
    assert.equal(result.usageComplete, false);
    assert.equal(h.state.disposed, 1);
  });
}

test('role definitions load through an ordinary event bus and still reject duplicate names', () => {
  const host = { events: new EventEmitter() };
  const expected = [...devProfiles(), ...securityProfiles('Read the assigned execution contract.')];
  registerAgents(host, expected);
  assert.deepEqual(collectAgents(host), expected);
  assert.equal(expected.length, 7);
  assert.ok(expected.find(p => p.name === 'reporter').tools.every(name => name !== 'bash'));
  assert.throws(() => validateProfiles([{ ...profiles[0], tools: ['agent_run'] }]), /Recursive delegation/);
  registerAgents(host, profiles);
  registerAgents(host, profiles);
  assert.throws(() => collectAgents(host), /duplicate/);
});

test('core and role modules run from a clean directory with no upstream checkout or node_modules', t => {
  const root = mkdtempSync(join(tmpdir(), 'pentest-no-pi-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = ['agent-runtime/runtime.ts', 'agent-runtime/profiles.ts', 'agent-runtime/execution.ts', 'agent-runtime/policy.ts',
    'agent-runtime/session.ts', 'agent-runtime/diagnostics.ts', 'agent-runtime/compat/diagnostics-v1.ts', 'agent-runtime/execution-index.ts', 'packages/dev-agents/agents.ts', 'packages/pen-agent/agents.ts',
    'tests/fixtures/session-backend.mjs'];
  for (const file of files) {
    const source = join(project, file), destination = join(root, file);
    assert.doesNotMatch(readFileSync(source, 'utf8'), /@earendil-works\/|upstream\/pi|adapters\/pi/, file);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(source, destination);
  }
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  const output = execFileSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { AgentRuntime } from './agent-runtime/runtime.ts';
    import { devProfiles } from './packages/dev-agents/agents.ts';
    import { securityProfiles } from './packages/pen-agent/agents.ts';
    import { fixtureBackend } from './tests/fixtures/session-backend.mjs';
    const runtime = new AgentRuntime({ directory: process.cwd() + '/tasks', cwd: process.cwd() });
    const { backend } = fixtureBackend();
    const [result] = await runtime.run([{ id: 'portable', agent: 'explorer', task: 'fixture' }], devProfiles(), { backend, thinking: 'off' });
    assert.equal(result.status, 'completed');
    assert.equal(securityProfiles('Host contract').length, 4);
    console.log('portable core passed');
  `], { cwd: root, encoding: 'utf8', timeout: 10000, env: { ...process.env, NODE_OPTIONS: '' } });
  assert.match(output, /portable core passed/);
});
