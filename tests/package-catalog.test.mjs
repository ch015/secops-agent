import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createHost, loadCatalog } from '../agent-host/host.ts';
import { normalizeConfig, validateConfig } from '../agent-host/config.ts';
import { answer, scriptedProvider, toolTurn } from './fixtures/native-provider.mjs';

const config = { provider: { protocol: 'openai-chat', model: 'fixture' } };
function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'package-catalog-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function custom(root, overrides = {}) {
  const skills = join(root, 'skills'), source = join(skills, 'fixture', 'SKILL.md'), path = join(root, 'plugin.mjs');
  mkdirSync(join(skills, 'fixture'), { recursive: true });
  writeFileSync(source, '---\nname: fixture\ndescription: Fixture skill\n---\nOriginal skill instructions.');
  const plugin = { name: 'fixture-package', agents: [{ name: 'helper', description: 'Fixture helper', instructions: 'Original role instructions.', tools: ['read'], skills: [source] }],
    skillDirectories: [skills], readRoots: [root], ...overrides };
  writeFileSync(path, `export default ${JSON.stringify(plugin)};`);
  return { path, source, plugin, config: { ...config, packages: [], plugins: [path] } };
}

test('omitted, selected and empty package lists register only their roles, skills and read roots', async t => {
  const cwd = temporary(t);
  const original = await loadCatalog({ cwd, trusted: false });
  assert.deepEqual(original.packages, ['dev-agents', 'pen-agent']);
  assert.equal(original.agents.length, 7); assert.equal(original.skills.length, 10);
  const dev = await loadCatalog({ cwd, trusted: false, config: { packages: ['dev-agents'] } });
  assert.deepEqual(dev.agents.map(role => role.name), ['explorer', 'worker', 'reviewer']);
  assert.deepEqual(dev.skills, []); assert.deepEqual(dev.readRoots, []);
  const domain = await loadCatalog({ cwd, trusted: false, config: { packages: ['pen-agent'] } });
  assert.equal(domain.agents.length, 4); assert.equal(domain.skills.length, 10);
  const empty = await loadCatalog({ cwd, trusted: false, config: { packages: [] } });
  assert.deepEqual(empty.agents, []); assert.deepEqual(empty.skills, []); assert.deepEqual(empty.readRoots, []);
  assert.deepEqual(normalizeConfig({ ...config, packages: [] }).packages, []);
  const fixture = scriptedProvider([toolTurn('read', { path: fileURLToPath(new URL('../packages/pen-agent/plugin.ts', import.meta.url)) }),
    input => { assert.match(input.messages.at(-1).content, /outside permitted read roots/); return answer('permission retained'); }]);
  const host = await createHost({ cwd, directory: join(cwd, 'tasks'), config: { ...config, packages: ['dev-agents'] }, provider: fixture.provider });
  t.after(() => host.close());
  assert.equal((await host.run('one', 'read fixture')).output, 'permission retained');
});

test('invalid selection, plugin collisions, missing tools and excluded role routing fail at startup', async t => {
  const cwd = temporary(t);
  for (const packages of [['missing'], ['dev-agents', 'dev-agents'], ['toString'], 'dev-agents']) {
    await assert.rejects(loadCatalog({ cwd, trusted: false, config: { packages } }), /INVALID_PACKAGES/);
  }
  assert.throws(() => validateConfig({ ...config, packages: ['dev-agents', 'dev-agents'] }), /INVALID_CONFIG/);
  const plugin = custom(cwd);
  await assert.rejects(loadCatalog({ cwd, trusted: false, config: plugin.config }), /trust-project/);
  for (const [index, value, expected] of [
    [{ name: 'dev-agents', agents: [] }, /Duplicate plugin names/],
    [{ name: 'fixture', agents: [{ name: 'assistant', description: 'x', instructions: 'x', tools: [] }] }, /reserved/],
    [{ name: 'fixture', agents: [{ name: 'explorer', description: 'x', instructions: 'x', tools: [] }] }, /duplicate agent/],
    [{ name: 'fixture', agents: [], readRoots: 'bad' }, /Invalid plugin readRoots/],
    [{ name: 'fixture', agents: [null] }, /Invalid or duplicate agent/],
  ].map(([value, expected], index) => [index, value, expected])) {
    const path = join(cwd, `invalid-${index}.mjs`); writeFileSync(path, `export default ${JSON.stringify(value)}`);
    await assert.rejects(loadCatalog({ cwd, trusted: true, config: { packages: ['dev-agents'], plugins: [path] } }), expected);
  }
  const path = join(cwd, 'missing-tool.mjs'); writeFileSync(path, `export default ${JSON.stringify({ name: 'fixture', agents: [{ name: 'helper', description: 'x', instructions: 'x', tools: ['missing'] }] })}`);
  await assert.rejects(createHost({ cwd, directory: join(cwd, 'tools'), trusted: true, config: { ...config, packages: [], plugins: [path] } }), /UNKNOWN_TOOL/);
  const normalized = normalizeConfig(config);
  await assert.rejects(createHost({ cwd, directory: join(cwd, 'roles'), config: { packages: [], schemaVersion: 2,
    providers: normalized.providers, models: normalized.models, routing: { default: 'legacy-default', roles: { explorer: 'legacy-default' } } } }), /UNKNOWN_ROLE/);
});

test('custom-only startup snapshots resist caller, module and file edits; instruction reads stay fixed', async t => {
  const cwd = temporary(t), customPackage = custom(cwd), fixture = scriptedProvider();
  writeFileSync(join(cwd, 'AGENTS.md'), 'Original project instructions.');
  const options = { cwd, directory: join(cwd, 'tasks'), config: { ...customPackage.config, permissions: { writeRoots: [cwd] } }, trusted: true, provider: fixture.provider };
  const host = await createHost(options); t.after(() => host.close());
  const exported = (await import(pathToFileURL(customPackage.path).href)).default;
  const originalInstructions = exported.agents[0].instructions;
  exported.agents[0].instructions = 'Changed role instructions.';
  exported.agents[0].tools.push('write');
  customPackage.config.plugins.length = 0;
  writeFileSync(customPackage.source, '---\nname: fixture\ndescription: Fixture skill\n---\nChanged skill instructions.');
  writeFileSync(join(cwd, 'AGENTS.md'), 'Changed project instructions.');
  assert.throws(() => host.catalog.agents[0].tools.push('write'), TypeError);
  assert.throws(() => host.catalog.sources[customPackage.source] = 'changed', TypeError);
  assert.match(host.expand('/skill:fixture arguments'), /Original skill instructions/);
  assert.doesNotMatch(host.expand('/skill:fixture arguments'), /Changed skill instructions/);
  fixture.responses.push(input => {
    assert.match(input.system, /Original role instructions/); assert.match(input.system, /Original skill instructions/);
    assert.match(input.system, /Original project instructions/); assert.doesNotMatch(input.system, /Changed/);
    return toolTurn('read', { path: customPackage.source });
  }, input => { assert.match(input.messages.at(-1).content, /Original skill instructions/); return answer('fixed definitions'); });
  assert.equal((await host.run('one', 'use role fixture', {}, 'helper')).output, 'fixed definitions');
  fixture.responses.push(toolTurn('write', { path: customPackage.source, content: 'Agent changed instructions.' }),
    input => { assert.match(input.messages.at(-1).content, /Active instruction files are fixed at startup/); return answer('write refused'); });
  assert.equal((await host.run('parent', 'instruction write fixture')).output, 'write refused');
  assert.match(readFileSync(customPackage.source, 'utf8'), /Changed skill instructions/);
  const record = join(cwd, 'tasks/one/task.json'), before = readFileSync(record);
  // Reset module metadata to isolate a skill-body-only change on the next startup.
  exported.agents[0].instructions = originalInstructions; exported.agents[0].tools.pop();
  writeFileSync(join(cwd, 'AGENTS.md'), 'Original project instructions.');
  const restarted = await createHost({ ...options, config: { ...customPackage.config, plugins: [customPackage.path] } });
  t.after(() => restarted.close());
  await assert.rejects(restarted.continue('one', 'next', 'resume'), /CATALOG_CHANGED/);
  assert.deepEqual(readFileSync(record), before);
  assert.equal(restarted.runtime.inspect('one').calls[0].result.output, 'fixed definitions');
});

test('historical records without catalog hashes remain readable and are not silently upgraded', async t => {
  const cwd = temporary(t), fixture = scriptedProvider([answer('before'), answer('after')]);
  const options = { cwd, directory: join(cwd, 'tasks'), config: { ...config, packages: ['dev-agents'] }, provider: fixture.provider };
  const host = await createHost(options); t.after(() => host.close());
  await host.run('one', 'original');
  const path = join(cwd, 'tasks/one/task.json'), record = JSON.parse(readFileSync(path, 'utf8'));
  delete record.catalogHash; writeFileSync(path, JSON.stringify(record));
  const restarted = await createHost(options); t.after(() => restarted.close());
  assert.equal((await restarted.continue('one', 'next', 'follow-up')).output, 'after');
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(path, 'utf8')), 'catalogHash'), false);
});
