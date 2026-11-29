import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createLocalClient, createRemoteClient } from '../agent-host/client.ts';
import { createService } from '../agent-host/service.ts';
import { createHttpApi } from '../agent-host/api/server.ts';
import { answer, scriptedProvider, toolTurn } from './fixtures/native-provider.mjs';

// This suite also runs from an installation with pen-agent physically removed.
const config = { packages: ['dev-agents'], schemaVersion: 2,
  providers: { fixture: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/', anonymous: true } },
  models: Object.fromEntries(['general', 'deep'].map(alias => [alias, { provider: 'fixture', model: alias, supportedThinking: ['off'], supportsTools: true }])),
  routing: { default: 'general' } };
const exec = promisify(execFile), cli = fileURLToPath(new URL('../agent-host/cli.ts', import.meta.url));

async function harness(t, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'package-core-')), fixture = scriptedProvider();
  const options = { directory: join(root, 'store'), workspaces: [{ id: 'work', cwd: root, config: structuredClone(config) }],
    principals: [{ id: 'operator', workspaces: ['work'], roles: ['assistant', 'explorer', 'worker', 'reviewer'], models: ['general', 'deep'], allowModelOverride: true }],
    providerFactory: (_config, snapshot) => ({ ...fixture.provider, identity: { provider: 'fixture', id: snapshot.alias }, binding: { model: snapshot.alias } }), ...extra };
  let service = await createService(options);
  t.after(async () => { await service.close(1000); rmSync(root, { recursive: true, force: true }); });
  const wait = async (id, status = 'completed') => {
    for (const deadline = Date.now() + 5000; Date.now() < deadline;) {
      const value = service.getExecution('operator', 'work', id);
      if (value.status === status) return value;
      if (['failed', 'rejected', 'interrupted', 'cancelled'].includes(value.status)) assert.fail(JSON.stringify(value));
      await sleep(5);
    }
    assert.fail(`Execution did not reach ${status}: ${JSON.stringify(service.getExecution('operator', 'work', id))}`);
  };
  return { root, options, fixture, wait, get service() { return service; }, async reopen(packages = ['dev-agents'], extra = {}) {
    assert.equal(await service.close(1000), true);
    service = await createService({ ...options, workspaces: [{ ...options.workspaces[0], config: { ...config, packages } }], ...extra });
  } };
}

test('dev-only service delegates, changes models and recovers without a domain package', async t => {
  const h = await harness(t);
  assert.deepEqual(h.service.listRoles('operator', 'work').map(item => item.role), ['assistant', 'explorer', 'worker', 'reviewer']);
  assert.deepEqual(h.service.getCatalog('work').skills, []);
  assert.equal(h.fixture.calls.length, 0);
  // Mutating caller configuration cannot hot-load a package or change its roles.
  h.options.workspaces[0].config.packages.length = 0;
  assert.equal(h.service.listRoles('operator', 'work').length, 4);
  h.fixture.responses.push(toolTurn('agent_run', { tasks: [{ id: 'child', agent: 'explorer', task: 'Inspect only this fixture' }] }),
    answer('child result'), answer('parent result'));
  const first = await h.service.submit('operator', 'work', { message: 'delegate fixture' }, 'first');
  await h.wait(first.executionId);
  const source = join(h.options.directory, 'workspaces/work/tasks', first.segmentId, 'conversation.jsonl'), before = readFileSync(source);
  const switched = await h.service.switchModel('operator', 'work', first.contextId, { modelAlias: 'deep', expectedRevision: first.contextRevision }, 'switch');
  assert.equal(h.fixture.calls.length, 3);
  h.fixture.responses.push(toolTurn('agent_continue', { id: 'child', requestId: 'next', message: 'Continue the child' }, 'continue-child'), answer('child continued'), answer('parent continued'));
  const next = await h.service.submit('operator', 'work', { contextId: first.contextId, contextRevision: switched.revision, message: 'continue' }, 'next');
  assert.equal((await h.wait(next.executionId)).output, 'parent continued');
  assert.deepEqual(readFileSync(source), before);
  await h.reopen();
  assert.equal(h.service.getExecution('operator', 'work', first.executionId).output, 'parent result');
  h.fixture.responses.push(answer('after restart'));
  const context = h.service.getContext('operator', 'work', first.contextId);
  const resumed = await h.service.submit('operator', 'work', { contextId: context.contextId, contextRevision: context.revision, message: 'resume' }, 'resume');
  assert.equal((await h.wait(resumed.executionId)).output, 'after restart');
});

test('changed package selection preserves saved work and rejects continuation and model-switch rebinding', async t => {
  const h = await harness(t, { autoStart: false });
  h.fixture.responses.push(answer('original result'));
  const first = await h.service.submit('operator', 'work', { message: 'original' }, 'first'); h.service.wake(); await h.wait(first.executionId);
  const record = join(h.options.directory, 'workspaces/work/tasks', first.segmentId, 'task.json'), before = readFileSync(record);
  await h.reopen(['dev-agents'], { autoStart: false });
  const pending = await h.service.submit('operator', 'work', { role: 'explorer', message: 'queued' }, 'queued');
  await h.reopen([], { autoStart: false });
  assert.equal(h.service.getExecution('operator', 'work', first.executionId).output, 'original result');
  await assert.rejects(h.service.submit('operator', 'work', { contextId: first.contextId, contextRevision: first.contextRevision, message: 'do not rebind' }, 'resume'), /CATALOG_CHANGED/);
  await assert.rejects(h.service.switchModel('operator', 'work', first.contextId, { expectedRevision: first.contextRevision, modelAlias: 'deep' }, 'switch'), /CATALOG_CHANGED/);
  assert.deepEqual(readFileSync(record), before);
  h.service.wake(); await h.wait(pending.executionId, 'rejected');
  assert.equal(h.fixture.calls.length, 1);
  await h.reopen();
  h.fixture.responses.push(answer('restored original definitions'));
  const resumed = await h.service.submit('operator', 'work', { contextId: first.contextId, contextRevision: first.contextRevision, message: 'resume' }, 'resume');
  h.service.wake();
  assert.equal((await h.wait(resumed.executionId)).output, 'restored original definitions');
});

test('dev-only HTTP clients see selected roles and cannot load packages through requests', async t => {
  const h = await harness(t), env = { FIXTURE_TOKEN: 'x'.repeat(48) };
  const api = createHttpApi({ service: h.service, principals: [{ id: 'operator', tokenEnv: 'FIXTURE_TOKEN' }], env });
  const address = await api.listen(), url = `http://127.0.0.1:${address.port}`;
  const client = createRemoteClient({ url, workspace: 'work', tokenEnv: 'FIXTURE_TOKEN', env });
  t.after(async () => { await client.close(); await api.close(); });
  assert.deepEqual((await client.roles()).map(item => item.role), ['assistant', 'explorer', 'worker', 'reviewer']);
  const response = await fetch(`${url}/v1/workspaces/work/contexts`, { method: 'POST', headers: {
    authorization: `Bearer ${env.FIXTURE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': 'hot-load',
  }, body: JSON.stringify({ packages: ['pen-agent'] }) });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'UNKNOWN_FIELD');
  h.fixture.responses.push(answer('API fixture result'));
  const submitted = await client.submit({ role: 'reviewer', message: 'review fixture' }, 'review');
  assert.equal((await h.wait(submitted.executionId)).output, 'API fixture result');
});

test('CLI and routing-save preserve empty, dev-only and legacy startup selections', async t => {
  const root = mkdtempSync(join(tmpdir(), 'package-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [index, cfg] of [
    { ...config, packages: [] }, config,
    { packages: ['dev-agents'], provider: { protocol: 'openai-chat', model: 'fixture', anonymous: true, baseUrl: 'http://127.0.0.1:9/' } },
  ].entries()) {
    const configPath = join(root, `config-${index}.json`), directory = join(root, `store-${index}`);
    writeFileSync(configPath, JSON.stringify(cfg));
    const result = await exec(process.execPath, [cli, 'list', '--config', configPath, '--cwd', root, '--store', directory]);
    const listed = JSON.parse(result.stdout);
    assert.deepEqual(listed.packages, cfg.packages);
    assert.equal(listed.agents.length, cfg.packages.length ? 3 : 0);
    const { client } = await createLocalClient({ cwd: root, directory, configPath, config: cfg });
    try {
      const context = await client.createContext({}, 'context');
      await client.saveRouting(context);
      const saved = JSON.parse(readFileSync(configPath, 'utf8'));
      assert.equal(saved.schemaVersion, 2); assert.deepEqual(saved.packages, cfg.packages);
    } finally { await client.close(); }
  }
});
