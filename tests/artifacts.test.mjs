import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, openSync, closeSync, ftruncateSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createArtifactStore, MAX_ARTIFACT_BYTES } from '../agent-host/artifacts.ts';

test('artifact copies are immutable, integrity checked, and restricted to ordinary output files', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'artifact-'))), store = join(root, 'store'), output = join(root, 'output');
  mkdirSync(store); mkdirSync(output); t.after(() => rmSync(root, { recursive: true, force: true }));
  const artifacts = createArtifactStore(store), policy = { cwd: root, writeRoots: [output] };
  const source = join(output, 'report.md'); writeFileSync(source, 'original');
  const ref = artifacts.capture('audit', 'exec_test', { path: source, mediaType: 'text/markdown', evidenceRefs: ['finding:pending-1'] }, policy);
  writeFileSync(source, 'updated');
  assert.equal(artifacts.read('audit', ref).toString(), 'original');
  assert.deepEqual(ref.evidenceRefs, ['finding:pending-1']);
  const linked = join(output, 'link'); symlinkSync(source, linked);
  assert.throws(() => artifacts.capture('audit', 'exec_test', { path: linked }, policy), /ARTIFACT_PATH_DENIED/);
  const hard = join(output, 'hard'); linkSync(source, hard);
  assert.throws(() => artifacts.capture('audit', 'exec_test', { path: hard }, policy), /ARTIFACT_PATH_DENIED/);
  const outside = join(root, 'outside'); writeFileSync(outside, 'private');
  assert.throws(() => artifacts.capture('audit', 'exec_test', { path: outside }, policy), /ARTIFACT_PATH_DENIED/);
  const privateFile = join(store, 'task.json'); writeFileSync(privateFile, 'private');
  assert.throws(() => artifacts.capture('audit', 'exec_test', { path: privateFile }, { ...policy, writeRoots: [root] }), /ARTIFACT_PATH_DENIED/);
  const directoryLink = join(output, 'directory'); symlinkSync(root, directoryLink);
  assert.throws(() => artifacts.capture('audit', 'exec_test', { path: join(directoryLink, 'outside') }, policy), /ARTIFACT_PATH_DENIED/);
  writeFileSync(join(store, 'workspaces/audit/artifacts/exec_test', ref.id), 'corrupted');
  assert.throws(() => artifacts.read('audit', ref), /ARTIFACT_CORRUPT/);
});

test('artifact size and public metadata are bounded without truncation', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'artifact-size-'))), store = join(root, 'store');
  mkdirSync(store); t.after(() => rmSync(root, { recursive: true, force: true }));
  const artifacts = createArtifactStore(store), policy = { cwd: root, writeRoots: [root] }, path = join(root, 'large');
  const fd = openSync(path, 'wx'); ftruncateSync(fd, MAX_ARTIFACT_BYTES + 1); closeSync(fd);
  assert.throws(() => artifacts.capture('audit', 'exec_test', { path }, policy), /ARTIFACT_TOO_LARGE/);
  writeFileSync(path, 'small');
  for (const name of ['../private', 'bad\r\nheader', 'a'.repeat(201)]) {
    assert.throws(() => artifacts.capture('audit', 'exec_test', { path, name }, policy), /INVALID_ARTIFACT/);
  }
  assert.throws(() => artifacts.capture('audit', 'exec_test', { path, mediaType: 'text/html\r\nHeader: value' }, policy), /INVALID_ARTIFACT/);
});
