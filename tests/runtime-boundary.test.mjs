import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { ToolError } from '../agent-runtime/native/types.ts';
import { createNativeBackend } from '../agent-runtime/native/session.ts';
import { readJournal, nativeJournalHeader } from '../agent-runtime/native/journal.ts';
import { profilePrompt } from '../agent-runtime/profiles.ts';
import { failureDiagnostic, safeDiagnostic } from '../agent-runtime/diagnostics.ts';
import { devProfiles } from '../packages/dev-agents/agents.ts';
import { createHost } from '../agent-host/host.ts';
import { answer, scriptedProvider, toolTurn } from './fixtures/native-provider.mjs';

const receipt = { complete: true, tokens: { total: 10 } };
const done = content => answer(content, receipt);
const batch = (...names) => ({ ...toolTurn(names[0], {}), usage: receipt,
  message: { role: 'assistant', content: '', toolCalls: names.map((name, i) => ({ id: `${name}-${i}`, name, arguments: '{}' })) } });
const tool = (name, execute, extra = {}) => ({ name, description: name, parameters: { type: 'object', additionalProperties: false }, execute, ...extra });
const guard = () => ({ binding: { fixture: true }, create: () => ({
  prepareTool: () => invoke => invoke(), finalize: value => value, incomplete: () => 'unfinished',
}) });
async function harness(t, responses, options = {}, requestOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'runtime-boundary-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = scriptedProvider(responses);
  const backend = createNativeBackend({ provider: fixture.provider, policy: {}, tools: [], ...options });
  const request = { directory, cwd: directory, systemPrompt: 'Return the requested result.', thinking: 'off',
    allowedTools: (options.tools ?? []).map(item => item.name), executionId: 'exec-one', ...requestOptions };
  const prepared = await backend.prepare(request), session = await prepared.open();
  t.after(() => session.dispose());
  return { ...fixture, backend, request, prepared, session, directory };
}

test('generic roles have neutral prompts; development guidance stays in its package', () => {
  const prompt = profilePrompt({ name: 'translator', description: 'Translate', instructions: 'Translate the supplied text.', tools: [] });
  assert.doesNotMatch(prompt, /shared workspace|changed files|investigation|assessment|evidence/i);
  assert.match(profilePrompt(devProfiles()[0]), /shared workspace/);
  assert.throws(() => createNativeBackend({ provider: scriptedProvider().provider, tools: [], policy: {},
    guard: { ...guard(), limits: { maxTurns: 1 } } }), /move limits/);
});

test('tool-less validation gets no investigation instruction or premature limit message', async t => {
  const validate = guard();
  validate.create = () => ({ prepareTool: () => invoke => invoke(),
    finalize(value) { if (value !== 'valid') throw new Error('Expected valid'); return value; }, incomplete: () => 'unfinished' });
  const h = await harness(t, [done('invalid'), done('valid')], { guard: validate, limits: { maxTurns: 2, maxCorrections: 1 } });
  const result = await h.session.prompt('Validate this text');
  assert.equal(result.status, 'completed', result.error);
  assert.deepEqual(h.calls[0].messages.map(item => item.content), ['Validate this text']);
  assert.match(h.calls[1].messages.at(-1).content, /final response did not pass validation/);
  assert.doesNotMatch(h.calls[1].messages.at(-1).content, /assessment|investigation|evidence/i);
  assert.equal(h.calls[1].allowTools, false);
});

test('guardless tools overlap only when explicitly safe; writes remain ordering barriers', async t => {
  let active = 0, peak = 0;
  const order = [];
  const read = name => tool(name, async () => {
    active++; peak = Math.max(peak, active); order.push(`start:${name}`);
    await sleep(15); order.push(`end:${name}`); active--; return name;
  }, { parallelSafe: true });
  const write = tool('write', async () => { assert.equal(active, 0); order.push('write'); return 'saved'; });
  const h = await harness(t, [batch('a', 'b', 'write', 'c'), done('done')],
    { tools: [read('a'), read('b'), write, read('c')], limits: { maxConcurrentTools: 2 } });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  assert.equal(peak, 2);
  assert.ok(order.indexOf('write') > order.indexOf('end:a'));
  assert.ok(order.indexOf('write') > order.indexOf('end:b'));
  assert.ok(order.indexOf('write') < order.indexOf('start:c'));
  const entries = readJournal(h.prepared.sessionFile);
  assert.equal(entries[0].format, 'agent-runtime'); assert.equal(entries[0].version, 2);
  assert.equal(entries.filter(item => item.type === 'tool_start').length, 4);
  assert.equal(entries.filter(item => item.type === 'tool_end').length, 4);
});

for (const guarded of [false, true]) test(`common resource limits work with guard=${guarded}`, async t => {
  let calls = 0;
  const h = await harness(t, [batch('read'), input => {
    assert.equal(input.allowTools, false);
    assert.match(input.messages.at(-1).content, /remaining execution budget/);
    assert.doesNotMatch(input.messages.at(-1).content, /investigation|assessment|evidence/i);
    return done('done');
  }], { tools: [tool('read', async () => { calls++; return 'read'; })], limits: { maxToolRequests: 1, maxTotalTokens: 100 },
    ...(guarded ? { guard: guard() } : {}) });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  assert.equal(calls, 1);
  const again = await (await h.backend.prepare({ ...h.request, sessionFile: h.prepared.sessionFile })).open();
  t.after(() => again.dispose());
  h.responses.push(done('still final'));
  assert.equal((await again.prompt('continue')).status, 'completed');
  assert.equal(h.calls.at(-1).allowTools, false);
});

test('guardless token caps require complete receipts and prevent further model calls', async t => {
  for (const usage of [undefined, { complete: false, tokens: { total: 1 } }]) {
    const h = await harness(t, [{ ...done('unaccounted'), usage }], { limits: { maxTotalTokens: 100 } });
    const result = await h.session.prompt('run');
    assert.equal(result.status, 'failed'); assert.equal(result.diagnostic.errorCode, 'USAGE_INCOMPLETE');
    const next = await h.session.prompt('continue');
    assert.equal(next.status, 'failed'); assert.equal(h.calls.length, 1);
  }
  const h = await harness(t, [done('bounded')], { limits: { maxTotalTokens: 10 } });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  assert.equal((await h.session.prompt('again')).diagnostic.errorCode, 'TOKEN_LIMIT');
  assert.equal(h.calls.length, 1);
});

test('equivalent limit key order preserves the binding and accumulated execution usage', async t => {
  const h = await harness(t, [done('first'), done('second')],
    { limits: { maxTotalTokens: 500, noProgressTurns: 2 } });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  const backend = createNativeBackend({ provider: h.provider, policy: {}, tools: [],
    limits: { noProgressTurns: 2, maxTotalTokens: 500 } });
  const resumed = await (await backend.prepare({ ...h.request, sessionFile: h.prepared.sessionFile })).open();
  t.after(() => resumed.dispose());
  const events = []; resumed.subscribe(event => events.push(event));
  assert.equal((await resumed.prompt('continue')).status, 'completed');
  assert.equal(events.find(event => event.type === 'turn_start').budget.usedTokens, 10);
  assert.equal(events.find(event => event.type === 'turn_end').budget.usedTokens, 20);
  assert.equal(h.calls.length, 2);
});

test('semantic progress is available without a guard and cannot be forged by provider metadata', async t => {
  let invocations = 0;
  const first = batch('read'); first.message.policyProgress = true;
  const second = toolTurn('read', {}, 'second'); second.usage = receipt;
  const h = await harness(t, [first, second, input => {
    assert.equal(input.allowTools, false); return done('done');
  }], { tools: [tool('read', async (_, context) => { if (++invocations === 1) context.markProgress(); return 'read'; })],
    limits: { noProgressTurns: 1 } });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  assert.equal(h.calls[1].allowTools, true);
  assert.equal(h.calls[1].messages.find(item => item.role === 'assistant').policyProgress, undefined);
});

for (const scope of ['execution', 'conversation']) test(`budget scope ${scope} is explicit and survives reopening`, async t => {
  const h = await harness(t, [done('first'), done('second')], { budgetScope: scope, limits: { maxTurns: 1 } });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  const same = await (await h.backend.prepare({ ...h.request, sessionFile: h.prepared.sessionFile })).open();
  t.after(() => same.dispose());
  assert.equal((await same.prompt('continue')).diagnostic.errorCode, 'TURN_LIMIT');
  assert.equal(h.calls.length, 1);
  const next = await (await h.backend.prepare({ ...h.request, executionId: 'exec-two', sessionFile: h.prepared.sessionFile })).open();
  t.after(() => next.dispose());
  assert.equal((await next.prompt('new execution')).status, scope === 'execution' ? 'completed' : 'failed');
  assert.equal(h.calls.length, scope === 'execution' ? 2 : 1);
});

test('execution deadline uses charged active time rather than input-wait wall time', async t => {
  const h = await harness(t, [done('first'), done('second')], { limits: { timeoutMs: 5000 } }, { activeMs: 0 });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  const entries = readJournal(h.prepared.sessionFile);
  entries.find(item => item.type === 'request_start').at = '2000-01-01T00:00:00Z';
  writeFileSync(h.prepared.sessionFile, entries.map(item => JSON.stringify(item)).join('\n') + '\n');
  const resumed = await (await h.backend.prepare({ ...h.request, activeMs: 100, sessionFile: h.prepared.sessionFile })).open();
  t.after(() => resumed.dispose());
  assert.equal((await resumed.prompt('input received')).status, 'completed');
  const exhausted = await (await h.backend.prepare({ ...h.request, activeMs: 5000, sessionFile: h.prepared.sessionFile })).open();
  t.after(() => exhausted.dispose());
  assert.equal((await exhausted.prompt('over budget')).diagnostic.errorCode, 'EXECUTION_TIMEOUT');
  assert.equal(h.calls.length, 2);
});

for (const kind of ['model', 'tool']) test(`guardless timeout abandons non-cooperative ${kind} and ignores late callbacks`, async t => {
  let resolveLate, context, executed = 0;
  const waiting = new Promise(resolve => { resolveLate = resolve; });
  const responses = kind === 'model' ? [input => { context = input; return waiting; }] : [batch('slow')];
  const tools = kind === 'tool' ? [tool('slow', async (_, input) => { context = input; executed++; return waiting; })] : [];
  const h = await harness(t, responses, { tools, limits: { timeoutMs: 100 } });
  const events = []; h.session.subscribe(event => events.push(event));
  const result = await h.session.prompt('run');
  assert.equal(result.status, 'aborted'); assert.equal(result.diagnostic.errorCode, 'EXECUTION_TIMEOUT');
  assert.ok(context); const before = readFileSync(h.prepared.sessionFile, 'utf8'), eventCount = events.length;
  context.progress();
  if (kind === 'tool') {
    assert.throws(() => context.retryAttempt()); assert.throws(() => context.connectionInfo({ late: true }));
    assert.throws(() => context.markProgress());
  }
  resolveLate(kind === 'model' ? done('late') : 'late'); await sleep(10);
  assert.equal(readFileSync(h.prepared.sessionFile, 'utf8'), before); assert.equal(events.length, eventCount);
  if (kind === 'tool') {
    h.responses.push(done('inspect unresolved effects'));
    const resumed = await (await h.backend.prepare({ ...h.request, executionId: 'exec-two', sessionFile: h.prepared.sessionFile })).open();
    t.after(() => resumed.dispose());
    assert.equal((await resumed.prompt('inspect')).status, 'completed');
    assert.equal(executed, 1);
    assert.equal(h.calls.at(-1).messages.find(item => item.toolCallId === 'slow-0').effectState, 'unknown');
  }
});

test('caller is immutable, bound to the conversation and separate from domain task context', async t => {
  const caller = { principalId: 'operator', workspaceId: 'tenant-a' }, observed = [];
  const validation = guard();
  validation.create = () => ({ ...guard().create(), toolContext: { caller: { principalId: 'forged', workspaceId: 'tenant-b' } } });
  const privateTool = tool('private', async (_, context) => {
    observed.push(context); assert.throws(() => { context.caller.workspaceId = 'tenant-b'; }); return 'authorized';
  }, { requiresCaller: true });
  const h = await harness(t, [batch('private'), done('done')], { tools: [privateTool], guard: validation }, { caller });
  assert.equal((await h.session.prompt('run')).status, 'completed');
  assert.deepEqual(observed[0].caller, caller); assert.notDeepEqual(observed[0].caller, observed[0].task.caller);
  await assert.rejects(h.backend.prepare({ ...h.request, caller: undefined }), /Authenticated caller is required/);
  await assert.rejects(h.backend.prepare({ ...h.request, sessionFile: h.prepared.sessionFile,
    caller: { ...caller, workspaceId: 'tenant-b' } }), /permissions changed/);
  assert.equal(h.calls.length, 2);
});

test('old journal formats remain readable but an old binding cannot be resumed or rewritten', async t => {
  const h = await harness(t, [done('first')]);
  assert.equal((await h.session.prompt('run')).status, 'completed');
  const entries = readJournal(h.prepared.sessionFile);
  for (const version of [1, 2]) assert.ok(nativeJournalHeader({ ...entries[0], format: 'pentest-agent', version }));
  entries[0].format = 'pentest-agent'; entries[0].binding = 'old-contract-binding';
  const legacy = entries.map(item => JSON.stringify(item)).join('\n') + '\n';
  writeFileSync(h.prepared.sessionFile, legacy);
  assert.equal(readJournal(h.prepared.sessionFile).length, entries.length);
  await assert.rejects(h.backend.prepare({ ...h.request, sessionFile: h.prepared.sessionFile }), /permissions changed/);
  assert.equal(readFileSync(h.prepared.sessionFile, 'utf8'), legacy); assert.equal(h.calls.length, 1);
  assert.throws(() => createNativeBackend({ provider: h.provider, tools: [], policy: {}, version: 1 }), /read-only/);
});


test('tool-only plugins use common limits without a guard and cannot drop saved tighter caps', async t => {
  const root = mkdtempSync(join(tmpdir(), 'runtime-plugin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plugin = join(root, 'plugin.mjs');
  writeFileSync(plugin, `export default { name: 'fixture', agents: [{ name: 'lookup', description: 'Lookup', instructions: 'Read assigned data.', tools: ['lookup'] }],
    extensions: { lookup: { tools: [{ name: 'lookup', description: 'Lookup', parameters: { type: 'object' }, execute: async () => 'read' }] } } };`);
  const fixture = scriptedProvider([batch('lookup'), done('first'), done('second')]);
  const host = await createHost({ cwd: root, directory: join(root, 'state'), trusted: true,
    config: { packages: [], plugins: [plugin], provider: { protocol: 'openai-chat', model: 'fixture' } }, provider: fixture.provider });
  t.after(() => host.close());
  const first = await host.run('one', 'read', { executionCap: { maxToolRequests: 1, maxTotalTokens: 500, noProgressTurns: 2 } }, 'lookup');
  assert.equal(first.status, 'completed', first.error);
  assert.equal(fixture.calls[1].allowTools, false);
  assert.equal(host.runtime.inspect('one').executionPolicy.maxTotalTokens, 500);
  assert.equal((await host.continue('one', 'next', 'explain', { executionCap: { noProgressTurns: 2 } })).status, 'completed');
  assert.doesNotMatch(fixture.calls[0].system, /shared workspace|changed files|assessment|investigation/i);
  const entries = readJournal(first.sessionFile);
  assert.equal(entries.filter(item => item.type === 'tool_start').length, 1);
  const before = readFileSync(first.sessionFile, 'utf8');
  const tightened = await host.continue('one', 'tightened', 'continue', { executionCap: { maxTotalTokens: 250 } });
  assert.equal(tightened.status, 'failed'); assert.match(tightened.error, /permissions changed/);
  assert.equal(readFileSync(first.sessionFile, 'utf8'), before); assert.equal(fixture.calls.length, 3);
});


for (const scope of ['execution', 'conversation']) test(`idle follow-up deadline under ${scope} preserves the configured semantics`, async t => {
  const h = await harness(t, [done('first'), done('follow-up')], { budgetScope: scope, limits: { timeoutMs: 120000 } }, { activeMs: 0 });
  assert.equal((await h.session.prompt('first request')).status, 'completed');
  const entries = readJournal(h.prepared.sessionFile);
  entries.find(e => e.type === 'request_start').at = '2000-01-01T00:00:00Z';
  writeFileSync(h.prepared.sessionFile, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
  const before = readFileSync(h.prepared.sessionFile, 'utf8');
  const followup = await (await h.backend.prepare({ ...h.request, executionId: 'exec-later', activeMs: 0, sessionFile: h.prepared.sessionFile })).open();
  t.after(() => followup.dispose());
  const result = await followup.prompt('later question');
  if (scope === 'conversation') {
    assert.equal(result.diagnostic.errorCode, 'EXECUTION_TIMEOUT'); assert.equal(h.calls.length, 1);
    assert.equal(readFileSync(h.prepared.sessionFile, 'utf8'), before);
  } else { assert.equal(result.status, 'completed'); assert.equal(h.calls.length, 2); }
  const fresh = await harness(t, [done('new investigation')], { budgetScope: scope, limits: { timeoutMs: 120000 } });
  assert.equal((await fresh.session.prompt('new question')).status, 'completed');
});

for (const stage of ['parse', 'policy', 'execute']) test(`unexpected ${stage} exception details never enter model feedback or the transcript`, async t => {
  const secret = 'PRIVATE_EXCEPTION_FIXTURE';
  const rejected = [];
  const validation = guard();
  validation.create = () => ({ ...guard().create(),
    rejectTool(_call, feedback) { rejected.push(feedback); },
    prepareTool() { if (stage === 'policy') throw new Error(secret); return invoke => invoke(); },
  });
  let invoked = 0;
  const h = await harness(t, [batch('lookup'), done('review failure')], {
    ...(stage === 'execute' ? {} : { guard: validation }),
    tools: [tool('lookup', async () => { invoked++; throw new Error(secret); },
      stage === 'parse' ? { parseInput() { throw new Error(secret); } } : {})],
  });
  assert.equal((await h.session.prompt('lookup')).status, 'completed');
  assert.equal(invoked, stage === 'execute' ? 1 : 0);
  assert.ok(!JSON.stringify(h.calls).includes(secret));
  assert.ok(!JSON.stringify(rejected).includes(secret));
  assert.ok(!readFileSync(h.prepared.sessionFile, 'utf8').includes(secret));
  const feedback = h.calls.at(-1).messages.find(m => m.role === 'tool');
  assert.equal(feedback.isError, true);
  assert.equal(feedback.effectState, stage === 'execute' ? 'unknown' : undefined);
  if (stage === 'execute') assert.match(feedback.content, /effects may be partial/);
});

test('coded tool exceptions remain private unless explicit bounded model guidance is supplied', async t => {
  const secret = 'PRIVATE_CODE_AND_MESSAGE_FIXTURE';
  for (const exposed of [false, true]) {
    const h = await harness(t, [batch('lookup'), done('done')], {
      tools: [tool('lookup', async () => { throw new ToolError(secret, secret, 'none', exposed ? 'Public guidance.'.repeat(200) : undefined); })],
    });
    assert.equal((await h.session.prompt('lookup')).status, 'completed');
    const feedback = h.calls.at(-1).messages.find(m => m.role === 'tool');
    assert.ok(!JSON.stringify(h.calls).includes(secret));
    assert.ok(!readFileSync(h.prepared.sessionFile, 'utf8').includes(secret));
    assert.equal(feedback.effectState, undefined);
    if (exposed) { assert.match(feedback.content, /^Public guidance/); assert.equal(feedback.content.length, 2000); }
    else assert.match(feedback.content, /Exception details are withheld/);
  }
});

test('validation without a correction hook uses neutral feedback without exception details', async t => {
  const secret = 'PRIVATE_VALIDATION_EXCEPTION_FIXTURE';
  const validation = guard();
  validation.create = () => ({ ...guard().create(), finalize(value) { if (value !== 'valid') throw new Error(secret); return value; } });
  const h = await harness(t, [done('invalid'), done('valid')], { guard: validation, limits: { maxCorrections: 1 } });
  assert.equal((await h.session.prompt('validate')).status, 'completed');
  assert.equal(h.calls.length, 2); assert.equal(h.calls[1].allowTools, false);
  assert.ok(!JSON.stringify(h.calls).includes(secret));
  assert.ok(!readFileSync(h.prepared.sessionFile, 'utf8').includes(secret));
});

test('connection provenance uses the generated execution ID and ignores supplied replacements', async t => {
  const seen = [];
  const lookup = tool('lookup', async (_, context) => {
    seen.push(context.executionId); context.connectionInfo({ executionId: 'forged', type: 'message', callId: 'forged', connection: 'fixture' });
    return 'read';
  });
  const h = await harness(t, [batch('lookup'), done('done'), toolTurn('lookup', {}, 'second-call'), done('second')],
    { tools: [lookup] }, { executionId: undefined });
  assert.equal((await h.session.prompt('first')).status, 'completed');
  assert.equal((await h.session.prompt('second')).status, 'completed');
  assert.notEqual(seen[0], seen[1]);
  const connections = readJournal(h.prepared.sessionFile).filter(e => e.type === 'tool_connection');
  assert.deepEqual(connections.map(e => e.executionId), seen);
  assert.deepEqual(connections.map(e => e.callId), ['lookup-0', 'second-call']);
});
