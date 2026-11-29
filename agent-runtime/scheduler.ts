import { RuntimeError } from './execution.ts';

export class Semaphore {
  readonly limit: number;
  private active = 0;
  private readonly waiting: { signal: AbortSignal; resolve(release: () => void): void; reject(error: unknown): void; abort(): void }[] = [];
  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1024) throw new RuntimeError('INVALID_CONCURRENCY');
    this.limit = limit;
  }
  private release(): void {
    this.active--;
    const next = this.waiting.shift();
    if (next) {
      next.signal.removeEventListener('abort', next.abort);
      this.active++;
      let released = false;
      next.resolve(() => { if (!released) { released = true; this.release(); } });
    }
  }
  async use<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    let release: () => void;
    if (this.active < this.limit) { this.active++; release = () => this.release(); }
    else release = await new Promise<() => void>((resolve, reject) => {
      const waiter = { signal, resolve, reject, abort: () => {
        const index = this.waiting.indexOf(waiter);
        if (index >= 0) this.waiting.splice(index, 1);
        reject(signal.reason);
      } };
      this.waiting.push(waiter);
      signal.addEventListener('abort', waiter.abort, { once: true });
    });
    try { signal.throwIfAborted(); return await action(); } finally { release(); }
  }
  get usage() { return { active: this.active, waiting: this.waiting.length, limit: this.limit }; }
}

export interface ScheduledEntry {
  id: string;
  principalId: string;
  queuedAt: string;
  run(): Promise<unknown>;
  interrupt(): void;
}

/** Only derives work from committed runtime records. There is no second queue ledger. */
export class Scheduler {
  private readonly entries: () => ScheduledEntry[];
  private readonly maintain: () => void;
  private readonly limit: number;
  private readonly active = new Map<string, { promise: Promise<void>; interrupt(): void }>();
  private lastPrincipal = '';
  private stopped = false;
  private tickPending = false;
  private timer: ReturnType<typeof setInterval>;
  failure?: Error;
  constructor(options: { entries(): ScheduledEntry[]; maintain(): void; concurrency?: number; pollMs?: number }) {
    this.entries = options.entries; this.maintain = options.maintain; this.limit = options.concurrency ?? 4;
    if (!Number.isSafeInteger(this.limit) || this.limit < 1 || this.limit > 1024) throw new RuntimeError('INVALID_CONCURRENCY');
    this.timer = setInterval(() => this.wake(), options.pollMs ?? 1000);
    this.timer.unref();
  }
  wake(): void {
    if (this.stopped || this.tickPending || this.failure) return;
    this.tickPending = true;
    queueMicrotask(() => {
      this.tickPending = false;
      if (this.stopped || this.failure) return;
      try {
        this.maintain();
        while (this.active.size < this.limit) {
          const queued = this.entries().filter(entry => !this.active.has(entry.id)).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt) || a.id.localeCompare(b.id));
          const principals = [...new Set(queued.map(entry => entry.principalId))].sort();
          const principal = principals.find(id => id > this.lastPrincipal) ?? principals[0];
          if (!principal) break;
          const next = queued.find(entry => entry.principalId === principal)!;
          this.lastPrincipal = principal;
          const promise = Promise.resolve().then(() => next.run()).then(() => {}, error => {
            this.failure = error instanceof Error ? error : new Error(String(error));
          }).finally(() => { this.active.delete(next.id); this.wake(); });
          this.active.set(next.id, { promise, interrupt: next.interrupt });
        }
      } catch (error) { this.failure = error instanceof Error ? error : new Error(String(error)); }
    });
  }
  get running() { return this.active.size; }
  async drain(graceMs = 30_000): Promise<boolean> {
    this.stopped = true; clearInterval(this.timer);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const complete = Promise.all([...this.active.values()].map(entry => entry.promise)).then(() => true);
    const finished = await Promise.race([complete, new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), graceMs); })]);
    clearTimeout(timer);
    if (!finished) for (const entry of this.active.values()) entry.interrupt();
    return finished;
  }
}
