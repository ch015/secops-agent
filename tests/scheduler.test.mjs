import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Scheduler, Semaphore } from '../agent-runtime/scheduler.ts';

test('scheduler rotates callers while preserving each caller’s order and root concurrency', async t => {
  const order = [], pending = ['a1', 'a2', 'b1', 'b2'];
  let active = 0, maximum = 0;
  const scheduler = new Scheduler({ concurrency: 1, maintain() {}, entries: () => pending.map((id, index) => ({
    id, principalId: id[0], queuedAt: String(index), interrupt() {},
    async run() {
      pending.splice(pending.indexOf(id), 1); order.push(id);
      maximum = Math.max(maximum, ++active); await sleep(5); active--;
    },
  })) });
  t.after(() => scheduler.drain(1000));
  scheduler.wake();
  const deadline = Date.now() + 2000;
  while ((pending.length || scheduler.running) && Date.now() < deadline) await sleep(5);
  assert.deepEqual(order, ['a1', 'b1', 'a2', 'b2']);
  assert.equal(maximum, 1);
});

test('cancelled resource waiters never acquire a slot or block the following request', async () => {
  const slots = new Semaphore(1), first = new AbortController(), cancelled = new AbortController(), next = new AbortController();
  let release, entered = false;
  const held = slots.use(first.signal, () => new Promise(resolve => { release = resolve; }));
  const dropped = slots.use(cancelled.signal, async () => { assert.fail('cancelled waiter ran'); });
  const following = slots.use(next.signal, async () => { entered = true; });
  cancelled.abort(new Error('cancelled'));
  await assert.rejects(dropped, /cancelled/);
  assert.equal(entered, false);
  release(); await held; await following;
  assert.deepEqual(slots.usage, { active: 0, waiting: 0, limit: 1 });
});

test('draining preserves pending entries and interrupts only executions that exceed the grace period', async () => {
  let end;
  const pending = ['running', 'queued'], interrupted = [];
  const scheduler = new Scheduler({ concurrency: 1, maintain() {}, entries: () => pending.map(id => ({
    id, principalId: 'a', queuedAt: id, interrupt() { interrupted.push(id); end(); },
    async run() { pending.splice(pending.indexOf(id), 1); await new Promise(resolve => { end = resolve; }); },
  })) });
  scheduler.wake(); await sleep(5);
  assert.equal(await scheduler.drain(10), false);
  await scheduler.drain(1000);
  assert.deepEqual(interrupted, ['queued']); // Ordering is lexical when accepted times match this fixture.
  assert.deepEqual(pending, ['running']);
});
