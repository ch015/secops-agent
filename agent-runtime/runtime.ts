import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, closeSync, fsyncSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExecutionSession, InitialContext, SessionBackend } from './session.ts';
import { ID_PATTERN, profilePrompt, EXECUTION_POLICY_KEYS, validateExecutionPolicy, type AgentProfile, type ExecutionPolicy } from './profiles.ts';
import { ACTIVE, MAX_EXECUTION_EVENTS, RuntimeError, bodyHash, checkKey, newAttempt, validateAnswer, validateArtifact, validateIdentity, validateInputRequest,
  type ArtifactReference, type ExecutionData, type ExecutionIdentity, type PublicEvent, type Status } from './execution.ts';
import { validateSkillSnapshot, type DelegationRecord, type SkillSnapshot } from './policy.ts';
import { failureDiagnostic, safeBudget, safeDiagnostic, type FailureDiagnostic } from './diagnostics.ts';
import { ExecutionIndex, matchesExecution, type ExecutionFilter } from './execution-index.ts';

export type { Status } from './execution.ts';
export interface TaskResult {
  id: string;
  requestId: string;
  agent: string;
  status: Status;
  output: string;
  error?: string;
  sessionFile?: string;
  /** Full cumulative backend receipt, never a context-window percentage. */
  usage?: object;
  usageComplete: boolean;
  reused?: boolean;
}
export interface Call { requestId: string; input: string; result: TaskResult; execution?: ExecutionData }
export interface RecordData {
  version: 1 | 2 | 3; id: string; agent: string; cwd: string; promptHash: string;
  model: { provider: string; id: string }; thinking: string;
  /** Version 1 records written before backend extraction are Pi transcripts. */
  backend?: string;
  sessionFile?: string; calls: Call[];
  /** Host-owned, nonsecret backend selection, pinned when a segment is created. */
  selection?: object;
  executionPolicy?: ExecutionPolicy;
  /** Retained until the atomically prepared transcript is linked to this record. */
  preparation?: InitialContext;
  initialContextHash?: string;
  skill?: SkillSnapshot;
  delegation?: DelegationRecord;
  /** Optional startup catalog binding; absent on historical records. */
  catalogHash?: string;
}
export interface Task { id: string; agent: string; task: string; delegation?: DelegationRecord }
export interface SessionSelection {
  caller?: import('./session.ts').SessionCaller;
  backend: SessionBackend;
  thinking: string;
  selection?: object;
  execution?: ExecutionPolicy;
  skill?: SkillSnapshot;
  catalogHash?: string;
}
export interface RunOptions {
  caller?: import('./session.ts').SessionCaller;
  backend?: SessionBackend;
  thinking?: string;
  signal?: AbortSignal;
  onProgress?: (id: string, event: string) => void;
  selection?: object;
  execution?: ExecutionPolicy;
  initialContext?: InitialContext;
  skill?: SkillSnapshot;
  delegation?: DelegationRecord;
  catalogHash?: string;
  resolveSession?: (task: Task, profile: AgentProfile, saved?: RecordData) => SessionSelection;
}

/** Optional host telemetry. It observes execution; it never owns durable state. */
export interface RuntimeObservation {
  executionId: string; contextId: string; segmentId: string; agent: string;
  model: { provider: string; id: string }; type: string; at: string; status: Status;
  durationMs: number; data: Record<string, unknown>;
}

function lock(directory: string): () => void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'owner.lock');
  if (existsSync(path)) {
    let owner: { pid: number };
    try { owner = JSON.parse(readFileSync(path, 'utf8')); }
    catch { throw new Error(`Task lock is incomplete; inspect ${path}`); }
    if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) throw new Error(`Invalid lock: ${path}`);
    try { process.kill(owner.pid, 0); throw new Error(`Task is busy in process ${owner.pid}`); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      unlinkSync(path);
    }
  }
  const fd = openSync(path, 'wx', 0o600);
  try { writeFileSync(fd, JSON.stringify({ pid: process.pid })); } finally { closeSync(fd); }
  return () => unlinkSync(path);
}

export class AgentRuntime {
  readonly directory: string;
  readonly cwd: string;
  readonly concurrency: number;
  readonly maxTurns: number;
  readonly idleTimeoutMs: number;
  private readonly active = new Map<string, { record: RecordData; stop(reason: string): void }>();
  private readonly listeners = new Map<string, Set<(event: PublicEvent) => void>>();
  private readonly observe?: (entry: RuntimeObservation) => void;
  private executionIndex?: ExecutionIndex;

  constructor(options: { directory: string; cwd: string; concurrency?: number; maxTurns?: number; idleTimeoutMs?: number;
    observe?: (entry: RuntimeObservation) => void }) {
    this.directory = options.directory;
    this.cwd = options.cwd;
    this.concurrency = options.concurrency ?? 3;
    this.maxTurns = options.maxTurns ?? 60;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 300_000;
    this.observe = options.observe;
    for (const value of [this.concurrency, this.maxTurns, this.idleTimeoutMs]) {
      if (!Number.isSafeInteger(value) || value < 1) throw new Error('Limits must be positive integers');
    }
  }

  private path(id: string): string {
    if (!ID_PATTERN.test(id)) throw new Error(`Invalid task ID: ${id}`);
    return join(this.directory, id);
  }

  private read(id: string): RecordData | undefined {
    const file = join(this.path(id), 'task.json');
    if (!existsSync(file)) return undefined;
    const record = JSON.parse(readFileSync(file, 'utf8')) as RecordData;
    if (![1, 2, 3].includes(record.version) || record.id !== id || !Array.isArray(record.calls)
      || (record.version === 1 && record.backend !== undefined && record.backend !== 'pi')
      || (record.version >= 2 && (typeof record.backend !== 'string' || !record.backend.trim()))) {
      throw new Error(`Invalid task record: ${file}`);
    }
    if (record.executionPolicy !== undefined) validateExecutionPolicy(record.executionPolicy);
    if (record.catalogHash !== undefined && !/^[a-f0-9]{64}$/.test(record.catalogHash)) throw new Error(`Invalid catalog binding: ${file}`);
    if (record.skill) validateSkillSnapshot(record.skill);
    for (const call of record.calls) {
      if (!call || !ID_PATTERN.test(call.requestId) || typeof call.input !== 'string' || !call.result || call.result.id !== id
        || !['queued', 'running', 'input_required', 'completed', 'failed', 'cancelled', 'interrupted', 'rejected'].includes(call.result.status)) throw new RuntimeError('TASK_RECORD_CORRUPT');
      if (call.execution) {
        const execution = call.execution;
        validateIdentity(execution);
        if (execution.executionId !== call.requestId || !Array.isArray(execution.attempts) || !execution.attempts.length
          || execution.attempts.some(attempt => !ID_PATTERN.test(attempt.id) || typeof attempt.input !== 'string'
            || !Number.isSafeInteger(attempt.turns) || attempt.turns < 0 || !Number.isFinite(attempt.activeMs) || attempt.activeMs < 0)
          || !Array.isArray(execution.events) || execution.events.length > MAX_EXECUTION_EVENTS || execution.events.some((event, index) => event.seq !== index + 1 || typeof event.type !== 'string' || !Number.isFinite(Date.parse(event.at)))
          || !Array.isArray(execution.inputResponses)) throw new RuntimeError('EXECUTION_RECORD_CORRUPT');
        if (execution.inputRequest) validateInputRequest(execution.inputRequest);
        if (execution.artifacts) {
          if (!Array.isArray(execution.artifacts) || new Set(execution.artifacts.map(ref => ref.id)).size !== execution.artifacts.length) throw new RuntimeError('EXECUTION_RECORD_CORRUPT');
          for (const artifact of execution.artifacts) {
            validateArtifact(artifact);
            if (artifact.executionId !== execution.executionId) throw new RuntimeError('EXECUTION_RECORD_CORRUPT');
          }
        }
      }
    }
    return record;
  }

  private save(record: RecordData): void {
    const file = join(this.path(record.id), 'task.json');
    const fd = openSync(`${file}.tmp`, 'w', 0o600);
    try { writeFileSync(fd, JSON.stringify(record, null, 2) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(`${file}.tmp`, file);
    const directory = openSync(this.path(record.id), 'r');
    try { fsyncSync(directory); } catch (error) {
      if (!['EINVAL', 'ENOTSUP', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    } finally { closeSync(directory); }
    this.executionIndex?.update(record);
  }

  list(): TaskResult[] {
    if (!existsSync(this.directory)) return [];
    return readdirSync(this.directory).filter((id) => ID_PATTERN.test(id)).flatMap((id) => {
      const record = this.read(id);
      const result = record?.calls.at(-1)?.result;
      if (!result) return [];
      let status = result.status;
      if (status === 'running') {
        try {
          const owner = JSON.parse(readFileSync(join(this.path(id), 'owner.lock'), 'utf8')) as { pid: number };
          if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) throw new Error('Invalid owner');
          process.kill(owner.pid, 0);
        } catch { status = 'interrupted'; }
      }
      return [{ ...result, status }];
    });
  }

  /** Read-only inspection also works for archived Pi records; no backend is opened. */
  inspect(id: string): RecordData | undefined {
    return structuredClone(this.active.get(id)?.record ?? this.read(id));
  }

  /** Startup/store inspection without retaining the bodies of completed history.
   * Each record is freshly read; callers must retain only the metadata they need. */
  *scanRecords(): Generator<RecordData> {
    if (!existsSync(this.directory)) return;
    for (const id of readdirSync(this.directory).filter(id => ID_PATTERN.test(id))) {
      const record = this.read(id);
      if (record) yield record;
    }
  }

  /** Segment preparation does not invoke a model or execute a tool. */
  async prepareSegment(id: string, profile: AgentProfile, options: RunOptions): Promise<RecordData> {
    const backend = options.backend;
    if (!backend || !options.selection) throw new RuntimeError('SEGMENT_SELECTION_REQUIRED');
    const release = lock(this.path(id));
    try {
      const prompt = profilePrompt(profile);
      const promptHash = createHash('sha256').update(JSON.stringify({ prompt, tools: profile.tools })).digest('hex');
      let record = this.read(id);
      const initialContextHash = options.initialContext ? bodyHash(options.initialContext) : undefined;
      if (record && (record.agent !== profile.name || record.cwd !== this.cwd || record.promptHash !== promptHash
        || record.backend !== backend.id || bodyHash(record.selection) !== bodyHash(options.selection)
        || record.initialContextHash !== initialContextHash || record.skill?.hash !== options.skill?.hash
        || record.catalogHash !== options.catalogHash)) throw new RuntimeError('SEGMENT_CONFLICT');
      if (!record) {
        const executionPolicy = options.execution ?? profile.execution ?? {};
        validateExecutionPolicy(executionPolicy);
        record = { version: 3, id, agent: profile.name, cwd: this.cwd, promptHash, model: structuredClone(backend.model),
          thinking: options.thinking ?? 'off', backend: backend.id, calls: [], selection: structuredClone(options.selection),
          executionPolicy: structuredClone(executionPolicy), ...(options.initialContext ? { preparation: structuredClone(options.initialContext), initialContextHash } : {}),
          ...(options.skill ? { skill: structuredClone(options.skill) } : {}), ...(options.catalogHash ? { catalogHash: options.catalogHash } : {}) };
        this.save(record);
      }
      const prepared = await backend.prepare({ caller: options.caller, cwd: this.cwd, directory: this.path(id), sessionFile: record.sessionFile,
        systemPrompt: prompt, thinking: record.thinking, allowedTools: [...profile.tools], initialContext: record.sessionFile ? undefined : record.preparation });
      if (!prepared.sessionFile || record.sessionFile && prepared.sessionFile !== record.sessionFile) throw new RuntimeError('SESSION_REFERENCE_CHANGED');
      record.sessionFile = prepared.sessionFile;
      delete record.preparation;
      this.save(record);
      return structuredClone(record);
    } finally { release(); }
  }

  /** The host may opt in only while it exclusively owns the store. Rebuild on
   * startup after recovery; CLI readers retain the uncached on-disk behavior. */
  indexExecutions(): void {
    const index = new ExecutionIndex();
    if (existsSync(this.directory)) for (const id of readdirSync(this.directory).filter(id => ID_PATTERN.test(id))) {
      const record = this.read(id);
      if (record) index.update(record);
    }
    this.executionIndex = index;
  }

  executions(filter: ExecutionFilter = {}): { segmentId: string; call: Call }[] {
    if (!existsSync(this.directory)) return [];
    const segments = this.executionIndex ? [...new Set(this.executionIndex.select(filter).map(entry => entry.segmentId))]
      : readdirSync(this.directory).filter(id => ID_PATTERN.test(id));
    return segments.flatMap(segmentId => {
      const record = this.inspect(segmentId);
      if (!record && this.executionIndex) throw new RuntimeError('EXECUTION_RECORD_CORRUPT');
      return (record?.calls ?? []).filter(call => call.execution && matchesExecution({ ...call.execution, status: call.result.status }, filter))
        .map(call => ({ segmentId, call }));
    });
  }

  enqueue(id: string, input: string, identity: ExecutionIdentity): Call {
    validateIdentity(identity);
    if (typeof input !== 'string' || !input.trim() || input.length > 100_000) throw new RuntimeError('INVALID_INPUT');
    const record = this.read(id);
    if (!record?.sessionFile || record.version !== 3) throw new RuntimeError('SEGMENT_NOT_PREPARED');
    const existing = record.calls.find(call => call.execution?.executionId === identity.executionId);
    if (existing) {
      if (bodyHash(existing.execution && Object.fromEntries(Object.keys(identity).map(key => [key, (existing.execution as any)[key]]))) !== bodyHash(identity)
        || existing.input !== input) throw new RuntimeError('IDEMPOTENCY_CONFLICT');
      return structuredClone(existing);
    }
    if (record.calls.some(call => ACTIVE.has(call.result.status))) throw new RuntimeError('CONTEXT_BUSY');
    const call: Call = { requestId: identity.executionId, input,
      result: { id, requestId: identity.executionId, agent: record.agent, status: 'queued', output: '', usageComplete: false, sessionFile: record.sessionFile },
      execution: { ...structuredClone(identity), attempts: [newAttempt(input)], events: [], inputResponses: [] } };
    record.calls.push(call);
    this.event(record, call, 'accepted', { status: 'queued' });
    return structuredClone(call);
  }

  private findCall(id: string, executionId: string): { record: RecordData; call: Call } {
    const record = this.active.get(id)?.record ?? this.read(id);
    const call = record?.calls.find(call => call.execution?.executionId === executionId);
    if (!record || !call?.execution) throw new RuntimeError('EXECUTION_NOT_FOUND');
    return { record, call };
  }

  private observation(record: RecordData, call: Call, type: string, data: Record<string, unknown>, at = new Date().toISOString()): void {
    if (!this.observe || !call.execution) return;
    const execution = call.execution;
    try {
      this.observe({ executionId: execution.executionId, contextId: execution.contextId, segmentId: record.id,
        agent: record.agent, model: { ...record.model }, type, at, status: call.result.status,
        durationMs: execution.attempts.reduce((sum, attempt) => sum + attempt.activeMs, 0), data: structuredClone(data) });
    } catch { /* A telemetry failure cannot affect execution or persisted records. */ }
  }

  private event(record: RecordData, call: Call, type: string, data: Record<string, unknown> = {}): void {
    if (!call.execution) { this.save(record); return; }
    if (call.execution.events.length >= MAX_EXECUTION_EVENTS) throw new RuntimeError('EVENT_LIMIT');
    const event: PublicEvent = { seq: call.execution.events.length + 1, type, at: new Date().toISOString(), data };
    call.execution.events.push(event);
    this.save(record);
    this.observation(record, call, type, data, event.at);
    for (const listener of this.listeners.get(call.execution.executionId) ?? []) {
      // Subscriber errors/disconnections cannot fail or replay a durable execution.
      try { listener(structuredClone(event)); } catch { /* consumer owns delivery */ }
    }
  }

  addArtifact(id: string, executionId: string, artifact: ArtifactReference): void {
    validateArtifact(artifact);
    const { record, call } = this.findCall(id, executionId);
    if (call.result.status !== 'running' || artifact.executionId !== executionId) throw new RuntimeError('EXECUTION_NOT_RUNNING');
    const artifacts = call.execution!.artifacts ??= [];
    if (artifacts.some(item => item.id === artifact.id)) throw new RuntimeError('ARTIFACT_CONFLICT');
    artifacts.push(structuredClone(artifact));
    this.event(record, call, 'artifact.available', { artifact: structuredClone(artifact) });
  }

  subscribe(executionId: string, listener: (event: PublicEvent) => void): () => void {
    const listeners = this.listeners.get(executionId) ?? new Set();
    this.listeners.set(executionId, listeners);
    listeners.add(listener);
    return () => { listeners.delete(listener); if (!listeners.size) this.listeners.delete(executionId); };
  }

  provideInput(id: string, executionId: string, inputId: string, answer: Record<string, unknown>, key: string, queueTimeoutMs: number): Call {
    checkKey(key);
    const { record, call } = this.findCall(id, executionId), execution = call.execution!;
    const hash = bodyHash({ inputId, answer });
    const previous = execution.inputResponses.find(response => response.key === key);
    if (previous) {
      if (previous.bodyHash !== hash) throw new RuntimeError('IDEMPOTENCY_CONFLICT');
      return structuredClone(call);
    }
    if (call.result.status !== 'input_required' || execution.inputRequest?.id !== inputId) throw new RuntimeError('INPUT_NOT_PENDING');
    if (execution.events.length >= MAX_EXECUTION_EVENTS - 8) {
      this.finishQueued(id, executionId, 'failed', 'EVENT_LIMIT'); throw new RuntimeError('EVENT_LIMIT');
    }
    if (Date.parse(execution.inputRequest.expiresAt) <= Date.now()) throw new RuntimeError('INPUT_EXPIRED');
    validateAnswer(execution.inputRequest, answer);
    const attempt = newAttempt(JSON.stringify({ inputRequestId: inputId, answers: answer }));
    execution.attempts.push(attempt);
    execution.inputResponses.push({ key, bodyHash: hash, inputId, attemptId: attempt.id });
    delete execution.inputRequest;
    execution.queueDeadline = new Date(Date.now() + queueTimeoutMs).toISOString();
    call.result.status = 'queued';
    this.event(record, call, 'input.accepted', { status: 'queued', attemptId: attempt.id });
    return structuredClone(call);
  }

  cancel(id: string, executionId: string, reason: 'cancelled' | 'interrupted' = 'cancelled', key?: string): Call {
    const { record, call } = this.findCall(id, executionId);
    if (key !== undefined) {
      checkKey(key);
      const requests = call.execution!.cancelRequests ??= [];
      if (requests.some(request => request.key === key)) return structuredClone(call);
      if (requests.length >= MAX_EXECUTION_EVENTS) throw new RuntimeError('CALLER_LIMIT');
      requests.push({ key, at: new Date().toISOString() });
      this.save(record);
    }
    if (!ACTIVE.has(call.result.status)) return structuredClone(call);
    const alreadyRequested = !!call.execution!.cancelRequested;
    call.execution!.cancelRequested ??= { at: new Date().toISOString(), reason };
    if (call.result.status === 'running') {
      if (!alreadyRequested) this.event(record, call, 'cancel.requested', { reason });
      this.active.get(id)?.stop(reason);
    } else {
      call.result.status = reason;
      call.result.error = reason;
      this.event(record, call, reason, { status: reason });
    }
    return structuredClone(call);
  }

  finishQueued(id: string, executionId: string, status: 'failed' | 'rejected', reason: string): void {
    const { record, call } = this.findCall(id, executionId);
    if (call.result.status !== 'queued' && call.result.status !== 'input_required') throw new RuntimeError('EXECUTION_NOT_WAITING');
    call.result.status = status;
    call.result.error = reason;
    this.event(record, call, status, { status, error: reason, ...failureDiagnostic(reason, 'session') });
  }

  /** Called by the store owner before accepting requests; never reruns running work. */
  recover(): void {
    if (!existsSync(this.directory)) return;
    for (const id of readdirSync(this.directory).filter(id => ID_PATTERN.test(id))) {
      const record = this.read(id);
      if (!record?.calls.some(call => call.result.status === 'running')) continue;
      const release = lock(this.path(id));
      try {
        for (const call of record.calls.filter(call => call.result.status === 'running')) {
          call.result.status = 'interrupted'; call.result.usageComplete = false;
          call.result.error = 'Process ended before a terminal result was committed; effects may be unknown';
          const attempt = call.execution?.attempts.at(-1);
          if (attempt && !attempt.endedAt) attempt.endedAt = new Date().toISOString();
          this.event(record, call, 'interrupted', { status: 'interrupted', error: call.result.error });
        }
      } finally { release(); }
    }
  }

  async executeQueued(id: string, executionId: string, profile: AgentProfile, options: RunOptions): Promise<TaskResult> {
    const { call } = this.findCall(id, executionId);
    if (call.result.status !== 'queued') return { ...call.result, reused: true };
    if (Date.parse(call.execution!.queueDeadline) <= Date.now()) {
      this.finishQueued(id, executionId, 'failed', 'QUEUE_TIMEOUT');
      return this.findCall(id, executionId).call.result;
    }
    return this.execute(id, executionId, call.input, profile, profilePrompt(profile), options, true, true);
  }

  async run(tasks: Task[], profiles: AgentProfile[], options: RunOptions): Promise<TaskResult[]> {
    if (!tasks.length || tasks.length > 12 || new Set(tasks.map((task) => task.id)).size !== tasks.length) {
      throw new Error('Use 1–12 tasks with distinct IDs');
    }
    // Validate the whole batch before launching any work.
    const prepared = tasks.map((task) => {
      this.path(task.id);
      if (!task.task.trim()) throw new Error('Task must not be empty');
      const profile = profiles.find((item) => item.name === task.agent);
      if (!profile) throw new Error(`Unknown agent: ${task.agent}`);
      const selected = options.resolveSession?.(task, profile, this.read(task.id));
      const resolved = { ...options, ...selected, ...(task.delegation ? { delegation: task.delegation } : {}) };
      if (resolved.execution !== undefined) validateExecutionPolicy(resolved.execution);
      return { task, profile, prompt: profilePrompt(profile), resolved };
    });
    const results: TaskResult[] = new Array(tasks.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(this.concurrency, tasks.length) }, async () => {
      while (cursor < prepared.length) {
        const index = cursor++;
        const { task, profile, prompt, resolved } = prepared[index];
        try {
          results[index] = await this.execute(task.id, 'initial', task.task, profile, prompt, resolved, false);
        } catch (error) {
          results[index] = { id: task.id, requestId: 'initial', agent: task.agent, status: 'failed', output: '',
            error: String(error), usageComplete: false };
        }
      }
    }));
    return results;
  }

  async continue(id: string, requestId: string, message: string, profiles: AgentProfile[], options: RunOptions): Promise<TaskResult> {
    if (!ID_PATTERN.test(requestId) || requestId === 'initial' || !message.trim()) throw new Error('Use a new requestId and nonempty follow-up');
    const record = this.read(id);
    if (!record) throw new Error(`Unknown task: ${id}`);
    const profile = profiles.find((item) => item.name === record.agent);
    if (!profile) throw new Error(`Agent plugin is not loaded: ${record.agent}`);
    const selected = options.resolveSession?.({ id, agent: profile.name, task: message }, profile, record);
    return this.execute(id, requestId, message, profile, profilePrompt(profile), selected ? { ...options, ...selected } : options, true);
  }

  private async execute(id: string, requestId: string, input: string, profile: AgentProfile, prompt: string,
    options: RunOptions, followup: boolean, scheduled = false): Promise<TaskResult> {
    const backend = options.backend;
    if (!backend) throw new Error('A session backend or per-task resolver is required');
    const release = lock(this.path(id));
    let session: ExecutionSession | undefined;
    let unsubscribe: (() => void) | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    let stopReason: string | undefined;
    const stop = (reason: string) => {
      stopReason ??= reason;
      session?.abort();
    };
    const onAbort = () => stop('cancelled');
    try {
      let record = this.read(id);
      // Owning the lock means no previous invocation still owns this task. Preserve
      // its unfinished call as history instead of leaving it permanently "running".
      if (record?.calls.some((call) => call.result.status === 'running')) {
        for (const call of record.calls) {
          if (call.result.status !== 'running') continue;
          call.result.status = 'interrupted';
          call.result.usageComplete = false;
          call.result.error = 'Execution ended before a terminal result was recorded';
        }
        this.save(record);
      }
      const promptHash = createHash('sha256').update(JSON.stringify({ prompt, tools: profile.tools })).digest('hex');
      if (record && (record.agent !== profile.name || record.cwd !== this.cwd)) throw new Error(`Task ID belongs to a different task: ${id}`);
      if (record && record.promptHash !== promptHash) throw new Error('Agent instructions changed; start a new task ID');
      if (record?.catalogHash && record.catalogHash !== options.catalogHash) throw new RuntimeError('CATALOG_CHANGED');
      const existing = record?.calls.find((call) => call.requestId === requestId);
      if (record && options.delegation && bodyHash(record.delegation) !== bodyHash(options.delegation)) throw new RuntimeError('DELEGATION_ID_CONFLICT');
      if (existing && !scheduled) {
        if (existing.input !== input) throw new Error(`Request ID has different input: ${id}/${requestId}`);
        return { ...existing.result, status: existing.result.status === 'running' ? 'interrupted' : existing.result.status, reused: true };
      }
      if (scheduled && (!existing?.execution || existing.result.status !== 'queued')) throw new RuntimeError('EXECUTION_NOT_QUEUED');
      if (followup && (!record?.sessionFile || !existsSync(record.sessionFile))) {
        throw new Error('Saved conversation is missing; inspect prior effects and start a new task ID');
      }
      if (record && (record.backend ?? 'pi') !== backend.id) {
        throw new Error('Saved conversation belongs to a different backend; explicit migration or a new task ID is required');
      }
      const model = backend.model;
      if (record && (record.model.id !== model.id || record.model.provider !== model.provider)) {
        throw new Error('Select the original model to continue this task; model fallback is disabled');
      }
      // Old Pi-only runtimes reject v2 rather than interpreting a foreign transcript.
      const policy = structuredClone(record?.executionPolicy ?? options.execution ?? profile.execution ?? {});
      // A saved snapshot cannot expand newly tightened operator limits.
      for (const key of EXECUTION_POLICY_KEYS) {
        if (options.execution?.[key] !== undefined) policy[key] = Math.min(policy[key] ?? Infinity, options.execution[key]!);
      }
      validateExecutionPolicy(policy);
      const maxTurns = Math.min(policy.maxTurns ?? this.maxTurns, this.maxTurns);
      const idleTimeoutMs = Math.min(policy.idleTimeoutMs ?? this.idleTimeoutMs, this.idleTimeoutMs);
      record ??= { version: options.selection ? 3 : backend.id === 'pi' ? 1 : 2, id, agent: profile.name, cwd: this.cwd, promptHash,
        model: { id: model.id, provider: model.provider }, thinking: options.thinking ?? 'off', backend: backend.id, calls: [],
        ...(options.selection ? { selection: structuredClone(options.selection), executionPolicy: structuredClone(policy) } : {}),
        ...(options.skill ? { skill: structuredClone(options.skill) } : {}), ...(options.delegation ? { delegation: structuredClone(options.delegation) } : {}),
        ...(options.catalogHash ? { catalogHash: options.catalogHash } : {}) };
      const result: TaskResult = existing?.result ?? { id, requestId, agent: profile.name, status: 'running', output: '', usageComplete: false };
      const call: Call = existing ?? { requestId, input, result };
      if (!existing) record.calls.push(call);
      result.status = 'running';
      const attempt = call.execution?.attempts.at(-1);
      if (attempt) attempt.startedAt = new Date().toISOString();
      const started = performance.now();
      let diagnostic: FailureDiagnostic | undefined;
      this.active.set(id, { record, stop });
      this.event(record, call, 'started', { status: 'running', ...(attempt ? { attemptId: attempt.id } : {}) });
      try {
        if (options.signal?.aborted) throw new Error('cancelled');
        if (call.execution && call.execution.events.length >= MAX_EXECUTION_EVENTS - 8) throw new RuntimeError('EVENT_LIMIT');
        const usedTurns = call.execution?.attempts.reduce((sum, item) => sum + item.turns, 0) ?? 0;
        const usedMs = call.execution?.attempts.reduce((sum, item) => sum + item.activeMs, 0) ?? 0;
        if (usedTurns >= maxTurns) throw new Error('turn limit');
        if (policy.executionTimeoutMs !== undefined && usedMs >= policy.executionTimeoutMs) throw new Error('execution timeout');
        options.signal?.addEventListener('abort', onAbort, { once: true });
        const caller = call.execution ? { principalId: call.execution.principalId, workspaceId: call.execution.workspaceId } : options.caller;
        if (options.caller && caller && (options.caller.principalId !== caller.principalId || options.caller.workspaceId !== caller.workspaceId)) {
          throw new RuntimeError('CALLER_SCOPE_MISMATCH');
        }
        const prepared = await backend.prepare({ caller, activeMs: usedMs + (performance.now() - started), cwd: this.cwd, directory: this.path(id),
          sessionFile: record.sessionFile, systemPrompt: prompt, thinking: record.thinking,
          allowedTools: [...profile.tools], initialContext: record.sessionFile ? undefined : options.initialContext,
          executionId: call.execution?.executionId ?? `${id}/${requestId}`, attemptId: attempt?.id });
        if (!prepared.sessionFile || (record.sessionFile && prepared.sessionFile !== record.sessionFile)) {
          throw new Error('Backend changed the saved conversation reference');
        }
        record.sessionFile = prepared.sessionFile;
        result.sessionFile = record.sessionFile;
        this.save(record);
        session = await prepared.open();
        if (options.signal?.aborted || stopReason) throw new Error(stopReason ?? 'cancelled');
        if (policy.executionTimeoutMs !== undefined) {
          const remaining = policy.executionTimeoutMs - usedMs - (performance.now() - started);
          if (remaining <= 0) throw new Error('execution timeout');
          deadlineTimer = setTimeout(() => stop('execution timeout'), remaining);
        }
        let turns = usedTurns;
        let turnStarted = 0;
        const toolStarted = new Map<string, number>();
        const touch = () => {
          clearTimeout(idleTimer);
          idleTimer = setTimeout(() => stop('idle timeout'), idleTimeoutMs);
        };
        unsubscribe = session.subscribe((event) => {
          touch();
          if (call.execution && ['turn_start', 'tool_execution_start'].includes(event.type)
            && call.execution.events.length >= MAX_EXECUTION_EVENTS - 8) { stop('EVENT_LIMIT'); return; }
          if (event.type === 'turn_start') {
            turnStarted = performance.now();
            this.observation(record!, call, 'turn.started', { turn: turns + 1, ...safeBudget(event.budget) });
          }
          if (event.type === 'turn_end') {
            turns++;
            if (attempt) attempt.turns++;
            if (turns >= maxTurns && event.needsFollowup) stop('turn limit');
            this.save(record!);
            this.observation(record!, call, 'turn.finished', { turn: turns,
              durationMs: Math.max(0, Math.round(performance.now() - turnStarted)), needsFollowup: !!event.needsFollowup,
              ...(Number.isSafeInteger(event.validationMs) && event.validationMs! >= 0 ? { validationMs: event.validationMs } : {}),
              ...safeDiagnostic(event.diagnostic), ...safeBudget(event.budget) });
          }
          if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
            const key = event.toolCallId ?? '';
            if (event.type === 'tool_execution_start') toolStarted.set(key, performance.now());
            const began = toolStarted.get(key);
            if (event.type === 'tool_execution_end') toolStarted.delete(key);
            this.event(record!, call, event.type === 'tool_execution_start' ? 'tool.started' : 'tool.finished', {
              ...(event.toolName ? { toolName: event.toolName, toolCallId: event.toolCallId } : {}),
              ...(event.type === 'tool_execution_end' ? { status: event.isError ? 'failed' : 'completed' } : {}),
              ...(event.type === 'tool_execution_end' && began !== undefined ? { durationMs: Math.max(0, Math.round(performance.now() - began)) } : {}),
              ...(event.type === 'tool_execution_end' && event.isError ? safeDiagnostic(event.diagnostic) : {}),
            });
          }
          if (event.type === 'turn_start' || event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
            options.onProgress?.(id, event.type);
          }
        });
        touch();
        options.onProgress?.(id, 'started');
        const outcome = await session.prompt(attempt?.input ?? input);
        diagnostic = safeDiagnostic(outcome.diagnostic);
        if (attempt && outcome.usageDelta) attempt.usage = outcome.usageDelta;
        result.output = outcome.output;
        if (stopReason || outcome.status === 'aborted') {
          result.status = stopReason === 'interrupted' ? 'interrupted' : stopReason === 'cancelled' || options.signal?.aborted ? 'cancelled' : 'failed';
          result.error = stopReason ?? 'aborted';
        } else if (outcome.status === 'input_required' && call.execution) {
          if (!outcome.inputRequest) throw new RuntimeError('INVALID_INPUT_REQUEST');
          validateInputRequest(outcome.inputRequest);
          call.execution.inputRequest = structuredClone(outcome.inputRequest);
          result.status = 'input_required';
          result.usageComplete = outcome.usageComplete !== false;
        } else if (outcome.status !== 'completed') {
          result.status = 'failed';
          result.error = outcome.error ?? 'Incomplete response';
        } else {
          result.status = 'completed';
          result.usageComplete = outcome.usageComplete !== false && record.calls.slice(0, -1).every((call) => call.result.usageComplete);
        }
      } catch (error) {
        result.status = stopReason === 'interrupted' ? 'interrupted' : stopReason === 'cancelled' || options.signal?.aborted ? 'cancelled' : 'failed';
        result.error = stopReason ?? String(error);
        diagnostic = failureDiagnostic(error, 'session');
      } finally {
        clearTimeout(idleTimer);
        clearTimeout(deadlineTimer);
        unsubscribe?.();
        options.signal?.removeEventListener('abort', onAbort);
        if (session) result.usage = session.getUsage();
        if (attempt) { attempt.activeMs += Math.max(0, Math.ceil(performance.now() - started)); attempt.endedAt = new Date().toISOString(); }
        this.event(record, call, result.status === 'input_required' ? 'input.required' : result.status, { status: result.status, ...(result.error ? { error: result.error } : {}),
          ...(result.status === 'failed' ? (stopReason ? failureDiagnostic(stopReason, 'session') : diagnostic ?? failureDiagnostic(result.error, 'session')) : {}),
          ...(call.execution?.inputRequest ? { inputRequest: call.execution.inputRequest } : {}) });
        options.onProgress?.(id, result.status);
      }
      return result;
    } finally {
      this.active.delete(id);
      try { session?.dispose(); } finally { release(); }
    }
  }
}
