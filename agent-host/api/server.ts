import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { join } from 'node:path';
import { ACTIVE, RuntimeError, bodyHash, checkKey, type PublicEvent } from '../../agent-runtime/execution.ts';
import { ID_PATTERN } from '../../agent-runtime/profiles.ts';
import { writeJson } from '../../agent-runtime/store.ts';
import type { AgentService, SubmitRequest } from '../service.ts';
import type { Thinking } from '../config.ts';
import type { TokenPrincipal } from './auth.ts';
import { createRequestAuthenticator } from './delegated-auth.ts';
import type { DelegationTrust } from '../../packages/agent-protocol/identity/delegation.ts';
import { validateRequest } from './schema.ts';
import type { serverTls } from './tls.ts';
import { maskSensitiveValue } from '../../packages/agent-protocol/sensitive-data.ts';

const MAX_BODY = 1024 * 1024;
const statusCodes: Record<string, number> = {
  INVALID_REQUEST: 400, UNKNOWN_FIELD: 400, INVALID_INPUT: 400, INVALID_IDEMPOTENCY_KEY: 400, INVALID_INPUT_ANSWER: 400,
  UNAUTHENTICATED: 401, ROLE_NOT_ALLOWED: 403, MODEL_NOT_ALLOWED: 403, MODEL_OVERRIDE_DENIED: 403,
  NOT_FOUND: 404, ARTIFACT_NOT_FOUND: 404, METHOD_NOT_ALLOWED: 405,
  CONTEXT_ISOLATION_REQUIRED: 409, CONTEXT_BUSY: 409, REVISION_CONFLICT: 409, IDEMPOTENCY_CONFLICT: 409, MODEL_SWITCH_REQUIRED: 409, MODEL_SWITCH_PENDING: 409,
  INPUT_NOT_PENDING: 409, INPUT_EXPIRED: 409, INPUT_STATE_CONFLICT: 409, INVALID_EVENT_CURSOR: 409, INVALID_CURSOR: 409,
  CONTINUATION_REFERENCE_REQUIRED: 409, SKILL_SWITCH_REQUIRED: 409, SKILL_POLICY_CHANGED: 409, SKILL_SELECTION_CONFLICT: 409, CATALOG_CHANGED: 409,
  REQUEST_TOO_LARGE: 413, UNSUPPORTED_MEDIA_TYPE: 415,
  UNKNOWN_MODEL: 422, UNKNOWN_ROLE: 422, UNKNOWN_SKILL: 422, UNSUPPORTED_THINKING: 422, TOOLS_UNSUPPORTED: 422,
  CONTEXT_INCOMPATIBLE: 422, UNRESOLVED_EFFECTS: 422, SKILL_TOOL_UNAVAILABLE: 422, SKILL_ROLE_UNAVAILABLE: 422,
  QUEUE_FULL: 429, CALLER_LIMIT: 429, EVENT_LIMIT: 429,
  SERVICE_UNAVAILABLE: 503, NOT_READY: 503, MODEL_UNAVAILABLE: 503, STORE_UNAVAILABLE: 503,
};
const executionCodes = new Set([...Object.keys(statusCodes), 'EXECUTION_FAILED', 'PROCESS_INTERRUPTED', 'QUEUE_TIMEOUT', 'INPUT_TIMEOUT', 'INPUT_WAIT_LIMIT', 'CANCELLED', 'TURN_LIMIT', 'EXECUTION_TIMEOUT', 'IDLE_TIMEOUT']);
/** Raw exceptions stay private. A public error never echoes paths/provider bodies. */
function failureCode(value: unknown): string {
  const text = typeof value === 'string' ? value : '';
  const aliases: Record<string, string> = { cancelled: 'CANCELLED', interrupted: 'PROCESS_INTERRUPTED', 'turn limit': 'TURN_LIMIT', 'execution timeout': 'EXECUTION_TIMEOUT', 'idle timeout': 'IDLE_TIMEOUT' };
  const code = aliases[text] ?? /^(?:Error: )?([A-Z][A-Z0-9_]+)(?::|$)/.exec(text)?.[1];
  return code && executionCodes.has(code) ? code : 'EXECUTION_FAILED';
}
function safeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'error' && typeof item === 'string' ? failureCode(item) : safeValue(item)]));
}
export function publicEvent(executionId: string, event: PublicEvent) {
  return { sequence: event.seq, executionId, type: event.type, at: event.at, data: maskSensitiveValue(safeValue(event.data)) };
}
function json(response: ServerResponse, status: number, data: unknown): void {
  const bytes = Buffer.from(JSON.stringify(maskSensitiveValue(safeValue(data))));
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': bytes.length }); response.end(bytes);
}
function query(url: URL, allowed: string[]): Record<string, string> {
  const result: Record<string, string> = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (!allowed.includes(key)) throw new RuntimeError('UNKNOWN_FIELD');
    if (Object.hasOwn(result, key)) throw new RuntimeError('INVALID_REQUEST');
    result[key] = value;
  }
  return result;
}
function header(request: IncomingMessage, name: string): string | undefined {
  if (request.rawHeaders.filter((_, index) => index % 2 === 0 && request.rawHeaders[index].toLowerCase() === name).length > 1) throw new RuntimeError('INVALID_REQUEST');
  const value = request.headers[name];
  if (Array.isArray(value)) throw new RuntimeError('INVALID_REQUEST');
  return value;
}
async function body(request: IncomingMessage, verify: (bytes: Uint8Array) => void): Promise<unknown> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(header(request, 'content-type') ?? '') || request.headers['content-encoding']) throw new RuntimeError('UNSUPPORTED_MEDIA_TYPE');
  const size = header(request, 'content-length');
  if (size !== undefined && (!/^\d+$/.test(size) || Number(size) > MAX_BODY)) throw new RuntimeError('REQUEST_TOO_LARGE');
  let length = 0; const chunks: Buffer[] = [];
  // The event reader can reject without destroying the response socket, so
  // oversize/chunked requests still receive their explicit 413 response.
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const cleanup = () => { request.off('data', data); request.off('end', end); request.off('error', error); request.off('aborted', aborted); };
    const error = (error: Error) => { cleanup(); reject(error); };
    const aborted = () => error(new RuntimeError('INVALID_REQUEST'));
    const data = (chunk: Buffer) => {
      length += chunk.length;
      if (length > MAX_BODY) { cleanup(); request.resume(); reject(new RuntimeError('REQUEST_TOO_LARGE')); }
      else chunks.push(chunk);
    };
    const end = () => { cleanup(); resolve(Buffer.concat(chunks)); };
    request.on('data', data); request.once('end', end); request.once('error', error); request.once('aborted', aborted);
  });
  verify(bytes);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new RuntimeError('INVALID_REQUEST'); }
}

function cursorCodec(directory: string) {
  const path = join(directory, 'api-cursor.json');
  if (!existsSync(path)) writeJson(path, { version: 1, key: randomBytes(32).toString('base64url') });
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  if (saved.version !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(saved.key)) throw new RuntimeError('STORE_UNAVAILABLE');
  const secret = Buffer.from(saved.key, 'base64url');
  const sign = (text: string) => createHmac('sha256', secret).update(text).digest();
  return {
    encode(value: object) { const text = Buffer.from(JSON.stringify(value)).toString('base64url'); return `${text}.${sign(text).toString('base64url')}`; },
    decode(value: string): Record<string, unknown> {
      try {
        if (value.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(value)) throw new Error();
        const [text, mac] = value.split('.'), signature = Buffer.from(mac, 'base64url');
        if (signature.length !== 32 || !timingSafeEqual(sign(text), signature)) throw new Error();
        const parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        return parsed;
      } catch { throw new RuntimeError('INVALID_CURSOR'); }
    },
  };
}

export function createHttpApi(options: { service: AgentService; principals: TokenPrincipal[]; env?: NodeJS.ProcessEnv;
  tls?: ReturnType<typeof serverTls>;
  delegation?: DelegationTrust; principalIds?: string[]; apiEnabled?: boolean; log?: (entry: { requestId: string; method: string; status: number; durationMs: number; route: 'health_live' | 'health_ready' | 'api' | 'unmatched' }) => void;
  logHealthChecks?: boolean;
  extraHandler?: (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> }) {
  const { service } = options, auth = createRequestAuthenticator({ ...options, principalIds: options.principalIds ?? options.principals.map(p => p.id) });
  const authenticate = auth.authenticate, cursors = cursorCodec(service.directory);
  const streams = new Set<ServerResponse>();
  let closing = false;
  function subscribe(request: IncomingMessage, response: ServerResponse, principal: string, workspace: string, execution: string): void {
    let sequence = 0;
    const last = header(request, 'last-event-id');
    if (last !== undefined) {
      const match = /^([^:]+):(0|[1-9][0-9]*)$/.exec(last);
      if (!match || match[1] !== execution) throw new RuntimeError('INVALID_EVENT_CURSOR');
      sequence = Number(match[2]);
    }
    const replay = service.events(principal, workspace, execution, sequence);
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    response.flushHeaders(); streams.add(response);
    let heartbeat: ReturnType<typeof setInterval> | undefined, unsubscribe = () => {};
    const cleanup = () => { clearInterval(heartbeat); unsubscribe(); streams.delete(response); };
    response.once('close', cleanup);
    const write = (text: string) => {
      if (response.destroyed || response.writableEnded) return false;
      if (response.writableLength + Buffer.byteLength(text) > 1024 * 1024) { response.destroy(); return false; }
      response.write(text); return true;
    };
    const send = (event: PublicEvent) => {
      if (event.seq <= sequence) return;
      if (!write(`id: ${execution}:${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(publicEvent(execution, event))}\n\n`)) return;
      sequence = event.seq;
      if (['completed', 'failed', 'cancelled', 'interrupted', 'rejected'].includes(event.type)) { cleanup(); response.end(); }
    };
    unsubscribe = service.subscribe(principal, workspace, execution, send);
    for (const event of replay) send(event);
    if (!ACTIVE.has(service.getExecution(principal, workspace, execution).status)) { cleanup(); response.end(); }
    if (!response.writableEnded && !response.destroyed) { heartbeat = setInterval(() => write(': heartbeat\n\n'), 15_000); heartbeat.unref(); }
  }

  const handler = async (request: IncomingMessage, response: ServerResponse) => {
    const requestId = randomUUID(), started = performance.now();
    let route: 'health_live' | 'health_ready' | 'api' | 'unmatched' = 'unmatched';
    response.setHeader('x-request-id', requestId); response.setHeader('x-content-type-options', 'nosniff'); response.setHeader('cache-control', 'no-store');
    response.on('finish', () => {
      if (options.logHealthChecks === false && request.method === 'GET' && response.statusCode === 200
        && ['/health/live', '/health/ready'].includes(request.url ?? '')) return;
      try { options.log?.({ requestId, method: request.method ?? '', status: response.statusCode, durationMs: Math.round(performance.now() - started), route }); }
      catch { /* telemetry cannot fail requests */ }
    });
    try {
      if (!request.url?.startsWith('/') || request.url.startsWith('//')) throw new RuntimeError('INVALID_REQUEST');
      const url = new URL(request.url, 'http://agent.local');
      if (url.pathname === '/health/live' && request.method === 'GET') { route = 'health_live'; query(url, []); json(response, 200, { status: 'live' }); return; }
      if (url.pathname === '/health/ready' && request.method === 'GET') {
        route = 'health_ready'; query(url, []); const ready = !closing && service.status === 'ready'; json(response, ready ? 200 : 503, { status: ready ? 'ready' : 'not_ready' }); return;
      }
      if (await options.extraHandler?.(request, response, url)) return;
      if (options.apiEnabled === false || !url.pathname.startsWith('/v1/')) throw new RuntimeError('NOT_FOUND');
      route = 'api';
      const principal = await authenticate(request);
      if (request.method === 'GET') {
        if (request.headers['transfer-encoding'] || request.headers['content-length'] && request.headers['content-length'] !== '0') throw new RuntimeError('INVALID_REQUEST');
        auth.verifyBody(request, new Uint8Array());
      }
      if (closing) throw new RuntimeError('NOT_READY');
      const parts = url.pathname.split('/').slice(1).map(part => {
        try { const decoded = decodeURIComponent(part); if (!ID_PATTERN.test(decoded)) throw new Error(); return decoded; }
        catch { throw new RuntimeError('NOT_FOUND'); }
      });
      const method = request.method;
      if (parts.length === 2 && parts[0] === 'v1' && parts[1] === 'workspaces' && method === 'GET') { query(url, []); json(response, 200, { items: service.listWorkspaces(principal) }); return; }
      if (parts[0] !== 'v1' || parts[1] !== 'workspaces' || parts.length < 4) throw new RuntimeError('NOT_FOUND');
      const [, , workspace, resource, id, action, artifact] = parts;
      // Authorization precedes parsing bodies or looking up idempotency receipts.
      if (!service.listWorkspaces(principal).some(item => item.id === workspace)) throw new RuntimeError('NOT_FOUND');
      if (resource === 'models' && parts.length === 4 && method === 'GET') { query(url, []); json(response, 200, { items: service.listModels(principal, workspace) }); return; }
      if (resource === 'roles' && parts.length === 4 && method === 'GET') { const q = query(url, ['contextId']); json(response, 200, { items: service.listRoles(principal, workspace, q.contextId) }); return; }
      if (resource === 'contexts') {
        query(url, []);
        if (id) service.getContext(principal, workspace, id);
        if (parts.length === 5 && method === 'GET') { json(response, 200, service.getContext(principal, workspace, id)); return; }
        const kind = parts.length === 4 && method === 'POST' ? 'context' : parts.length === 6 && action === 'routing' && method === 'PATCH' ? 'routing'
          : parts.length === 6 && action === 'model' && method === 'POST' ? 'model' : undefined;
        if (kind) {
          const key = header(request, 'idempotency-key')!; checkKey(key);
          const data = await body(request, bytes => auth.verifyBody(request, bytes)); validateRequest(kind, data);
          if (kind === 'context') json(response, 201, await service.createContext(principal, workspace, data as { role?: string; modelAlias?: string; thinking?: Thinking; skill?: string }, key));
          else if (kind === 'routing') json(response, 200, await service.updateRouting(principal, workspace, id, data as { roles: Record<string, string | null>; expectedRevision: number }, key));
          else json(response, 200, await service.switchModel(principal, workspace, id, data as { modelAlias?: string; thinking?: Thinking; expectedRevision: number }, key));
          return;
        }
      }
      if (resource === 'executions') {
        if (parts.length === 4 && method === 'GET') {
          const q = query(url, ['contextId', 'status', 'cursor', 'limit']);
          if (q.contextId && !ID_PATTERN.test(q.contextId) || q.status && !['queued', 'running', 'input_required', 'completed', 'failed', 'cancelled', 'interrupted', 'rejected'].includes(q.status)
            || q.limit !== undefined && !/^(?:[1-9][0-9]?|100)$/.test(q.limit)) throw new RuntimeError('INVALID_REQUEST');
          const limit = Number(q.limit ?? 50), filter = { contextId: q.contextId, status: q.status }, filterHash = bodyHash(filter);
          let items = service.listExecutions(principal, workspace, filter);
          if (q.cursor) {
            const cursor = cursors.decode(q.cursor);
            if (cursor.principal !== principal || cursor.workspace !== workspace || cursor.filterHash !== filterHash
              || typeof cursor.at !== 'string' || !Number.isFinite(Date.parse(cursor.at)) || typeof cursor.id !== 'string' || !ID_PATTERN.test(cursor.id)) throw new RuntimeError('INVALID_CURSOR');
            items = items.filter(item => item.acceptedAt < (cursor.at as string) || item.acceptedAt === cursor.at && item.executionId > (cursor.id as string));
          }
          const page = items.slice(0, limit), last = page.at(-1);
          json(response, 200, { items: page, nextCursor: items.length > limit && last ? cursors.encode({ principal, workspace, filterHash, at: last.acceptedAt, id: last.executionId }) : null }); return;
        }
        query(url, []);
        if (parts.length === 4 && method === 'POST') {
          const key = header(request, 'idempotency-key')!; checkKey(key);
          const data = await body(request, bytes => auth.verifyBody(request, bytes)); validateRequest('execution', data);
          const result = await service.submit(principal, workspace, data as SubmitRequest, key);
          json(response, result.reused && !ACTIVE.has(result.status) ? 200 : 202, result); return;
        }
        if (id) service.getExecution(principal, workspace, id);
        if (parts.length === 5 && method === 'GET') { json(response, 200, service.getExecution(principal, workspace, id)); return; }
        if (parts.length === 6 && action === 'events' && method === 'GET') { subscribe(request, response, principal, workspace, id); return; }
        if (parts.length === 7 && action === 'artifacts' && method === 'GET') {
          const result = service.getArtifact(principal, workspace, id, artifact);
          const name = encodeURIComponent(result.artifact.name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
          response.writeHead(200, { 'content-type': result.artifact.mediaType, 'content-length': result.bytes.length,
            'content-disposition': `attachment; filename="artifact"; filename*=UTF-8''${name}`, 'content-security-policy': "default-src 'none'; sandbox",
            etag: `"${result.artifact.sha256}"`, 'content-digest': `sha-256=:${createHash('sha256').update(result.bytes).digest('base64')}:` });
          response.end(result.bytes); return;
        }
        if (parts.length === 6 && ['input', 'cancel'].includes(action) && method === 'POST') {
          const key = header(request, 'idempotency-key')!; checkKey(key);
          const data = await body(request, bytes => auth.verifyBody(request, bytes)); validateRequest(action as 'input' | 'cancel', data);
          const before = service.getExecution(principal, workspace, id);
          const result = action === 'input' ? await service.provideInput(principal, workspace, id, data as { inputRequestId: string; answers: Record<string, unknown> }, key) : service.cancel(principal, workspace, id, key);
          json(response, ACTIVE.has(action === 'cancel' ? before.status : result.status) ? 202 : 200, result); return;
        }
      }
      throw new RuntimeError('NOT_FOUND');
    } catch (error) {
      request.resume();
      if (response.headersSent) { response.destroy(); return; }
      const rawCode = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      const code = Object.hasOwn(statusCodes, rawCode) ? rawCode : 'INTERNAL_ERROR', status = statusCodes[code] ?? 500;
      if (status === 401) response.setHeader('www-authenticate', 'Bearer');
      if ([429, 503].includes(status)) response.setHeader('retry-after', '1');
      // Do not pass the error envelope through the execution-error sanitizer.
      json(response, status, { error: { code, message: code, retryable: [429, 503].includes(status), requestId, details: {} } });
    }
  };
  const settings = { maxHeaderSize: 16 * 1024, requestTimeout: 30_000, headersTimeout: 15_000 };
  const server = options.tls ? createHttpsServer({ ...settings, ...options.tls }, handler) : createServer(settings, handler);
  server.keepAliveTimeout = 5000;
  return {
    server, authenticate,
    async listen(host = '127.0.0.1', port = 0) {
      await new Promise<void>((resolve, reject) => {
        const error = (error: Error) => { server.off('listening', listening); reject(error); };
        const listening = () => { server.off('error', error); resolve(); };
        server.once('error', error); server.once('listening', listening); server.listen(port, host);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new RuntimeError('LISTEN_FAILED');
      return { host: address.address, port: address.port };
    },
    async close() {
      closing = true;
      for (const response of streams) response.end();
      if (!server.listening) return;
      await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeIdleConnections(); });
    },
  };
}
