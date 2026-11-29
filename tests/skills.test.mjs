import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { discoverSkills, expandSkill, formatSkillsForPrompt } from '../agent-runtime/skills.ts';
import { loadCatalog } from '../agent-host/host.ts';

const project = fileURLToPath(new URL('../', import.meta.url));
const packageRoot = join(project, 'packages/pen-agent');
const skillRoot = join(packageRoot, 'skills');
const expected = [
  'pen-agent', 'pen-agent-va', 'pen-agent-verifier',
  'pen-agent-pentest', 'pen-agent-redteam', 'pen-agent-feedback',
  'pen-agent-compliance', 'pen-agent-fix', 'pen-agent-report', 'pen-agent-status',
].sort();
const temporary = mkdtempSync(join(tmpdir(), 'isekai-skills-'));
after(() => rmSync(temporary, { recursive: true, force: true }));

test('standalone loader discovers all ten bundled skills and seven roles with their source paths', async () => {
  const catalog = await loadCatalog({ cwd: project, trusted: false });
  assert.deepEqual(catalog.agents.map((agent) => agent.name).sort(),
    ['explorer', 'pentester', 'reporter', 'reviewer', 'va-auditor', 'verifier', 'worker']);
  const ownSkills = catalog.skills;
  assert.deepEqual(ownSkills.map((skill) => skill.name).sort(), expected);
  const advertised = formatSkillsForPrompt(ownSkills);
  for (const skill of ownSkills) {
    assert.equal(skill.filePath, join(skillRoot, skill.name, 'SKILL.md'));
    assert.ok(advertised.includes(skill.filePath));
  }
});

test('untrusted skill directories are not read and skill invocations resolve only installed names', () => {
  assert.deepEqual(discoverSkills([join(temporary, 'does-not-exist')], false), []);
  const skills = discoverSkills([skillRoot], true);
  assert.match(expandSkill('/skill:pen-agent-va target path', skills), /User arguments \(\$ARGUMENTS\):\ntarget path/);
  assert.throws(() => expandSkill('/skill:untrusted-code request', skills), /Unknown or untrusted/);
});

test('exported entrypoints and their original skill phase references resolve inside the package', () => {
  const documents = readdirSync(skillRoot).map((name) => join(skillRoot, name, 'SKILL.md'));
  const checked = new Set();
  for (let index = 0; index < documents.length; index++) {
    const document = documents[index];
    if (checked.has(document)) continue;
    checked.add(document);
    const text = readFileSync(document, 'utf8');
    for (const match of text.matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
      const link = match[1].split('#')[0];
      if (!link || /^(?:https?:|mailto:)/.test(link)) continue;
      const destination = resolve(dirname(document), decodeURIComponent(link));
      assert.ok(destination.startsWith(packageRoot + sep), `Reference escapes package: ${link}`);
      assert.ok(existsSync(destination), `Missing reference in ${document}: ${link}`);
      if (destination.endsWith(`${sep}SKILL.md`)) documents.push(destination);
    }
  }
});

test('vendored references retain the recorded source hashes and attribution', () => {
  const provenance = JSON.parse(readFileSync(join(packageRoot, 'provenance.json'), 'utf8'));
  assert.equal(provenance.sourceProject, 'code-pentester');
  assert.equal(provenance.snapshotKind, 'working-tree');
  assert.ok(provenance.files.length > 0);
  assert.ok(provenance.files.some((entry) => entry.path === 'LICENSE'));
  for (const entry of provenance.files) {
    const file = resolve(packageRoot, 'resources', entry.path);
    assert.ok(file.startsWith(join(packageRoot, 'resources') + sep));
    // Historical assessment artifacts stay local; preserve and verify their
    // original hashes when present, but do not require them in a Git checkout.
    if (entry.path.startsWith('knowledge-base/engagements/') && !existsSync(file)) continue;
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), entry.sha256, entry.path);
  }
});
