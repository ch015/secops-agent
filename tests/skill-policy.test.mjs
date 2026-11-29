import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHost } from '../agent-host/host.ts';
import { discoverSkills } from '../agent-runtime/skills.ts';
import { validateSkillPolicy, authorizeReviewBatch, snapshotSkill } from '../agent-runtime/policy.ts';
import { scriptedProvider, answer, toolTurn } from './fixtures/native-provider.mjs';

const config = { provider: { protocol: 'openai-chat', model: 'fixture', baseUrl: 'http://127.0.0.1:9/v1/', anonymous: true } };
function directory(t) { const root = mkdtempSync(join(tmpdir(), 'skill-policy-')); t.after(() => rmSync(root, { recursive: true, force: true })); return root; }
function customSkill(root, policy) {
  const path = join(root, 'skills/fixture'); mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'SKILL.md'), '---\nname: fixture\ndescription: Fixture policy.\npolicy: policy.json\n---\nUse the configured policy.\n');
  writeFileSync(join(path, 'policy.json'), JSON.stringify(policy)); return join(root, 'skills');
}

test('trusted skill policy files are bounded, validated and pinned, with required tool conflicts rejected', t => {
  const root = directory(t);
  const path = customSkill(root, { version: 1, requiredTools: ['read'], allowedTools: ['read'], execution: { maxTurns: 2 } });
  const [skill] = discoverSkills([path], true);
  assert.equal(skill.runtimePolicy.policy.execution.maxTurns, 2);
  assert.equal(skill.runtimePolicy.hash.length, 64);
  assert.throws(() => validateSkillPolicy({ version: 1, requiredTools: ['bash'], allowedTools: ['read'] }), /SKILL_TOOL_CONFLICT/);
  assert.throws(() => validateSkillPolicy({ version: 1, execution: { maxTurns: 0 } }), /Invalid execution policy/);
  writeFileSync(join(path, 'fixture/SKILL.md'), '---\nname: fixture\ndescription: Fixture.\npolicy: ../../outside.json\n---\n');
  writeFileSync(join(root, 'outside.json'), '{}');
  assert.throws(() => discoverSkills([path], true), /escapes/);
});

test('explicit skill tool restrictions apply before inference and cannot silently change on continuation', async t => {
  const root = directory(t), skills = customSkill(root, { version: 1, requiredTools: ['read'], allowedTools: ['read'], execution: { maxTurns: 1 } });
  const fixture = scriptedProvider([async input => { assert.deepEqual(input.tools.map(tool => tool.name), ['read']); return answer('done'); }]);
  const options = { cwd: root, directory: join(root, 'tasks'), config: { ...config, skillDirectories: [skills] }, trusted: true, provider: fixture.provider };
  const host = await createHost(options); t.after(() => host.close());
  const result = await host.run('root', '/skill:fixture inspect');
  assert.equal(result.status, 'completed'); assert.equal(fixture.calls.length, 1);
  const record = host.runtime.inspect('root'); assert.equal(record.skill.name, 'fixture'); assert.equal(record.executionPolicy.maxTurns, 1);
  writeFileSync(join(skills, 'fixture/policy.json'), JSON.stringify({ version: 1, execution: { maxTurns: 2 } }));
  const changed = await createHost(options); t.after(() => changed.close());
  await assert.rejects(changed.continue('root', 'next', 'continue'), /SKILL_POLICY_CHANGED/);
  assert.equal(fixture.calls.length, 1);
  const unavailableRoot = directory(t), unavailableSkills = customSkill(unavailableRoot, { version: 1, requiredTools: ['not_installed'] });
  const unavailable = await createHost({ ...options, cwd: unavailableRoot, directory: join(unavailableRoot, 'tasks'), config: { ...config, skillDirectories: [unavailableSkills] } });
  t.after(() => unavailable.close());
  await assert.rejects(unavailable.run('new', '/skill:fixture inspect'), /SKILL_TOOL_UNAVAILABLE/);
  assert.equal(fixture.calls.length, 1);
});

for (const withSkill of [false, true]) test(`caller caps reach parent and child with skill=${withSkill}`, async t => {
  const root = directory(t), usage = { complete: true, tokens: { total: 10 } };
  const skills = withSkill ? customSkill(root, { version: 1, execution: { maxToolRequests: 9, maxTotalTokens: 200 } }) : undefined;
  const delegate = toolTurn('agent_run', { tasks: [{ id: 'child', agent: 'explorer', task: 'Read assigned scope' }] });
  delegate.usage = usage;
  const fixture = scriptedProvider([delegate, answer('child done', usage), answer('parent done', usage)]);
  const host = await createHost({ cwd: root, directory: join(root, 'tasks'), trusted: true, provider: fixture.provider,
    config: { ...config, ...(skills ? { skillDirectories: [skills] } : {}) } });
  t.after(() => host.close());
  const result = await host.run('parent', `${withSkill ? '/skill:fixture ' : ''}inspect`,
    { executionCap: { maxToolRequests: 2, maxTotalTokens: 100 } });
  assert.equal(result.status, 'completed', result.error);
  for (const file of ['parent/task.json', 'parent/delegates/child/task.json']) {
    const record = JSON.parse(readFileSync(join(root, 'tasks', file), 'utf8'));
    assert.equal(record.executionPolicy.maxToolRequests, 2);
    assert.equal(record.executionPolicy.maxTotalTokens, 100);
  }
});

test('pen-agent enforces fresh producer/reviewer sessions, ordered rounds and two feedback rejections', async t => {
  const root = directory(t), responses = [];
  const delegate = (id, agent, reviewRound) => toolTurn('agent_run', { tasks: [{ id, agent, task: `fixture ${id}`, reviewRound }] }, `call-${id}`);
  responses.push(delegate('too-early', 'verifier', 0)); // Must fail before a child model call.
  for (let round = 0; round < 3; round++) {
    responses.push(delegate(`producer-${round}`, 'va-auditor', round), answer(`unverified candidate ${round}`));
    responses.push(delegate(`reviewer-${round}`, 'verifier', round), answer(`pending evidence ${round}`));
    if (round === 0) responses.push(toolTurn('agent_continue', { id: 'reviewer-0', requestId: 'reuse', message: 'review again' }, 'forbidden-continue'));
  }
  responses.push(delegate('producer-3', 'va-auditor', 3), answer('Pending conditions retained.'));
  const fixture = scriptedProvider(responses);
  const host = await createHost({ cwd: root, directory: join(root, 'tasks'), config, provider: fixture.provider }); t.after(() => host.close());
  const result = await host.run('root', '/skill:pen-agent inspect local fixture only');
  assert.equal(result.status, 'completed', result.error);
  const parentCalls = fixture.calls.filter(call => call.tools.some(tool => tool.name === 'agent_run'));
  const toolResults = parentCalls.at(-1).messages.filter(message => message.role === 'tool').map(message => message.content).join('\n');
  assert.match(toolResults, /PRODUCER_NOT_COMPLETED/); assert.match(toolResults, /FRESH_REVIEW_REQUIRED/); assert.match(toolResults, /Invalid tool arguments/);
  for (let round = 0; round < 3; round++) for (const role of ['producer', 'reviewer']) {
    const record = JSON.parse(readFileSync(join(root, `tasks/root/delegates/${role}-${round}/task.json`), 'utf8'));
    assert.equal(record.calls.length, 1); assert.equal(record.delegation.reviewRound, round);
    assert.equal(record.delegation.parentExecutionId, 'root/initial');
    if (round > 0) assert.deepEqual(record.delegation.previousReviewIds, [`reviewer-${round - 1}`]);
  }
  assert.equal(fixture.calls.length - parentCalls.length, 6);
});

test('review budgets use existing call provenance and a separate user execution receives its own budget', () => {
  const policy = snapshotSkill('fixture', 'a'.repeat(64), { version: 1, review: { producerRole: 'writer', reviewerRole: 'reviewer', maxRejections: 2, maxInitialTasks: 1 } });
  const task = { id: 'one', agent: 'writer', task: 'fixture', reviewRound: 0 };
  const [first] = authorizeReviewBatch([task], [], 'ctx', policy, 'first');
  const records = [{ id: first.id, agent: first.agent, delegation: first.delegation, calls: [{ result: { status: 'completed' } }] }];
  assert.throws(() => authorizeReviewBatch([{ ...task, id: 'two' }], records, 'ctx', policy, 'first'), /REVIEW_ROUND_CAPACITY/);
  assert.equal(authorizeReviewBatch([{ ...task, id: 'new' }], records, 'ctx', policy, 'second')[0].delegation.parentExecutionId, 'second');
  assert.throws(() => authorizeReviewBatch([task], records, 'ctx', policy, 'second'), /fresh task ID/);
});
