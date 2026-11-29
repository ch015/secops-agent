import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createNativeBackend } from '../agent-runtime/native/session.ts';
import { createHttpProvider } from '../agent-runtime/native/provider.ts';
import { readJournal } from '../agent-runtime/native/journal.ts';
import { ProviderError } from '../agent-runtime/native/types.ts';

const privateInput = 'PRIVATE_MALFORMED_INPUT';
const toolBlock = id => ({ type: 'tool_use', id, name: 'read', input: {} });
const textBlock = text => ({ type: 'text', text });
function events(blocks, reason = 'tool_use', usage = { input_tokens: 10, output_tokens: 5 }) {
  return [
    { type: 'message_start', message: { usage: { input_tokens: usage.input_tokens, output_tokens: 1 } } },
    ...blocks.flatMap((block, index) => [
      { type: 'content_block_start', index, content_block: block === 'malformed' ? toolBlock('rejected-call') : block },
      ...(block === 'malformed' ? [{ type: 'content_block_delta', index,
        delta: { type: 'input_json_delta', partial_json: '{"private":"' + privateInput } }] : []),
      { type: 'content_block_stop', index },
    ]),
    { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: usage.output_tokens } },
    { type: 'message_stop' },
  ];
}
const malformed = () => events([toolBlock('discarded-valid-call'), 'malformed']);
const final = text => events([textBlock(text)], 'end_turn');
const stream = values => new Response(values.map(value => `data: ${JSON.stringify(value)}\n\n`).join(''),
  { headers: { 'content-type': 'text/event-stream' } });
async function harness(t, responses, options = {}, requestOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tool-input-correction-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bodies = [], invoked = [], notices = [];
  const provider = createHttpProvider({ protocol: 'anthropic', model: 'fixture',
    baseUrl: 'http://127.0.0.1/v1/', anonymous: true }, {
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      assert.ok(responses.length, 'Unexpected extra provider request');
      const next = responses.shift();
      return typeof next === 'function' ? next(init) : stream(next);
    },
  });
  const tools = [{ name: 'read', description: 'Read fixture', parameters: { type: 'object', additionalProperties: false },
    async execute() { invoked.push('read'); return 'fixture result'; } }];
  const backend = createNativeBackend({ provider, tools, policy: {}, ...options,
    limits: { maxTurns: 8, maxCorrections: 1, ...options.limits } });
  const request = { directory, cwd: directory, systemPrompt: 'Use observed results.', thinking: 'medium',
    allowedTools: ['read'], executionId: 'exec-fixture', ...requestOptions };
  const prepared = await backend.prepare(request), session = await prepared.open();
  session.subscribe(event => notices.push(event));
  t.after(() => session.dispose());
  return { directory, bodies, invoked, notices, provider, backend, request, prepared, session, responses };
}

test('terminal malformed input gets a new bounded turn; completed tools and signed history are never replayed', async t => {
  const thinking = { type: 'thinking', thinking: 'fixture reasoning', signature: 'fixture signature' };
  const h = await harness(t, [
    events([thinking, toolBlock('completed-call')]),
    malformed(),
    events([toolBlock('corrected-call')]),
    final('Finished with observed results'),
  ], { limits: { maxTotalTokens: 1000 } });
  const result = await h.session.prompt('Read the fixture');
  assert.equal(result.status, 'completed', result.error);
  assert.equal(result.usageComplete, true);
  assert.equal(h.bodies.length, 4); assert.equal(h.invoked.length, 2);
  const corrected = h.bodies[2].messages;
  assert.deepEqual(corrected.find(message => message.role === 'assistant').content[0], thinking);
  assert.ok(corrected.every(message => message.content.length > 0));
  assert.match(corrected.at(-1).content.at(-1).text, /No tool call from that response was executed/);
  assert.doesNotMatch(JSON.stringify(corrected), /rejected-call|discarded-valid-call|PRIVATE_MALFORMED_INPUT/);
  assert.doesNotMatch(corrected.at(-1).content.at(-1).text, /investigation|assessment|SOC/i);
  const entries = readJournal(h.prepared.sessionFile);
  assert.equal(entries.filter(entry => entry.type === 'tool_start').length, 2);
  assert.equal(entries.filter(entry => entry.message?.policyCorrection).length, 1);
  const usage = h.session.getUsage();
  assert.equal(usage.requests, 4);
  assert.equal(usage.receipts.reduce((sum, receipt) => sum + receipt.usage.tokens.total, 0), 60);
  assert.equal(usage.receipts[1].diagnostic.responseReason, 'tool_input_json');
  assert.ok(!JSON.stringify(h.notices).includes(privateInput));
  const correctedTurn = h.notices.find(event => event.diagnostic?.responseReason === 'tool_input_json');
  assert.equal(correctedTurn.type, 'turn_end'); assert.equal(correctedTurn.needsFollowup, true);
  assert.equal(correctedTurn.budget.usedTokens, 30);
});

test('repeated malformed input exhausts the same correction allowance without running any rejected call', async t => {
  const h = await harness(t, [malformed(), malformed(), malformed()], { limits: { maxCorrections: 2 } });
  const result = await h.session.prompt('Read');
  assert.equal(result.status, 'failed'); assert.equal(result.diagnostic.responseReason, 'tool_input_json');
  assert.equal(h.bodies.length, 3); assert.equal(h.invoked.length, 0);
  assert.equal(readJournal(h.prepared.sessionFile).filter(entry => entry.message?.policyCorrection).length, 2);
  assert.equal(result.usageComplete, true);
});

for (const [name, limits, first, code] of [
  ['disabled corrections', { maxCorrections: 0 }, malformed(), 'MODEL_RESPONSE_INVALID'],
  ['turn exhaustion', { maxTurns: 1 }, malformed(), 'MODEL_RESPONSE_INVALID'],
  ['token exhaustion', { maxTotalTokens: 15 }, malformed(), 'MODEL_RESPONSE_INVALID'],
  ['missing usage', {}, events(['malformed'], 'tool_use', {}), 'USAGE_INCOMPLETE'],
  ['output limit', {}, events(['malformed'], 'max_tokens'), 'MODEL_OUTPUT_LIMIT'],
  ['truncated stream', {}, malformed().slice(0, -1), 'MODEL_STREAM_ERROR'],
  ['HTTP failure', {}, () => Response.json({ error: { type: 'invalid_request_error' } }, { status: 400 }), 'MODEL_HTTP_ERROR'],
  ['transport failure', {}, () => { throw Object.assign(new Error('Connection lost'), { code: 'ECONNRESET' }); }, 'MODEL_TRANSPORT_ERROR'],
]) test(`${name} does not start a correction request`, async t => {
  const h = await harness(t, [first], { limits });
  const result = await h.session.prompt('Read');
  assert.equal(result.status, 'failed'); assert.equal(result.diagnostic.errorCode, code);
  assert.equal(h.bodies.length, 1); assert.equal(h.invoked.length, 0);
});

test('partial text survives a correction without sending malformed tools or rewriting a signature', async t => {
  const h = await harness(t, [
    events([textBlock('Partial explanation'), { type: 'thinking', thinking: 'invalid turn', signature: 'invalid-turn-signature' }, 'malformed']),
    final('Corrected result'),
  ]);
  assert.equal((await h.session.prompt('Read')).status, 'completed');
  assert.ok(h.bodies[1].messages.some(message => message.role === 'assistant'
    && message.content.some(block => block.type === 'text' && block.text === 'Partial explanation')));
  assert.doesNotMatch(JSON.stringify(h.bodies[1]), /invalid-turn-signature|PRIVATE_MALFORMED_INPUT/);
  assert.equal(h.invoked.length, 0);
});

test('input correction and final-output validation share the existing allowance', async t => {
  const h = await harness(t, [malformed(), final('invalid final')], {
    guard: { binding: {}, create: () => ({ prepareTool: () => invoke => invoke(),
      finalize() { throw new Error('Expected final format'); }, incomplete: () => 'unfinished' }) },
  });
  const result = await h.session.prompt('Read');
  assert.equal(result.status, 'failed'); assert.equal(result.diagnostic.errorCode, 'OUTPUT_INVALID');
  assert.equal(h.bodies.length, 2); assert.equal(h.invoked.length, 0);
});

const finalGuard = { binding: { fixture: 'one-final-correction' }, create: () => ({
  prepareTool: () => invoke => invoke(),
  finalize(value) { if (value !== 'valid') throw new Error('Expected valid'); return value; },
  correction: () => ({ instructions: 'Return valid.', maxAttempts: 1 }),
  incomplete: () => 'unfinished',
}) };

test('input repair leaves a final correction available inside the shared allowance', async t => {
  const h = await harness(t, [malformed(), final('invalid'), final('valid')], {
    guard: finalGuard, limits: { maxCorrections: 2, maxTotalTokens: 1000 },
  });
  const result = await h.session.prompt('Read');
  assert.equal(result.status, 'completed', result.error);
  assert.equal(h.bodies.length, 3); assert.equal(h.invoked.length, 0);
  assert.deepEqual(h.bodies[2].tool_choice, { type: 'none' });
  assert.match(h.bodies[2].messages.at(-1).content.at(-1).text, /Return valid/);
  const corrections = readJournal(h.prepared.sessionFile).filter(entry => entry.message?.policyCorrection);
  assert.equal(corrections.length, 2);
  assert.equal(corrections.filter(entry => entry.message.policyFinalization).length, 1);
  assert.equal(h.session.getUsage().receipts.reduce((sum, receipt) => sum + receipt.usage.tokens.total, 0), 45);
});

for (const [name, responses, limits, requests] of [
  ['one shared correction', [malformed(), final('invalid')], { maxCorrections: 1 }, 2],
  ['two input repairs', [malformed(), malformed(), final('invalid')], { maxCorrections: 2 }, 3],
  ['one final correction', [malformed(), final('invalid'), final('invalid')], { maxCorrections: 3 }, 3],
  ['turn cap after input repair', [malformed(), final('invalid')], { maxCorrections: 2, maxTurns: 2 }, 2],
  ['token cap after input repair', [malformed(), final('invalid')], { maxCorrections: 2, maxTotalTokens: 30 }, 2],
]) test(`${name} still bounds mixed input and final corrections`, async t => {
  const h = await harness(t, responses, { guard: finalGuard, limits });
  const result = await h.session.prompt('Read');
  assert.equal(result.status, 'failed'); assert.equal(result.diagnostic.errorCode, 'OUTPUT_INVALID');
  assert.equal(h.bodies.length, requests); assert.equal(h.invoked.length, 0);
});

for (const budgetScope of ['execution', 'conversation']) test(`mixed correction counts survive ${budgetScope} resume`, async t => {
  const h = await harness(t, [malformed(), final('invalid'), final('valid')], {
    guard: finalGuard, budgetScope, limits: { maxCorrections: 3 },
  });
  assert.equal((await h.session.prompt('Read')).status, 'completed');
  h.responses.push(final('invalid'));
  const session = await (await h.backend.prepare({ ...h.request,
    ...(budgetScope === 'conversation' ? { executionId: 'exec-followup' } : {}),
    sessionFile: h.prepared.sessionFile })).open();
  t.after(() => session.dispose());
  const result = await session.prompt('Continue');
  assert.equal(result.status, 'failed'); assert.equal(result.diagnostic.errorCode, 'OUTPUT_INVALID');
  assert.equal(h.bodies.length, 4); assert.equal(h.invoked.length, 0);
  assert.deepEqual(h.bodies[3].tool_choice, { type: 'none' });
});

test('correction in a finalizing session keeps tools closed and asks only for the final response', async t => {
  const h = await harness(t, [malformed(), final('available information only')], { limits: { maxTurns: 2 },
    guard: { binding: {}, create: () => ({ prepareTool: () => invoke => invoke(),
      finalize: value => value, incomplete: () => 'unfinished' }) } });
  assert.equal((await h.session.prompt('Read')).status, 'completed');
  assert.deepEqual(h.bodies.map(body => body.tool_choice), [{ type: 'none' }, { type: 'none' }]);
  assert.match(h.bodies[1].messages.at(-1).content.at(-1).text, /Make no more tool calls/);
  assert.equal(h.invoked.length, 0);
});

test('cancellation on the correction event prevents a further request', async t => {
  const h = await harness(t, [malformed()]);
  h.session.subscribe(event => { if (event.type === 'turn_end') h.session.abort(); });
  assert.equal((await h.session.prompt('Read')).status, 'aborted');
  assert.equal(h.bodies.length, 1); assert.equal(h.invoked.length, 0);
});

test('resuming the same budget scope retains correction counts, receipts and evidence', async t => {
  const h = await harness(t, [malformed(), final('first result')], { budgetScope: 'conversation' });
  assert.equal((await h.session.prompt('Read')).status, 'completed');
  h.responses.push(malformed());
  const session = await (await h.backend.prepare({ ...h.request, executionId: 'exec-followup', sessionFile: h.prepared.sessionFile })).open();
  t.after(() => session.dispose());
  const result = await session.prompt('Continue');
  assert.equal(result.status, 'failed'); assert.equal(result.diagnostic.responseReason, 'tool_input_json');
  assert.equal(h.bodies.length, 3); assert.equal(h.invoked.length, 0);
  assert.equal(session.getUsage().requests, 3);
});

test('a diagnostic alone never authorizes a new model request', async t => {
  const h = await harness(t, [], { provider: {
    identity: { provider: 'fixture', id: 'fixture' }, binding: {},
    async complete() {
      throw new ProviderError('Invalid response', { message: { role: 'assistant', content: '' },
        finish: 'incomplete', reason: 'tool_use', usage: { complete: true, tokens: { total: 15 } } },
      { stage: 'model', errorCode: 'MODEL_RESPONSE_INVALID', responseReason: 'tool_input_json', finishReason: 'tool_use' });
    },
  } });
  const result = await h.session.prompt('Read');
  assert.equal(result.status, 'failed'); assert.equal(h.session.getUsage().requests, 1);
  assert.equal(h.invoked.length, 0);
});
