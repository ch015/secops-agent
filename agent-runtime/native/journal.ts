import { closeSync, fsyncSync, linkSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname } from 'node:path';

export const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** A new journal becomes visible only after every imported message is durable. */
export function createJournal(path: string, entries: object[]): void {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      const bytes = Buffer.from(entries.map(entry => JSON.stringify(entry) + '\n').join(''));
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(fd, bytes, offset);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    // Unlike rename, link never replaces an already committed conversation.
    linkSync(temporary, path);
    const directory = openSync(dirname(path), 'r');
    try { fsyncSync(directory); } catch (error) {
      if (!['EINVAL', 'ENOTSUP', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    } finally { closeSync(directory); }
  } finally {
    try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

/** Append before side effects. Malformed/truncated records are never silently repaired. */
export function append(path: string, entry: object, exclusive = false): void {
  const fd = openSync(path, exclusive ? 'wx' : 'a', 0o600);
  try {
    const bytes = Buffer.from(JSON.stringify(entry) + '\n');
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset);
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

export function readJournal(path: string): Record<string, any>[] {
  const text = readFileSync(path, 'utf8');
  if (!text.endsWith('\n')) throw new Error('Incomplete session journal; preserve the original and inspect it before recovery');
  return text.trimEnd().split('\n').map((line, index) => {
    try {
      const value = JSON.parse(line);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
      return value;
    } catch { throw new Error(`Invalid session journal entry ${index + 1}; original retained`); }
  });
}

/** Historical identifiers are reader compatibility, never workload selection. */
export const JOURNAL_FORMAT = 'agent-runtime';
export function nativeJournalHeader(header: Record<string, any> | undefined): boolean {
  return header?.type === 'header' && [JOURNAL_FORMAT, 'pentest-agent'].includes(header.format) && [1, 2].includes(header.version);
}
