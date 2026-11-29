import { endpoint, connectionHeaders, responseText } from './common.ts';
import type { HttpConnection, ToolBinding } from '../tool-config.ts';
import { ToolError, type Tool } from '../../agent-runtime/native/types.ts';
import { compileSchema, schemaErrors } from '../../agent-runtime/native/schema.ts';

export function httpTool(name: string, connection: HttpConnection, binding: ToolBinding): Tool {
  const base = endpoint(connection);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const path = binding.path!;
  if (!path || /^[\/\\]/.test(path) || /[\\%?#]/.test(path) || path.split('/').some(part => part === '.' || part === '..')) throw new ToolError('INVALID_API_PATH', 'API paths must stay below the registered base URL', 'none');
  if (binding.method === 'GET' && binding.bodyFields?.length) throw new ToolError('INVALID_API_BODY', 'GET does not accept a request body', 'none');
  const validate = binding.outputSchema ? compileSchema(binding.outputSchema) : undefined;
  connectionHeaders(connection);
  return { name, description: binding.description!, parameters: binding.inputSchema!, binding: { connection, operation: binding }, policy: binding,
    async execute(args, context) {
      const substituted = path.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_match, key: string) => {
        const value = args[key];
        if (!['string', 'number', 'boolean'].includes(typeof value) || value === '.' || value === '..') throw new ToolError('INVALID_PATH_ARGUMENT', `Invalid path argument: ${key}`, 'none');
        return encodeURIComponent(String(value));
      });
      if (/[{}]/.test(substituted)) throw new ToolError('INVALID_API_PATH', 'Unresolved path parameter', 'none');
      const url = new URL(substituted, base);
      if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new ToolError('API_SCOPE_VIOLATION', 'Operation escapes the registered endpoint', 'none');
      for (const [name, key] of Object.entries(binding.query ?? {})) {
        const value = args[key];
        if (value === undefined) continue;
        if (!['string', 'number', 'boolean'].includes(typeof value)) throw new ToolError('INVALID_QUERY_ARGUMENT', `Invalid query argument: ${key}`, 'none');
        url.searchParams.set(name, String(value));
      }
      const headers = connectionHeaders(connection); headers.set('Accept', 'application/json');
      let body: string | undefined;
      if (binding.bodyFields) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(Object.fromEntries(binding.bodyFields.filter(key => args[key] !== undefined).map(key => [key, args[key]]))); }
      context.signal.throwIfAborted();
      let response: Response;
      try { response = await fetch(url, { method: binding.method, headers, body, redirect: 'manual', signal: context.signal }); }
      catch { throw new ToolError('API_TRANSPORT_ERROR', 'API response was not received; effects are unknown'); }
      if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw new ToolError('API_REDIRECT_DENIED', 'API redirects are not followed'); }
      const text = await responseText(response, binding.maxResultBytes ?? 64_000);
      if (!response.ok) throw new ToolError(`HTTP_${response.status}`, `Registered API returned HTTP ${response.status}`);
      let result: unknown;
      try { result = JSON.parse(text); } catch { throw new ToolError('INVALID_API_RESULT', 'Registered API did not return JSON'); }
      if (validate && !validate(result)) throw new ToolError('INVALID_API_RESULT', schemaErrors(validate));
      if (binding.outputFields) {
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new ToolError('INVALID_API_RESULT', 'Output field selection requires an object');
        result = Object.fromEntries(binding.outputFields.filter(key => Object.hasOwn(result as object, key)).map(key => [key, (result as Record<string, unknown>)[key]]));
      }
      context.progress(); return JSON.stringify(result);
    } };
}
