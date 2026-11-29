import type { CallPolicy } from '../agent-runtime/native/types.ts';
export type { CallPolicy } from '../agent-runtime/native/types.ts';
export interface ProcessConnection { kind: 'local' | 'mcp-stdio'; command: string; args?: string[]; cwd?: string; env?: Record<string, string> }
export interface HttpConnection { kind: 'http' | 'mcp-http'; url: string; bearerTokenEnv?: string; headersEnv?: Record<string, string>; allowInsecureHttp?: boolean }
export type ToolConnection = ProcessConnection | HttpConnection;
export interface ToolBinding extends CallPolicy {
  kind: 'builtin' | 'local' | 'http' | 'mcp';
  connection?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  args?: (string | { arg: string })[];
  stdinJson?: boolean;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path?: string;
  query?: Record<string, string>;
  bodyFields?: string[];
  outputFields?: string[];
  tool?: string;
}
export interface ToolSettings { connections?: Record<string, ToolConnection>; tools?: Record<string, ToolBinding> }
export const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const name = { type: 'string', pattern: TOOL_NAME.source };
const env = { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' };
const text = { type: 'string', minLength: 1, maxLength: 4096 };
const list = { type: 'array', maxItems: 256, items: text };
const ms = { type: 'integer', minimum: 1, maximum: 2_147_483_647 };
const object = (properties: object, required: string[] = []) => ({ type: 'object', additionalProperties: false, properties, required });
export const callPolicyProperties = {
  enabled: { type: 'boolean' }, timeoutMs: ms, maxConcurrentCalls: { type: 'integer', minimum: 1, maximum: 1024 },
  maxCallsPerExecution: { type: 'integer', minimum: 1, maximum: 100000 }, maxResultBytes: { type: 'integer', minimum: 1, maximum: 16_777_216 },
  retry: object({ maxRetries: { type: 'integer', minimum: 0, maximum: 3 }, delayMs: ms,
    errorCodes: { type: 'array', minItems: 1, maxItems: 16, uniqueItems: true, items: { type: 'string', pattern: '^[A-Z0-9_]{1,64}$' } },
    reviewedIdempotent: { const: true } }, ['maxRetries', 'delayMs', 'errorCodes', 'reviewedIdempotent']),
};
const shared = { ...callPolicyProperties, description: { type: 'string', minLength: 1, maxLength: 8000 }, inputSchema: { type: 'object' }, outputSchema: { type: 'object' } };
export const toolSettingsProperties = {
  connections: { type: 'object', propertyNames: name, additionalProperties: { oneOf: [
    object({ kind: { enum: ['local', 'mcp-stdio'] }, command: text, args: list, cwd: text,
      env: { type: 'object', propertyNames: env, additionalProperties: env } }, ['kind', 'command']),
    object({ kind: { enum: ['http', 'mcp-http'] }, url: text, bearerTokenEnv: env, allowInsecureHttp: { type: 'boolean' },
      headersEnv: { type: 'object', propertyNames: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9-]{0,63}$' }, additionalProperties: env } }, ['kind', 'url']),
  ] } },
  tools: { type: 'object', propertyNames: name, additionalProperties: { oneOf: [
    object({ ...callPolicyProperties, kind: { const: 'builtin' } }, ['kind']),
    object({ ...shared, kind: { const: 'local' }, connection: name,
      args: { type: 'array', maxItems: 256, items: { oneOf: [text, object({ arg: name }, ['arg'])] } }, stdinJson: { type: 'boolean' } }, ['kind', 'connection', 'description', 'inputSchema']),
    object({ ...shared, kind: { const: 'http' }, connection: name, method: { enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, path: text,
      query: { type: 'object', additionalProperties: name }, bodyFields: list, outputFields: list }, ['kind', 'connection', 'description', 'inputSchema', 'method', 'path']),
    object({ ...callPolicyProperties, kind: { const: 'mcp' }, connection: name, tool: text }, ['kind', 'connection', 'tool']),
  ] } },
};
