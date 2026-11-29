import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createLocalClient, createRemoteClient } from '../agent-host/client.ts';
import { createService } from '../agent-host/service.ts';
import { createHttpApi } from '../agent-host/api/server.ts';
import { scriptedProvider, answer } from './fixtures/native-provider.mjs';

const cli = fileURLToPath(new URL('../agent-host/cli.ts', import.meta.url)), exec = promisify(execFile);
async function until(predicate, description = 'condition') {
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) { const result = await predicate(); if (result) return result; await delay(10); }
  assert.fail(`Timed out waiting for ${description}`);
}
function config(baseUrl = 'http://127.0.0.1:9/v1') {
  return { schemaVersion: 2, providers: { fixture: { protocol: 'openai-chat', baseUrl, anonymous: true } },
    models: Object.fromEntries(['general', 'deep'].map(alias => [alias, { provider: 'fixture', model: alias,
      thinking: 'off', supportedThinking: ['off', 'high'], supportsTools: true }])),
    routing: { default: 'general', roles: { reviewer: 'general' } }, permissions: { allowShell: false, writeRoots: [] } };
}
function processChat(t, args, env = {}) {
  const child = spawn(process.execPath, [cli, 'chat', ...args], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const exited = once(child, 'exit'), records = []; let stderr = '', stdout = '', pending = '';
  child.stderr.on('data', bytes => { stderr += bytes; });
  child.stdout.on('data', bytes => {
    stdout += bytes; pending += bytes;
    let index;
    while ((index = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, index); pending = pending.slice(index + 1);
      records.push(JSON.parse(line));
    }
  });
  return { child, records, exited, stderr: () => stderr, stdout: () => stdout, send: text => child.stdin.write(text + '\n'),
    ready: () => until(() => stderr.includes('Waiting for requests'), stderr),
    async next(line, predicate) { const start = records.length; child.stdin.write(line + '\n');
      try { return await until(() => records.slice(start).find(predicate), line); }
      catch (error) { throw new Error(`${error.message}\nstderr: ${stderr}\nstdout: ${stdout}`, { cause: error }); } },
    async close() { child.stdin.end('/exit\n'); assert.deepEqual(await exited, [0, null], stderr); } };
}
async function local(t) {
  const root = mkdtempSync(join(tmpdir(), 'chat-')), requests = [], responses = [];
  const cleanups = [];
  t.after(async () => { for (const cleanup of cleanups) await cleanup(); rmSync(root, { recursive: true, force: true }); });
  const server = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks)); requests.push(body);
    const next = responses.shift(); if (!next) { response.writeHead(500); response.end('No fixture response'); return; }
    const message = typeof next === 'function' ? await next(body, response) : next;
    if (!message || response.destroyed) return;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: typeof message === 'string' ? { content: message } : message, finish_reason: typeof message === 'string' ? 'stop' : 'tool_calls' }],
      usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })}\n\ndata: [DONE]\n\n`);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const cfg = config(`http://127.0.0.1:${server.address().port}/v1`), path = join(root, 'config.json'), store = join(root, 'store');
  writeFileSync(path, JSON.stringify(cfg));
  const args = ['--cwd', root, '--store', store, '--config', path];
  return { root, requests, responses, cfg, path, store, args, cleanups };
}

test('CLI model selection transfers history, preserves source bytes and applies saved role routing to new contexts', async t => {
  const h = await local(t), p = processChat(t, h.args); await p.ready();
  const menu = await p.next('/model', record => Array.isArray(record.models));
  assert.equal(menu.current, 'general'); assert.equal(h.requests.length, 0);
  let context = await p.next('/model general', record => record.revision === 1);
  h.responses.push('first answer');
  const first = await p.next('first message', record => record.status === 'completed');
  const original = join(h.store, 'workspaces/local/tasks', first.segmentId, 'conversation.jsonl'), bytes = readFileSync(original);
  context = await p.next('/model deep', record => record.model?.alias === 'deep' && record.segments?.length === 2);
  assert.equal(h.requests.length, 1); assert.deepEqual(readFileSync(original), bytes);
  await p.next('/role reviewer deep', record => record.routing?.reviewer === 'deep');
  const roles = await p.next('/roles', Array.isArray);
  assert.equal(roles.find(item => item.role === 'reviewer').model.alias, 'deep');
  h.responses.push('second answer');
  const second = await p.next('second message', record => record.status === 'completed');
  assert.equal(second.contextId, first.contextId); assert.equal(h.requests[1].model, 'deep');
  assert.ok(h.requests[1].messages.some(message => message.role === 'user' && message.content === 'first message'));
  assert.ok(h.requests[1].messages.some(message => message.role === 'assistant' && message.content === 'first answer'));
  assert.deepEqual(readFileSync(original), bytes);
  await p.next('/thinking high', record => record.model?.thinking === 'high');
  await p.next('/routing save', record => record.saved);
  const saved = JSON.parse(readFileSync(h.path));
  assert.equal(saved.routing.default, 'deep'); assert.equal(saved.routing.roles.reviewer, 'deep');
  assert.deepEqual(saved.permissions, h.cfg.permissions); assert.deepEqual(saved.providers, h.cfg.providers);
  assert.equal(saved.models.deep.thinking, 'off'); // /thinking is context-scoped.
  await p.close(); assert.doesNotMatch(p.stdout(), /\x1b/);
  saved.models.deep.model = 'deep-updated'; writeFileSync(h.path, JSON.stringify(saved));
  const resumed = processChat(t, [...h.args, '--context', context.contextId]); await resumed.ready();
  const status = await resumed.next('/status', record => record.context);
  assert.equal(status.context.model.alias, 'deep'); assert.equal(status.context.model.thinking, 'high');
  assert.equal(status.context.model.id, 'deep'); // Reopening never silently reroutes.
  const switched = await resumed.next('/model deep', record => record.model?.id === 'deep-updated');
  assert.notEqual(switched.segmentId, status.context.segmentId);
  const fresh = await resumed.next('/new', record => record.segments?.length === 1);
  assert.notEqual(fresh.contextId, context.contextId); assert.equal(fresh.model.alias, 'deep'); assert.equal(fresh.model.thinking, 'off');
  assert.equal(h.requests.length, 2); await resumed.close();
});

test('CLI processes status/cancel during a stalled provider and rejects implicit queuing and model changes', async t => {
  const h = await local(t), p = processChat(t, h.args); await p.ready();
  h.responses.push(() => undefined);
  const accepted = await p.next('wait on fixture', record => record.status === 'queued');
  await until(() => h.requests.length === 1);
  const status = await p.next('/status', record => record.execution?.status === 'running');
  assert.equal(status.execution.executionId, accepted.executionId);
  p.send('silently queue this'); await until(() => p.stderr().includes('/status 또는 /cancel'));
  p.send('/model deep'); await delay(30); assert.equal(h.requests.length, 1);
  const cancelled = await p.next('/cancel', record => record.status === 'cancelled');
  assert.equal(cancelled.executionId, accepted.executionId);
  const tasks = await p.next('/tasks', Array.isArray); assert.equal(tasks.length, 1);
  await p.close();
});

test('CLI answers structured input in the same execution and leaves no extra inference on /model', async t => {
  const h = await local(t), p = processChat(t, h.args); await p.ready();
  h.responses.push({ tool_calls: [{ index: 0, id: 'ask', type: 'function', function: { name: 'request_input', arguments: JSON.stringify({ message: 'Choose scope', fields: [{ name: 'scope', label: 'Scope', type: 'string', required: true }] }) } }] });
  const waiting = await p.next('ask for scope', record => record.status === 'input_required');
  h.responses.push('scope accepted');
  const done = await p.next(`/answer ${waiting.inputRequest.id} {"scope":"fixture"}`, record => record.status === 'completed');
  assert.equal(done.executionId, waiting.executionId); assert.equal(done.usage.length, 2);
  const count = h.requests.length; await p.next('/model deep', record => record.model?.alias === 'deep');
  assert.equal(h.requests.length, count); await p.close();
});

test('routing save detects external edits and the service task lease excludes legacy run writers', async t => {
  const h = await local(t), { client } = await createLocalClient({ cwd: h.root, directory: h.store, configPath: h.path, config: h.cfg });
  h.cleanups.push(() => client.close());
  const context = await client.createContext({ modelAlias: 'deep' }, 'select');
  writeFileSync(h.path, JSON.stringify({ ...h.cfg, permissions: { allowShell: false } }));
  const edited = readFileSync(h.path);
  await assert.rejects(client.saveRouting(context), /CONFIG_CHANGED/); assert.deepEqual(readFileSync(h.path), edited);
  await assert.rejects(exec(process.execPath, [cli, 'run', '--cwd', h.root, '--store', join(h.store, 'workspaces/local/tasks'), '--config', h.path,
    '--id', 'collision', '--prompt', 'do not run'], { env: { PATH: process.env.PATH } }), error => {
    assert.equal(error.code, 2); assert.match(error.stderr, /STORE_IN_USE/); return true;
  });
  assert.equal(h.requests.length, 0); assert.equal(readdirSync(join(h.store, 'workspaces/local/tasks')).filter(name => name === 'collision').length, 0);
});

async function remote(t) {
  const root = mkdtempSync(join(tmpdir(), 'remote-chat-')), fixture = scriptedProvider(), env = { OPERATOR_TOKEN: 't'.repeat(48) };
  const service = await createService({ directory: join(root, 'store'), workspaces: [{ id: 'audit', cwd: root, config: config() }],
    principals: [{ id: 'operator', workspaces: ['audit'], roles: ['assistant', 'reviewer'], models: ['general', 'deep'], allowModelOverride: true }],
    providerFactory: (_config, snapshot) => ({ ...fixture.provider, identity: { provider: 'fixture', id: snapshot.alias }, binding: { model: snapshot.alias } }) });
  const api = createHttpApi({ service, principals: [{ id: 'operator', tokenEnv: 'OPERATOR_TOKEN' }], env });
  const address = await api.listen(), url = `http://127.0.0.1:${address.port}`;
  t.after(async () => { await api.close(); await service.close(1000); rmSync(root, { recursive: true, force: true }); });
  return { service, fixture, api, env, url, client: () => createRemoteClient({ url, workspace: 'audit', tokenEnv: 'OPERATOR_TOKEN', env }) };
}

test('remote CLI disconnect leaves work running, reattaches context and can explicitly cancel; local options never cross HTTP', async t => {
  const h = await remote(t), args = ['--connect', h.url, '--workspace', 'audit', '--token-env', 'OPERATOR_TOKEN'];
  const p = processChat(t, args, h.env); await p.ready();
  await p.next('/model deep', record => record.model?.alias === 'deep');
  h.fixture.responses.push(input => new Promise((resolve, reject) => input.signal.addEventListener('abort', () => reject(new Error('fixture aborted')), { once: true })));
  const first = await p.next('remote work', record => record.status === 'queued');
  await until(() => h.fixture.calls.length === 1); await p.close();
  assert.equal(h.service.getExecution('operator', 'audit', first.executionId).status, 'running');
  const reattached = processChat(t, [...args, '--context', first.contextId], h.env); await reattached.ready();
  const status = await reattached.next('/status', record => record.execution);
  assert.equal(status.execution.executionId, first.executionId);
  reattached.send('/routing save'); await until(() => reattached.stderr().includes('LOCAL_ONLY'));
  await reattached.next('/cancel', record => record.status === 'cancelled'); await reattached.close();
  await assert.rejects(exec(process.execPath, [cli, 'chat', ...args, '--config', '/do-not-load.json'], { env: { PATH: process.env.PATH, ...h.env } }), error => {
    assert.equal(error.code, 2); assert.match(error.stderr, /local settings cannot be mixed/); return true;
  });
});

test('remote event stream reconnects from the last sequence with no duplicate execution or event', async t => {
  const h = await remote(t), client = h.client(), received = [], signal = new AbortController(); t.after(() => client.close());
  let complete;
  h.fixture.responses.push(input => new Promise((resolve, reject) => { complete = resolve; input.signal.addEventListener('abort', () => reject(new Error('fixture aborted')), { once: true }); }));
  const first = await client.submit({ message: 'reconnect fixture' }, 'request');
  const originalEmit = h.api.server.emit; let drops = 0;
  h.api.server.emit = function (name, ...args) {
    if (name === 'request' && args[0].url.endsWith('/events') && drops++ === 0) {
      const response = args[1], write = response.write;
      response.write = function (...parts) {
        const result = write.apply(this, parts);
        if (String(parts[0]).includes('event: accepted')) setTimeout(() => response.destroy(), 30);
        return result;
      };
    }
    return originalEmit.call(this, name, ...args);
  };
  const watching = client.watch(first.executionId, event => received.push(event), signal.signal);
  await until(() => drops >= 2 && complete); complete(answer('completed after reconnect')); await watching;
  assert.equal(received[0].type, 'accepted'); assert.equal(received.at(-1).type, 'completed');
  assert.deepEqual(received.map(event => event.seq), received.map((_, index) => index + 1));
  assert.equal(h.fixture.calls.length, 1); assert.equal((await client.executions()).length, 1);
});

test('lost acceptance responses retry one receipt and block a fresh CLI mutation until reconnection', async t => {
  const h = await remote(t), p = processChat(t, ['--connect', h.url, '--workspace', 'audit', '--token-env', 'OPERATOR_TOKEN'], h.env);
  await p.ready(); h.fixture.responses.push(answer('only once'));
  const originalEmit = h.api.server.emit, keys = [];
  h.api.server.emit = function (name, ...args) {
    if (name === 'request' && args[0].method === 'POST' && args[0].url.endsWith('/executions')) {
      keys.push(args[0].headers['idempotency-key']); const response = args[1];
      response.end = function () { this.destroy(); return this; };
    }
    return originalEmit.call(this, name, ...args);
  };
  p.send('receipt loss'); await until(() => p.stderr().includes('Request receipt:'));
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]);
  p.send('receipt loss'); await until(() => p.stderr().includes('접수 결과가 불명확'));
  const tasks = await p.next('/tasks', Array.isArray); assert.equal(tasks.length, 1);
  assert.equal(keys.length, 2); assert.equal(h.fixture.calls.length, 1); await p.close();
});
