import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../agent-host/server.ts';
import { loadServerConfig } from '../agent-host/server-config.ts';
import { answer, scriptedProvider, toolTurn } from './fixtures/native-provider.mjs';

function files(t) {
  const root = mkdtempSync(join(tmpdir(), 'server-')), path = join(root, 'server.json');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'workspace.json'), JSON.stringify({ provider: { protocol: 'openai-chat', model: 'fixture', anonymous: true, baseUrl: 'http://127.0.0.1:9/v1/' } }));
  const config = { schemaVersion: 1, kind: 'server', store: './state', listen: { host: '127.0.0.1', port: 0 },
    workspaces: { audit: { cwd: '.', config: './workspace.json', trustProject: false } },
    principals: { operator: { tokenEnv: 'OPERATOR_TOKEN', workspaces: ['audit'], roles: ['assistant'], models: ['legacy-default'], allowModelOverride: true } }, limits: { shutdownGraceMs: 30 } };
  const save = () => writeFileSync(path, JSON.stringify(config)); save();
  return { root, path, config, save, env: { OPERATOR_TOKEN: 'fixture-token-'.repeat(4) } };
}

test('server configuration resolves paths, rejects credential sharing and requires explicit external TLS termination', t => {
  const h = files(t), loaded = loadServerConfig(h.path);
  assert.equal(loaded.listen.host, '127.0.0.1'); assert.equal(loaded.workspaces[0].trusted, false);
  assert.ok(loaded.directory.endsWith('/state')); assert.equal(loaded.tokenPrincipals[0].tokenEnv, 'OPERATOR_TOKEN');
  h.config.listen.host = '0.0.0.0'; h.save(); assert.throws(() => loadServerConfig(h.path), /TLS_TERMINATION_REQUIRED/);
  h.config.listen.tlsTerminated = true; h.save(); assert.equal(loadServerConfig(h.path).listen.host, '0.0.0.0');
  h.config.principals.operator.tokenEnv = 'OPENAI_API_KEY'; h.save(); assert.throws(() => loadServerConfig(h.path), /SHARED_CREDENTIAL_DENIED/);
  h.config.principals.operator.tokenEnv = 'OPERATOR_TOKEN'; h.config.principals.operator.workspaces = ['missing']; h.save();
  assert.throws(() => loadServerConfig(h.path), /INVALID_PRINCIPAL/);
});

test('server graceful shutdown interrupts active work, retains queued work, and never replays the interrupted request', async t => {
  const h = files(t), fixture = scriptedProvider();
  fixture.responses.push(input => new Promise((resolve, reject) => input.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })));
  h.config.limits.maxActiveExecutions = 1; h.save();
  const logs = [], options = { env: h.env, providerFactory: () => fixture.provider, log: entry => logs.push(entry) };
  let server = await startServer(h.path, options); t.after(async () => server.close());
  const first = await server.service.submit('operator', 'audit', { message: 'active' }, 'active');
  while (!fixture.calls.length) await sleep(5);
  const queued = await server.service.submit('operator', 'audit', { message: 'queued' }, 'queued');
  assert.equal(await server.close(), true);
  assert.ok(logs.some(entry => entry.event === 'service.shutdown.started' && entry.reason === 'requested' && entry.shutdownGraceMs === 30));
  assert.ok(logs.some(entry => entry.event === 'service.shutdown.grace_expired'));
  assert.ok(logs.some(entry => entry.event === 'execution.cancel.requested' && entry.executionId === first.executionId && entry.cancelReason === 'interrupted'));
  assert.ok(logs.some(entry => entry.event === 'service.shutdown.finished' && entry.stopped === true));
  assert.equal(fixture.calls.length, 1);
  fixture.responses.push(answer('queued finished'));
  server = await startServer(h.path, options);
  const deadline = Date.now() + 3000;
  while (server.service.getExecution('operator', 'audit', queued.executionId).status !== 'completed' && Date.now() < deadline) await sleep(5);
  assert.equal(server.service.getExecution('operator', 'audit', first.executionId).status, 'interrupted');
  assert.equal(server.service.getExecution('operator', 'audit', queued.executionId).status, 'completed');
  assert.equal(fixture.calls.length, 2); assert.equal(fixture.calls[1].messages.at(-1).content, 'queued');
  await server.close();
});

test('serve CLI waits without a model and exits cleanly on SIGTERM', async t => {
  const h = files(t);
  const child = spawn(process.execPath, [resolve('agent-host/cli.ts'), 'serve', '--config', h.path], { env: { PATH: process.env.PATH, ...h.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  let stderr = '', stdout = ''; child.stderr.on('data', value => { stderr += value; }); child.stdout.on('data', value => { stdout += value; });
  const exited = once(child, 'exit'), deadline = Date.now() + 5000;
  while (!stderr.includes('Agent service listening') && child.exitCode === null && Date.now() < deadline) await sleep(10);
  assert.match(stderr, /Agent service listening at 127\.0\.0\.1:\d+/);
  assert.equal(stdout, '');
  const base = 'http://' + /Agent service listening at (127\.0\.0\.1:\d+)/.exec(stderr)[1];
  assert.equal((await fetch(base + '/health/ready')).status, 200);
  assert.equal((await fetch(base + '/v1/workspaces')).status, 401);
  while (!stdout.includes('http.request') && Date.now() < deadline) await sleep(5);
  const logs = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(logs.length, 1); assert.equal(logs[0].event, 'http.request'); assert.equal(logs[0].status, 401);
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
  const shutdown = stdout.trim().split('\n').map(line => JSON.parse(line)).filter(entry => entry.event.startsWith('service.shutdown.'));
  assert.equal(shutdown.length, 2);
  assert.equal(shutdown[0].event, 'service.shutdown.started'); assert.equal(shutdown[0].reason, 'SIGTERM');
  assert.equal(shutdown[1].event, 'service.shutdown.finished'); assert.equal(shutdown[1].stopped, true);
  assert.equal(readFileSync(h.path, 'utf8'), JSON.stringify(h.config));
});

test('server logs correlate execution and tool events without prompts, credentials, results or raw errors', async t => {
  const h = files(t), secret = 'PRIVATE_EVIDENCE_CONTENT', unknown = 'PRIVATE_UNREGISTERED_TOOL', logs = [];
  writeFileSync(join(h.root, 'evidence.txt'), secret);
  const fixture = scriptedProvider([toolTurn('read', { path: 'evidence.txt' }, 'fixture-read'), answer(secret),
    toolTurn(unknown, { private: secret }, 'fixture-invalid'), answer(secret), () => { throw new Error('private error ' + secret); }]);
  const server = await startServer(h.path, { env: h.env, providerFactory: () => fixture.provider, log: entry => logs.push(entry) });
  try {
    const base = `http://${server.address.host}:${server.address.port}`;
    const submit = async key => {
      const response = await fetch(base + '/v1/workspaces/audit/executions', { method: 'POST',
        headers: { authorization: 'Bearer ' + h.env.OPERATOR_TOKEN, 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ message: secret }) });
      assert.equal(response.status, 202);
      const accepted = await response.json(), deadline = Date.now() + 5000;
      let result;
      do { result = server.service.getExecution('operator', 'audit', accepted.executionId); if (!['queued', 'running'].includes(result.status)) break; await sleep(5); } while (Date.now() < deadline);
      return result;
    };
    const first = await submit('read'); assert.equal(first.status, 'completed');
    const execution = logs.filter(entry => entry.executionId === first.executionId);
    for (const event of ['execution.accepted', 'execution.started', 'turn.started', 'turn.finished', 'tool.started', 'tool.finished', 'execution.completed']) {
      assert.ok(execution.some(entry => entry.event === event), event);
    }
    assert.ok(execution.every(entry => entry.workspace === 'audit' && entry.role === 'assistant'));
    const finished = execution.find(entry => entry.event === 'tool.finished');
    assert.equal(finished.tool, 'read'); assert.equal(finished.status, 'completed'); assert.ok(finished.durationMs >= 0);
    assert.equal((await submit('unknown')).status, 'completed');
    assert.ok(logs.some(entry => entry.event === 'tool.finished' && entry.tool === 'unregistered' && entry.errorType === 'TOOL_FAILED'));
    assert.equal((await submit('failure')).status, 'failed');
    assert.ok(logs.some(entry => entry.event === 'execution.failed' && entry.errorType === 'EXECUTION_FAILED'));
    assert.ok(logs.some(entry => entry.event === 'http.request' && entry.method === 'POST' && entry.status === 202));
    const serialized = JSON.stringify(logs);
    for (const hidden of [secret, unknown, h.env.OPERATOR_TOKEN, h.root, 'private error']) assert.ok(!serialized.includes(hidden), hidden);
    assert.ok(logs.every(entry => !Object.hasOwn(entry, 'data') && !Object.hasOwn(entry, 'message') && !Object.hasOwn(entry, 'output')));
  } finally { await server.close(); }
});

test('a failing server log sink cannot reject or replay execution', async t => {
  const h = files(t), fixture = scriptedProvider([answer('done')]);
  const server = await startServer(h.path, { env: h.env, providerFactory: () => fixture.provider, log() { throw new Error('log sink unavailable'); } });
  try {
    const accepted = await server.service.submit('operator', 'audit', { message: 'test' }, 'once');
    const deadline = Date.now() + 5000;
    while (server.service.getExecution('operator', 'audit', accepted.executionId).status === 'queued'
      || server.service.getExecution('operator', 'audit', accepted.executionId).status === 'running') {
      assert.ok(Date.now() < deadline); await sleep(5);
    }
    assert.equal(server.service.getExecution('operator', 'audit', accepted.executionId).status, 'completed');
    const duplicate = await server.service.submit('operator', 'audit', { message: 'test' }, 'once');
    assert.equal(duplicate.reused, true); assert.equal(fixture.calls.length, 1);
  } finally { await server.close(); }
});
