import { setTimeout as delay } from 'node:timers/promises';
import { ApiError } from '../agent-protocol/api/errors.ts';
import { ID_PATTERN, type AgentClient, type ExecutionView } from '../agent-protocol/api/types.ts';
import { isClusterServiceHostname } from '../agent-protocol/transport.ts';

/** HTTP carries only the operator token and public requests, never local config. */
export function createRemoteClient(options: { url: string; workspace: string; tokenEnv?: string; env?: NodeJS.ProcessEnv;
  allowInternalHttp?: boolean;
  errorClass?: typeof ApiError; authorize?: (method: string, url: URL, body?: string, binding?: { key: string; cursor: string }) => Promise<Record<string, string>> }): AgentClient {
  const ErrorType = options.errorClass ?? ApiError;
  let base: URL;
  try { base = new URL(options.url); } catch { throw new ErrorType('INVALID_SERVER_URL'); }
  const rawPath = /^https?:\/\/[^/]+(\/[^?#]*)?/.exec(options.url)?.[1] ?? '/';
  if (base.username || base.password || base.search || base.hash || /[%\\\s]/.test(options.url)
    || rawPath.split('/').some(part => part === '.' || part === '..') || rawPath.includes('//')
    || base.pathname !== rawPath || !/^\/(?:[a-zA-Z0-9_-]+\/?)*$/.test(rawPath)
    || base.protocol !== 'https:' && !(base.protocol === 'http:' && (['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
      || options.allowInternalHttp === true && Boolean(options.authorize) && isClusterServiceHostname(base.hostname) && rawPath === '/'))) throw new ErrorType('INVALID_SERVER_URL');
  if (!ID_PATTERN.test(options.workspace) || options.tokenEnv !== undefined && !/^[A-Z_][A-Z0-9_]*$/.test(options.tokenEnv)
    || Boolean(options.authorize) === Boolean(options.tokenEnv)) throw new ErrorType('INVALID_CONNECTION');
  const token = options.tokenEnv ? (options.env ?? process.env)[options.tokenEnv] : undefined;
  if (options.tokenEnv && (!token || !/^[\x21-\x7e]{32,8192}$/.test(token))) throw new ErrorType('TOKEN_UNAVAILABLE');
  const authorize = options.authorize ?? (async () => ({ authorization: `Bearer ${token}` }));
  const prefix = `${base.pathname.replace(/\/$/, '')}/v1/workspaces/${options.workspace}`, closed = new AbortController();
  const idPath = (id: string) => { if (!ID_PATTERN.test(id)) throw new ErrorType('INVALID_ID'); return id; };
  async function request<T>(path: string, method = 'GET', value?: unknown, key?: string): Promise<T> {
    // A transport retry always uses the same durable idempotency key and body.
    for (let attempt = 0; ; attempt++) {
      try {
        const target = new URL(prefix + path, base), encoded = value === undefined ? undefined : JSON.stringify(value);
        const response = await fetch(target, { method, redirect: 'error',
          signal: AbortSignal.any([closed.signal, AbortSignal.timeout(15_000)]),
          headers: { ...await authorize(method, target, encoded, { key: key ?? '', cursor: '' }), ...(value === undefined ? {} : { 'content-type': 'application/json' }), ...(key ? { 'idempotency-key': key } : {}) },
          body: encoded });
        const reader = response.body?.getReader(), chunks: Uint8Array[] = []; let length = 0;
        if (!reader) throw new ErrorType('INVALID_SERVER_RESPONSE');
        try {
          while (true) {
            const { value, done } = await reader.read(); if (done) break;
            length += value.length; if (length > 16 * 1024 * 1024) throw new ErrorType('RESPONSE_TOO_LARGE'); chunks.push(value);
          }
        } finally { await reader.cancel().catch(() => {}); }
        let data: T & { error?: { code?: string } };
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
        catch { throw new ErrorType('INVALID_SERVER_RESPONSE'); }
        if (!response.ok) throw new ErrorType(data?.error?.code && /^[A-Z_]+$/.test(data.error.code) ? data.error.code : 'SERVER_ERROR');
        return data;
      } catch (error) {
        if (error instanceof ErrorType) throw error;
        if (attempt === 0 && !closed.signal.aborted) continue;
        throw new ErrorType('CONNECTION_LOST', key ? `Request receipt: ${key}; reconnect to inspect saved executions` : 'Server unavailable');
      }
    }
  }
  const client: AgentClient = {
    mode: 'remote', workspace: options.workspace,
    models: async () => (await request<{ items: Awaited<ReturnType<AgentClient['models']>> }>('/models')).items,
    roles: async contextId => (await request<{ items: Awaited<ReturnType<AgentClient['roles']>> }>(`/roles${contextId ? `?contextId=${idPath(contextId)}` : ''}`)).items,
    createContext: (value, key) => request('/contexts', 'POST', value, key),
    getContext: id => request(`/contexts/${idPath(id)}`),
    switchModel: (id, value, key) => request(`/contexts/${idPath(id)}/model`, 'POST', value, key),
    route: (id, value, key) => request(`/contexts/${idPath(id)}/routing`, 'PATCH', value, key),
    submit: (value, key) => request('/executions', 'POST', value, key),
    getExecution: id => request(`/executions/${idPath(id)}`),
    async executions(contextId) {
      const items: ExecutionView[] = []; let cursor: string | null = null;
      do {
        const query = new URLSearchParams({ limit: '100', ...(contextId ? { contextId: idPath(contextId) } : {}), ...(cursor ? { cursor } : {}) });
        const page: { items: ExecutionView[]; nextCursor: string | null } = await request(`/executions?${query}`);
        items.push(...page.items); cursor = page.nextCursor;
        if (items.length > 100_000) throw new ErrorType('RESPONSE_TOO_LARGE');
      } while (cursor);
      return items;
    },
    input: (id, value, key) => request(`/executions/${idPath(id)}/input`, 'POST', value, key),
    cancel: (id, key) => request(`/executions/${idPath(id)}/cancel`, 'POST', {}, key),
    async watch(id, listener, signal, after = 0) {
      if (!Number.isSafeInteger(after) || after < 0) throw new ErrorType('INVALID_EVENT_CURSOR');
      idPath(id); let sequence = after, terminal = false;
      const combined = AbortSignal.any([closed.signal, signal]);
      while (!combined.aborted && !terminal) {
        const connection = new AbortController();
        let timer = setTimeout(() => connection.abort(), 15_000);
        try {
          const target = new URL(`${prefix}/executions/${id}/events`, base);
          const response = await fetch(target, { redirect: 'error',
            headers: { ...await authorize('GET', target, undefined, { key: '', cursor: `${id}:${sequence}` }), 'last-event-id': `${id}:${sequence}` }, signal: AbortSignal.any([combined, connection.signal]) });
          if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) throw new ErrorType('EVENT_STREAM_UNAVAILABLE');
          const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true }); let buffer = '';
          try {
            while (!terminal) {
              clearTimeout(timer); timer = setTimeout(() => connection.abort(), 45_000);
              const { value, done } = await reader.read(); if (done) break;
              buffer += decoder.decode(value, { stream: true }).replace(/\r/g, '');
              if (Buffer.byteLength(buffer) > 1024 * 1024) throw new ErrorType('EVENT_TOO_LARGE');
              let boundary: number;
              while ((boundary = buffer.indexOf('\n\n')) >= 0) {
                const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
                const lines = frame.split('\n'), data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
                if (!data) continue;
                const event = JSON.parse(data) as { executionId: string; sequence: number; type: string; at: string; data: Record<string, unknown> };
                if (event.executionId !== id || !Number.isSafeInteger(event.sequence) || event.sequence < 1 || typeof event.type !== 'string'
                  || lines.find(line => line.startsWith('id:'))?.slice(3).trim() !== `${id}:${event.sequence}`) throw new ErrorType('INVALID_EVENT');
                if (event.sequence <= sequence) continue;
                if (event.sequence !== sequence + 1) throw new ErrorType('EVENT_GAP');
                await listener({ seq: event.sequence, type: event.type, at: event.at, data: event.data }); sequence = event.sequence;
                terminal = ['completed', 'failed', 'cancelled', 'interrupted', 'rejected'].includes(event.type);
              }
            }
          } finally { await reader.cancel().catch(() => {}); }
        } catch (error) {
          if (combined.aborted) return;
          if (error instanceof ErrorType) throw error;
          // Broken streams reconnect from the last delivered event; never cancel.
        } finally { clearTimeout(timer); connection.abort(); }
        if (!terminal && !combined.aborted) await delay(500, undefined, { signal: combined }).catch(() => {});
      }
    },
    async close() { closed.abort(); return true; },
  };
  return client;
}
