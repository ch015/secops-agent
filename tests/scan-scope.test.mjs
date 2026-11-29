import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createScanManifest } from '../packages/pen-agent/scripts/scan-scope.mjs';

const exec = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const scanner = join(project, 'packages/pen-agent/scripts/static-scan.mjs');
const scopeCli = join(project, 'packages/pen-agent/scripts/scan-scope.mjs');
const env = { ...process.env, SEMGREP_SEND_METRICS: 'off', SEMGREP_ENABLE_VERSION_CHECK: '0' };
async function cli(script, args) {
  try { const result = await exec(process.execPath, [script, ...args], { cwd: project, env, timeout: 20000 });
    return { code: 0, json: JSON.parse(result.stdout) };
  } catch (error) { return { code: error.code, json: JSON.parse(error.stdout) }; }
}
function fixture(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'pentest-scope-'));
  const root = join(dir, 'target'), manifest = join(dir, 'source_manifest.json'), log = join(dir, 'scanner-calls.jsonl');
  mkdirSync(root);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, body) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), body); };
  for (const [path, body] of Object.entries(files)) put(path, body);
  const snapshot = (exclusions = []) => {
    const data = createScanManifest(root, exclusions);
    writeFileSync(manifest, JSON.stringify(data));
    return data;
  };
  return { dir, root, manifest, log, put, snapshot };
}
function mockSemgrep(f, body = 'console.log(JSON.stringify({results: [], errors: [], paths: {scanned: files}}));') {
  const bin = join(f.dir, 'semgrep-fixture.mjs');
  writeFileSync(bin, `#!${process.execPath}\nimport { appendFileSync, writeFileSync } from 'node:fs';\n`
    + `const files = process.argv.slice(process.argv.indexOf('--') + 1);\n`
    + `appendFileSync(${JSON.stringify(f.log)}, JSON.stringify(files) + '\\n');\n${body}\n`, { mode: 0o700 });
  return bin;
}
const run = (f, extra = []) => cli(scanner, ['semgrep', '--manifest', f.manifest, ...extra]);
const exclude = path => ({ path, reason: 'fixture scope decision', evidence: 'synthetic build inputs identify the canonical source' });

test('inventory preserves gitignored/test/generated source and records intentional exclusions with evidence', t => {
  const f = fixture(t, { '.gitignore': 'src/ignored.js\n', 'src/ignored.js': 'eval(input);',
    'tests/a.test.js': 'it("test", () => eval(input));', 'generated/client.js': '// @generated\neval(input);',
    'build/install.js': 'eval(input);', 'release/copy.js': 'eval(input);', 'dist/copy.js': 'eval(input);',
    'node_modules/pkg/index.js': 'eval(input);' });
  const m = f.snapshot([exclude('release')]);
  assert.deepEqual(m.source_files, ['.gitignore', 'build/install.js', 'generated/client.js', 'src/ignored.js', 'tests/a.test.js']);
  assert.deepEqual(m.inventory_exclusions.map(e => e.path), ['dist', 'node_modules', 'release']);
  assert.equal(m.inventory_exclusions.find(e => e.path === 'release').evidence, exclude('release').evidence);
  assert.equal(m.inventory_complete, true);
});

test('scope CLI creates an external immutable snapshot and rejects exclusions without evidence', async t => {
  const f = fixture(t, { 'app.js': 'eval(input);' });
  assert.equal((await cli(scopeCli, [f.root, '--out', f.manifest])).code, 0);
  const original = readFileSync(f.manifest);
  f.put('new.js', 'eval(input);');
  assert.equal((await cli(scopeCli, [f.root, '--out', f.manifest])).code, 2);
  assert.deepEqual(readFileSync(f.manifest), original);
  assert.equal((await cli(scopeCli, [f.root, '--out', join(f.root, 'scope.json')])).code, 2);
  const alias = join(f.dir, 'target-alias');
  symlinkSync(f.root, alias);
  assert.equal((await cli(scopeCli, [f.root, '--out', join(alias, 'new-dir/scope.json')])).code, 2);
  assert.equal(existsSync(join(f.root, 'new-dir')), false);
  assert.throws(() => f.snapshot([{ path: 'app.js', reason: 'arbitrary' }]), /reason and evidence/);
  assert.throws(() => f.snapshot([exclude('../escape')]), /Invalid.*path/);
});

test('zero findings still account for every selected file; excluded files never reach the scanner', async t => {
  const f = fixture(t, { 'src/space name.js': 'const x = 1;', '-leading.js': 'const y = 2;', 'release/copy.js': 'eval(input);' });
  const m = f.snapshot([exclude('release')]);
  const { json } = await run(f, ['--bin', mockSemgrep(f)]);
  assert.equal(json.status, 'ran');
  assert.equal(json.count, 0);
  assert.equal(json.config, join(project, 'packages/pen-agent/scripts/semgrep-rules/patterns'));
  assert.equal(json.registry, false);
  assert.equal(json.coverage.complete, true);
  assert.deepEqual(json.coverage.processed, m.source_files);
  assert.deepEqual(json.coverage.unprocessed, []);
  assert.deepEqual(JSON.parse(readFileSync(f.log, 'utf8')), m.source_files.map(p => `./${p}`));
  assert.equal(json.coverage.excluded[0].path, 'release');
});

test('an omitted file stays unprocessed even when the scanner returns successful empty findings', async t => {
  const f = fixture(t, { 'app.js': 'const x = 1;', 'config.yaml': 'key: value' });
  f.snapshot();
  const bin = mockSemgrep(f, 'console.log(JSON.stringify({results: [], errors: [], paths: {scanned: [files[0]]}}));');
  const { json } = await run(f, ['--bin', bin]);
  assert.equal(json.status, 'partial');
  assert.equal(json.coverage.complete, false);
  assert.deepEqual(json.coverage.unprocessed, [{ path: 'config.yaml', reason: 'not-reported-by-scanner' }]);
});

test('equal file counts cannot hide an out-of-scope replacement', async t => {
  const f = fixture(t, { 'app.js': 'const x = 1;', 'excluded.js': 'eval(input);' });
  f.snapshot([exclude('excluded.js')]);
  const bin = mockSemgrep(f, 'console.log(JSON.stringify({results: [], errors: [], paths: {scanned: ["./excluded.js"]}}));');
  const { json } = await run(f, ['--bin', bin]);
  assert.equal(json.status, 'error');
  assert.equal(json.scanned, 0);
  assert.match(json.errors.join(' '), /out-of-scope/);
  assert.equal(json.coverage.unprocessed[0].path, 'app.js');
});

test('missing, changed and symlink-replaced source is never silently removed or sent to a scanner', async t => {
  const f = fixture(t, { 'ok.js': 'const x = 1;', 'changed.js': 'old', 'missing.js': 'old', 'linked.js': 'old' });
  f.snapshot();
  f.put('changed.js', 'new');
  rmSync(join(f.root, 'missing.js'));
  rmSync(join(f.root, 'linked.js'));
  writeFileSync(join(f.dir, 'outside.js'), 'outside');
  symlinkSync(join(f.dir, 'outside.js'), join(f.root, 'linked.js'));
  const { json } = await run(f, ['--bin', mockSemgrep(f)]);
  assert.equal(json.status, 'partial');
  assert.deepEqual(json.coverage.processed, ['ok.js']);
  assert.deepEqual(json.coverage.unprocessed.map(item => item.path), ['changed.js', 'linked.js', 'missing.js']);
  assert.deepEqual(JSON.parse(readFileSync(f.log, 'utf8')), ['./ok.js']);
});

test('source edits during scanning invalidate coverage without rewriting the snapshot', async t => {
  const f = fixture(t, { 'app.js': 'const x = 1;' });
  f.snapshot();
  const before = readFileSync(f.manifest);
  const bin = mockSemgrep(f, 'writeFileSync(files[0], "changed during scan"); console.log(JSON.stringify({results: [], errors: [], paths: {scanned: files}}));');
  const { json } = await run(f, ['--bin', bin]);
  assert.equal(json.coverage.complete, false);
  assert.deepEqual(json.coverage.unprocessed, [{ path: 'app.js', reason: 'source-changed' }]);
  assert.deepEqual(readFileSync(f.manifest), before);
});

test('valid JSON followed by exit 2 stays failed, with every affected file pending', async t => {
  const f = fixture(t, { 'app.js': 'const x = 1;' });
  f.snapshot();
  const bin = mockSemgrep(f, 'console.log(JSON.stringify({results: [], errors: [], paths: {scanned: files}})); process.exitCode = 2;');
  const { json } = await run(f, ['--bin', bin]);
  assert.equal(json.status, 'error');
  assert.equal(json.coverage.complete, false);
  assert.equal(json.coverage.unprocessed.length, 1);
  assert.match(json.errors.join(' '), /process failed: 2/);
});

test('scope batches do not truncate the requested inventory', async t => {
  const files = Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`src/f${i}.js`, 'const x = 1;']));
  const f = fixture(t, files), m = f.snapshot();
  const { json } = await run(f, ['--bin', mockSemgrep(f)]);
  assert.equal(json.status, 'ran');
  assert.deepEqual(json.coverage.processed, m.source_files);
  const calls = readFileSync(f.log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.length, 2);
  assert.equal(calls.flat().length, 205);
});

test('source changes between batches are rejected before the next scanner invocation', async t => {
  const files = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`src/f${String(i).padStart(3, '0')}.js`, 'const x = 1;']));
  const f = fixture(t, files);
  f.snapshot();
  const bin = mockSemgrep(f, 'writeFileSync("src/f200.js", "changed between batches"); console.log(JSON.stringify({results: [], errors: [], paths: {scanned: files}}));');
  const { json } = await run(f, ['--bin', bin]);
  assert.equal(json.status, 'partial');
  assert.equal(json.coverage.processed.length, 200);
  assert.deepEqual(json.coverage.unprocessed, [{ path: 'src/f200.js', reason: 'source-changed' }]);
  assert.equal(readFileSync(f.log, 'utf8').trim().split('\n').length, 1);
});

test('malformed scanner JSON retains pending scope instead of losing the coverage receipt', async t => {
  const f = fixture(t, { 'app.js': 'const x = 1;' });
  f.snapshot();
  const bin = mockSemgrep(f, 'console.log(JSON.stringify({results: [null], errors: [], paths: {scanned: files}}));');
  const { code, json } = await run(f, ['--bin', bin]);
  assert.equal(code, 0);
  assert.equal(json.status, 'error');
  assert.equal(json.coverage.complete, false);
  assert.deepEqual(json.coverage.unprocessed, [{ path: 'app.js', reason: 'scanner-failed' }]);
});

test('modified manifests, unknown options and combined scopes fail before launching a scanner', async t => {
  const f = fixture(t, { 'app.js': 'eval(input);' }), m = f.snapshot();
  assert.equal((await run(f, ['--confgi', '/missing.yml'])).code, 2);
  assert.equal((await run(f, [f.root])).code, 2);
  writeFileSync(f.manifest, JSON.stringify({ ...m, source_files: ['../escape.js'] }));
  const { code, json } = await run(f, ['--bin', '/missing-binary']);
  assert.equal(code, 2);
  assert.match(json.message, /modified source manifest/);
});

test('empty scopes do not launch the scanner or claim a completed clean scan', async t => {
  const f = fixture(t, { 'dist/app.js': 'eval(input);' });
  f.snapshot();
  const { json } = await run(f, ['--bin', '/missing-binary']);
  assert.equal(json.status, 'skipped');
  assert.equal(json.reason, 'empty-recorded-scope');
  assert.equal(json.coverage.complete, false);
});

for (const tool of ['semgrep', 'ast-grep']) {
  test(`${tool} scans the exact recorded set through ignore rules while keeping intentional exclusions`, async t => {
    const f = fixture(t, { '.gitignore': 'src/ignored.js\n', '.semgrepignore': 'src/ignored.js\n',
      'src/ignored.js': 'eval(input);', 'tests/a.test.js': 'eval(input);', 'clean.js': 'const x = 1;',
      'release/copy.js': 'eval(input);', 'dist/copy.js': 'eval(input);' });
    execFileSync('git', ['init', '-q', f.root]);
    const m = f.snapshot([exclude('.gitignore'), exclude('release')]);
    const args = [tool, '--manifest', f.manifest, ...(tool === 'ast-grep' ? ['--pattern', 'eval($X)', '--lang', 'js'] : [])];
    const { json } = await cli(scanner, args);
    if (json.status === 'skipped' && json.reason === 'scanner-unavailable') { t.skip(`${tool} not installed`); return; }
    assert.equal(json.status, 'ran', JSON.stringify(json));
    assert.equal(json.count, 2);
    assert.deepEqual(json.coverage.processed, m.source_files);
    assert.ok(json.findings.every(f => ['src/ignored.js', 'tests/a.test.js'].includes(f.path)));
  });
}

test('ast-grep reports no-match files as processed and wrong-language files as pending in pattern and rule modes', async t => {
  const f = fixture(t, { 'clean.js': 'const x = 1;', 'other.py': 'print("hello")' });
  f.snapshot();
  const rule = join(f.dir, 'rule.yml');
  writeFileSync(rule, 'id: eval-call\nlanguage: JavaScript\nrule:\n  pattern: eval($X)\nseverity: warning\n');
  for (const options of [['--pattern', 'eval($X)', '--lang', 'js'], ['--rule', rule]]) {
    const { json } = await cli(scanner, ['ast-grep', '--manifest', f.manifest, ...options]);
    if (json.status === 'skipped') { t.skip('ast-grep not installed'); return; }
    assert.equal(json.status, 'partial', JSON.stringify(json));
    assert.equal(json.count, 0);
    assert.deepEqual(json.coverage.processed, ['clean.js']);
    assert.deepEqual(json.coverage.unprocessed, [{ path: 'other.py', reason: 'no-applicable-language-or-rule' }]);
  }
});

test('ast-grep discovery over only ignored files is not reported as a clean zero', async t => {
  const f = fixture(t, { '.gitignore': 'ignored.js\n', 'ignored.js': 'eval(input);' });
  execFileSync('git', ['init', '-q', f.root]);
  const { json } = await cli(scanner, ['ast-grep', f.root, '--pattern', 'eval($X)', '--lang', 'js']);
  if (json.status === 'skipped') { t.skip('ast-grep not installed'); return; }
  assert.equal(json.status, 'error');
  assert.equal(json.kind, 'no-files-scanned');
  assert.equal(json.coverage.complete, null);
});
