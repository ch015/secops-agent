import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { ACTIVE, RuntimeError, type PublicEvent } from '../agent-runtime/execution.ts';
import { ID_PATTERN } from '../agent-runtime/profiles.ts';
import { writeJson } from '../agent-runtime/store.ts';
import { normalizeConfig, validateConfig, type HostConfig, type MultiModelConfig } from './config.ts';
import { loadCatalog } from './host.ts';
import { ModelRouter } from './model-router.ts';
import { createService, type AgentService, type ContextView, type SubmitRequest } from './service.ts';

export type { AgentClient, ExecutionView } from '../packages/agent-protocol/api/types.ts';
import type { AgentClient } from '../packages/agent-protocol/api/types.ts';
import { createRemoteClient as remoteClient } from '../packages/agent-client/client.ts';

export async function createLocalClient(options: { directory: string; cwd: string; configPath: string; config: HostConfig; trusted?: boolean }) {
  const path = realpathSync(options.configPath), hash = () => createHash('sha256').update(readFileSync(path)).digest('hex');
  let configHash = hash();
  if (JSON.stringify(validateConfig(JSON.parse(readFileSync(path, 'utf8')))) !== JSON.stringify(options.config)) throw new RuntimeError('CONFIG_CHANGED');
  const catalog = await loadCatalog({ ...options, trusted: !!options.trusted }), config = normalizeConfig(options.config);
  const service = await createService({ directory: options.directory, requireDefaultModel: false,
    workspaces: [{ id: 'local', cwd: options.cwd, config: options.config, trusted: options.trusted }],
    principals: [{ id: 'operator', workspaces: ['local'], roles: ['assistant', ...catalog.agents.map(role => role.name)],
      models: Object.keys(config.models), allowModelOverride: true }] });
  if (catalog.hash !== service.getCatalog('local').hash) {
    await service.close(1000);
    throw new RuntimeError('CATALOG_CHANGED', 'Package definitions changed during startup; restart');
  }
  let closing: Promise<boolean> | undefined;
  const client: AgentClient = {
    mode: 'local', workspace: 'local',
    async models() { return service.listModels('operator', 'local'); },
    async roles(contextId) { return service.listRoles('operator', 'local', contextId); },
    createContext: (request, key) => service.createContext('operator', 'local', request, key),
    async getContext(id) { return service.getContext('operator', 'local', id); },
    switchModel: (id, request, key) => service.switchModel('operator', 'local', id, request, key),
    route: (id, request, key) => service.updateRouting('operator', 'local', id, request, key),
    submit: (request, key) => service.submit('operator', 'local', request, key),
    async getExecution(id) { return service.getExecution('operator', 'local', id); },
    async executions(contextId) { return service.listExecutions('operator', 'local', { contextId }); },
    input: (id, request, key) => service.provideInput('operator', 'local', id, request, key),
    async cancel(id, key) { return service.cancel('operator', 'local', id, key); },
    async watch(id, listener, signal, after = 0) {
      if (!Number.isSafeInteger(after) || after < 0) throw new RuntimeError('INVALID_EVENT_CURSOR');
      if (signal.aborted) return;
      await new Promise<void>((resolve, reject) => {
        let sequence = after, unsubscribe = () => {}, stopped = false, pending = Promise.resolve();
        const done = () => { stopped = true; unsubscribe(); signal.removeEventListener('abort', done); pending.then(resolve, reject); };
        const send = (event: PublicEvent) => {
          if (stopped || event.seq <= sequence) return;
          sequence = event.seq;
          pending = pending.then(async () => { await listener(event); });
          pending.catch(() => done());
          if (['completed', 'failed', 'cancelled', 'interrupted', 'rejected'].includes(event.type)) done();
        };
        unsubscribe = service.subscribe('operator', 'local', id, send);
        signal.addEventListener('abort', done, { once: true });
        for (const event of service.events('operator', 'local', id)) send(event);
        if (!ACTIVE.has(service.getExecution('operator', 'local', id).status)) done();
      });
    },
    async saveRouting(context) {
      if (hash() !== configHash) throw new RuntimeError('CONFIG_CHANGED');
      const original = validateConfig(JSON.parse(readFileSync(path, 'utf8'))), normalized = normalizeConfig(original);
      const routing = { default: context.model.alias, roles: { ...normalized.routing.roles, ...context.routing, [context.role]: context.model.alias } };
      const next: MultiModelConfig = original.schemaVersion === 2 ? { ...original, routing } : {
        schemaVersion: 2, providers: normalized.providers, models: normalized.models, routing, execution: normalized.execution,
        ...Object.fromEntries(['packages', 'plugins', 'skillDirectories', 'permissions', 'connections', 'tools']
          .filter(key => Object.hasOwn(original, key)).map(key => [key, original[key as keyof HostConfig]])),
      };
      const router = new ModelRouter(normalizeConfig(validateConfig(next)), catalog.agents);
      // Synchronous validation, hash check and atomic replacement cannot interleave
      // with another CLI command. An independently edited file is never merged.
      if (hash() !== configHash) throw new RuntimeError('CONFIG_CHANGED');
      writeJson(path, next); configHash = hash(); service.setWorkspaceRouting('local', router.config.routing);
      return { saved: true, routing, thinking: 'context-only' };
    },
    close() { return closing ??= (async () => await service.close(1000) || await service.close(1000))(); },
  };
  return { client, skills: catalog.skills };
}

/** Keep the original host API and RuntimeError identity for CLI callers. */
export function createRemoteClient(options: { url: string; workspace: string; tokenEnv: string; env?: NodeJS.ProcessEnv }): AgentClient {
  return remoteClient({ ...options, errorClass: RuntimeError });
}

export const operationKey = () => randomUUID();
