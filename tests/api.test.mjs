import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createService } from '../agent-host/service.ts';
import { createHttpApi } from '../agent-host/api/server.ts';
import { createAuthenticator } from '../agent-host/api/auth.ts';
import { answer, toolTurn, scriptedProvider } from './fixtures/native-provider.mjs';

const env = { ALICE_TOKEN: 'a'.repeat(48), BOB_TOKEN: 'b'.repeat(48) };
const config = { schemaVersion: 2, providers: { fixture: { protocol: 'openai-chat', anonymous: true, baseUrl: 'http://127.0.0.1:9/' } },
  models: Object.fromEntries(['general', 'deep'].map(alias => [alias, { provider: 'fixture', model: alias, supportedThinking: ['off'], supportsTools: true }])), routing: { default: 'general' } };
async function harness(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'api-')), fixture = scriptedProvider(), logs = [];
  const service = await createService({ directory: join(root, 'state'), workspaces: [{ id: 'audit', cwd: root, config }],
    principals: ['alice', 'bob'].map(id => ({ id, workspaces: ['audit'], roles: ['assistant', 'explorer'], models: ['general', 'deep'], allowModelOverride: id === 'alice' })),
    providerFactory: () => fixture.provider, ...options });
  const api = createHttpApi({ service, principals: [{ id: 'alice', tokenEnv: 'ALICE_TOKEN' }, { id: 'bob', tokenEnv: 'BOB_TOKEN' }], env, log: entry => logs.push(entry) });
  const address = await api.listen(), base = `http://127.0.0.1:${address.port}`;
  t.after(async () => { await Promise.all([api.close(), service.close(500)]); rmSync(root, { recursive: true, force: true }); });
  async function request(path, data, { method = data === undefined ? 'GET' : 'POST', principal = 'alice', key, headers = {} } = {}) {
    const response = await fetch(base + path, { method, headers: { ...(principal ? { authorization: `Bearer ${env[principal.toUpperCase() + '_TOKEN']}` } : {}),
      ...(data === undefined ? {} : { 'content-type': 'application/json' }), ...(key ? { 'idempotency-key': key } : {}), ...headers },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    return { status: response.status, headers: response.headers, data: await response.json() };
  }
  async function wait(id, status = 'completed') {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const value = service.getExecution('alice', 'audit', id);
      if (value.status === status) return value;
      await sleep(5);
    }
    assert.fail(JSON.stringify(service.getExecution('alice', 'audit', id)));
  }
  return { root, service, api, fixture, request, base, wait, logs };
}
const prefix = '/v1/workspaces/audit';

test('HTTP results and SSE mask credential data while retaining execution identity', async t => {
  const h = await harness(t), key = 'AKIA' + 'AB' + 'C'.repeat(10) + 'WXYZ';
  const secret = 'fixture-api-private-secret';
  h.fixture.responses.push(answer(JSON.stringify({ accessKeyId: key, secretAccessKey: secret })));
  const submitted = (await h.request(prefix + '/executions', { message: `Investigate ${key}` }, { key: 'sensitive' })).data;
  await h.wait(submitted.executionId);
  const result = (await h.request(`${prefix}/executions/${submitted.executionId}`)).data;
  assert.equal(result.executionId, submitted.executionId);
  assert.deepEqual(JSON.parse(result.output), { accessKeyId: 'AKIAAB**********WXYZ', secretAccessKey: '[REDACTED]' });
  const events = await fetch(h.base + `${prefix}/executions/${submitted.executionId}/events`, {
    headers: { authorization: `Bearer ${env.ALICE_TOKEN}` } });
  const text = await events.text(); assert.ok(text.includes('completed'));
  assert.ok(!text.includes(key)); assert.ok(!text.includes(secret));
});

test('API authenticates callers, exposes no workspace paths, and validates strict bounded requests before execution', async t => {
  const h = await harness(t, { autoStart: false });
  assert.equal((await h.request('/health/ready', undefined, { principal: null })).status, 200);
  assert.equal((await h.request('/v1/workspaces', undefined, { principal: null })).status, 401);
  const workspaces = await h.request('/v1/workspaces'); assert.deepEqual(workspaces.data, { items: [{ id: 'audit', displayName: 'audit' }] });
  assert.equal((await h.request(prefix + '/models')).data.items.length, 2);
  const roles = await h.request(prefix + '/roles'); assert.equal(roles.data.items[0].role, 'assistant');
  for (const [data, key, status, code] of [
    [{ message: 'test', cwd: '/unauthorized' }, 'unknown', 400, 'UNKNOWN_FIELD'],
    [{ message: 'test' }, undefined, 400, 'INVALID_IDEMPOTENCY_KEY'],
    [{ message: 'test', contextId: 'ctx_missing' }, 'revision', 400, 'INVALID_REQUEST'],
    [{ message: 'a'.repeat(100001) }, 'message', 400, 'INVALID_REQUEST'],
    [{ message: 'a'.repeat(1024 * 1024) }, 'body', 413, 'REQUEST_TOO_LARGE'],
  ]) {
    const result = await h.request(prefix + '/executions', data, { key });
    assert.equal(result.status, status); assert.equal(result.data.error.code, code); assert.deepEqual(result.data.error.details, {});
  }
  assert.equal((await h.request(prefix + '/contexts', { modelAlias: 'deep' }, { key: 'override', principal: 'bob' })).status, 403);
  assert.equal(h.fixture.calls.length, 0);
  const chunked = new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('{"message":"' + 'x'.repeat(1024 * 1024) + '"}')); controller.close();
  } });
  const large = await fetch(h.base + prefix + '/executions', { method: 'POST', duplex: 'half', body: chunked,
    headers: { authorization: `Bearer ${env.ALICE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': 'chunked' } });
  assert.equal(large.status, 413); assert.equal((await large.json()).error.code, 'REQUEST_TOO_LARGE');
  assert.ok(h.logs.every(entry => Object.keys(entry).sort().join(',') === 'durationMs,method,requestId,route,status'));
  assert.ok(h.logs.every(entry => ['health_live', 'health_ready', 'api', 'unmatched'].includes(entry.route)));
  assert.throws(() => createAuthenticator([{ id: 'alice', tokenEnv: 'MISSING' }], {}), /AUTH_TOKEN_UNAVAILABLE/);
  assert.throws(() => createAuthenticator([{ id: 'alice', tokenEnv: 'ALICE_TOKEN' }, { id: 'bob', tokenEnv: 'ALICE_TOKEN' }], env), /INVALID_AUTH_CONFIG/);
});

test('HTTP acceptance is durable and asynchronous; dedup, revision, caller ownership, and cursor filters compose', async t => {
  const h = await harness(t, { autoStart: false });
  const first = await h.request(prefix + '/executions', { message: 'one' }, { key: 'one' });
  assert.equal(first.status, 202); assert.equal(first.data.status, 'queued');
  const duplicate = await h.request(prefix + '/executions', { message: 'one' }, { key: 'one' });
  assert.equal(duplicate.data.executionId, first.data.executionId); assert.equal(duplicate.data.reused, true);
  assert.equal((await h.request(prefix + '/executions', { message: 'changed' }, { key: 'one' })).status, 409);
  assert.equal((await h.request(`${prefix}/executions/${first.data.executionId}`, undefined, { principal: 'bob' })).status, 404);
  assert.equal((await h.request(`${prefix}/executions/${first.data.executionId}/cancel`, {}, { principal: 'bob', key: 'cancel' })).status, 404);
  assert.equal((await h.request(`${prefix}/contexts/${first.data.contextId}/routing`, { roles: { explorer: 'deep' }, expectedRevision: 1 }, { method: 'PATCH', key: 'stale' })).status, 409);
  await h.request(prefix + '/executions', { message: 'two' }, { key: 'two' });
  await h.request(prefix + '/executions', { message: 'three' }, { key: 'three' });
  const page = await h.request(prefix + '/executions?limit=1'); assert.equal(page.data.items.length, 1); assert.ok(page.data.nextCursor);
  const cursor = encodeURIComponent(page.data.nextCursor);
  const next = await h.request(prefix + `/executions?limit=1&cursor=${cursor}`); assert.notEqual(next.data.items[0].executionId, page.data.items[0].executionId);
  assert.equal((await h.request(prefix + `/executions?status=queued&cursor=${cursor}`)).status, 409);
  assert.equal((await h.request(prefix + `/executions?cursor=${cursor}`, undefined, { principal: 'bob' })).status, 409);
  assert.equal((await h.request(prefix + '/executions?limit=101')).status, 400);
  assert.equal((await h.request(`${prefix}/executions/${first.data.executionId}/cancel`, {}, { key: 'cancel' })).status, 202);
  const retry = await h.request(prefix + '/executions', { message: 'one' }, { key: 'one' });
  assert.equal(retry.status, 200); assert.equal(retry.data.status, 'cancelled'); assert.equal(h.fixture.calls.length, 0);
});

test('SSE survives client disconnection and replays durable events after Last-Event-ID', async t => {
  const h = await harness(t);
  let complete;
  h.fixture.responses.push(input => new Promise((resolve, reject) => { complete = resolve; input.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); }));
  const accepted = await h.request(prefix + '/executions', { message: 'work' }, { key: 'work' });
  const id = accepted.data.executionId; await h.wait(id, 'running');
  while (!complete) await sleep(5);
  const controller = new AbortController();
  const stream = await fetch(`${h.base}${prefix}/executions/${id}/events`, { headers: { authorization: `Bearer ${env.ALICE_TOKEN}` }, signal: controller.signal });
  const reader = stream.body.getReader(); const chunk = new TextDecoder().decode((await reader.read()).value);
  assert.ok(chunk.includes(`id: ${id}:1`)); assert.match(chunk, /"sequence":1/); assert.match(chunk, /event: accepted/);
  controller.abort(); await reader.cancel().catch(() => {});
  assert.equal(h.service.getExecution('alice', 'audit', id).status, 'running');
  complete(answer('done')); await h.wait(id);
  const replay = await fetch(`${h.base}${prefix}/executions/${id}/events`, { headers: { authorization: `Bearer ${env.ALICE_TOKEN}`, 'last-event-id': `${id}:1` } });
  const text = await replay.text(); assert.doesNotMatch(text, /event: accepted/); assert.match(text, /event: completed/);
  for (const cursor of [`other:1`, `${id}:20001`, `${id}:-1`]) assert.equal((await h.request(`${prefix}/executions/${id}/events`, undefined, { headers: { 'last-event-id': cursor } })).status, 409);
  assert.equal((await h.request(`${prefix}/executions/${id}/events`, undefined, { principal: 'bob' })).status, 404);
  assert.equal(h.fixture.calls.length, 1);
});

test('SSE output backpressure closes only the slow subscription', async t => {
  const h = await harness(t, { autoStart: false });
  const execution = await h.service.submit('alice', 'audit', { message: 'queued' }, 'slow');
  // A replay fixture isolates the HTTP buffer limit; durable replay itself is
  // covered above using the real task store and interrupted client connection.
  h.service.events = () => Array.from({ length: 3000 }, (_, index) => ({ seq: index + 1, type: 'input.required', at: new Date().toISOString(), data: { message: 'x'.repeat(8000) } }));
  let disconnected = false;
  try {
    const response = await fetch(`${h.base}${prefix}/executions/${execution.executionId}/events`, {
      headers: { authorization: `Bearer ${env.ALICE_TOKEN}` }, signal: AbortSignal.timeout(5000),
    });
    await response.text();
  } catch (error) { assert.notEqual(error.name, 'TimeoutError'); disconnected = true; }
  assert.equal(disconnected, true);
  assert.equal(h.service.getExecution('alice', 'audit', execution.executionId).status, 'queued');
  assert.equal(h.fixture.calls.length, 0);
});

test('HTTP input resume, context routing and model switching use the common execution service', async t => {
  const h = await harness(t);
  h.fixture.responses.push(toolTurn('request_input', { message: 'Scope?', fields: [{ name: 'scope', label: 'Scope', type: 'string', required: true }] }), answer('resumed'), answer('new model'));
  const accepted = (await h.request(prefix + '/executions', { message: 'ask scope' }, { key: 'ask' })).data;
  const waiting = await h.wait(accepted.executionId, 'input_required');
  const path = `${prefix}/executions/${accepted.executionId}/input`;
  assert.equal((await h.request(path, { inputRequestId: waiting.inputRequest.id, answers: { scope: 1 } }, { key: 'bad' })).status, 400);
  assert.equal((await h.request(path, { inputRequestId: waiting.inputRequest.id, answers: { scope: 'src' } }, { key: 'answer' })).status, 202);
  await h.wait(accepted.executionId);
  const routing = await h.request(`${prefix}/contexts/${accepted.contextId}/routing`, { roles: { explorer: 'deep' }, expectedRevision: accepted.contextRevision }, { method: 'PATCH', key: 'routing' });
  assert.equal(routing.status, 200); assert.equal(routing.data.routing.explorer, 'deep');
  const switched = await h.request(`${prefix}/contexts/${accepted.contextId}/model`, { modelAlias: 'deep', expectedRevision: routing.data.revision }, { key: 'model' });
  assert.equal(switched.status, 200); assert.equal(switched.data.model.alias, 'deep');
  assert.equal(h.fixture.calls.length, 2);
  const followup = await h.request(prefix + '/executions', { contextId: accepted.contextId, contextRevision: switched.data.revision, message: 'continue' }, { key: 'followup' });
  await h.wait(followup.data.executionId); assert.equal(h.fixture.calls.length, 3);
});

test('artifact HTTP downloads enforce caller ownership and return the registered version', async t => {
  const h = await harness(t), context = await h.service.createContext('alice', 'audit', {}, 'artifact-context');
  const output = join(h.root, 'artifacts/audit/principals/alice/contexts', context.contextId), source = join(output, 'report.txt');
  mkdirSync(output, { recursive: true }); writeFileSync(source, 'immutable text');
  h.fixture.responses.push(toolTurn('artifact_register', { path: source, name: '진단 초안.txt', mediaType: 'text/plain' }), answer('registered'));
  const accepted = (await h.request(prefix + '/executions', { message: 'register', contextId: context.contextId, contextRevision: context.revision }, { key: 'artifact' })).data;
  const completed = await h.wait(accepted.executionId), artifact = completed.artifacts[0]; writeFileSync(source, 'updated');
  const path = `${prefix}/executions/${accepted.executionId}/artifacts/${artifact.id}`;
  assert.equal((await h.request(path, undefined, { principal: 'bob' })).status, 404);
  const response = await fetch(h.base + path, { headers: { authorization: `Bearer ${env.ALICE_TOKEN}` } });
  assert.equal(response.status, 200); assert.equal(await response.text(), 'immutable text');
  assert.match(response.headers.get('content-disposition'), /attachment;/); assert.equal(response.headers.get('etag'), `"${artifact.sha256}"`);
});

test('failed execution errors do not expose raw provider errors, tokens, or private paths', async t => {
  const h = await harness(t);
  h.fixture.responses.push(() => { throw new Error(`${h.root}/state/private provider token ${env.ALICE_TOKEN}`); });
  const submitted = (await h.request(prefix + '/executions', { message: 'fail' }, { key: 'fail' })).data;
  await h.wait(submitted.executionId, 'failed');
  const result = await h.request(`${prefix}/executions/${submitted.executionId}`);
  assert.equal(result.status, 200); assert.equal(result.data.error, 'EXECUTION_FAILED');
  assert.ok(!JSON.stringify(result).includes(h.root)); assert.ok(!JSON.stringify(result).includes(env.ALICE_TOKEN));
  const response = await fetch(`${h.base}${prefix}/executions/${submitted.executionId}/events`, { headers: { authorization: `Bearer ${env.ALICE_TOKEN}` } });
  const events = await response.text(); assert.ok(!events.includes(h.root)); assert.ok(!events.includes(env.ALICE_TOKEN));
});
