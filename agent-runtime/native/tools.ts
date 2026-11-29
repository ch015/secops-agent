import { constants, closeSync, existsSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync,
  realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { ToolError, type Tool, type ToolContext } from './types.ts';

export interface ToolPolicy {
  cwd: string;
  readRoots: string[];
  writeRoots: string[];
  deniedRoots?: string[];
  /** Within a shared managed root, only this context's subtree is readable/writable. */
  restrictedRoots?: { root: string; allowed: string[] }[];
  allowShell?: boolean;
  shellTimeoutMs?: number;
}
const inside = (root: string, path: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
const secret = (path: string) => path.split(sep).some(part => ['.git', '.ssh', '.aws', '.codex', '.claude', '.pi'].includes(part)
  || part === '.env' || part.startsWith('.env.') && part !== '.env.example');
const objectSchema = (properties: object, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const pathSchema = { type: 'string', minLength: 1, maxLength: 4096 };
const integer = (maximum: number) => ({ type: 'integer', minimum: 1, maximum });

// Fixed precondition messages are safe guidance; filesystem exceptions stay private.
function modelToolError(message: string) {
  return new ToolError('TOOL_EXECUTION_FAILED', message, 'unknown', message);
}

/** Path checks protect built-in file tools. Explicit shell access is NOT an OS sandbox. */
export function createFileTools(input: ToolPolicy, readSnapshots: Record<string, string> = {}): { tools: Tool[]; policy: ToolPolicy } {
  const snapshots = { ...readSnapshots };
  const cwd = realpathSync(input.cwd);
  const canonical = (path: string): string => {
    const full = resolve(cwd, path);
    if (existsSync(full)) return realpathSync(full);
    const parent = dirname(full);
    if (parent === full) throw modelToolError('Cannot resolve permission root');
    return join(canonical(parent), full.slice(parent.length + 1));
  };
  const policy: ToolPolicy = { cwd, readRoots: input.readRoots.map(canonical), writeRoots: input.writeRoots.map(canonical),
    deniedRoots: (input.deniedRoots ?? []).map(canonical), allowShell: !!input.allowShell,
    ...(input.restrictedRoots ? { restrictedRoots: input.restrictedRoots.map(scope => ({ root: canonical(scope.root), allowed: scope.allowed.map(canonical) })) } : {}),
    shellTimeoutMs: input.shellTimeoutMs ?? 60_000 };
  const grantedWriteRoots = new Set([...policy.writeRoots, ...input.writeRoots.map(path => resolve(cwd, path))]);
  if (!Number.isSafeInteger(policy.shellTimeoutMs) || policy.shellTimeoutMs! < 1) throw modelToolError('Invalid shell timeout');
  function allowed(path: string, write = false): string {
    if (typeof path !== 'string' || !path || path.includes('\0')) throw modelToolError('Invalid path');
    const absolute = resolve(cwd, path), resolved = canonical(absolute);
    if (secret(absolute) || secret(resolved) || policy.deniedRoots!.some(root => inside(root, resolved))) throw modelToolError('Path is denied by host policy');
    if (policy.restrictedRoots?.some(scope => inside(scope.root, resolved) && !scope.allowed.some(root => inside(root, resolved)))) throw modelToolError('Path belongs to another output scope');
    const roots = write ? policy.writeRoots : [...policy.readRoots, ...policy.writeRoots];
    if (!roots.some(root => inside(root, resolved))) throw modelToolError(`Path outside permitted ${write ? 'write' : 'read'} roots`);
    // Reject every existing symlink component on writes, including the final name.
    if (write) {
      let current = absolute;
      while (true) {
        if (grantedWriteRoots.has(current)) break; // Explicit root may use an OS alias such as macOS /var.
        try { if (lstatSync(current).isSymbolicLink()) throw modelToolError('Writing through symlinks is forbidden'); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        const parent = dirname(current); if (current === parent) break; current = parent;
      }
    }
    return resolved;
  }
  function text(path: string): string {
    const file = allowed(path);
    const requested = resolve(cwd, path);
    if (Object.hasOwn(snapshots, requested)) return snapshots[requested];
    if (Object.hasOwn(snapshots, file)) return snapshots[file];
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink > 1 || stat.size > 2 * 1024 * 1024) throw modelToolError('Read requires a regular text file without hard links, no larger than 2 MiB');
      const buffer = readFileSync(fd);
      if (buffer.includes(0)) throw modelToolError('Binary files are not supported');
      return buffer.toString('utf8');
    } finally { closeSync(fd); }
  }
  function write(path: string, content: string): void {
    const file = allowed(path, true);
    if (Object.hasOwn(snapshots, file) || Object.hasOwn(snapshots, resolve(cwd, path))) throw modelToolError('Active instruction files are fixed at startup; edit externally and restart');
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    allowed(file, true);
    const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try {
      if (!fstatSync(fd).isFile() || fstatSync(fd).nlink > 1) throw modelToolError('Writes require a regular file without hard links');
      // Check before truncation so rejected hard links never lose data.
      ftruncateSync(fd, 0);
      writeFileSync(fd, content);
    } finally { closeSync(fd); }
  }
  function walk(path: string, context: ToolContext): { files: string[]; omitted: string[]; truncated: boolean } {
    const root = allowed(path), pending = [root], files: string[] = [], omitted: string[] = [];
    let visited = 0;
    while (pending.length && visited < 20_000) {
      context.signal.throwIfAborted();
      const current = pending.pop()!; visited++;
      try { allowed(current); } catch { omitted.push(current); continue; }
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) { omitted.push(current); continue; }
      if (stat.isFile()) files.push(current);
      else if (stat.isDirectory()) {
        for (const name of readdirSync(current).sort().reverse()) {
          const child = join(current, name);
          if (['.git', 'node_modules'].includes(name)) omitted.push(child); else pending.push(child);
        }
      }
    }
    return { files: files.sort(), omitted, truncated: pending.length > 0 };
  }
  const tools: Tool[] = [
    { name: 'read', parallelSafe: true, description: 'Read a permitted text file with line numbers. Output states any truncation.',
      parameters: objectSchema({ path: pathSchema, offset: integer(10_000_000), limit: integer(1000) }, ['path']),
      async execute(args, context) {
        context.signal.throwIfAborted();
        const lines = text(args.path as string).split('\n'), start = (args.offset as number ?? 1) - 1, limit = args.limit as number ?? 200;
        const selected = lines.slice(start, start + limit).map((line, i) => `${start + i + 1}: ${line}`).join('\n');
        return JSON.stringify({ path: args.path, totalLines: lines.length, content: selected.slice(0, 64_000),
          truncated: start + limit < lines.length || selected.length > 64_000 });
      } },
    { name: 'ls', parallelSafe: true, description: 'List a permitted directory. Hidden/denied entries do not grant read access.',
      parameters: objectSchema({ path: pathSchema }),
      async execute(args, context) {
        context.signal.throwIfAborted();
        const entries = readdirSync(allowed(args.path as string ?? '.'), { withFileTypes: true });
        return JSON.stringify({ entries: entries.slice(0, 1000).map(e => ({ name: e.name, type: e.isDirectory() ? 'directory' : e.isSymbolicLink() ? 'symlink' : 'file' })), truncated: entries.length > 1000 });
      } },
    { name: 'find', parallelSafe: true, description: 'Find files by a simple glob (* and ?). Discovery skips .git, node_modules, symlinks and denied paths; it is not scope coverage.',
      parameters: objectSchema({ path: pathSchema, pattern: { type: 'string', maxLength: 500 }, limit: integer(1000) }),
      async execute(args, context) {
        const found = walk(args.path as string ?? '.', context), pattern = String(args.pattern ?? '*');
        const regex = new RegExp('^' + pattern.split('').map(c => c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '$');
        const matches = found.files.filter(path => regex.test(relative(cwd, path))), limit = args.limit as number ?? 200;
        return JSON.stringify({ paths: matches.slice(0, limit), omitted: found.omitted.slice(0, 100),
          omittedCount: found.omitted.length, truncated: found.truncated || matches.length > limit, scopeCoverage: false });
      } },
    { name: 'grep', parallelSafe: true, description: 'Search literal text (not regex) in permitted text files. Reports skipped files and bounded results; discovery is not scope coverage.',
      parameters: objectSchema({ path: pathSchema, pattern: { type: 'string', minLength: 1, maxLength: 1000 }, limit: integer(1000) }, ['pattern']),
      async execute(args, context) {
        const found = walk(args.path as string ?? '.', context), matches: object[] = [], skipped = [...found.omitted];
        const limit = args.limit as number ?? 100;
        let stopped = false;
        outer: for (const file of found.files) {
          context.signal.throwIfAborted();
          let lines: string[];
          try { lines = text(file).split('\n'); } catch { skipped.push(file); continue; }
          for (let i = 0; i < lines.length; i++) if (lines[i].includes(args.pattern as string)) {
            if (matches.length >= limit) { stopped = true; break outer; }
            matches.push({ path: file, line: i + 1, text: lines[i].slice(0, 1000) });
          }
        }
        return JSON.stringify({ matches, skipped: skipped.slice(0, 100), skippedCount: skipped.length,
          truncated: found.truncated || stopped, scopeCoverage: false });
      } },
    { name: 'write', description: 'Write a UTF-8 file inside explicitly permitted write roots. Refuses symlink and hard-link destinations.',
      parameters: objectSchema({ path: pathSchema, content: { type: 'string', maxLength: 1_000_000 } }, ['path', 'content']),
      async execute(args, context) { context.signal.throwIfAborted(); write(args.path as string, args.content as string); return 'File written'; } },
    { name: 'edit', description: 'Replace exactly one literal occurrence in a permitted file. Fails on ambiguity or stale text.',
      parameters: objectSchema({ path: pathSchema, oldText: { type: 'string', minLength: 1, maxLength: 1_000_000 }, newText: { type: 'string', maxLength: 1_000_000 } }, ['path', 'oldText', 'newText']),
      async execute(args, context) {
        context.signal.throwIfAborted(); allowed(args.path as string, true);
        const before = text(args.path as string), old = args.oldText as string, index = before.indexOf(old);
        if (index < 0 || before.indexOf(old, index + 1) !== -1) throw modelToolError('Edit requires exactly one matching occurrence');
        write(args.path as string, before.slice(0, index) + args.newText + before.slice(index + old.length)); return 'File edited';
      } },
  ];
  if (policy.allowShell) tools.push({ name: 'bash', description: 'Run an explicitly enabled shell command in the workspace. Shell has OS user permissions; file-tool roots do not sandbox it.',
    parameters: objectSchema({ command: { type: 'string', minLength: 1, maxLength: 100_000 } }, ['command']),
    async execute(args, context) {
      context.signal.throwIfAborted();
      return new Promise((accept, reject) => {
        const env: NodeJS.ProcessEnv = {};
        for (const name of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'SYSTEMROOT']) if (process.env[name]) env[name] = process.env[name];
        const child = spawn('/bin/bash', ['--noprofile', '--norc', '-c', args.command as string], { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '', truncated = false, timedOut = false;
        const kill = (signal: NodeJS.Signals) => {
          try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal); else child.kill(signal); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill(signal); }
        };
        let escalation: ReturnType<typeof setTimeout> | undefined;
        const abort = () => { kill('SIGTERM'); escalation ??= setTimeout(() => kill('SIGKILL'), 500); };
        const timer = setTimeout(() => { timedOut = true; abort(); }, policy.shellTimeoutMs);
        context.signal.addEventListener('abort', abort, { once: true });
        const collect = (bytes: Buffer) => { context.progress(); const chunk = bytes.toString();
          if (output.length + chunk.length > 64_000) truncated = true; output += chunk.slice(0, Math.max(0, 64_000 - output.length)); };
        child.stdout.on('data', collect); child.stderr.on('data', collect);
        const cleanup = () => { clearTimeout(timer); clearTimeout(escalation); context.signal.removeEventListener('abort', abort); kill('SIGKILL'); };
        child.once('error', error => { cleanup(); reject(error); });
        child.once('exit', () => kill('SIGKILL')); // Do not leave detached grandchildren holding pipes.
        child.once('close', (code, signal) => { cleanup();
          if (context.signal.aborted || timedOut) reject(new Error(timedOut ? 'Shell timeout' : 'Shell cancelled'));
          else accept(JSON.stringify({ code, signal, output, truncated })); });
      });
    } });
  return { tools: tools.filter(tool => policy.writeRoots.length || !['write', 'edit'].includes(tool.name)), policy };
}
