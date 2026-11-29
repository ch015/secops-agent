import type { DomainTransport } from '../../agent-runtime/native/types.ts';
import { ToolError } from '../../agent-runtime/native/types.ts';
import { endpoint, connectionHeaders, responseText, redact, secretValues } from './common.ts';
import type { ToolSettings, HttpConnection } from '../tool-config.ts';

export const AUTH_FAILURE_REASONS = ['AUTH_HEADER_REJECTED', 'AUTH_TOKEN_REJECTED', 'AUTH_API_KEY_VERIFICATION_FAILED', 'AUTH_FORBIDDEN'] as const;
type AuthFailureReason = typeof AUTH_FAILURE_REASONS[number];
export const VALIDATION_FAILURE_REASONS = ['NQL_SYNTAX_ERROR', 'NQL_VALIDATION_ERROR', 'NQL_INPUT_MISSING', 'NQL_INPUT_AMBIGUOUS', 'REQUEST_SCHEMA_INVALID'] as const;
type ValidationFailureReason = typeof VALIDATION_FAILURE_REASONS[number];
export const NOT_FOUND_REASONS = ['RULE_NOT_FOUND', 'NOT_FOUND'] as const;
type NotFoundReason = typeof NOT_FOUND_REASONS[number];
type FailureReasons = { authReason?: AuthFailureReason; validationReason?: ValidationFailureReason; notFoundReason?: NotFoundReason };
export interface DomainRequestObservation {
  executionId?: string; connection: string; method: string; durationMs: number;
  status?: number; stage: 'response_headers' | 'response_body'; outcome: 'completed' | 'failed'; errorType?: string;
  authReason?: AuthFailureReason;
  validationReason?: ValidationFailureReason;
  notFoundReason?: NotFoundReason;
}

/** Classify known failure envelopes only. Never copy detail/message/path/input from a response. */
async function failureReasons(response: Response): Promise<FailureReasons> {
  if (![401, 403, 404, 422].includes(response.status) || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel(); return {};
  }
  const reader = response.body?.getReader();
  if (!reader) return {};
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, 250);
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 4096) return {};
      chunks.push(value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || !('detail' in body)) return {};
    if (response.status === 404) {
      if (typeof body.detail === 'string' && body.detail.startsWith('Rule not found: ')) return { notFoundReason: 'RULE_NOT_FOUND' };
      return body.detail === 'Not Found' ? { notFoundReason: 'NOT_FOUND' } : {};
    }
    if (response.status === 422) {
      if (Array.isArray(body.detail)) return { validationReason: 'REQUEST_SCHEMA_INVALID' };
      const detail = body.detail;
      if (!detail || typeof detail !== 'object' || !('code' in detail)) return {};
      switch (detail.code) {
        case 'nql_syntax_error': return { validationReason: 'NQL_SYNTAX_ERROR' };
        case 'nql_validation_error': return { validationReason: 'NQL_VALIDATION_ERROR' };
        case 'nql_input_missing': return { validationReason: 'NQL_INPUT_MISSING' };
        case 'nql_input_ambiguous': return { validationReason: 'NQL_INPUT_AMBIGUOUS' };
        default: return {};
      }
    }
    switch (body.detail) {
      case 'Not authenticated': return { authReason: 'AUTH_HEADER_REJECTED' };
      case 'Invalid or expired token': return { authReason: 'AUTH_TOKEN_REJECTED' };
      case 'Invalid or expired API key': return { authReason: 'AUTH_API_KEY_VERIFICATION_FAILED' };
      case 'Forbidden': return { authReason: 'AUTH_FORBIDDEN' };
      default: return {};
    }
  } catch { return {}; }
  finally { clearTimeout(timer); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function errorType(error: unknown, signal: AbortSignal, status: number | undefined): string {
  const value = error as { name?: string; code?: string; cause?: { code?: string } };
  const code = value?.cause?.code ?? value?.code;
  if (value?.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return 'TIMEOUT';
  if (signal.aborted || value?.name === 'AbortError') return 'ABORTED';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'DNS_ERROR';
  if (['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID', 'SELF_SIGNED_CERT_IN_CHAIN'].includes(code ?? '')) return 'TLS_ERROR';
  if (status !== undefined && (status < 200 || status >= 300)) return 'HTTP_ERROR';
  if (code === 'RESULT_TOO_LARGE') return 'RESULT_TOO_LARGE';
  return status === undefined ? 'CONNECTION_ERROR' : 'INVALID_RESPONSE';
}

/** Host transport for trusted, fixed read operations with domain-shaped bodies.
 * Models cannot select paths, credentials or connections. */
export function createDomainTransport(settings: ToolSettings, names: string[], approved?: string[],
  observe?: (entry: DomainRequestObservation) => void): DomainTransport {
  const connections: Record<string, HttpConnection> = {};
  for (const name of names) {
    const connection = settings.connections?.[name];
    if (!connection || connection.kind !== 'http') throw new ToolError('DOMAIN_CONNECTION_REQUIRED', `HTTP connection required: ${name}`, 'none');
    if (approved && !approved.includes(name)) throw new ToolError('CONNECTION_NOT_ALLOWED', `Connection is not approved: ${name}`, 'none');
    endpoint(connection);
    connections[name] = structuredClone(connection);
  }
  return { binding: { connections }, async request(operation, context) {
    const connection = connections[operation.connection];
    if (!connection) throw new ToolError('CONNECTION_NOT_ALLOWED', 'Unregistered domain connection', 'none');
    if (!operation.path || /[\\?#]|%(?![a-f0-9]{2})|%2f|%5c/i.test(operation.path) || operation.path.startsWith('/')
      || operation.path.split('/').some(part => part === '.' || part === '..')) throw new ToolError('INVALID_API_PATH', 'Invalid domain API path', 'none');
    const base = endpoint(connection); if (!base.pathname.endsWith('/')) base.pathname += '/';
    const url = new URL(operation.path, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new ToolError('API_SCOPE_VIOLATION', 'Operation escapes the registered endpoint', 'none');
    for (const [name, value] of Object.entries(operation.query ?? {})) url.searchParams.set(name, String(value));
    const headers = connectionHeaders(connection); headers.set('accept', 'application/json');
    if (operation.body !== undefined) headers.set('content-type', 'application/json');
    const started = performance.now();
    let status: number | undefined, stage: DomainRequestObservation['stage'] = 'response_headers';
    let failure: string | undefined;
    let reasons: FailureReasons = {};
    try {
      context.signal.throwIfAborted();
      const response = await fetch(url, { method: operation.method, headers,
        ...(operation.body === undefined ? {} : { body: JSON.stringify(operation.body) }),
        signal: AbortSignal.any([context.signal, AbortSignal.timeout(10_000)]), redirect: 'error' });
      status = response.status;
      if (!response.ok) {
        reasons = await failureReasons(response);
        const reason = reasons.authReason ?? reasons.validationReason ?? reasons.notFoundReason;
        throw new Error(`HTTP ${response.status}${reason ? ` (${reason})` : ''}${response.status === 422
          ? '. Request validation failed; no search result was produced. Correct the input using the tool schema, query syntax and observed field metadata before retrying.' : ''}`);
      }
      stage = 'response_body';
      const result: unknown = JSON.parse(redact(await responseText(response, 1_000_000), secretValues(connections)));
      if (!result || typeof result !== 'object' || Array.isArray(result) || ('error' in result && result.error)) throw new Error('Invalid or unavailable API evidence');
      context.progress(); return result;
    } catch (error) {
      failure = errorType(error, context.signal, status);
      // Only the allowlisted status/reason and fixed guidance cross into the model.
      const reason = reasons.authReason ?? reasons.validationReason ?? reasons.notFoundReason;
      const feedback = status === undefined ? 'Domain API read failed; no usable result was produced.'
        : `HTTP ${status}${reason ? ` (${reason})` : ''}. ${status === 422
          ? 'Request validation failed; no search result was produced. Correct the input using the tool schema, query syntax and observed field metadata before retrying.'
          : 'Domain API read failed; unavailable data is not a negative finding.'}`;
      throw new ToolError(status === 422 ? 'DOMAIN_VALIDATION_FAILED' : 'DOMAIN_READ_FAILED',
        redact(error instanceof Error ? error.message : 'API unavailable', secretValues(connections)), 'none', feedback);
    } finally {
      try { observe?.({ executionId: context.executionId, connection: operation.connection, method: operation.method,
        durationMs: Math.max(0, Math.round(performance.now() - started)), ...(status === undefined ? {} : { status }),
        stage, outcome: failure ? 'failed' : 'completed', ...(failure ? { errorType: failure } : {}), ...reasons }); }
      catch { /* Telemetry cannot fail or replay a read. */ }
    }
  } };
}
