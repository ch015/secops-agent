import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFileTools } from '../agent-runtime/native/tools.ts';

function harness(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'native-tools-')), cwd = join(root, 'source'), output = join(root, 'artifacts');
  mkdirSync(cwd); mkdirSync(output); t.after(() => rmSync(root, { recursive: true, force: true }));
  const { tools } = createFileTools({ cwd, readRoots: [cwd], writeRoots: [output], ...options });
  const invoke = (name, args, signal = new AbortController().signal) => tools.find(t => t.name === name).execute(args, { signal, progress() {} });
  return { root, cwd, output, tools, invoke };
}

test('file tools enforce source/output separation, denied secrets, symlinks and hard links', async t => {
  const h = harness(t);
  writeFileSync(join(h.cwd, 'source.js'), 'const secret = 1;\n');
  writeFileSync(join(h.root, 'outside.txt'), 'outside'); writeFileSync(join(h.cwd, '.env'), 'secret');
  symlinkSync(join(h.root, 'outside.txt'), join(h.cwd, 'escape'));
  linkSync(join(h.root, 'outside.txt'), join(h.output, 'hardlink'));
  assert.match(await h.invoke('read', { path: 'source.js' }), /const secret/);
  for (const path of ['../outside.txt', '.env', 'escape']) await assert.rejects(h.invoke('read', { path }), /permitted|denied/);
  await assert.rejects(h.invoke('write', { path: 'source.js', content: 'change' }), /write roots/);
  await assert.rejects(h.invoke('write', { path: join(h.output, 'hardlink'), content: 'change' }), /hard links/);
  assert.equal(readFileSync(join(h.root, 'outside.txt'), 'utf8'), 'outside');
  symlinkSync(h.output, join(h.output, 'alias'));
  await assert.rejects(h.invoke('write', { path: join(h.output, 'alias/new.txt'), content: 'change' }), /symlinks/);
  const path = join(h.output, 'nested/report.md');
  await h.invoke('write', { path, content: 'draft evidence' });
  await h.invoke('edit', { path, oldText: 'draft', newText: 'revised draft' });
  assert.equal(readFileSync(path, 'utf8'), 'revised draft evidence');
  await assert.rejects(h.invoke('edit', { path, oldText: 'missing', newText: '' }), /exactly one/);
});

test('discovery reports limits and omissions without claiming scope coverage', async t => {
  const h = harness(t);
  mkdirSync(join(h.cwd, 'node_modules')); writeFileSync(join(h.cwd, 'node_modules/hidden.js'), 'needle');
  writeFileSync(join(h.cwd, 'a.js'), 'needle\nneedle\n'); writeFileSync(join(h.cwd, 'b.js'), 'needle');
  const found = JSON.parse(await h.invoke('find', { pattern: '*.js', limit: 1 }));
  assert.equal(found.paths.length, 1); assert.equal(found.truncated, true); assert.equal(found.scopeCoverage, false);
  assert.ok(found.omitted.some(path => path.endsWith('node_modules')));
  const matches = JSON.parse(await h.invoke('grep', { pattern: 'needle', limit: 1 }));
  assert.equal(matches.matches.length, 1); assert.equal(matches.truncated, true);
  assert.equal(JSON.parse(await h.invoke('read', { path: 'a.js', limit: 1 })).truncated, true);
});

test('shell is absent by default and explicit shell strips credentials and bounds output', async t => {
  const closed = harness(t); assert.ok(!closed.tools.some(tool => tool.name === 'bash'));
  const h = harness(t, { allowShell: true });
  const original = process.env.PENTEST_TEST_SECRET; process.env.PENTEST_TEST_SECRET = 'must-not-leak';
  t.after(() => { if (original === undefined) delete process.env.PENTEST_TEST_SECRET; else process.env.PENTEST_TEST_SECRET = original; });
  const result = JSON.parse(await h.invoke('bash', { command: 'test -z "$PENTEST_TEST_SECRET" && printf ok' }));
  assert.equal(result.code, 0); assert.equal(result.output, 'ok');
  const long = JSON.parse(await h.invoke('bash', { command: 'head -c 70000 /dev/zero | tr "\\0" x' }));
  assert.equal(long.truncated, true); assert.equal(long.output.length, 64000);
});

test('shell cancellation kills child process groups before delayed effects', async t => {
  const h = harness(t, { allowShell: true, shellTimeoutMs: 2000 }), controller = new AbortController();
  const running = h.invoke('bash', { command: '(sleep 0.6; touch marker) & wait' }, controller.signal);
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(running, /cancelled/);
  await new Promise(resolve => setTimeout(resolve, 700));
  assert.equal(existsSync(join(h.cwd, 'marker')), false);
});
