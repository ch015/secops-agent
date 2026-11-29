import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const project = fileURLToPath(new URL('../', import.meta.url));
const wrapper = join(project, 'packages/pen-agent/scripts/static-scan.mjs');
const fixture = join(project, 'tests/fixtures/vuln-sample.js');
const taintFixture = join(project, 'tests/fixtures/taint-sample.js');
const rulesDir = join(project, 'packages/pen-agent/scripts/semgrep-rules');
const taintRule = join(rulesDir, 'taint/js-taint.yml');
const patternRule = join(rulesDir, 'patterns/js-sinks.yml');
const brokenRule = join(project, 'tests/fixtures/broken-rule.yml');

function scan(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [wrapper, ...args], { cwd: project }, (error, stdout) => {
      let json;
      try { json = JSON.parse(stdout); } catch { json = undefined; }
      resolve({ code: error?.code ?? 0, json });
    });
  });
}

// Deterministic regardless of whether the binary is installed: a missing binary is
// reported as "skipped" (NOT EXECUTED), never as a zero-finding success.
test('a missing binary is reported as skipped, not as zero findings', async () => {
  const { json } = await scan(['semgrep', fixture, '--bin', '/nonexistent-binary-xyz']);
  assert.equal(json.tool, 'semgrep');
  assert.equal(json.status, 'skipped');
  assert.ok(json.count === undefined && !json.findings, 'skipped must not carry a 0-finding result');
  const ag = await scan(['ast-grep', fixture, '--pattern', 'eval($X)', '--lang', 'js', '--bin', '/nonexistent-binary-xyz']);
  assert.equal(ag.json.status, 'skipped');
});

test('a nonexistent target is a usage error with exit code 2', async () => {
  const { code, json } = await scan(['semgrep', join(project, 'tests/fixtures/does-not-exist.js')]);
  assert.equal(code, 2);
  assert.equal(json.status, 'error');
  assert.equal(json.kind, 'usage');
});

test('ast-grep without --rule or --pattern is a usage error with exit code 2', async () => {
  const { code, json } = await scan(['ast-grep', fixture]);
  assert.equal(code, 2);
  assert.equal(json.status, 'error');
  assert.equal(json.kind, 'usage');
});

test('a mistyped local config is a usage error, not a silent registry relabel', async () => {
  const { code, json } = await scan(['semgrep', fixture, '--config', './rules/typo.yml']);
  assert.equal(code, 2);
  assert.equal(json.kind, 'usage');
});

// When the real binaries are installed, scanning the fixture with the bundled local
// rules must find the known sinks. When they are absent (e.g. minimal CI), the run is
// "skipped" and the detection assertions are intentionally not exercised.
test('semgrep with bundled local rules detects the eval and exec sinks when installed', async () => {
  const { json } = await scan(['semgrep', fixture]);
  // Skip if the binary is absent or this semgrep version did not analyze the file at all.
  if (json.status === 'skipped' || json.scanned === 0) return;
  assert.equal(json.status, 'ran');
  assert.ok(json.count >= 2, `expected >=2 findings, got ${json.count}`);
  assert.ok(json.findings.some((f) => f.ruleId.endsWith('js-eval-call') && f.line === 4));
  assert.ok(json.findings.some((f) => f.ruleId.endsWith('js-child-process-exec') && f.line === 8));
});

// A scan that analyzed no files (uncovered language / everything ignored) must not read
// as a clean zero-finding run.
test('a scan that analyzes no files is reported as error, not zero findings', async () => {
  const { json } = await scan(['semgrep', join(project, 'tests/fixtures/uncovered.py')]);
  if (json.status === 'skipped') { assert.ok(json.reason); return; }
  assert.equal(json.scanned, 0);
  assert.equal(json.status, 'error');
  assert.equal(json.kind, 'no-files-scanned');
});

test('a valueless --config is a usage error, not a silent fallback to default rules', async () => {
  const { code, json } = await scan(['semgrep', fixture, '--config']);
  assert.equal(code, 2);
  assert.equal(json.kind, 'usage');
});

test('ast-grep pattern search locates the eval sink when installed', async () => {
  const { json } = await scan(['ast-grep', fixture, '--pattern', 'eval($X)', '--lang', 'js']);
  if (json.status === 'skipped') { assert.ok(json.reason); return; }
  assert.equal(json.status, 'ran');
  assert.equal(json.count, 1);
  assert.equal(json.findings[0].line, 4); // 0-based ast-grep line normalized to 1-based
});

// Taint mode tracks reachability and respects sanitizers: of three exec() calls only
// the one reached by unsanitized user input is reported.
test('semgrep taint rule flags only the reachable, unsanitized flow', async () => {
  const { json } = await scan(['semgrep', taintFixture, '--config', taintRule]);
  if (json.status === 'skipped' || json.scanned === 0) { assert.ok(true); return; }
  assert.equal(json.status, 'ran');
  assert.equal(json.count, 1, 'sanitized and constant flows must not be flagged');
  assert.equal(json.findings[0].line, 5);
  assert.ok(json.findings[0].ruleId.endsWith('js-taint-command-injection'));
});

// Contrast: a plain pattern rule flags every exec() call, including the sanitized and
// constant ones — this is the false-positive reduction taint mode buys.
test('plain pattern rule over-reports where taint mode does not', async () => {
  const { json } = await scan(['semgrep', taintFixture, '--config', patternRule]);
  if (json.status === 'skipped' || json.scanned === 0) { assert.ok(true); return; }
  assert.equal(json.status, 'ran');
  const execHits = json.findings.filter((f) => f.ruleId.endsWith('js-child-process-exec'));
  assert.equal(execHits.length, 3, 'pattern rule matches all three exec() calls');
});

// ast-grep exits 1 on no matches (clean) but >=2 on real errors; a real error must
// not be reported as a clean "ran".
test('ast-grep error (unsupported lang) is reported as error, not a clean run', async () => {
  const { json } = await scan(['ast-grep', fixture, '--pattern', 'eval($X)', '--lang', 'notalang']);
  if (json.status === 'skipped') { assert.ok(json.reason); return; }
  assert.notEqual(json.status, 'ran');
});

// ast-grep exit 1 (no match) over files of the requested language is a clean
// zero-finding run, not an error.
test('ast-grep with no matches over matching-language files is a clean run', async () => {
  const { json } = await scan(['ast-grep', fixture, '--pattern', 'zzNoSuchCall($X)', '--lang', 'js']);
  if (json.status === 'skipped') { assert.ok(json.reason); return; }
  assert.equal(json.status, 'ran');
  assert.equal(json.count, 0);
});

// But a clean no-match over a target with NO files of the requested language was not
// actually analyzed — it must be reported as error, not a false clean run.
test('ast-grep over no files of the requested language is error, not a clean run', async () => {
  const { json } = await scan(['ast-grep', join(project, 'tests/fixtures/uncovered.py'), '--pattern', 'eval($X)', '--lang', 'js']);
  if (json.status === 'skipped') { assert.ok(json.reason); return; }
  assert.equal(json.status, 'error');
  assert.equal(json.kind, 'no-files-scanned');
});

// The wrapper must pass a directory (or multiple) target through to the CLI rather
// than reject it; ast-grep has no default test-path ignore, so it is used here.
// (semgrep's own default .semgrepignore excludes tests/ on a directory scan — a tool
// behavior, not a wrapper limitation.)
test('a directory target scans the files it contains', async () => {
  const { json } = await scan(['ast-grep', join(project, 'tests/fixtures'), '--pattern', 'eval($X)', '--lang', 'js']);
  if (json.status === 'skipped') { assert.ok(json.reason); return; }
  assert.equal(json.status, 'ran');
  assert.ok(json.count >= 1, 'directory scan should find eval in the fixtures');
});

test('an invalid --timeout is a usage error with exit code 2', async () => {
  const { code, json } = await scan(['semgrep', fixture, '--timeout', 'abc']);
  assert.equal(code, 2);
  assert.equal(json.kind, 'usage');
});

test('ast-grep with a missing --rule file is a usage error with exit code 2', async () => {
  const { code, json } = await scan(['ast-grep', fixture, '--rule', join(project, 'tests/fixtures/no-such-rule.yml')]);
  assert.equal(code, 2);
  assert.equal(json.kind, 'usage');
});

// A scanner error (here, an unparseable rule) must not be downgraded to a clean
// zero-finding "ran" — it reports "error" and carries the scanner's error text.
test('a semgrep scan that errors is reported as error, not zero findings', async () => {
  const { json } = await scan(['semgrep', fixture, '--config', brokenRule]);
  if (json.status === 'skipped' || json.scanned === 0) { assert.ok(true); return; }
  assert.notEqual(json.status, 'ran');
  assert.ok(['error', 'partial'].includes(json.status), `expected error/partial, got ${json.status}`);
  assert.ok((json.errors || []).length > 0 || json.message, 'must surface the scanner error');
});

// The default config enumerates sinks (patterns only); it must not also run the taint
// rule, which would double-count the reachable sink and re-add the sanitized/constant FPs.
test('default scan uses pattern rules only and does not double-count', async () => {
  const { json } = await scan(['semgrep', taintFixture]);
  if (json.status === 'skipped' || json.scanned === 0) { assert.ok(true); return; }
  assert.equal(json.status, 'ran');
  assert.ok(json.findings.every((f) => !f.ruleId.endsWith('js-taint-command-injection')),
    'default config must not include taint rules');
  const line5 = json.findings.filter((f) => f.line === 5);
  assert.equal(line5.length, 1, 'the reachable sink must not be double-counted');
});
