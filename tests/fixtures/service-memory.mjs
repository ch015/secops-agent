import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createService } from '../../agent-host/service.ts';
import { answer, scriptedProvider } from './native-provider.mjs';

// Invoked in a separate, small-heap process. Only local records and a fake model.
const root = process.argv[2];
const fixture = scriptedProvider([answer('seed result')]);
const config = { packages: [], schemaVersion: 2,
  providers: { fixture: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/v1/', anonymous: true } },
  models: { fixture: { provider: 'fixture', model: 'local', thinking: 'off', supportedThinking: ['off'], supportsTools: true } },
  routing: { default: 'fixture' } };
const options = { directory: join(root, 'store'), workspaces: [{ id: 'audit', cwd: root, config }],
  principals: [{ id: 'alice', workspaces: ['audit'], roles: ['assistant'], models: ['fixture'], allowModelOverride: false }],
  providerFactory: () => fixture.provider };
let service = await createService(options);
const seed = await service.submit('alice', 'audit', { message: 'memory fixture' }, 'seed');
const deadline = Date.now() + 5000;
while (service.getExecution('alice', 'audit', seed.executionId).status !== 'completed') {
  assert.ok(Date.now() < deadline); await sleep(5);
}
await service.close();
const tasks = join(options.directory, 'workspaces/audit/tasks'), contexts = join(options.directory, 'workspaces/audit/contexts');
const task = readFileSync(join(tasks, seed.segmentId, 'task.json'), 'utf8');
const context = readFileSync(join(contexts, seed.contextId + '.json'), 'utf8');
const journal = readFileSync(join(tasks, seed.segmentId, 'conversation.jsonl'), 'utf8');
for (let i = 0; i < 160; i++) {
  const segmentId = `seg_memory_${i}`, contextId = `ctx_memory_${i}`, executionId = `exec_memory_${i}`;
  const replace = value => value.replaceAll(seed.segmentId, segmentId).replaceAll(seed.contextId, contextId).replaceAll(seed.executionId, executionId);
  const record = JSON.parse(replace(task));
  record.calls[0].execution.idempotencyKey = `history-${i}`;
  record.calls[0].result.output = 'x'.repeat(1024 * 1024);
  mkdirSync(join(tasks, segmentId));
  writeFileSync(join(tasks, segmentId, 'task.json'), JSON.stringify(record));
  writeFileSync(join(tasks, segmentId, 'conversation.jsonl'), replace(journal));
  writeFileSync(join(contexts, contextId + '.json'), replace(context));
}
service = await createService(options);
try {
  assert.equal(service.getExecution('alice', 'audit', 'exec_memory_159').output.length, 1024 * 1024);
  assert.equal(service.getExecution('alice', 'audit', seed.executionId).output, 'seed result');
  assert.equal((await service.submit('alice', 'audit', { message: 'memory fixture' }, 'seed')).executionId, seed.executionId);
  assert.equal(fixture.calls.length, 1, 'startup must not replay completed work');
  process.stdout.write('bounded-history-startup-ok\n');
} finally { await service.close(); }
