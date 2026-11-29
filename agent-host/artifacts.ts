import { createHash, randomUUID } from 'node:crypto';
import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { MAX_ARTIFACT_BYTES, validateArtifact, RuntimeError, type ArtifactReference } from '../agent-runtime/execution.ts';
import { ID_PATTERN } from '../agent-runtime/profiles.ts';
import { ToolError, type Tool } from '../agent-runtime/native/types.ts';

export { MAX_ARTIFACT_BYTES, validateArtifact } from '../agent-runtime/execution.ts';
export interface ArtifactRequest { path: string; name?: string; mediaType?: string; evidenceRefs?: string[] }
const inside = (root: string, file: string) => file === root || file.startsWith(root.endsWith(sep) ? root : root + sep);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const mediaPattern = /^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/;

function boundedFile(path: string, limit = MAX_ARTIFACT_BYTES): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd), entry = lstatSync(path);
    if (!before.isFile() || before.nlink !== 1 || entry.isSymbolicLink() || before.ino !== entry.ino || before.dev !== entry.dev) throw new RuntimeError('ARTIFACT_PATH_DENIED');
    if (before.size > limit) throw new RuntimeError('ARTIFACT_TOO_LARGE');
    const bytes = Buffer.alloc(before.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const length = readSync(fd, bytes, count, bytes.length - count, null);
      if (!length) break;
      count += length;
    }
    const after = fstatSync(fd);
    if (count !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new RuntimeError('ARTIFACT_SOURCE_CHANGED');
    return bytes.subarray(0, count);
  } finally { closeSync(fd); }
}

function syncDirectory(path: string): void {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
  } finally { closeSync(fd); }
}

/** Immutable bytes are committed before their reference is attached to task.json. */
export function createArtifactStore(directory: string) {
  const root = realpathSync(directory);
  function location(workspace: string, execution: string, artifact: string): string {
    if (![workspace, execution, artifact].every(id => ID_PATTERN.test(id))) throw new RuntimeError('NOT_FOUND');
    return join(root, 'workspaces', workspace, 'artifacts', execution, artifact);
  }
  return {
    capture(workspace: string, execution: string, request: ArtifactRequest, policy: { cwd: string; writeRoots: string[] }): ArtifactReference {
      if (typeof request.path !== 'string' || !request.path || request.path.length > 4096 || request.path.includes('\0')) throw new RuntimeError('ARTIFACT_PATH_DENIED');
      const source = resolve(policy.cwd, request.path), canonical = realpathSync(source);
      const allowed = policy.writeRoots.filter(output => inside(output, canonical));
      if (!allowed.length || inside(root, canonical)) throw new RuntimeError('ARTIFACT_PATH_DENIED');
      // Allow the configured root's canonical spelling (e.g. macOS /var), but
      // never a link in the path below that root, or a hard-linked source file.
      let current = source;
      while (!allowed.includes(realpathSync(current))) {
        if (lstatSync(current).isSymbolicLink()) throw new RuntimeError('ARTIFACT_PATH_DENIED');
        const parent = dirname(current);
        if (parent === current) throw new RuntimeError('ARTIFACT_PATH_DENIED');
        current = parent;
      }
      if (canonical.split(sep).some(part => ['.git', '.ssh', '.aws', '.codex', '.claude', '.pi'].includes(part) || part === '.env' || part.startsWith('.env.'))) throw new RuntimeError('ARTIFACT_PATH_DENIED');
      const bytes = boundedFile(source);
      const ref: ArtifactReference = { id: `artifact_${randomUUID()}`, name: request.name ?? basename(source),
        mediaType: request.mediaType ?? 'application/octet-stream', size: bytes.length, sha256: hash(bytes), executionId: execution,
        createdAt: new Date().toISOString(), evidenceRefs: request.evidenceRefs ?? [] };
      validateArtifact(ref);
      const path = location(workspace, execution, ref.id);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      if (realpathSync(dirname(path)) !== dirname(path)) throw new RuntimeError('ARTIFACT_PATH_DENIED');
      const fd = openSync(path, 'wx', 0o600);
      try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
      for (let dir = dirname(path); inside(root, dir); dir = dirname(dir)) {
        syncDirectory(dir); if (dir === root) break;
      }
      return ref;
    },
    read(workspace: string, ref: ArtifactReference): Buffer {
      validateArtifact(ref);
      const path = location(workspace, ref.executionId, ref.id);
      if (realpathSync(path) !== path) throw new RuntimeError('ARTIFACT_CORRUPT');
      const bytes = boundedFile(path);
      if (bytes.length !== ref.size || hash(bytes) !== ref.sha256) throw new RuntimeError('ARTIFACT_CORRUPT');
      return bytes;
    },
  };
}

export interface ArtifactAccess {
  register(executionId: string, request: ArtifactRequest): ArtifactReference;
  read(executionId: string, artifactId: string): { artifact: ArtifactReference; bytes: Buffer };
}
export function artifactTools(access: ArtifactAccess): Tool[] {
  const object = (properties: object, required: string[]) => ({ type: 'object', additionalProperties: false, properties, required });
  return [
    { name: 'artifact_register', description: 'Register an immutable version of a file in the permitted output roots for this execution. Preserve existing evidence references. Registration does not verify or publish a domain finding.',
      parameters: object({ path: { type: 'string', minLength: 1, maxLength: 4096 }, name: { type: 'string', minLength: 1, maxLength: 200 },
        mediaType: { type: 'string', pattern: mediaPattern.source }, evidenceRefs: { type: 'array', maxItems: 64, items: { type: 'string', minLength: 1, maxLength: 1024 } } }, ['path']),
      async execute(args, context) {
        if (!context.executionId) throw new ToolError('EXECUTION_REQUIRED', 'An active root execution is required', 'none');
        try { return JSON.stringify(access.register(context.executionId, args as unknown as ArtifactRequest)); }
        catch (error) { throw new ToolError('ARTIFACT_REGISTRATION_FAILED', error instanceof RuntimeError ? error.code : 'Artifact registration failed'); }
      } },
    { name: 'artifact_read', description: 'Read up to 256 KiB of an authorized immutable UTF-8 text artifact by its ID. Binary or larger files require a separate approved processing tool; content is never silently truncated.',
      parameters: object({ artifactId: { type: 'string', pattern: ID_PATTERN.source } }, ['artifactId']),
      async execute(args, context) {
        if (!context.executionId) throw new ToolError('EXECUTION_REQUIRED', 'An active root execution is required', 'none');
        try {
          const { artifact, bytes } = access.read(context.executionId, args.artifactId as string);
          if (bytes.length > 256 * 1024 || !/^(text\/|application\/(json|xml|yaml)$)/.test(artifact.mediaType)) throw new RuntimeError('ARTIFACT_FORMAT_UNSUPPORTED');
          return JSON.stringify({ artifact, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) });
        } catch (error) { throw new ToolError('ARTIFACT_READ_FAILED', error instanceof RuntimeError ? error.code : 'Artifact read failed', 'none'); }
      } },
  ];
}
