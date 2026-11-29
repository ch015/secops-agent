#!/usr/bin/env node
// Pi adapter for code-pentester's source_manifest.json scope fields, not its
// agent-plan/workload or publication runtime. Inventory/path/batching rules are
// adapted from source-manifest.js and source-scope.js (MIT; ../resources/LICENSE).
// See scope-provenance.json. Never import the sibling checkout at runtime.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const stableJson = value => Array.isArray(value) ? `[${value.map(stableJson).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`
    : JSON.stringify(value);
const within = (file, parent) => file === parent || file.startsWith(`${parent}/`);

export function parseOptions(argv, allowed) {
  const positional = [], opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const equal = arg.indexOf('=');
    const key = arg.slice(2, equal < 0 ? undefined : equal);
    if (!allowed.includes(key)) throw new Error(`Unknown option: --${key}`);
    if (Object.hasOwn(opts, key)) throw new Error(`Duplicate option: --${key}`);
    const value = equal < 0 ? argv[++i] : arg.slice(equal + 1);
    if (!value || (equal < 0 && value.startsWith('--'))) throw new Error(`--${key} needs a value`);
    opts[key] = value;
  }
  return { positional, opts };
}

export function sourcePath(file) {
  if (typeof file !== 'string' || !file || isAbsolute(file) || /^[a-z]:/i.test(file)
    || /[\\\r\n\0]/.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid root-relative source path: ${JSON.stringify(file)}`);
  }
  return file;
}

function defaultPolicy() {
  const config = JSON.parse(readFileSync(new URL('../resources/ch015.config.json', import.meta.url), 'utf8'));
  return {
    inventoryVersion: 1,
    codeExtensions: [...new Set([...config.codeExtensions,
      '.json', '.xml', '.plist', '.html', '.ini', '.conf', '.cfg', '.lock', '.command', '.gradle',
      '.properties', '.csproj', '.sln', '.prisma', '.proto', '.graphql', '.gql', '.xsd', '.avsc',
      '.md', '.rst', '.txt', '.adoc', '.pem', '.key', '.crt', '.cer', '.der', '.p12', '.pfx', '.jks', '.keystore', '.pub'])].sort(),
    fileNames: ['package.json', 'go.mod', 'go.sum', 'Cargo.toml', 'pom.xml', 'build.gradle', 'settings.gradle',
      'pyproject.toml', 'requirements.txt', 'composer.json', 'Gemfile', 'mix.exs', 'Dockerfile', 'Containerfile',
      'Makefile', 'CMakeLists.txt', 'Jenkinsfile', 'Vagrantfile', 'Procfile', '.gitignore', '.npmrc', '.yarnrc', '.env', '.env.example'],
    excludedDirs: ['.git', '.hg', '.svn', 'node_modules', 'vendor', 'dist', 'coverage', '.next', '.nuxt',
      '.cache', '.ch015', '.pentester', '.claude', '.cursor', 'target', '__pycache__', '.venv', 'venv', 'out'].sort(),
    excludedRootDirPrefixes: ['.ch015-engagement-'], excludedPaths: [], exclusions: [],
  };
}

function validateExclusions(exclusions) {
  if (!Array.isArray(exclusions)) throw new Error('Exclusions must be an array of path/reason/evidence');
  for (const entry of exclusions) {
    sourcePath(entry?.path);
    if (typeof entry.reason !== 'string' || !entry.reason.trim()
      || typeof entry.evidence !== 'string' || !entry.evidence.trim()) {
      throw new Error('Source exclusions require reason and evidence');
    }
  }
}

export function createScanManifest(target, exclusions = []) {
  validateExclusions(exclusions);
  const root = realpathSync(target);
  if (!lstatSync(root).isDirectory()) throw new Error('Scope target must be a directory');
  const policy = { ...defaultPolicy(), exclusions, excludedPaths: exclusions.map(item => item.path) };
  const sourceFiles = [], hashes = {}, omitted = [], errors = [];
  function walk(dir) {
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); }
    catch (error) { errors.push({ file: dir || '.', error: error.code || error.message }); return; }
    for (const entry of entries) {
      const file = dir ? `${dir}/${entry.name}` : entry.name;
      try { sourcePath(file); }
      catch (error) { errors.push({ file, error: error.message }); continue; }
      const exclusion = exclusions.find(item => within(file, item.path));
      if (exclusion) { omitted.push({ path: file, reason: exclusion.reason, evidence: exclusion.evidence }); continue; }
      if (entry.isSymbolicLink()) { omitted.push({ path: file, reason: 'symbolic link; target not traversed' }); continue; }
      if (entry.isDirectory()) {
        if (policy.excludedDirs.includes(entry.name)
          || (!dir && policy.excludedRootDirPrefixes.some(prefix => entry.name.startsWith(prefix)))) {
          omitted.push({ path: file, reason: 'directory excluded by recorded source policy' });
        } else walk(file);
        continue;
      }
      if (!entry.isFile() || (!policy.codeExtensions.includes(extname(file).toLowerCase()) && !policy.fileNames.includes(entry.name))) {
        omitted.push({ path: file, reason: 'file type outside configured source/configuration inventory' }); continue;
      }
      sourceFiles.push(file);
      try { hashes[file] = digest(readFileSync(join(root, file))); }
      catch (error) { hashes[file] = null; errors.push({ file, error: error.code || error.message }); }
    }
  }
  walk('');
  const core = { schema_version: 2, adapter: 'pi-static-scan-v1', target_realpath: root, policy,
    source_file_count: sourceFiles.length, source_files: sourceFiles.sort(), source_content_hashes: hashes,
    inventory_exclusions: omitted.sort((a, b) => a.path.localeCompare(b.path)), source_errors: errors,
    inventory_complete: errors.length === 0 };
  return { ...core, hash: digest(stableJson(core)), generated_at: new Date().toISOString() };
}

export function readScanManifest(path) {
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const { hash, generated_at, ...core } = manifest;
  if (manifest.schema_version !== 2 || hash !== digest(stableJson(core))
    || !isAbsolute(manifest.target_realpath || '') || !Array.isArray(manifest.source_files)
    || new Set(manifest.source_files).size !== manifest.source_files.length
    || !manifest.source_content_hashes || typeof manifest.inventory_complete !== 'boolean'
    || !Array.isArray(manifest.source_errors) || !Array.isArray(manifest.inventory_exclusions)) {
    throw new Error('Invalid or modified source manifest; create a new snapshot instead of rewriting saved scope');
  }
  const policy = manifest.policy;
  if (!policy || !Array.isArray(policy.excludedDirs) || !Array.isArray(policy.excludedPaths)) throw new Error('Missing source policy');
  validateExclusions(policy.exclusions ?? []);
  policy.excludedPaths.forEach(sourcePath);
  for (const item of manifest.inventory_exclusions) {
    sourcePath(item.path);
    if (typeof item.reason !== 'string' || !item.reason.trim()) throw new Error('Inventory exclusion needs a reason');
  }
  for (const file of manifest.source_files) {
    sourcePath(file);
    const hash = manifest.source_content_hashes[file];
    if (hash !== null && !/^[a-f0-9]{64}$/.test(hash ?? '')) throw new Error(`Missing source hash: ${file}`);
    const parts = file.split('/');
    const excludedDir = parts.slice(0, -1).some((part, i) => policy.excludedDirs.includes(part)
      && !(part === 'vendor' && policy.includedPaths?.some(p => within(p, parts.slice(0, i + 1).join('/')))));
    if (excludedDir || policy.excludedPaths.some(p => within(file, p))
      || (policy.exclusions ?? []).some(item => within(file, item.path))
      || manifest.inventory_exclusions.some(item => within(file, item.path))
      || policy.excludedRootDirPrefixes?.some(prefix => parts.length > 1 && parts[0].startsWith(prefix))
      || (policy.includedPaths?.length && !policy.includedPaths.some(p => p === '.' || within(file, p)))) {
      throw new Error(`Source file conflicts with recorded exclusions/scope: ${file}`);
    }
  }
  return manifest;
}

// Recheck both before and after scanning. This is snapshot validation, not an OS sandbox.
export function checkSourceFile(manifest, file) {
  try {
    sourcePath(file);
    if (realpathSync(manifest.target_realpath) !== manifest.target_realpath) throw new Error('Target root changed');
    let current = manifest.target_realpath;
    for (const part of file.split('/')) {
      current = join(current, part);
      if (lstatSync(current).isSymbolicLink()) throw new Error('Source path contains a symlink');
    }
    if (!lstatSync(current).isFile()) throw new Error('Source is no longer a regular file');
    const expected = manifest.source_content_hashes[file];
    if (!expected || digest(readFileSync(current)) !== expected) return 'source-changed';
    return null;
  } catch (error) { return `source-unavailable: ${error.code || error.message}`; }
}

export function fileBatches(files, maxFiles = 200, maxBytes = 24000) {
  const batches = [];
  let batch = [], bytes = 0;
  for (const file of files) {
    const size = Buffer.byteLength(file) + 4;
    if (batch.length && (batch.length >= maxFiles || bytes + size > maxBytes)) {
      batches.push(batch); batch = []; bytes = 0;
    }
    batch.push(file); bytes += size;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { positional, opts } = parseOptions(process.argv.slice(2), ['out', 'exclusions']);
    if (positional.length !== 1 || !opts.out) throw new Error('Usage: scan-scope.mjs <target-root> --out <new-source_manifest.json> [--exclusions <json-file>]');
    const root = realpathSync(positional[0]);
    const out = resolve(opts.out);
    // Keep the scope artifact itself out of the source snapshot, including through symlink parents.
    let ancestor = dirname(out);
    const tail = [basename(out)];
    while (!existsSync(ancestor)) { tail.unshift(basename(ancestor)); ancestor = dirname(ancestor); }
    const actualOut = join(realpathSync(ancestor), ...tail);
    const rel = relative(root, actualOut);
    if (!rel || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))) throw new Error('Store the manifest outside the target root');
    const exclusions = opts.exclusions ? JSON.parse(readFileSync(resolve(opts.exclusions), 'utf8')) : [];
    const manifest = createScanManifest(root, exclusions);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ manifest: out, hash: manifest.hash, files: manifest.source_file_count,
      excluded: manifest.inventory_exclusions.length, inventory_complete: manifest.inventory_complete, errors: manifest.source_errors }));
  } catch (error) {
    console.log(JSON.stringify({ status: 'error', kind: 'usage', message: error.message })); process.exitCode = 2;
  }
}
