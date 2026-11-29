#!/usr/bin/env node
// Thin wrapper that connects the ast-grep / semgrep CLIs for the pen-agent
// skills (va-auditor / verifier / pentester). It only runs the installed binary
// and normalizes its JSON; it does NOT port the original tree-sitter context-builder
// (call-graph / data-flow / taint YAML), which stays out of scope.
//
// Usage:
//   node static-scan.mjs semgrep  <target...> [--config <path|registry>] [--timeout <sec>] [--bin <path>]
//   node static-scan.mjs ast-grep <target...> --pattern <pat> --lang <lang> [--timeout <sec>] [--bin <path>]
//   node static-scan.mjs ast-grep <target...> --rule <rule.yml>            [--timeout <sec>] [--bin <path>]
//
// Use --manifest <source_manifest.json> for scope-checked analysis. Positional
// targets remain available for discovery, with coverage.complete=null.
// Default semgrep config is the bundled pattern rules (scripts/semgrep-rules/patterns),
// which enumerate sink positions. Taint rules (reachability + sanitizers) are a
// deliberate, higher-precision pass selected with `--config .../semgrep-rules/taint`.
//
// Always prints ONE JSON object to stdout. status is "ran" | "partial" | "skipped" | "error":
//   - "skipped" means the binary is absent or scope is empty — never a clean 0 findings.
//   - "error"   means the scan failed (or produced no usable result) — not 0 findings.
//   - "partial" retains results while some requested files/errors remain unresolved.
// Exit code: 0 when a JSON scan result was produced (ran/partial/skipped/error);
//            2 on a usage error (bad arguments, a nonexistent target/config/rule);
//            1 on an unexpected wrapper crash.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { checkSourceFile, fileBatches, parseOptions, readScanManifest } from './scan-scope.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SEMGREP_RULES = join(HERE, 'semgrep-rules', 'patterns');
const REGISTRY_CONFIG = /^[pr]\/|^https?:\/\//; // e.g. p/default, r/javascript, https://...
const MAX_BUFFER = 256 * 1024 * 1024;

const language = name => ({ js: 'javascript', jsx: 'javascript', ts: 'typescript', py: 'python',
  rb: 'ruby', rs: 'rust', cc: 'cpp', 'c++': 'cpp', cs: 'csharp', 'c#': 'csharp', kt: 'kotlin' })[String(name).toLowerCase()]
  ?? String(name).toLowerCase();

function emit(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }
function usage(message) { emit({ status: 'error', kind: 'usage', message }); process.exit(2); }

// Honor an explicit --timeout (including 0 = no limit); reject non-numeric/negative.
function timeoutOf(opts) {
  if (opts.timeout === undefined) return 120;
  const t = Number(opts.timeout);
  if (!Number.isFinite(t) || t < 0) usage(`invalid --timeout: ${opts.timeout}`);
  return t;
}

function run(bin, args, timeoutSec, cwd) {
  return new Promise((res) => {
    execFile(bin, args, { timeout: Math.ceil(timeoutSec * 1000), maxBuffer: MAX_BUFFER, cwd },
      (error, stdout, stderr) => res({ error, stdout, stderr }));
  });
}

const binMissing = (e) => e?.code === 'ENOENT';
const overflow = (e) => e && e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
const timedOut = (e) => e && e.killed === true;

// Shared classification of a failed child process (missing binary / buffer / timeout),
// so both tools uphold "not executed != 0 findings" the same way. Returns a result
// object to return as-is, or null when the run reached the scanner's own output.
function preamble(tool, bin, error, base, timeout) {
  if (binMissing(error)) return { tool, status: 'skipped', reason: `${bin} not installed`, ...base };
  if (overflow(error)) return { tool, status: 'error', kind: 'output-too-large', ...base,
    message: 'scan output exceeded the wrapper buffer; narrow the scope or scan fewer paths' };
  if (timedOut(error)) return { tool, status: 'error', kind: 'timeout', ...base,
    message: `scan exceeded the ${timeout}s timeout; narrow the scope or raise --timeout` };
  return null;
}

async function semgrep(targets, opts) {
  const bin = opts.bin || 'semgrep';
  const timeout = timeoutOf(opts);
  const rawConfig = opts.config || DEFAULT_SEMGREP_RULES;
  const registry = REGISTRY_CONFIG.test(rawConfig);
  // A local config must resolve to an existing path; only registry ids may be absent.
  const config = registry ? rawConfig : resolve(rawConfig);
  if (!registry && !existsSync(config)) usage(`semgrep config path does not exist: ${config}`);
  // --no-git-ignore: scan in-scope code even under the target's .gitignore (pentest intent).
  // semgrep's own default .semgrepignore (tests/, node_modules/, ...) still applies to
  // directory scans; the `scanned` count below makes that reduced coverage visible.
  const args = ['scan', '--json', '--quiet', '--metrics=off', '--disable-version-check', '--no-git-ignore', '--config', config, '--', ...targets];
  const { error, stdout, stderr } = await run(bin, args, timeout, opts.cwd);
  const pre = preamble('semgrep', bin, error, { targets, config }, timeout);
  if (pre) return pre;
  let parsed;
  try { parsed = JSON.parse(stdout); } catch { parsed = undefined; }
  if (!parsed || !Array.isArray(parsed.results) || !Array.isArray(parsed.errors) || !Array.isArray(parsed.paths?.scanned)
    || !parsed.results.every(r => r && typeof r.path === 'string')
    || !parsed.errors.every(e => e != null)
    || (parsed.paths.skipped !== undefined && (!Array.isArray(parsed.paths.skipped)
      || !parsed.paths.skipped.every(item => item && typeof item.path === 'string')))) {
    return { tool: 'semgrep', status: 'error', targets, config,
      message: (error && error.message) || 'no valid scanner JSON output', stderr: (stderr || '').slice(0, 2000) };
  }
  const findings = (parsed.results || []).map((r) => ({
    path: r.path, line: r.start?.line, endLine: r.end?.line,
    ruleId: r.check_id, severity: r.extra?.severity, message: r.extra?.message,
  }));
  const errors = parsed.errors.map((e) => e.message || e.long_msg || String(e));
  if (error) errors.push(`Scanner process failed: ${error.code ?? error.signal ?? error.message}`);
  const scannedFiles = parsed.paths.scanned;
  const scanned = scannedFiles.length;
  // Coverage guard: if nothing was actually analyzed (uncovered language, all files
  // ignored/skipped), this is NOT a clean zero-finding result.
  let status, kind;
  if (scanned === 0) { status = 'error'; kind = 'no-files-scanned'; }
  else if (errors.length) status = findings.length ? 'partial' : 'error';
  else status = 'ran';
  const result = { tool: 'semgrep', status, targets, config, registry, scanned, scannedFiles,
    count: findings.length, findings, errors,
    omittedFiles: (parsed.paths.skipped || []).map(item => ({ path: item.path, reason: item.reason || 'scanner-skipped' })) };
  if (kind) result.kind = kind;
  return result;
}

async function astGrep(targets, opts) {
  const bin = opts.bin || 'ast-grep';
  const timeout = timeoutOf(opts);
  let args;
  if (opts.rule) {
    const rule = resolve(opts.rule);
    if (!existsSync(rule)) usage(`ast-grep rule path does not exist: ${rule}`);
    args = ['scan', '--rule', rule, '--inspect', 'entity', '--json', '--', ...targets];
  } else if (opts.pattern && opts.lang) {
    args = ['run', '--pattern', opts.pattern, '--lang', opts.lang, '--inspect', 'entity', '--json', '--', ...targets];
  } else {
    usage('ast-grep needs --rule, or --pattern with --lang');
  }
  const { error, stdout, stderr } = await run(bin, args, timeout, opts.cwd);
  const pre = preamble('ast-grep', bin, error, { targets }, timeout);
  if (pre) return pre;
  let parsed;
  try { parsed = JSON.parse(stdout); } catch { parsed = undefined; }
  if (!Array.isArray(parsed) || !parsed.every(m => m && typeof m.file === 'string' && (m.text === undefined || typeof m.text === 'string'))) {
    return { tool: 'ast-grep', status: 'error', targets,
      message: (error && error.message) || 'no JSON array output', stderr: (stderr || '').slice(0, 2000) };
  }
  // ast-grep exits 0 on matches and 1 on NO matches (both clean); only >=2 is a real
  // error. Do not misreport a genuine no-match result as a failure.
  const failed = !!error && error.code !== 1;
  const findings = parsed.map((m) => ({
    path: m.file, line: (m.range?.start?.line ?? 0) + 1, // ast-grep lines are 0-based
    endLine: (m.range?.end?.line ?? 0) + 1, ruleId: m.ruleId, text: (m.text || '').slice(0, 200),
  }));
  const scannedFiles = [], omittedFiles = [];
  for (const match of stderr.matchAll(/^sg: entity\|file\|(.+): language=([^,\r\n]+)(?:,appliedRuleCount=(\d+))?\r?$/gm)) {
    const applies = opts.rule ? Number(match[3]) > 0 : language(match[2]) === language(opts.lang);
    if (applies) scannedFiles.push(match[1]);
    else omittedFiles.push({ path: match[1], reason: 'no-applicable-language-or-rule' });
  }
  const inspected = /^sg: summary\|file: scannedFileCount=\d+,skippedFileCount=\d+\r?$/m.test(stderr);
  const errors = failed ? [`Scanner process failed: ${error.code ?? error.signal ?? error.message}`] : [];
  if (!inspected) errors.push('Per-file inspection unavailable; scan coverage cannot be verified');
  let status = errors.length ? (findings.length ? 'partial' : 'error') : 'ran';
  let kind;
  if (status === 'ran' && scannedFiles.length === 0) { status = 'error'; kind = 'no-files-scanned'; }
  const result = { tool: 'ast-grep', status, targets, scanned: scannedFiles.length, scannedFiles,
    count: findings.length, findings, omittedFiles, errors };
  if (kind) result.kind = kind;
  if (failed) result.stderr = (stderr || '').slice(0, 2000);
  return result;
}

async function scopedScan(tool, manifestPath, opts) {
  let manifest;
  try { manifest = readScanManifest(manifestPath); } catch (error) { usage(error.message); }
  const root = manifest.target_realpath;
  const expected = manifest.source_files;
  const processed = new Set(), pending = new Map(), findings = [], errors = [], batches = [];
  const ready = expected.filter(file => {
    const reason = checkSourceFile(manifest, file);
    if (reason) pending.set(file, reason);
    return !reason;
  });
  const timeout = timeoutOf(opts), started = Date.now();
  let missingBinary = false;
  for (const candidates of fileBatches(ready)) {
    const batch = candidates.filter(file => {
      const reason = checkSourceFile(manifest, file);
      if (reason) pending.set(file, reason);
      return !reason;
    });
    if (!batch.length) continue;
    const remaining = timeout === 0 ? 0 : timeout - (Date.now() - started) / 1000;
    if (timeout && remaining <= 0) {
      for (const file of batch) pending.set(file, 'timeout');
      continue;
    }
    if (missingBinary) { for (const file of batch) pending.set(file, 'scanner-unavailable'); continue; }
    const result = await (tool === 'semgrep' ? semgrep : astGrep)(batch.map(file => `./${file}`),
      { ...opts, cwd: root, timeout: String(remaining) });
    batches.push({ status: result.status, files: batch, ...(result.kind ? { kind: result.kind } : {}) });
    missingBinary = result.status === 'skipped';
    const allowed = new Set(batch);
    const normalize = path => {
      if (typeof path !== 'string') throw new Error('Scanner returned an invalid path');
      const file = relative(root, resolve(root, path)).split('\\').join('/');
      if (!allowed.has(file)) throw new Error(`Scanner returned an out-of-scope path: ${path}`);
      return file;
    };
    const observed = new Set(), omissions = new Map();
    let invalidOutput = false;
    try {
      for (const path of result.scannedFiles ?? []) observed.add(normalize(path));
      for (const item of result.omittedFiles ?? []) omissions.set(normalize(item.path), item.reason);
      for (const finding of result.findings ?? []) findings.push({ ...finding, path: normalize(finding.path) });
    } catch (error) { errors.push(error.message); invalidOutput = true; }
    errors.push(...(result.errors ?? []));
    if (result.message) errors.push(result.message);
    for (const file of batch) {
      const changed = checkSourceFile(manifest, file);
      if (changed) pending.set(file, changed);
      else if (!invalidOutput && !(result.errors?.length) && result.status === 'ran' && observed.has(file)) processed.add(file);
      else pending.set(file, invalidOutput ? 'invalid-scanner-scope' : omissions.get(file)
        ?? result.kind ?? (result.status === 'skipped' ? 'scanner-unavailable' : result.status === 'ran' ? 'not-reported-by-scanner' : 'scanner-failed'));
    }
  }
  // Files in earlier batches may have changed while a later batch was running.
  for (const file of processed) {
    const reason = checkSourceFile(manifest, file);
    if (reason) { processed.delete(file); pending.set(file, reason); }
  }
  const unprocessed = expected.filter(file => !processed.has(file)).map(path => ({ path, reason: pending.get(path) || 'not-reported-by-scanner' }));
  const complete = expected.length > 0 && manifest.inventory_complete && !manifest.source_errors.length && !unprocessed.length && !errors.length;
  const status = complete ? 'ran' : (processed.size || findings.length) ? 'partial'
    : missingBinary || !expected.length ? 'skipped' : 'error';
  return { tool, status, count: findings.length, findings, scanned: processed.size, errors, batches,
    ...(status === 'skipped' ? { reason: missingBinary ? 'scanner-unavailable' : 'empty-recorded-scope' } : {}),
    coverage: { manifest: resolve(manifestPath), manifestHash: manifest.hash, target: root, complete,
      expected, processed: [...processed].sort(), unprocessed, excluded: manifest.inventory_exclusions,
      policyExclusions: manifest.policy.exclusions ?? [], inventoryComplete: manifest.inventory_complete, inventoryErrors: manifest.source_errors } };
}

async function main() {
  const [tool, ...rest] = process.argv.slice(2);
  if (!['semgrep', 'ast-grep'].includes(tool)) usage('Usage: static-scan.mjs <semgrep|ast-grep> <target... | --manifest path> [options]');
  let positional, opts;
  try { ({ positional, opts } = parseOptions(rest, ['manifest', 'timeout', 'bin', ...(tool === 'semgrep' ? ['config'] : ['pattern', 'lang', 'rule'])])); }
  catch (error) { usage(error.message); }
  if ((!opts.manifest && !positional.length) || (opts.manifest && positional.length)) usage('Use --manifest or positional targets, never both');
  if (tool === 'ast-grep' && (opts.rule ? opts.pattern || opts.lang : !opts.pattern || !opts.lang)) usage('ast-grep needs --rule, or --pattern with --lang');
  timeoutOf(opts);
  // Resolve configuration before switching the scanner cwd to the manifest root.
  if (opts.config && !REGISTRY_CONFIG.test(opts.config)) opts.config = resolve(opts.config);
  if (opts.rule) opts.rule = resolve(opts.rule);
  if (opts.bin?.includes('/')) opts.bin = resolve(opts.bin);
  for (const path of [opts.rule, opts.config && !REGISTRY_CONFIG.test(opts.config) ? opts.config : undefined]) {
    if (path && !existsSync(path)) usage(`configuration path does not exist: ${path}`);
  }
  const configuration = tool === 'semgrep'
    ? { config: opts.config || DEFAULT_SEMGREP_RULES, registry: REGISTRY_CONFIG.test(opts.config || DEFAULT_SEMGREP_RULES) }
    : opts.rule ? { rule: opts.rule } : { pattern: opts.pattern, lang: opts.lang };
  if (opts.manifest) { emit({ ...await scopedScan(tool, opts.manifest, opts), ...configuration }); return; }
  const targets = positional.map((p) => resolve(p));
  for (const t of targets) if (!existsSync(t)) usage(`target does not exist: ${t}`);
  let result;
  if (tool === 'semgrep') result = await semgrep(targets, opts);
  else if (tool === 'ast-grep') result = await astGrep(targets, opts);
  else usage(`unknown tool: ${tool}`);
  emit({ ...result, ...configuration, coverage: { complete: null, reason: 'discovery-only; no recorded scope supplied' } });
}

main().catch((e) => { emit({ status: 'error', message: String(e) }); process.exit(1); });
