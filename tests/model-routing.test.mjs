import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalizeConfig, validateConfig } from '../agent-host/config.ts';
import { ModelRouter } from '../agent-host/model-router.ts';
import { createHost } from '../agent-host/host.ts';
import { devProfiles } from '../packages/dev-agents/agents.ts';
import { answer, toolTurn } from './fixtures/native-provider.mjs';

function config() {
  return { schemaVersion: 2,
    providers: { local: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:1/v1/', anonymous: true } },
    models: {
      general: { provider: 'local', model: 'basic-v1', supportedThinking: ['off', 'low'], supportsTools: true },
      deep: { provider: 'local', model: 'deep-v1', thinking: 'low', supportedThinking: ['off', 'low'], supportsTools: true },
    },
    routing: { default: 'general', roles: { reviewer: 'deep' } },
    execution: { delegateConcurrency: 1, maxTurns: 6, idleTimeoutMs: 2000, executionTimeoutMs: 3000 },
  };
}
function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'model-routing-')), cwd = join(root, 'source'), directory = join(root, 'state/tasks');
  mkdirSync(cwd); t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, cwd, directory };
}

test('all loop policy dimensions honor host and delegated caps', () => {
  const value = config();
  Object.assign(value.execution, { maxToolRequests: 3, maxTotalTokens: 100, maxConcurrentTools: 2, maxCorrections: 0, noProgressTurns: 2 });
  value.execution.roles = { reviewer: { maxToolRequests: 20, maxTotalTokens: 1000, maxConcurrentTools: 10, maxCorrections: 2, noProgressTurns: 4 } };
  const router = new ModelRouter(normalizeConfig(value), devProfiles());
  const limits = router.policy({ name: 'reviewer' }, { maxToolRequests: 1, maxTotalTokens: 50 });
  assert.equal(limits.maxToolRequests, 1); assert.equal(limits.maxTotalTokens, 50);
  assert.equal(limits.maxConcurrentTools, 2); assert.equal(limits.maxCorrections, 0); assert.equal(limits.noProgressTurns, 2);
});

test('legacy configuration normalizes in memory without altering its file or object', t => {
  const h = temporary(t), input = { provider: { protocol: 'openai-chat', model: 'legacy' }, maxTurns: 7, permissions: { writeRoots: [] } };
  const path = join(h.root, 'config.json'), source = JSON.stringify(input); writeFileSync(path, source);
  const normalized = normalizeConfig(input);
  assert.equal(normalized.routing.default, 'legacy-default');
  assert.equal(normalized.execution.maxTurns, 7);
  normalized.models['legacy-default'].model = 'other';
  assert.equal(JSON.stringify(input), source); assert.equal(readFileSync(path, 'utf8'), source);
});

test('configuration rejects invalid references, mixed formats, capability claims and unknown roles before provider creation', () => {
  const cases = [
    [c => { c.provider = { protocol: 'openai-chat', model: 'legacy' }; }, /CONFIG_FORMAT_CONFLICT/],
    [c => { c.models.general.provider = 'missing'; }, /UNKNOWN_PROVIDER/],
    [c => { c.routing.default = 'missing'; }, /UNKNOWN_MODEL/],
    [c => { c.models.general.thinking = 'high'; }, /UNSUPPORTED_THINKING/],
    [c => { c.providers.local.protocol = 'anthropic'; c.models.general.supportedThinking = ['off', 'xhigh']; }, /UNSUPPORTED_THINKING/],
    [c => { c.models.general.apiKey = 'do-not-accept'; }, /Invalid configuration/],
    [c => { c.models.default = c.models.general; }, /Invalid configuration/],
    [c => { c.providers.local.baseUrl = 'https://user:secret@example.invalid/'; }, /without credentials/],
    [c => { c.execution.roles = { reviewer: { maxTurns: 0 } }; }, /Invalid configuration/],
  ];
  for (const [change, expected] of cases) { const value = config(); change(value); assert.throws(() => validateConfig(value), expected); }
  const c = config(); c.routing.roles.unknown = 'deep';
  assert.throws(() => new ModelRouter(normalizeConfig(c), devProfiles(), () => assert.fail('must remain idle')), /UNKNOWN_ROLE/);
});

test('routing follows explicit, context-role, workspace-role and default precedence and validates caller limits', () => {
  const router = new ModelRouter(normalizeConfig(config()), devProfiles(), () => assert.fail('selection is not a provider call'));
  assert.equal(router.resolve('explorer').routingSource, 'workspace-default');
  assert.equal(router.resolve('reviewer').alias, 'deep');
  assert.equal(router.resolve('reviewer').routingSource, 'workspace-role');
  const context = { roles: { reviewer: 'general' } };
  assert.equal(router.resolve('reviewer', context).routingSource, 'context-role');
  assert.equal(router.resolve('reviewer', { ...context, modelAlias: 'deep' }).routingSource, 'request');
  assert.throws(() => router.resolve('reviewer', { allowedModels: ['general'] }), /MODEL_NOT_ALLOWED/);
  assert.throws(() => router.resolve('explorer', { modelAlias: 'deep', allowModelOverride: false }), /MODEL_OVERRIDE_DENIED/);
  assert.throws(() => router.resolve('explorer', { thinking: 'high' }), /UNSUPPORTED_THINKING/);
  assert.equal(router.list({ env: {} }).length, 2);
  assert.ok(router.list().every(model => model.credentialsPresent && model.capabilityVerified === false));
});

test('role and skill policies cannot exceed host limits and are validated', () => {
  const c = config(); c.execution.roles = { worker: { maxTurns: 9, idleTimeoutMs: 500 } };
  const router = new ModelRouter(normalizeConfig(c), devProfiles());
  assert.deepEqual(router.policy({ name: 'worker', execution: { maxTurns: 4 } }, { executionTimeoutMs: 1000 }),
    { maxTurns: 6, idleTimeoutMs: 500, executionTimeoutMs: 1000 });
  assert.equal(router.policy({ name: 'reviewer', execution: { maxTurns: 2 } }).maxTurns, 2);
  assert.throws(() => router.policy({ name: 'worker' }, { maxTurns: -1 }), /Invalid execution policy/);
});

test('one delegation batch uses different role models while preserving the shared concurrency limit', async t => {
  const h = temporary(t), c = config(), calls = [];
  let activeChildren = 0, peak = 0;
  const providerFactory = cfg => ({ identity: { provider: cfg.protocol, id: cfg.model }, binding: { model: cfg.model },
    async complete(input) {
      calls.push({ model: cfg.model, input });
      if (input.system.includes('user-facing agent')) {
        if (!input.messages.some(m => m.role === 'assistant')) return toolTurn('agent_run', { tasks: [
          { id: 'explore', agent: 'explorer', task: 'Find the source entry point' },
          { id: 'review', agent: 'reviewer', task: 'Independently review the scope' },
        ] }, 'delegate');
        return answer('Collected');
      }
      activeChildren++; peak = Math.max(peak, activeChildren);
      try { await new Promise(resolve => setTimeout(resolve, 25)); return answer(cfg.model); }
      finally { activeChildren--; }
    },
  });
  const host = await createHost({ ...h, config: c, providerFactory });
  assert.equal(calls.length, 0);
  const result = await host.run('parent', 'Root context', { modelAlias: 'deep' });
  assert.equal(result.status, 'completed', result.error); assert.equal(peak, 1);
  assert.equal(calls.filter(call => call.input.system.includes('user-facing agent')).every(call => call.model === 'deep-v1'), true);
  const explore = JSON.parse(readFileSync(join(h.directory, 'parent/delegates/explore/task.json'), 'utf8'));
  const review = JSON.parse(readFileSync(join(h.directory, 'parent/delegates/review/task.json'), 'utf8'));
  assert.equal(explore.selection.alias, 'general'); assert.equal(review.selection.alias, 'deep');
  assert.equal(explore.version, 3); assert.equal(review.calls[0].result.status, 'completed');
  assert.deepEqual(calls.find(call => call.model === 'basic-v1').input.messages, [{ role: 'user', content: 'Find the source entry point' }]);
});

test('stored snapshots keep the original endpoint and model after alias changes, with no replay', async t => {
  const h = temporary(t), seen = [];
  const providerFactory = cfg => ({ identity: { provider: cfg.protocol, id: cfg.model }, binding: { model: cfg.model, endpoint: cfg.baseUrl },
    async complete(input) { seen.push({ cfg: structuredClone(cfg), input }); return answer(cfg.model); },
  });
  const first = await createHost({ ...h, config: config(), providerFactory });
  await first.run('pinned', 'first', {}, 'reviewer');
  const before = first.runtime.inspect('pinned');
  const changed = config(); changed.models.deep.model = 'new-deep'; changed.providers.local.baseUrl = 'http://127.0.0.1:2/v1/';
  const reopened = await createHost({ ...h, config: changed, providerFactory });
  const result = await reopened.continue('pinned', 'next', 'follow-up');
  assert.equal(result.status, 'completed', result.error); assert.equal(result.output, 'deep-v1');
  assert.equal(seen.at(-1).cfg.baseUrl, 'http://127.0.0.1:1/v1/');
  assert.deepEqual(reopened.runtime.inspect('pinned').calls[0], before.calls[0]);
  assert.equal((await reopened.continue('pinned', 'next', 'follow-up')).reused, true); assert.equal(seen.length, 2);
  await assert.rejects(reopened.continue('pinned', 'different', 'follow-up', { modelAlias: 'general' }), /MODEL_SWITCH_REQUIRED/);
  assert.equal(seen.length, 2);
});

test('a role turn limit is enforced during tool follow-ups and does not affect another role', async t => {
  const h = temporary(t), c = config(); c.execution.roles = { explorer: { maxTurns: 1 } };
  const seen = [];
  const host = await createHost({ ...h, config: c, providerFactory: cfg => ({
    identity: { provider: cfg.protocol, id: cfg.model }, binding: { model: cfg.model },
    async complete(input) { seen.push(input); return !input.messages.some(message => message.role === 'assistant') ? toolTurn('ls', {}, 'ls') : answer('done'); },
  }) });
  const stopped = await host.run('limited', 'look around', {}, 'explorer');
  assert.equal(stopped.status, 'failed'); assert.equal(stopped.error, 'turn limit'); assert.equal(seen.length, 1);
  const completed = await host.run('review', 'look around', {}, 'reviewer');
  assert.equal(completed.status, 'completed', completed.error); assert.equal(seen.length, 3);
});

test('unsupported tools fail before calling a provider and tampered snapshots are rejected', async t => {
  const h = temporary(t), c = config(); c.models.general.supportsTools = false;
  const host = await createHost({ ...h, config: c, providerFactory: () => assert.fail('must not create a provider') });
  await assert.rejects(host.run('one', 'read source', {}, 'explorer'), /TOOLS_UNSUPPORTED/);
  const router = new ModelRouter(normalizeConfig(config()), devProfiles());
  const snapshot = router.resolve('reviewer'); snapshot.config.model = 'tampered';
  assert.throws(() => router.restore(snapshot), /INVALID_SNAPSHOT/);
});
