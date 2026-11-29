import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ACTIVE, RuntimeError, bodyHash, checkKey, type ExecutionData, type PublicEvent } from '../agent-runtime/execution.ts';
import { ID_PATTERN } from '../agent-runtime/profiles.ts';
import type { Call } from '../agent-runtime/runtime.ts';
import { ownStore, writeJson } from '../agent-runtime/store.ts';
import { Scheduler, Semaphore } from '../agent-runtime/scheduler.ts';
import type { ExecutionFilter } from '../agent-runtime/execution-index.ts';
import { transferContext } from '../agent-runtime/native/context.ts';
import { readJournal } from '../agent-runtime/native/journal.ts';
import { safeDiagnostic } from '../agent-runtime/diagnostics.ts';
import { createArtifactStore, validateArtifact } from './artifacts.ts';
import { validateSkillSnapshot, type SkillSnapshot } from '../agent-runtime/policy.ts';
import { createHost, type HostRunOptions } from './host.ts';
import { domainRequestLog, emitLog, executionLog, type LogSink } from './logging.ts';
import { normalizeConfig, resolvePaths, type HostConfig, type Thinking } from './config.ts';
import type { ModelSnapshot, ProviderFactory } from './model-router.ts';

export interface Principal { id: string; workspaces: string[]; roles: string[]; models: string[]; tools?: string[]; allowModelOverride: boolean }
export interface Workspace { id: string; cwd: string; config: HostConfig; trusted?: boolean; displayName?: string; approvedConnections?: string[] }
export interface ServiceLimits {
  maxActiveExecutions: number; maxQueuedExecutions: number; maxConcurrentModelRequests: number; maxConcurrentTools: number;
  maxInputWaitExecutionsPerPrincipal: number; queueTimeoutMs: number; executionTimeoutMs: number; inputTimeoutMs: number; shutdownGraceMs: number;
}
export const DEFAULT_LIMITS: ServiceLimits = { maxActiveExecutions: 4, maxQueuedExecutions: 128, maxConcurrentModelRequests: 8,
  maxConcurrentTools: 8, maxInputWaitExecutionsPerPrincipal: 32, queueTimeoutMs: 300_000, executionTimeoutMs: 900_000,
  inputTimeoutMs: 86_400_000, shutdownGraceMs: 30_000 };
export interface ContextView {
  contextId: string; workspaceId: string; role: string; revision: number; createdAt: string;
  segmentId: string; segments: string[]; model: { alias: string; provider: string; id: string; thinking: Thinking };
  routingSource: ModelSnapshot['routingSource']; routing: Record<string, string>; skill: SkillSnapshot | null;
}
interface Operation { operation: string; key: string; hash: string; response: ContextView }
interface Context {
  version: 1; id: string; workspaceId: string; principalId: string; role: string; revision: number; createdAt: string;
  currentSegmentId: string; segments: string[]; model: ModelSnapshot; routing: Record<string, string>; operations: Operation[];
  skill?: SkillSnapshot;
  fileScope?: 'context-v1';
  pendingSwitch?: { key: string; hash: string; segmentId: string; model: ModelSnapshot };
}
export interface SubmitRequest {
  contextId?: string; contextRevision?: number; message: string; role?: string; modelAlias?: string;
  thinking?: Thinking; continuesExecutionId?: string; artifactIds?: string[];
  skill?: string;
}
type Host = Awaited<ReturnType<typeof createHost>>;

export async function createService(options: { directory: string; workspaces: Workspace[]; principals: Principal[];
  limits?: Partial<ServiceLimits>; isolateArtifacts?: boolean; providerFactory?: ProviderFactory; autoStart?: boolean; requireDefaultModel?: boolean;
  log?: LogSink }) {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const isolateArtifacts = options.isolateArtifacts ?? options.principals.length > 1;
  for (const [key, value] of Object.entries(limits)) {
    if (!(key in DEFAULT_LIMITS) || !Number.isSafeInteger(value) || value < 1 || value > (key.endsWith('Ms') ? 2_147_483_647 : 65536)) throw new RuntimeError('INVALID_LIMIT', key);
  }
  const directory = resolve(options.directory), release = ownStore(directory);
  const artifactStore = createArtifactStore(directory);
  const isolationRoots = [join(dirname(directory), 'artifacts'), ...options.workspaces.flatMap(workspace =>
    resolvePaths(normalizeConfig(workspace.config).permissions?.writeRoots ?? [], workspace.cwd))];
  const taskReleases: (() => void)[] = [];
  const hosts = new Map<string, Host>(), workspaces = new Map<string, Workspace>(), principals = new Map<string, Principal>();
  const resources = { models: new Semaphore(limits.maxConcurrentModelRequests), tools: new Semaphore(limits.maxConcurrentTools) };
  let state: 'starting' | 'ready' | 'draining' | 'stopped' = 'starting';
  let scheduler: Scheduler | undefined;
  let scheduling = options.autoStart !== false;
  const mutations = new Map<string, Promise<unknown>>();
  let admissionReservations = 0;
  function reserveAdmission(): () => void {
    if (allExecutions({ statuses: new Set(['queued']) }).length + admissionReservations >= limits.maxQueuedExecutions) throw new RuntimeError('QUEUE_FULL');
    admissionReservations++;
    let released = false;
    return () => { if (!released) { released = true; admissionReservations--; } };
  }

  async function mutate<T>(workspace: string, action: () => Promise<T> | T): Promise<T> {
    const prior = mutations.get(workspace) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(action);
    mutations.set(workspace, next);
    try { return await next; } finally { if (mutations.get(workspace) === next) mutations.delete(workspace); }
  }
  function access(principalId: string, workspaceId: string) {
    const principal = principals.get(principalId), host = hosts.get(workspaceId);
    if (!principal || !host || !principal.workspaces.includes(workspaceId)) throw new RuntimeError('NOT_FOUND');
    return { principal, host };
  }
  const contextsPath = (workspace: string) => join(directory, 'workspaces', workspace, 'contexts');
  function contextPath(workspace: string, id: string) {
    if (!ID_PATTERN.test(id)) throw new RuntimeError('NOT_FOUND');
    return join(contextsPath(workspace), `${id}.json`);
  }
  function contexts(workspace: string): Context[] {
    const root = contextsPath(workspace);
    if (!existsSync(root)) return [];
    return readdirSync(root).filter(name => name.endsWith('.json')).map(name => readContext(workspace, name.slice(0, -5)));
  }
  function readContext(workspace: string, id: string): Context {
    const path = contextPath(workspace, id);
    if (!existsSync(path)) throw new RuntimeError('NOT_FOUND');
    const context = JSON.parse(readFileSync(path, 'utf8')) as Context;
    if (context.version !== 1 || context.id !== id || context.workspaceId !== workspace || !ID_PATTERN.test(context.principalId)
      || !Number.isSafeInteger(context.revision) || context.revision < 1 || !Array.isArray(context.segments)
      || !context.segments.includes(context.currentSegmentId) || !Array.isArray(context.operations) || !context.routing || typeof context.routing !== 'object') throw new RuntimeError('CONTEXT_CORRUPT');
    hosts.get(workspace)!.router.restore(context.model);
    if (context.skill) validateSkillSnapshot(context.skill);
    return context;
  }
  const saveContext = (context: Context) => writeJson(contextPath(context.workspaceId, context.id), context);
  function getContext(principalId: string, workspace: string, id: string): Context {
    const { principal, host } = access(principalId, workspace), context = readContext(workspace, id);
    if (context.principalId !== principalId || !principal.roles.includes(context.role) || !principal.models.includes(context.model.alias)) throw new RuntimeError('NOT_FOUND');
    host.router.restore(context.model, { allowedModels: principal.models });
    return context;
  }
  const routing = (principal: Principal, context: Context): HostRunOptions => {
    if (isolateArtifacts && context.fileScope !== 'context-v1') throw new RuntimeError('CONTEXT_ISOLATION_REQUIRED');
    return { roles: context.routing, allowedModels: principal.models, allowedRoles: principal.roles, allowedTools: principal.tools,
      caller: { principalId: principal.id, workspaceId: context.workspaceId },
      executionCap: { executionTimeoutMs: limits.executionTimeoutMs },
      allowModelOverride: principal.allowModelOverride, skill: context.skill,
      ...(context.fileScope === 'context-v1' ? { fileScope: { principalId: principal.id, contextId: context.id } } : {}) };
  };
  const publicModel = (model: ModelSnapshot) => ({ alias: model.alias, provider: model.provider, id: model.config.model, thinking: model.thinking });
  function viewContext(context: Context): ContextView {
    return { contextId: context.id, workspaceId: context.workspaceId, role: context.role, revision: context.revision,
      createdAt: context.createdAt, segmentId: context.currentSegmentId, segments: [...context.segments], model: publicModel(context.model),
      routingSource: context.model.routingSource, routing: structuredClone(context.routing), skill: context.skill ? structuredClone(context.skill) : null };
  }
  function allExecutions(filter: ExecutionFilter = {}) {
    return [...hosts].flatMap(([workspace, host]) => host.runtime.executions(filter).map(entry => ({ workspace, host, ...entry })));
  }
  function busy(context: Context): boolean {
    return hosts.get(context.workspaceId)!.runtime.executions({ contextId: context.id, statuses: ACTIVE }).length > 0;
  }
  function writable(context: Context, revision: number): void {
    if (context.revision !== revision) throw new RuntimeError('REVISION_CONFLICT');
    if (busy(context)) throw new RuntimeError('CONTEXT_BUSY');
    if (context.pendingSwitch) throw new RuntimeError('MODEL_SWITCH_PENDING');
  }
  function operation(context: Context, name: string, key: string, hash: string) {
    const existing = context.operations.find(op => op.operation === name && op.key === key);
    if (existing && existing.hash !== hash) throw new RuntimeError('IDEMPOTENCY_CONFLICT');
    return existing?.response;
  }
  function globalOperation(principal: string, workspace: string, name: string, key: string, hash: string) {
    for (const context of contexts(workspace).filter(context => context.principalId === principal)) {
      const response = operation(context, name, key, hash);
      if (response) { getContext(principal, workspace, context.id); return response; }
    }
  }
  function commitOperation(context: Context, name: string, key: string, hash: string) {
    const response = viewContext(context);
    context.operations.push({ operation: name, key, hash, response }); saveContext(context);
    return response;
  }
  function accepting(): void {
    if (state !== 'ready' || scheduler?.failure) throw new RuntimeError('SERVICE_UNAVAILABLE');
  }
  function readyModel(host: Host, model: ModelSnapshot) {
    const config = model.config, variable = config.apiKeyEnv ?? (config.protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY');
    if (!options.providerFactory && !config.anonymous && !process.env[variable]) throw new RuntimeError('MODEL_UNAVAILABLE');
    host.router.restore(model);
  }
  function segment(context: Context, principal: Principal, id = context.currentSegmentId, model = context.model) {
    const host = hosts.get(context.workspaceId)!;
    return host.segment(id, routing(principal, context), context.role,
      { contextId: context.id, inputTimeoutMs: limits.inputTimeoutMs, selection: model });
  }
  async function newContext(principalId: string, workspace: string, request: { role?: string; modelAlias?: string; thinking?: Thinking; skill?: string }, key: string, name: string) {
    const { principal, host } = access(principalId, workspace), hash = bodyHash(request);
    const existing = globalOperation(principalId, workspace, name, key, hash);
    if (existing) return getContext(principalId, workspace, existing.contextId as string);
    const role = request.role ?? 'assistant';
    const skill = request.skill ? host.getSkill(request.skill) : undefined;
    if (!principal.roles.includes(role)) throw new RuntimeError('ROLE_NOT_ALLOWED');
    const model = host.router.resolve(role, { ...request, allowedModels: principal.models, allowModelOverride: principal.allowModelOverride });
    readyModel(host, model);
    const id = `ctx_${randomUUID()}`, segmentId = `seg_${randomUUID()}`;
    const context: Context = { version: 1, id, workspaceId: workspace, principalId, role, revision: 1, createdAt: new Date().toISOString(),
      currentSegmentId: segmentId, segments: [segmentId], model, routing: {}, operations: [], ...(isolateArtifacts ? { fileScope: 'context-v1' as const } : {}), ...(skill ? { skill } : {}) };
    const selected = segment(context, principal);
    await host.runtime.prepareSegment(segmentId, selected.profile, selected.options);
    commitOperation(context, name, key, hash);
    return context;
  }
  function findExecution(principalId: string, workspace: string, id: string) {
    const { principal, host } = access(principalId, workspace);
    const entry = host.runtime.executions({ executionId: id, principalId })[0];
    if (!entry) throw new RuntimeError('NOT_FOUND');
    const context = getContext(principalId, workspace, entry.call.execution!.contextId);
    const record = host.runtime.inspect(entry.segmentId)!;
    if (!principal.roles.includes(record.agent) || !principal.models.includes((record.selection as ModelSnapshot).alias)) throw new RuntimeError('NOT_FOUND');
    return { ...entry, host, principal, context, record };
  }
  function repairLink(workspace: string, segmentId: string,
    execution: Pick<ExecutionData, 'contextId' | 'principalId' | 'previousContextRevision' | 'nextContextRevision'>): void {
    const context = readContext(workspace, execution.contextId);
    if (context.principalId !== execution.principalId || !context.segments.includes(segmentId)) throw new RuntimeError('EXECUTION_CONTEXT_CORRUPT');
    if (context.revision < execution.nextContextRevision) {
      if (context.revision !== execution.previousContextRevision || context.currentSegmentId !== segmentId) throw new RuntimeError('CONTEXT_REVISION_CORRUPT');
      context.revision = execution.nextContextRevision; saveContext(context);
    }
  }
  function viewExecution(workspace: string, segmentId: string, call: Call, reused = false) {
    const execution = call.execution!, host = hosts.get(workspace)!, record = host.runtime.inspect(segmentId)!;
    const model = record.selection as ModelSnapshot;
    const terminal = execution.events.at(-1);
    // Read the existing durable terminal event; never infer a failure from an
    // earlier recoverable tool error or expose arbitrary exception metadata.
    const diagnostic = ['failed', 'rejected'].includes(call.result.status) && terminal?.type === call.result.status
      ? safeDiagnostic(terminal.data) ?? null : null;
    return { executionId: execution.executionId, contextId: execution.contextId, contextRevision: execution.nextContextRevision,
      workspaceId: workspace, segmentId, status: call.result.status, role: record.agent, model: publicModel(model), routingSource: model.routingSource,
      acceptedAt: execution.acceptedAt, startedAt: execution.attempts[0]?.startedAt ?? null,
      endedAt: ACTIVE.has(call.result.status) ? null : execution.attempts.at(-1)?.endedAt ?? execution.events.at(-1)?.at ?? null,
      cancelRequested: execution.cancelRequested ?? null, inputRequest: execution.inputRequest ?? null,
      output: call.result.output, error: call.result.error ?? null, diagnostic, usageComplete: call.result.usageComplete,
      usage: execution.attempts.map(attempt => ({ attemptId: attempt.id, turns: attempt.turns, activeMs: attempt.activeMs, receipt: attempt.usage ?? null })),
      artifacts: structuredClone(execution.artifacts ?? []), reused, links: { self: `/v1/workspaces/${workspace}/executions/${execution.executionId}`,
        events: `/v1/workspaces/${workspace}/executions/${execution.executionId}/events` } };
  }
  function artifactFor(principalId: string, workspace: string, id: string) {
    const { host } = access(principalId, workspace);
    for (const { call } of host.runtime.executions()) {
      if (call.execution!.principalId !== principalId) continue;
      const artifact = call.execution!.artifacts?.find(ref => ref.id === id);
      if (artifact) {
        findExecution(principalId, workspace, call.execution!.executionId);
        return { artifact: structuredClone(artifact), bytes: artifactStore.read(workspace, artifact) };
      }
    }
    throw new RuntimeError('NOT_FOUND');
  }
  async function completeSwitch(context: Context, principal: Principal) {
    const pending = context.pendingSwitch!, host = hosts.get(context.workspaceId)!;
    const source = host.runtime.inspect(context.currentSegmentId);
    if (!source?.sessionFile) throw new RuntimeError('SESSION_MISSING');
    host.assertCatalog(source);
    const initialContext = transferContext(source.sessionFile, source.id);
    const selected = segment(context, principal, pending.segmentId, pending.model);
    await host.runtime.prepareSegment(pending.segmentId, selected.profile, { ...selected.options, initialContext });
    context.currentSegmentId = pending.segmentId; context.segments.push(pending.segmentId); context.model = pending.model; context.revision++;
    delete context.pendingSwitch;
    return commitOperation(context, 'switch', pending.key, pending.hash);
  }
  try {
    for (const principal of options.principals) {
      if (!ID_PATTERN.test(principal.id) || principals.has(principal.id) || !Array.isArray(principal.roles) || !Array.isArray(principal.models)
        || !Array.isArray(principal.workspaces) || typeof principal.allowModelOverride !== 'boolean') throw new RuntimeError('INVALID_PRINCIPAL');
      principals.set(principal.id, structuredClone(principal));
    }
    for (const workspace of structuredClone(options.workspaces)) {
      if (!ID_PATTERN.test(workspace.id) || hosts.has(workspace.id)) throw new RuntimeError('INVALID_WORKSPACE');
      workspaces.set(workspace.id, workspace);
      taskReleases.push(ownStore(join(directory, 'workspaces', workspace.id, 'tasks')));
      const host = await createHost({ cwd: workspace.cwd, directory: join(directory, 'workspaces', workspace.id, 'tasks'),
        config: workspace.config, trusted: workspace.trusted, providerFactory: options.providerFactory, resources,
        observeExecution: options.log ? entry => executionLog(options.log!, workspace.id, entry) : undefined,
        observeRequest: options.log ? entry => domainRequestLog(options.log!, workspace.id, entry) : undefined,
        privateRoots: [directory], isolationRoots, defaultWriteRoots: [join(dirname(directory), 'artifacts', workspace.id)], approvedConnections: workspace.approvedConnections,
        artifacts: {
          register(executionId, request) {
            const host = hosts.get(workspace.id)!;
            const entry = host.runtime.executions({ executionId })[0];
            if (!entry || entry.call.result.status !== 'running') throw new RuntimeError('EXECUTION_NOT_RUNNING');
            const checked = findExecution(entry.call.execution!.principalId, workspace.id, executionId);
            const artifact = artifactStore.capture(workspace.id, executionId, request, host.policyForRun(routing(checked.principal, checked.context)));
            checked.host.runtime.addArtifact(checked.segmentId, executionId, artifact);
            return artifact;
          },
          read(executionId, artifactId) {
            const entry = hosts.get(workspace.id)!.runtime.executions({ executionId })[0];
            if (!entry || entry.call.result.status !== 'running') throw new RuntimeError('EXECUTION_NOT_RUNNING');
            const principal = entry.call.execution!.principalId;
            findExecution(principal, workspace.id, executionId);
            return artifactFor(principal, workspace.id, artifactId);
          },
        } });
      hosts.set(workspace.id, host);
      mkdirSync(contextsPath(workspace.id), { recursive: true, mode: 0o700 });
      if (options.requireDefaultModel !== false) readyModel(host, host.router.resolve('assistant'));
      host.runtime.recover();
      // Validate all referenced native logs before accepting traffic. An
      // interrupted but well-formed journal stays interrupted; never replay it.
      const referenced = new Set(contexts(workspace.id).flatMap(context => context.segments));
      const links: { segmentId: string; contextId: string; principalId: string; previousContextRevision: number; nextContextRevision: number }[] = [];
      for (const record of host.runtime.scanRecords()) {
        referenced.delete(record.id);
        if (record.sessionFile && record.backend?.startsWith('native-')) {
          try { readJournal(record.sessionFile); } catch { throw new RuntimeError('SESSION_CORRUPT'); }
        }
        for (const call of record.calls) {
          for (const artifact of call.execution?.artifacts ?? []) validateArtifact(artifact);
          if (call.execution) {
            const { contextId, principalId, previousContextRevision, nextContextRevision } = call.execution;
            links.push({ segmentId: record.id, contextId, principalId, previousContextRevision, nextContextRevision });
          }
        }
      }
      if (referenced.size) throw new RuntimeError('SESSION_CORRUPT');
      // task.json commits acceptance first; repair the metadata link after a crash.
      // Sort only revision metadata, never all historical prompts/results/receipts.
      for (const link of links.sort((a, b) => a.nextContextRevision - b.nextContextRevision)) {
        repairLink(workspace.id, link.segmentId, link);
      }
      for (const context of contexts(workspace.id)) if (context.pendingSwitch) {
        const { principal } = access(context.principalId, workspace.id);
        if (!isolateArtifacts || context.fileScope === 'context-v1') await completeSwitch(context, principal);
      }
      host.runtime.indexExecutions();
    }
    scheduler = new Scheduler({ concurrency: limits.maxActiveExecutions,
      maintain() {
        const waiting = new Map<string, number>();
        for (const { host, segmentId, call } of allExecutions({ statuses: new Set(['queued', 'input_required']) }).sort((a, b) => a.call.execution!.acceptedAt.localeCompare(b.call.execution!.acceptedAt))) {
          const execution = call.execution!;
          if (call.result.status === 'queued' && Date.parse(execution.queueDeadline) <= Date.now()) host.runtime.finishQueued(segmentId, execution.executionId, 'failed', 'QUEUE_TIMEOUT');
          if (call.result.status === 'input_required') {
            const count = (waiting.get(execution.principalId) ?? 0) + 1; waiting.set(execution.principalId, count);
            if (!execution.inputRequest || Date.parse(execution.inputRequest.expiresAt) <= Date.now()) host.runtime.finishQueued(segmentId, execution.executionId, 'failed', 'INPUT_EXPIRED');
            else if (count > limits.maxInputWaitExecutionsPerPrincipal) host.runtime.finishQueued(segmentId, execution.executionId, 'failed', 'INPUT_WAIT_LIMIT');
          }
        }
      },
      entries: () => (scheduling ? allExecutions({ statuses: new Set(['queued']) }) : []).map(({ workspace, host, segmentId, call }) => {
        const execution = call.execution!;
        return { id: execution.executionId, principalId: execution.principalId, queuedAt: execution.attempts.at(-1)!.queuedAt,
          interrupt: () => { host.runtime.cancel(segmentId, execution.executionId, 'interrupted'); },
          async run() {
            let selected;
            try {
              repairLink(workspace, segmentId, execution);
              const { principal, context } = findExecution(execution.principalId, workspace, execution.executionId);
              readyModel(host, host.router.restore(host.runtime.inspect(segmentId)!.selection!, { allowedModels: principal.models }));
              selected = segment({ ...context, routing: execution.routing ?? {} }, principal, segmentId);
            } catch (error) {
              host.runtime.finishQueued(segmentId, execution.executionId, 'rejected', error instanceof Error ? error.message : 'Execution policy unavailable'); return;
            }
            try { await host.runtime.executeQueued(segmentId, execution.executionId, selected.profile, selected.options); }
            catch (error) {
              const current = host.runtime.inspect(segmentId)!.calls.find(call => call.execution?.executionId === execution.executionId)!;
              if (current.result.status === 'queued') host.runtime.finishQueued(segmentId, execution.executionId, 'failed', error instanceof Error ? error.message : 'Execution failed');
              else throw error;
            }
          } };
      }),
    });
    state = 'ready';
    if (options.autoStart !== false) scheduler.wake();
  } catch (error) { await scheduler?.drain(1); await Promise.allSettled([...hosts.values()].map(host => host.close())); taskReleases.reverse().forEach(release => release()); release(); throw error; }

  return {
    limits, directory,
    get status() { return scheduler?.failure ? 'failed' : state; },
    get failure() { return scheduler?.failure?.message; },
    resources,
    /** In-process startup metadata; selection is immutable and has no reload operation. */
    getCatalog(workspace: string) {
      const host = hosts.get(workspace);
      if (!host) throw new RuntimeError('NOT_FOUND');
      return host.catalog;
    },
    /** Operator-only in-process configuration update; never exposed as HTTP. */
    setWorkspaceRouting(workspace: string, routing: { default: string; roles: Record<string, string> }) {
      accepting(); const host = hosts.get(workspace);
      if (!host) throw new RuntimeError('NOT_FOUND');
      host.router.resolve('assistant', { modelAlias: routing.default });
      for (const [role, alias] of Object.entries(routing.roles)) host.router.resolve(role, { modelAlias: alias });
      host.router.config.routing = structuredClone(routing);
    },
    wake() { scheduling = true; scheduler!.wake(); },
    listWorkspaces(principalId: string) {
      const principal = principals.get(principalId);
      if (!principal) throw new RuntimeError('NOT_FOUND');
      return [...workspaces.values()].filter(workspace => principal.workspaces.includes(workspace.id)).map(workspace => ({ id: workspace.id, displayName: workspace.displayName ?? workspace.id }));
    },
    listModels(principalId: string, workspace: string) {
      const { principal, host } = access(principalId, workspace); return host.router.list({ allowedModels: principal.models });
    },
    listRoles(principalId: string, workspace: string, contextId?: string) {
      const { principal, host } = access(principalId, workspace), context = contextId ? getContext(principalId, workspace, contextId) : undefined;
      return host.roles({ roles: context?.routing, allowedModels: principal.models, allowedRoles: principal.roles, allowedTools: principal.tools }).map(item => ({
        role: item.name, description: item.description, tools: item.tools, model: item.model ? publicModel(item.model) : null,
        routingSource: item.model?.routingSource ?? null, available: item.available, error: item.error ?? null,
      }));
    },
    async createContext(principalId: string, workspace: string, request: { role?: string; modelAlias?: string; thinking?: Thinking; skill?: string }, key: string) {
      checkKey(key); access(principalId, workspace);
      return mutate(workspace, async () => {
        accepting();
        const existing = globalOperation(principalId, workspace, 'create', key, bodyHash(request));
        if (existing) return structuredClone(existing);
        return viewContext(await newContext(principalId, workspace, request, key, 'create'));
      });
    },
    getContext(principalId: string, workspace: string, id: string) { return viewContext(getContext(principalId, workspace, id)); },
    async updateRouting(principalId: string, workspace: string, id: string, request: { roles: Record<string, string | null>; expectedRevision: number }, key: string) {
      checkKey(key);
      return mutate(workspace, () => {
        accepting(); const { principal, host } = access(principalId, workspace), context = getContext(principalId, workspace, id), hash = bodyHash({ id, ...request });
        const existing = globalOperation(principalId, workspace, 'routing', key, hash); if (existing) return structuredClone(existing);
        writable(context, request.expectedRevision);
        if (!principal.allowModelOverride) throw new RuntimeError('MODEL_OVERRIDE_DENIED');
        for (const [role, alias] of Object.entries(request.roles)) {
          if (!principal.roles.includes(role)) throw new RuntimeError('ROLE_NOT_ALLOWED');
          host.router.assertRole(role);
          const selected = host.router.resolve(role, { modelAlias: alias ?? undefined, allowedModels: principal.models });
          if (role === context.role && selected.alias !== context.model.alias) throw new RuntimeError('MODEL_SWITCH_REQUIRED');
          if (alias === null) delete context.routing[role]; else context.routing[role] = alias;
        }
        context.revision++; return commitOperation(context, 'routing', key, hash);
      });
    },
    async switchModel(principalId: string, workspace: string, id: string, request: { modelAlias?: string; thinking?: Thinking; expectedRevision: number }, key: string) {
      checkKey(key);
      return mutate(workspace, async () => {
        accepting(); const { principal, host } = access(principalId, workspace), context = getContext(principalId, workspace, id), hash = bodyHash({ id, ...request });
        const existing = globalOperation(principalId, workspace, 'switch', key, hash); if (existing) return structuredClone(existing);
        host.assertCatalog(host.runtime.inspect(context.currentSegmentId));
        if (context.pendingSwitch) {
          if (context.pendingSwitch.key !== key || context.pendingSwitch.hash !== hash) throw new RuntimeError('MODEL_SWITCH_PENDING');
        } else {
          writable(context, request.expectedRevision);
          const model = host.router.resolve(context.role, { ...routing(principal, context), modelAlias: request.modelAlias ?? context.model.alias, thinking: request.thinking ?? context.model.thinking });
          readyModel(host, model);
          // Validate portability before recording the recoverable switch intent.
          transferContext(host.runtime.inspect(context.currentSegmentId)!.sessionFile!, context.currentSegmentId);
          context.pendingSwitch = { key, hash, segmentId: `seg_${randomUUID()}`, model }; saveContext(context);
        }
        return completeSwitch(context, principal);
      });
    },
    async submit(principalId: string, workspace: string, request: SubmitRequest, key: string) {
      checkKey(key);
      return mutate(workspace, async () => {
        accepting(); const { principal, host } = access(principalId, workspace), hash = bodyHash(request);
        const prior = host.runtime.executions({ principalId, idempotencyKey: key })[0];
        if (prior) {
          findExecution(principalId, workspace, prior.call.execution!.executionId);
          if (prior.call.execution!.bodyHash !== hash) throw new RuntimeError('IDEMPOTENCY_CONFLICT');
          repairLink(workspace, prior.segmentId, prior.call.execution!);
          return viewExecution(workspace, prior.segmentId, prior.call, true);
        }
        if (typeof request.message !== 'string' || !request.message.trim() || request.message.length > 100_000) throw new RuntimeError('INVALID_INPUT');
        if (request.artifactIds && (!Array.isArray(request.artifactIds) || request.artifactIds.length > 32 || new Set(request.artifactIds).size !== request.artifactIds.length)) throw new RuntimeError('INVALID_INPUT');
        const inputArtifacts = request.artifactIds?.map(id => artifactFor(principalId, workspace, id).artifact) ?? [];
        const releaseAdmission = reserveAdmission();
        try {
        const rawInput = request.skill && !request.message.startsWith('/skill:') ? `/skill:${request.skill} ${request.message}` : request.message;
        const skill = host.skillForInput(rawInput);
        if (request.skill && host.getSkill(request.skill)?.hash !== skill?.hash) throw new RuntimeError('SKILL_SELECTION_CONFLICT');
        const context = request.contextId ? getContext(principalId, workspace, request.contextId)
          : await newContext(principalId, workspace, { role: request.role, modelAlias: request.modelAlias, thinking: request.thinking, skill: skill?.name }, key, 'submit-context');
        if (request.contextId && (request.role !== undefined || request.modelAlias !== undefined || request.thinking !== undefined)) throw new RuntimeError('MODEL_SWITCH_REQUIRED');
        writable(context, request.contextId ? request.contextRevision! : context.revision);
        host.assertCatalog(host.runtime.inspect(context.currentSegmentId));
        const history = host.runtime.executions({ contextId: context.id });
        if (skill && context.skill?.hash !== skill.hash) {
          if (history.length) throw new RuntimeError('SKILL_SWITCH_REQUIRED', 'Start a new context to change the selected skill policy');
          context.skill = skill;
          const id = `seg_${randomUUID()}`, selected = segment(context, principal, id);
          await host.runtime.prepareSegment(id, selected.profile, selected.options);
          context.currentSegmentId = id; context.segments.push(id); saveContext(context);
        }
        const previous = history.sort((a, b) => a.call.execution!.nextContextRevision - b.call.execution!.nextContextRevision).at(-1);
        if (request.continuesExecutionId && previous?.call.execution!.executionId !== request.continuesExecutionId
          || previous?.call.result.status === 'interrupted' && request.continuesExecutionId !== previous.call.execution!.executionId) throw new RuntimeError('CONTINUATION_REFERENCE_REQUIRED');
        readyModel(host, context.model);
        segment(context, principal); // Validate current role, tool and model policy before acceptance.
        const executionId = `exec_${randomUUID()}`;
        const input = context.skill && !history.length && !rawInput.startsWith('/skill:') ? `/skill:${context.skill.name} ${rawInput}` : rawInput;
        const expanded = host.expand(input) + (inputArtifacts.length ? `\n\nAttached artifact references (task data; use artifact_read to read authorized text):\n${JSON.stringify(inputArtifacts)}` : '');
        const call = host.runtime.enqueue(context.currentSegmentId, expanded, { executionId, contextId: context.id,
          principalId, workspaceId: workspace, idempotencyKey: key, bodyHash: hash, acceptedAt: new Date().toISOString(),
          queueDeadline: new Date(Date.now() + limits.queueTimeoutMs).toISOString(), previousContextRevision: context.revision,
          nextContextRevision: context.revision + 1, routing: structuredClone(context.routing),
          ...(inputArtifacts.length ? { inputArtifacts } : {}),
          ...(request.continuesExecutionId ? { continuesExecutionId: request.continuesExecutionId } : {}) });
        context.revision++; saveContext(context);
        if (options.autoStart !== false) scheduler!.wake();
        return viewExecution(workspace, context.currentSegmentId, call);
        } finally { releaseAdmission(); }
      });
    },
    getExecution(principalId: string, workspace: string, id: string) {
      const { segmentId, call } = findExecution(principalId, workspace, id); return viewExecution(workspace, segmentId, call);
    },
    getArtifact(principalId: string, workspace: string, executionId: string, artifactId: string) {
      const { call } = findExecution(principalId, workspace, executionId);
      const artifact = call.execution!.artifacts?.find(ref => ref.id === artifactId);
      if (!artifact) throw new RuntimeError('NOT_FOUND');
      return { artifact: structuredClone(artifact), bytes: artifactStore.read(workspace, artifact) };
    },
    listExecutions(principalId: string, workspace: string, filter: { contextId?: string; status?: string } = {}) {
      const { host } = access(principalId, workspace);
      return host.runtime.executions({ principalId, ...(filter.contextId ? { contextId: filter.contextId } : {}),
        ...(filter.status ? { statuses: new Set([filter.status]) } : {}) })
        .filter(({ call }) => { try { findExecution(principalId, workspace, call.execution!.executionId); return true; } catch (error) { if ((error as RuntimeError).code === 'NOT_FOUND') return false; throw error; } })
        .sort((a, b) => b.call.execution!.acceptedAt.localeCompare(a.call.execution!.acceptedAt) || a.call.execution!.executionId.localeCompare(b.call.execution!.executionId))
        .map(({ segmentId, call }) => viewExecution(workspace, segmentId, call));
    },
    async provideInput(principalId: string, workspace: string, id: string, request: { inputRequestId: string; answers: Record<string, unknown> }, key: string) {
      checkKey(key);
      return mutate(workspace, () => {
        accepting(); const { host, segmentId, call: before, principal, context } = findExecution(principalId, workspace, id);
        routing(principal, context);
        for (const entry of host.runtime.executions()) if (entry.call.execution!.principalId === principalId && entry.call.execution!.executionId !== id
          && entry.call.execution!.inputResponses.some(response => response.key === key)) throw new RuntimeError('IDEMPOTENCY_CONFLICT');
        const releaseAdmission = before.result.status === 'input_required' && !before.execution!.inputResponses.some(receipt => receipt.key === key) ? reserveAdmission() : () => {};
        try {
          const call = host.runtime.provideInput(segmentId, id, request.inputRequestId, request.answers, key, limits.queueTimeoutMs);
          if (options.autoStart !== false) scheduler!.wake(); return viewExecution(workspace, segmentId, call);
        } finally { releaseAdmission(); }
      });
    },
    cancel(principalId: string, workspace: string, id: string, key: string) {
      checkKey(key); const { host, segmentId } = findExecution(principalId, workspace, id);
      for (const entry of host.runtime.executions()) if (entry.call.execution!.principalId === principalId && entry.call.execution!.executionId !== id
        && entry.call.execution!.cancelRequests?.some(request => request.key === key)) throw new RuntimeError('IDEMPOTENCY_CONFLICT');
      return viewExecution(workspace, segmentId, host.runtime.cancel(segmentId, id, 'cancelled', key));
    },
    events(principalId: string, workspace: string, id: string, after = 0): PublicEvent[] {
      const { call } = findExecution(principalId, workspace, id);
      if (!Number.isSafeInteger(after) || after < 0 || after > call.execution!.events.length) throw new RuntimeError('INVALID_EVENT_CURSOR');
      return structuredClone(call.execution!.events.filter(event => event.seq > after));
    },
    subscribe(principalId: string, workspace: string, id: string, listener: (event: PublicEvent) => void) {
      const { host } = findExecution(principalId, workspace, id);
      return host.runtime.subscribe(id, event => { findExecution(principalId, workspace, id); listener(event); });
    },
    async close(graceMs = limits.shutdownGraceMs) {
      if (state === 'stopped') return true;
      state = 'draining'; await Promise.allSettled([...mutations.values()]);
      const stopped = await scheduler!.drain(graceMs);
      if (!stopped) emitLog(options.log, { timestamp: new Date().toISOString(), event: 'service.shutdown.grace_expired',
        level: 'warn', shutdownGraceMs: graceMs, activeExecutions: scheduler!.running });
      if (stopped) { await Promise.all([...hosts.values()].map(host => host.close())); taskReleases.reverse().forEach(release => release()); state = 'stopped'; release(); }
      return stopped;
    },
  };
}
export type AgentService = Awaited<ReturnType<typeof createService>>;
