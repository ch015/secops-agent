import { isAbsolute } from 'node:path';
import type { HttpConnection, ProcessConnection } from '../tool-config.ts';
import { ToolError } from '../../agent-runtime/native/types.ts';

export function endpoint(connection: HttpConnection): URL {
  const url = new URL(connection.url);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!['https:', 'http:'].includes(url.protocol) || url.protocol === 'http:' && !loopback && !connection.allowInsecureHttp
    || url.username || url.password || url.hash || url.search) throw new ToolError('INVALID_ENDPOINT', 'Only an explicitly configured HTTP(S) endpoint without embedded credentials or query is allowed', 'none');
  return url;
}
export function normalizeBearerToken(value: string): string {
  const token = value.trim();
  if (!token || !/^[\x21-\x7e]+$/.test(token) || /^["']|["']$/.test(token)) {
    throw new ToolError('INVALID_TOOL_CREDENTIAL', 'Use a raw bearer token without a scheme, quotes or embedded whitespace', 'none');
  }
  return token;
}
export function connectionHeaders(connection: HttpConnection): Headers {
  const headers = new Headers();
  for (const [name, variable] of Object.entries(connection.headersEnv ?? {})) {
    if (/^(host|connection|content-length|content-type|accept|mcp-session-id|mcp-protocol-version|transfer-encoding)$/i.test(name)) throw new ToolError('INVALID_AUTH_HEADER', 'Transport headers cannot be overridden', 'none');
    const value = process.env[variable];
    if (!value) throw new ToolError('MISSING_TOOL_CREDENTIAL', `Missing environment variable: ${variable}`, 'none');
    headers.set(name, value);
  }
  if (connection.bearerTokenEnv) {
    if (headers.has('authorization')) throw new ToolError('INVALID_AUTH_HEADER', 'Duplicate authorization configuration', 'none');
    const token = process.env[connection.bearerTokenEnv];
    if (!token) throw new ToolError('MISSING_TOOL_CREDENTIAL', `Missing environment variable: ${connection.bearerTokenEnv}`, 'none');
    headers.set('Authorization', `Bearer ${normalizeBearerToken(token)}`);
  }
  return headers;
}
export function processEnvironment(connection: ProcessConnection): NodeJS.ProcessEnv {
  if (!isAbsolute(connection.command)) throw new ToolError('INVALID_COMMAND', 'Registered commands must use absolute executable paths', 'none');
  const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' };
  for (const [name, variable] of Object.entries(connection.env ?? {})) {
    const value = process.env[variable];
    if (value === undefined) throw new ToolError('MISSING_TOOL_CREDENTIAL', `Missing environment variable: ${variable}`, 'none');
    env[name] = value;
  }
  return env;
}
export async function responseText(response: Response, maximum: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximum) throw new ToolError('RESULT_TOO_LARGE', 'Response exceeded the configured byte limit');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export function secretValues(connections: Record<string, HttpConnection | ProcessConnection>): string[] {
  const values = Object.values(connections).flatMap(connection => connection.kind === 'local' || connection.kind === 'mcp-stdio'
    ? Object.values(connection.env ?? {}) : [...Object.values((connection as HttpConnection).headersEnv ?? {}), ...((connection as HttpConnection).bearerTokenEnv ? [(connection as HttpConnection).bearerTokenEnv!] : [])])
    .map(name => process.env[name]).filter((value): value is string => !!value);
  // Bearer headers use the normalized value; reflected tokens must still be redacted.
  for (const connection of Object.values(connections)) {
    if (connection.kind === 'http' || connection.kind === 'mcp-http') {
      for (const [header, variable] of Object.entries(connection.headersEnv ?? {})) {
        if (header.toLowerCase() !== 'authorization') continue;
        const credential = /^(?:Basic|Bearer)\s+(\S+)$/i.exec(process.env[variable]?.trim() ?? '')?.[1];
        if (credential) values.push(credential);
      }
    }
    if ((connection.kind === 'http' || connection.kind === 'mcp-http') && connection.bearerTokenEnv) {
      const value = process.env[connection.bearerTokenEnv]?.trim();
      if (value) values.push(value);
    }
  }
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}
export function redact(text: string, secrets: string[]): string {
  let result = text;
  for (const secret of secrets) for (const encoded of new Set([secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret), Buffer.from(secret).toString('base64')])) result = result.split(encoded).join('[REDACTED]');
  return result.replace(/(Authorization\s*:\s*(?:Bearer|Basic)\s+)\S+/gi, '$1[REDACTED]');
}
