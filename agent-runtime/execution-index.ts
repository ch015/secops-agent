import { RuntimeError, type Status } from './execution.ts';
import type { RecordData } from './runtime.ts';

export interface ExecutionFilter {
  executionId?: string;
  principalId?: string;
  contextId?: string;
  idempotencyKey?: string;
  statuses?: ReadonlySet<string>;
}
interface Entry {
  segmentId: string;
  executionId: string;
  principalId: string;
  contextId: string;
  idempotencyKey: string;
  status: Status;
}
export function matchesExecution(entry: Omit<Entry, 'segmentId'>, filter: ExecutionFilter): boolean {
  return (filter.executionId === undefined || entry.executionId === filter.executionId)
    && (filter.principalId === undefined || entry.principalId === filter.principalId)
    && (filter.contextId === undefined || entry.contextId === filter.contextId)
    && (filter.idempotencyKey === undefined || entry.idempotencyKey === filter.idempotencyKey)
    && (filter.statuses === undefined || filter.statuses.has(entry.status));
}

/** Rebuildable lookup metadata for an exclusively owned store. Never holds prompts,
 * results, journals or a second durable execution state. task.json remains authoritative. */
export class ExecutionIndex {
  private readonly entries = new Map<string, Entry>();
  private readonly segments = new Map<string, Set<string>>();
  private readonly statuses = new Map<string, Set<string>>();

  update(record: RecordData): void {
    const next = record.calls.flatMap(call => call.execution ? [{ segmentId: record.id,
      executionId: call.execution.executionId, principalId: call.execution.principalId,
      contextId: call.execution.contextId, idempotencyKey: call.execution.idempotencyKey, status: call.result.status }] : []);
    const ids = new Set(next.map(entry => entry.executionId));
    if (ids.size !== next.length || next.some(entry => {
      const prior = this.entries.get(entry.executionId);
      return prior && prior.segmentId !== record.id;
    })) throw new RuntimeError('EXECUTION_RECORD_CORRUPT');
    for (const id of this.segments.get(record.id) ?? []) {
      const prior = this.entries.get(id)!;
      this.statuses.get(prior.status)?.delete(id);
      this.entries.delete(id);
    }
    this.segments.set(record.id, ids);
    for (const entry of next) {
      this.entries.set(entry.executionId, entry);
      const bucket = this.statuses.get(entry.status) ?? new Set<string>();
      bucket.add(entry.executionId); this.statuses.set(entry.status, bucket);
    }
  }

  select(filter: ExecutionFilter): Entry[] {
    const candidates = filter.executionId !== undefined ? [this.entries.get(filter.executionId)].filter((entry): entry is Entry => !!entry)
      : filter.statuses !== undefined ? [...filter.statuses].flatMap(status => [...this.statuses.get(status) ?? []].map(id => this.entries.get(id)!))
      : this.entries.values();
    return [...candidates].filter(entry => matchesExecution(entry, filter));
  }
}
