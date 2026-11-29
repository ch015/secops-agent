import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

const project = fileURLToPath(new URL('../', import.meta.url)), exec = promisify(execFile);

test('clean source installation typechecks and runs CLI/HTTP/recovery contracts without any Pi checkout', { timeout: 60000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'pentest-independent-install-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['package.json', 'package-lock.json', 'tsconfig.json', 'agent-host', 'agent-runtime', 'packages', 'tests', 'config.example.json', 'docs/licenses']) {
    cpSync(join(project, name), join(root, name), { recursive: true, filter: path => {
      const pathParts = relative(project, path).split(sep);
      return !pathParts.includes('node_modules') && !pathParts.includes('engagements') && !pathParts.some(part => part === '.env' || part.startsWith('.env.'));
    } });
  }
  assert.equal(existsSync(join(root, 'upstream')), false);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_OPTIONS: '', NODE_PATH: '', npm_config_audit: 'false', npm_config_fund: 'false' };
  // The enclosing npm ci/install populated the cache. Validation never needs a registry or provider network call.
  await exec('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], { cwd: root, env, timeout: 20000 });
  const lock = readFileSync(join(root, 'package-lock.json'), 'utf8');
  assert.doesNotMatch(lock, /@earendil-works|upstream\/pi|pi-coding-agent/);
  assert.equal(existsSync(join(root, 'node_modules/@earendil-works')), false);
  assert.match(readFileSync(join(root, 'docs/licenses/pi-MIT.txt'), 'utf8'), /Copyright \(c\) 2025 Mario Zechner/);
  await exec(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], { cwd: root, env, timeout: 20000 });
  const help = await exec(process.execPath, ['agent-host/cli.ts', '--help'], { cwd: root, env, timeout: 5000 });
  assert.match(help.stdout, /standalone agent host/);
  const checks = await exec(process.execPath, ['--test', 'tests/provider.test.mjs', 'tests/host.test.mjs',
    'tests/process-recovery.test.mjs', 'tests/skills.test.mjs'], { cwd: root, env, timeout: 20000, maxBuffer: 2_000_000 });
  assert.match(checks.stdout, /[#ℹ] fail 0/); assert.match(checks.stdout, /[#ℹ] skipped 0/);
  assert.equal(existsSync(join(root, 'upstream')), false);
  // Package independence must hold when the excluded source is absent, not just hidden from a list.
  rmSync(join(root, 'packages/pen-agent'), { recursive: true });
  await exec(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], { cwd: root, env, timeout: 20000 });
  const independent = await exec(process.execPath, ['--test', 'tests/package-core.test.mjs', 'tests/service.test.mjs'], { cwd: root, env, timeout: 20000, maxBuffer: 2_000_000 });
  assert.match(independent.stdout, /[#ℹ] fail 0/); assert.match(independent.stdout, /[#ℹ] skipped 0/);
  for (const name of ['dev-agents']) rmSync(join(root, 'packages', name), { recursive: true });
  assert.equal(existsSync(join(root, 'packages/agent-protocol')), true);
  assert.equal(existsSync(join(root, 'packages/agent-client')), true);
  writeFileSync(join(root, 'empty.json'), JSON.stringify({ packages: [], provider: { protocol: 'openai-chat', model: 'fixture' } }));
  const empty = await exec(process.execPath, ['agent-host/cli.ts', 'list', '--config', 'empty.json', '--cwd', root, '--store', join(root, 'state')], { cwd: root, env, timeout: 5000 });
  assert.deepEqual(JSON.parse(empty.stdout).packages, []);
  assert.deepEqual(JSON.parse(empty.stdout).agents, []);
});
