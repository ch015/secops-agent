import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RuntimeError } from './execution.ts';

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temporary, path);
    const directory = openSync(dirname(path), 'r');
    try { fsyncSync(directory); } catch (error) {
      if (!['EINVAL', 'ENOTSUP', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    } finally { closeSync(directory); }
  } finally {
    try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

/** All entrypoints that mutate a store share this process ownership boundary. */
export function ownStore(directory: string): () => void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(realpathSync(directory), 'writer.lock');
  const token = randomUUID();
  if (existsSync(path)) {
    let owner: { pid: number; token: string };
    try { owner = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new RuntimeError('STORE_LOCK_CORRUPT'); }
    if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || typeof owner.token !== 'string') throw new RuntimeError('STORE_LOCK_CORRUPT');
    try { process.kill(owner.pid, 0); throw new RuntimeError('STORE_IN_USE'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; unlinkSync(path); }
  }
  const fd = openSync(path, 'wx', 0o600);
  try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token })); fsyncSync(fd); } finally { closeSync(fd); }
  return () => {
    const owner = JSON.parse(readFileSync(path, 'utf8'));
    if (owner.token !== token) throw new RuntimeError('STORE_OWNERSHIP_LOST');
    unlinkSync(path);
  };
}
