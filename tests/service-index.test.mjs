import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createService } from '../agent-host/service.ts';
import { answer, scriptedProvider } from './fixtures/native-provider.mjs';

const config = { packages: [], schemaVersion: 2,
  providers: { fixture: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/v1/', anonymous: true } },
  models: { fixture: { provider: 'fixture', model: 'local', thinking: 'off', supportedThinking: ['off'], supportsTools: true } },
  routing: { default: 'fixture' } };

test('startup handles completed output history larger than the process heap without replay', { timeout: 60000 }, async t => {
  const root = fs.mkdtempSync(join(tmpdir(), 'service-small-heap-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { stdout } = await promisify(execFile)(process.execPath,
    ['--max-old-space-size=128', fileURLToPath(new URL('./fixtures/service-memory.mjs', import.meta.url)), root],
    { timeout: 55000, maxBuffer: 128 * 1024 });
  assert.match(stdout, /bounded-history-startup-ok/);
});

async function history(t, size) {
  const root = fs.mkdtempSync(join(tmpdir(), 'service-history-'));
  const fixture = scriptedProvider([answer('fixture result')]);
  const options = { directory: join(root, 'store'), workspaces: [{ id: 'audit', cwd: root, config }],
    principals: ['alice', 'bob'].map(id => ({ id, workspaces: ['audit'], roles: ['assistant'], models: ['fixture'], allowModelOverride: true })),
    providerFactory: () => fixture.provider };
  let service;
  t.after(async () => { await service?.close(100); fs.rmSync(root, { recursive: true, force: true }); });
  service = await createService(options);
  const seed = await service.submit('alice', 'audit', { message: 'local history fixture' }, 'seed');
  const deadline = Date.now() + 5000;
  while (service.getExecution('alice', 'audit', seed.executionId).status !== 'completed') {
    assert.ok(Date.now() < deadline); await sleep(5);
  }
  await service.close();
  const tasks = join(options.directory, 'workspaces/audit/tasks'), contexts = join(options.directory, 'workspaces/audit/contexts');
  const task = fs.readFileSync(join(tasks, seed.segmentId, 'task.json'), 'utf8');
  const context = fs.readFileSync(join(contexts, seed.contextId + '.json'), 'utf8');
  const journal = fs.readFileSync(join(tasks, seed.segmentId, 'conversation.jsonl'), 'utf8');
  for (let i = 0; i < size; i++) {
    const segmentId = `seg_fixture_${i}`, contextId = `ctx_fixture_${i}`, executionId = `exec_fixture_${i}`;
    const replace = value => value.replaceAll(seed.segmentId, segmentId).replaceAll(seed.contextId, contextId).replaceAll(seed.executionId, executionId);
    const record = JSON.parse(replace(task));
    record.calls[0].execution.idempotencyKey = `history-${i}`;
    record.calls[0].result.output = 'fixture history '.repeat(4096);
    fs.mkdirSync(join(tasks, segmentId));
    fs.writeFileSync(join(tasks, segmentId, 'task.json'), JSON.stringify(record));
    fs.writeFileSync(join(tasks, segmentId, 'conversation.jsonl'), replace(journal));
    fs.writeFileSync(join(contexts, contextId + '.json'), replace(context));
  }
  service = await createService(options);
  return { root, tasks, seed, fixture, get service() { return service; }, async restart() {
    await service.close(); service = await createService(options);
  } };
}

function countTaskReads(t) {
  const original = fs.readFileSync, reads = [];
  fs.readFileSync = function(path, ...args) {
    if (String(path).endsWith('/task.json')) reads.push(String(path));
    return original.call(this, path, ...args);
  };
  syncBuiltinESMExports();
  const restore = () => { fs.readFileSync = original; syncBuiltinESMExports(); };
  t.after(restore);
  return { reads, restore };
}

test('polling and idle scheduling do not reread completed history; restart preserves results and idempotency', async t => {
  const h = await history(t, 1000), counter = countTaskReads(t);
  try {
    for (let i = 0; i < 5; i++) assert.equal(h.service.getExecution('alice', 'audit', h.seed.executionId).output, 'fixture result');
    assert.ok(counter.reads.length <= 15, 'status polling must read only the selected segment');
    assert.ok(counter.reads.every(path => path.includes(h.seed.segmentId)));
    counter.reads.length = 0;
    h.service.wake(); await sleep(1100);
    assert.equal(counter.reads.length, 0, 'idle scheduler must not read completed history');
    assert.throws(() => h.service.getExecution('bob', 'audit', h.seed.executionId), /NOT_FOUND/);
    assert.equal(counter.reads.length, 0, 'wrong owner must not load another principal\'s result');
    const reused = await h.service.submit('alice', 'audit', { message: 'local history fixture' }, 'seed');
    assert.equal(reused.executionId, h.seed.executionId); assert.equal(reused.reused, true);
    assert.ok(counter.reads.every(path => path.includes(h.seed.segmentId)));
    assert.equal(h.fixture.calls.length, 1);
  } finally { counter.restore(); }
  await h.restart();
  assert.equal(h.service.getExecution('alice', 'audit', h.seed.executionId).status, 'completed');
  assert.equal((await h.service.submit('alice', 'audit', { message: 'local history fixture' }, 'seed')).executionId, h.seed.executionId);
  assert.equal(h.fixture.calls.length, 1, 'restart must not replay historical work');
  h.fixture.responses.push(answer('new result'));
  const fresh = await h.service.submit('alice', 'audit', { message: 'new work' }, 'fresh');
  const deadline = Date.now() + 5000;
  while (h.service.getExecution('alice', 'audit', fresh.executionId).status !== 'completed') {
    assert.ok(Date.now() < deadline); await sleep(5);
  }
  assert.equal(h.service.getExecution('alice', 'audit', fresh.executionId).output, 'new result');
  assert.equal(h.service.listExecutions('alice', 'audit', { status: 'running' }).length, 0);
});

test('indexed lookup still rejects missing or corrupt selected records and duplicate execution IDs on startup', async t => {
  const h = await history(t, 1), target = join(h.tasks, h.seed.segmentId, 'task.json');
  const original = fs.readFileSync(target, 'utf8');
  fs.writeFileSync(target, 'corrupt');
  assert.throws(() => h.service.getExecution('alice', 'audit', h.seed.executionId));
  fs.rmSync(target);
  assert.throws(() => h.service.getExecution('alice', 'audit', h.seed.executionId), /EXECUTION_RECORD_CORRUPT/);
  fs.writeFileSync(target, original);
  const duplicatePath = join(h.tasks, 'seg_fixture_0/task.json'), duplicate = JSON.parse(fs.readFileSync(duplicatePath, 'utf8'));
  duplicate.calls[0].requestId = duplicate.calls[0].execution.executionId = h.seed.executionId;
  duplicate.calls[0].result.requestId = h.seed.executionId;
  fs.writeFileSync(duplicatePath, JSON.stringify(duplicate));
  await assert.rejects(h.restart(), /EXECUTION_RECORD_CORRUPT/);
});
