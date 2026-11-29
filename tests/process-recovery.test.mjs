import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/crash-worker.mjs', import.meta.url));

function worker(directory, mode, crashPoint) {
  const child = fork(fixture, [directory, mode, crashPoint], {
    execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: { PATH: process.env.PATH },
  });
  let stderr = '';
  child.stderr.on('data', (part) => { stderr += part; });
  const exited = once(child, 'exit');
  const message = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`Fixture timeout: ${stderr}`)); }, 15_000);
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('message', (value) => { clearTimeout(timeout); resolve(value); });
    child.once('exit', (code, signal) => { clearTimeout(timeout); reject(new Error(`Fixture exited before message: ${code}/${signal}: ${stderr}`)); });
  });
  return { child, exited, message };
}

for (const crashPoint of ['after-tool', 'during-tool']) {
  test(`SIGKILL ${crashPoint} does not replay effects or lose completed task results`, { timeout: 30_000 }, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'isekai-crash-'));
    const children = [];
    t.after(async () => {
      for (const { child } of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
      await Promise.all(children.map(({ exited }) => exited));
      rmSync(directory, { recursive: true, force: true });
    });
    const initial = worker(directory, 'initial', crashPoint);
    children.push(initial);
    const ready = await initial.message;
    assert.equal(ready.type, 'ready');
    assert.equal(readFileSync(join(directory, 'effects.txt'), 'utf8'), 'effect\n');
    const transcriptBefore = readFileSync(ready.sessionFile, 'utf8');
    const completeBefore = readFileSync(join(directory, 'tasks/completed/task.json'), 'utf8');
    initial.child.kill('SIGKILL');
    assert.deepEqual(await initial.exited, [null, 'SIGKILL']);

    const recovered = worker(directory, 'recover', crashPoint);
    children.push(recovered);
    const result = await recovered.message;
    assert.deepEqual(await recovered.exited, [0, null]);
    assert.equal(result.type, 'recovered');
    assert.equal(result.listed.find((task) => task.id === 'interrupted').status, 'interrupted');
    assert.deepEqual(result.reused.map((task) => task.status), ['completed', 'interrupted']);
    assert.equal(result.callsBeforeContinuation, 0);
    assert.equal(result.callsAfterContinuation, 1);
    assert.equal(result.result.status, 'completed', result.result.error);
    assert.equal(result.result.usageComplete, false);
    assert.equal(result.result.sessionFile, ready.sessionFile);
    const record = JSON.parse(readFileSync(join(directory, 'tasks/interrupted/task.json'), 'utf8'));
    assert.equal(record.calls[0].result.status, 'interrupted');
    assert.equal(record.calls[1].result.status, 'completed');
    assert.equal(readFileSync(join(directory, 'effects.txt'), 'utf8'), 'effect\n');
    assert.equal(readFileSync(join(directory, 'tasks/completed/task.json'), 'utf8'), completeBefore);
    assert.ok(readFileSync(ready.sessionFile, 'utf8').startsWith(transcriptBefore));
    assert.ok(result.seenMessages.some((message) => message.role === 'assistant' && message.toolCalls?.length));
    if (crashPoint === 'during-tool') assert.ok(result.seenMessages.some(message => message.role === 'tool' && /UNKNOWN/.test(message.content)));
    assert.equal(existsSync(join(directory, 'tasks/interrupted/owner.lock')), false);
  });
}
