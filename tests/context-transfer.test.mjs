import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { portableMessages, transferContext } from '../agent-runtime/native/context.ts';
import { append, readJournal } from '../agent-runtime/native/journal.ts';
import { createNativeBackend } from '../agent-runtime/native/session.ts';
import { createHttpProvider } from '../agent-runtime/native/provider.ts';
import { scriptedProvider, answer } from './fixtures/native-provider.mjs';

const messages = () => [
  { role: 'user', content: 'Read the assigned evidence.' },
  { role: 'assistant', content: '', toolCalls: [{ id: 'old-call', name: 'write', arguments: '{"path":"draft"}' }],
    wire: [{ type: 'thinking', thinking: 'private', signature: 'private-signature' },
      { type: 'tool_use', id: 'old-call', name: 'write', input: { path: 'draft' } }] },
  { role: 'tool', toolCallId: 'old-call', content: 'Draft written; unverified.' },
  { role: 'assistant', content: 'Draft remains unverified.' },
];
function directory(t) {
  const directory = mkdtempSync(join(tmpdir(), 'context-transfer-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}
function sourceJournal(path, content = messages()) {
  append(path, { type: 'header', format: 'pentest-agent', version: 1 }, true);
  for (const message of content) append(path, { type: 'message', message });
}

test('portable context preserves messages and tool pairs while omitting only private provider blocks', () => {
  const original = messages(), before = structuredClone(original), result = portableMessages(original);
  assert.deepEqual(original, before);
  assert.deepEqual(result.omittedBlocks, ['thinking']);
  assert.equal(result.messages.length, 4);
  assert.equal(result.messages[1].wire, undefined);
  assert.deepEqual(result.messages[1].toolCalls, original[1].toolCalls);
  assert.equal(result.messages[2].content, original[2].content);
  const pureThinking = portableMessages([{ role: 'assistant', content: '', wire: [{ type: 'thinking', thinking: 'private' }] }]);
  assert.equal(pureThinking.messages.length, 0); assert.deepEqual(pureThinking.omittedBlocks, ['thinking']);
  assert.deepEqual(portableMessages([{ role: 'assistant', content: 'HTTP response', toolCalls: [] }]).messages,
    [{ role: 'assistant', content: 'HTTP response' }]);
});

test('transfer refuses unresolved effects, orphan pairs and unsupported content without silently dropping it', () => {
  assert.throws(() => portableMessages(messages().slice(0, 2)), /UNRESOLVED_EFFECTS/);
  assert.throws(() => portableMessages([messages()[2]]), /orphan/);
  assert.throws(() => portableMessages([messages()[0], messages()[1], messages()[3]]), /incomplete tool/);
  const unknown = messages(); unknown[2].effectState = 'unknown';
  assert.throws(() => portableMessages(unknown), /UNRESOLVED_EFFECTS/);
  const unsupported = messages(); unsupported[1].wire.push({ type: 'image', source: {} });
  assert.throws(() => portableMessages(unsupported), /unsupported provider block/);
  const mismatch = messages(); mismatch[1].wire[1].input.path = 'different';
  assert.throws(() => portableMessages(mismatch), /canonical messages disagree/);
  assert.throws(() => portableMessages([{ role: 'assistant', content: 'original', wire: [{ type: 'text', text: 'different' }] }]), /canonical messages disagree/);
});

test('new v2 segment imports context without a model request or tool replay and preserves the source', async t => {
  const root = directory(t), source = join(root, 'source.jsonl'); sourceJournal(source);
  const before = readFileSync(source), initialContext = transferContext(source, 'original');
  assert.equal(initialContext.provenance.sourceDigest, createHash('sha256').update(before).digest('hex'));
  const fixture = scriptedProvider([answer('New model received the history')]);
  let effects = 0;
  const backend = createNativeBackend({ provider: fixture.provider, version: 2, policy: {}, tools: [
    { name: 'write', description: 'Fixture', parameters: { type: 'object' }, async execute() { effects++; return 'unexpected'; } },
  ] });
  assert.equal(backend.id, 'native-v2');
  const prepared = await backend.prepare({ cwd: root, directory: root, systemPrompt: 'original policy', thinking: 'off', allowedTools: ['write'], initialContext });
  assert.equal(fixture.calls.length, 0); assert.equal(effects, 0);
  const session = await prepared.open();
  assert.equal((await session.prompt('Continue the analysis')).status, 'completed');
  session.dispose();
  assert.equal(effects, 0); assert.equal(fixture.calls.length, 1);
  assert.deepEqual(fixture.calls[0].messages.slice(0, -1), initialContext.messages);
  assert.equal(JSON.stringify(fixture.calls[0].messages).includes('private-signature'), false);
  assert.deepEqual(readFileSync(source), before);
  const saved = readJournal(prepared.sessionFile);
  assert.equal(saved[0].version, 2); assert.deepEqual(saved[0].initialContext, initialContext.provenance);
  assert.equal(session.getUsage().requests, 1);
  await assert.rejects(backend.prepare({ cwd: root, directory: root, sessionFile: prepared.sessionFile,
    systemPrompt: 'changed policy', thinking: 'off', allowedTools: ['write'] }), /settings/);
});

test('unfinished model requests cannot be transferred as a completed context', t => {
  const root = directory(t), source = join(root, 'source.jsonl'); sourceJournal(source, [{ role: 'user', content: 'hello' }]);
  append(source, { type: 'request_start', id: 'incomplete' });
  assert.throws(() => transferContext(source, 'original'), /incomplete provider requests/);
});

test('Anthropic encodes transferred canonical tool calls without depending on source provider wire blocks', async () => {
  let body;
  const provider = createHttpProvider({ protocol: 'anthropic', model: 'fixture', baseUrl: 'http://127.0.0.1:1/', anonymous: true }, {
    fetch: async (_url, init) => {
      body = JSON.parse(init.body);
      return new Response([
        { type: 'message_start', message: { usage: { input_tokens: 5, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'OK' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const context = portableMessages(messages()).messages;
  await provider.complete({ system: 'policy', messages: [...context, { role: 'user', content: 'Continue' }],
    tools: [], thinking: 'off', signal: new AbortController().signal, progress() {} });
  assert.deepEqual(body.messages[1].content, [{ type: 'tool_use', id: 'old-call', name: 'write', input: { path: 'draft' } }]);
  assert.equal(body.messages[2].content[0].tool_use_id, 'old-call');
  assert.equal(JSON.stringify(body).includes('private'), false);
});

for (const protocol of ['openai-chat', 'openai-responses']) test(`${protocol} transfer validates canonical history and omits private reasoning`, () => {
  const history = messages();
  history[1].content = 'Checking';
  history[1].wire = protocol === 'openai-chat'
    ? { protocol, message: { role: 'assistant', content: 'Checking', reasoning_content: 'private-thinking', tool_calls: [
      { id: 'old-call', type: 'function', function: { name: 'write', arguments: '{"path":"draft"}' } },
    ] } }
    : { protocol, output: [
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'private-thinking', summary: [] },
      { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Checking', annotations: [] }] },
      { type: 'function_call', id: 'fc_1', call_id: 'old-call', name: 'write', arguments: '{"path":"draft"}' },
    ] };
  const before = structuredClone(history), portable = portableMessages(history);
  assert.deepEqual(history, before); assert.equal(portable.messages[1].content, 'Checking');
  assert.deepEqual(portable.messages[1].toolCalls, history[1].toolCalls);
  assert.equal(JSON.stringify(portable).includes('private-thinking'), false);
  assert.deepEqual(portable.omittedBlocks, protocol === 'openai-chat' ? ['reasoning_content'] : ['assistant_phase', 'reasoning']);
  history[1].content = 'different';
  assert.throws(() => portableMessages(history), /canonical messages disagree/);
  if (protocol === 'openai-responses') {
    history[1].content = 'Checking'; history[1].wire.output.push({ type: 'unsupported' });
    assert.throws(() => portableMessages(history), /unsupported provider block/);
  }
});
