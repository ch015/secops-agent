import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { endpoint, connectionHeaders, processEnvironment, responseText } from './common.ts';
import type { HttpConnection, ProcessConnection } from '../tool-config.ts';
import { ToolError, type ToolContext } from '../../agent-runtime/native/types.ts';
import { compileSchema, schemaErrors } from '../../agent-runtime/native/schema.ts';

export const MCP_VERSION = '2025-11-25';
interface Definition { name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>; execution?: { taskSupport?: string } }
type Connection = ProcessConnection | HttpConnection;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const MAX_MESSAGE = 2 * 1024 * 1024;

/** Tools-only MCP client. No sampling, elicitation, resources or task execution. */
export class McpClient {
  private readonly config: Connection;
  private readonly cwd: string;
  private child?: ChildProcessWithoutNullStreams;
  private sessionId?: string;
  private nextId = 1;
  private initialized = false;
  private initializing?: Promise<void>;
  private closed = false;
  private dirty = false;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: unknown): void }>();
  private readonly ignored = new Set<number>();
  private definitions = new Map<string, Definition>();
  constructor(config: Connection, workspace: string) {
    this.config = structuredClone(config); this.cwd = workspace;
    if (config.kind === 'mcp-http') { endpoint(config); connectionHeaders(config); }
    else if (config.kind === 'mcp-stdio') processEnvironment(config);
    else throw new ToolError('INVALID_MCP_CONNECTION', 'Expected mcp-stdio or mcp-http', 'none');
  }
  private disconnected(error: Error): void {
    this.initialized = false;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
  private sendStdio(message: object): void {
    if (!this.child || this.child.exitCode !== null || this.child.killed) throw new ToolError('MCP_DISCONNECTED', 'MCP process is unavailable');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  private async serverMessage(message: any, send: (value: object) => Promise<void> | void): Promise<boolean> {
    if (!message || message.jsonrpc !== '2.0' || Array.isArray(message)) throw new ToolError('INVALID_MCP_MESSAGE', 'Invalid JSON-RPC envelope');
    if (typeof message.method !== 'string') return false;
    if (message.id !== undefined) {
      await send(message.method === 'ping' ? { jsonrpc: '2.0', id: message.id, result: {} }
        : { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Client capability is not supported' } });
    } else if (message.method === 'notifications/tools/list_changed') this.dirty = true;
    return true;
  }
  private startProcess(): void {
    if (this.config.kind !== 'mcp-stdio') return;
    const config = this.config;
    const child = spawn(config.command, config.args ?? [], { cwd: resolve(this.cwd, config.cwd ?? '.'),
      env: processEnvironment(config), shell: false, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > MAX_MESSAGE) { child.kill('SIGKILL'); this.disconnected(new ToolError('MCP_MESSAGE_TOO_LARGE', 'MCP stdout exceeded the message bound')); return; }
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        let message: any;
        try { message = JSON.parse(line); } catch { this.disconnected(new ToolError('INVALID_MCP_MESSAGE', 'MCP stdout is not JSON-RPC')); child.kill('SIGKILL'); return; }
        void this.serverMessage(message, value => this.sendStdio(value)).then(handled => {
          if (handled) return;
          if (this.ignored.delete(message.id)) return;
          const pending = this.pending.get(message.id);
          if (!pending) return;
          this.pending.delete(message.id);
          if (message.error) pending.reject(new ToolError('MCP_RPC_ERROR', `MCP request failed (${message.error.code})`));
          else if (!Object.hasOwn(message, 'result')) pending.reject(new ToolError('INVALID_MCP_MESSAGE', 'MCP response lacks a result'));
          else pending.resolve(message.result);
        }).catch(error => { this.disconnected(error); child.kill('SIGKILL'); });
      }
    });
    // Server logs are not model context and may contain credentials. Discard them.
    child.stderr.resume(); child.stdin.on('error', () => {});
    child.once('error', () => this.disconnected(new ToolError('MCP_START_FAILED', 'MCP process could not start', 'none')));
    child.once('exit', () => {
      this.disconnected(new ToolError('MCP_DISCONNECTED', 'MCP process exited; in-flight effects may be unknown'));
      if (this.child === child) this.child = undefined;
      if (child.pid && process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already stopped */ } }
    });
  }
  private async http(message: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const config = this.config as HttpConnection, headers = connectionHeaders(config);
    headers.set('Content-Type', 'application/json'); headers.set('Accept', 'application/json, text/event-stream');
    headers.set('MCP-Protocol-Version', MCP_VERSION);
    if (this.sessionId) headers.set('MCP-Session-Id', this.sessionId);
    let response: Response;
    try { response = await fetch(endpoint(config), { method: 'POST', headers, body: JSON.stringify(message), redirect: 'manual', signal }); }
    catch { throw new ToolError('MCP_TRANSPORT_ERROR', 'MCP response was not received; effects may be unknown'); }
    if (response.status === 404 && this.sessionId) { this.sessionId = undefined; this.initialized = false; }
    if (!response.ok) { await response.body?.cancel(); throw new ToolError(`MCP_HTTP_${response.status}`, `MCP endpoint returned HTTP ${response.status}`); }
    const sessionId = response.headers.get('mcp-session-id');
    if (sessionId !== null) {
      if (!/^[\x21-\x7e]{1,512}$/.test(sessionId) || this.sessionId && sessionId !== this.sessionId) throw new ToolError('INVALID_MCP_SESSION', 'MCP session identifier changed unexpectedly');
      this.sessionId = sessionId;
    }
    if (message.id === undefined || message.method === undefined) {
      await response.body?.cancel();
      if (response.status !== 202) throw new ToolError('INVALID_MCP_ACK', 'MCP notification/response requires HTTP 202');
      return undefined;
    }
    const accept = async (value: any) => {
      if (await this.serverMessage(value, async reply => { await this.http(reply as Record<string, unknown>, signal); })) return { done: false };
      if (value.id !== message.id) throw new ToolError('INVALID_MCP_ID', 'MCP response does not match its request');
      if (value.error) throw new ToolError('MCP_RPC_ERROR', `MCP request failed (${value.error.code})`);
      if (!Object.hasOwn(value, 'result')) throw new ToolError('INVALID_MCP_MESSAGE', 'MCP response lacks a result');
      return { done: true, result: value.result };
    };
    const type = response.headers.get('content-type')?.split(';')[0].trim();
    if (type === 'application/json') {
      const result = await accept(JSON.parse(await responseText(response, MAX_MESSAGE)));
      if (!result.done) throw new ToolError('INVALID_MCP_RESPONSE', 'MCP HTTP response contained no matching result');
      return result.result;
    }
    if (type !== 'text/event-stream' || !response.body) { await response.body?.cancel(); throw new ToolError('UNSUPPORTED_MCP_RESPONSE', 'Expected JSON or an SSE response'); }
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '', bytes = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw new ToolError('MCP_STREAM_INTERRUPTED', 'MCP stream ended without a result');
        bytes += value.byteLength;
        if (bytes > MAX_MESSAGE) throw new ToolError('MCP_MESSAGE_TOO_LARGE', 'MCP stream exceeded the response bound');
        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, '\n');
        let boundary: number;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
          if (!data) continue;
          const result = await accept(JSON.parse(data));
          if (result.done) return result.result;
        }
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  private async rpc(method: string, params: object, signal: AbortSignal): Promise<any> {
    signal.throwIfAborted();
    const id = this.nextId++, message = { jsonrpc: '2.0', id, method, params };
    if (this.config.kind === 'mcp-http') return this.http(message, signal);
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.pending.delete(id); this.ignored.add(id);
        try { this.sendStdio({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'Caller cancelled' } }); } catch { /* disconnected */ }
        reject(new ToolError('MCP_CANCELLED', 'MCP call cancelled; effects may be unknown'));
      };
      this.pending.set(id, { resolve: value => { signal.removeEventListener('abort', abort); resolve(value); },
        reject: error => { signal.removeEventListener('abort', abort); reject(error); } });
      signal.addEventListener('abort', abort, { once: true });
      try { this.sendStdio(message); } catch (error) { this.pending.delete(id); signal.removeEventListener('abort', abort); reject(error); }
    });
  }
  private async list(signal: AbortSignal): Promise<void> {
    const result = new Map<string, Definition>(), seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.rpc('tools/list', cursor ? { cursor } : {}, signal);
      if (!page || !Array.isArray(page.tools)) throw new ToolError('INVALID_MCP_TOOLS', 'MCP tool list is malformed', 'none');
      for (const tool of page.tools) {
        if (!tool || typeof tool.name !== 'string' || !tool.name || result.has(tool.name) || !tool.inputSchema || typeof tool.inputSchema !== 'object') throw new ToolError('INVALID_MCP_TOOLS', 'Invalid or duplicate MCP tool', 'none');
        result.set(tool.name, tool);
      }
      cursor = page.nextCursor;
      if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || seen.has(cursor))) throw new ToolError('INVALID_MCP_CURSOR', 'MCP pagination cursor repeated or malformed', 'none');
      if (cursor) seen.add(cursor);
      if (seen.size > 100 || result.size > 1000) throw new ToolError('MCP_CATALOG_TOO_LARGE', 'MCP discovery exceeded its bound', 'none');
    } while (cursor !== undefined);
    this.definitions = result; this.dirty = false;
  }
  async ready(): Promise<void> {
    if (this.closed) throw new ToolError('MCP_CLOSED', 'MCP connection has been closed', 'none');
    if (this.initialized && !this.dirty) return;
    if (this.initializing) return this.initializing;
    this.initializing = (async () => {
      const signal = AbortSignal.timeout(15_000);
      if (!this.initialized) {
        if (this.config.kind === 'mcp-stdio') this.startProcess();
        const result = await this.rpc('initialize', { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: 'pentest-agent', version: '0.1.0' } }, signal);
        if (result?.protocolVersion !== MCP_VERSION || !result.capabilities?.tools) throw new ToolError('UNSUPPORTED_MCP_VERSION', 'MCP tools capability and pinned protocol version are required', 'none');
        const message = { jsonrpc: '2.0', method: 'notifications/initialized' };
        if (this.config.kind === 'mcp-http') await this.http(message, signal); else this.sendStdio(message);
        this.initialized = true;
      }
      await this.list(signal);
    })();
    try { await this.initializing; } finally { this.initializing = undefined; }
  }
  definition(name: string): Definition {
    const tool = this.definitions.get(name);
    if (!tool || tool.execution?.taskSupport === 'required') throw new ToolError('MCP_TOOL_UNAVAILABLE', `MCP tool is unavailable without task extensions: ${name}`, 'none');
    compileSchema(tool.inputSchema, '2020');
    if (tool.outputSchema) compileSchema(tool.outputSchema, '2020');
    return structuredClone({ name: tool.name, description: tool.description ?? `Registered MCP tool: ${name}`,
      inputSchema: tool.inputSchema, ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}) });
  }
  async call(definition: Definition, args: Record<string, unknown>, context: ToolContext): Promise<string> {
    await this.ready(); context.signal.throwIfAborted();
    if (hash(this.definition(definition.name)) !== hash(definition)) throw new ToolError('MCP_DEFINITION_CHANGED', 'MCP tool definition changed; create a newly reviewed segment', 'none');
    context.connectionInfo?.({ transport: this.config.kind, protocolVersion: MCP_VERSION, tool: definition.name,
      ...(this.sessionId ? { mcpSessionId: this.sessionId } : {}), ...(this.child?.pid ? { processId: this.child.pid } : {}) });
    const result = await this.rpc('tools/call', { name: definition.name, arguments: args }, context.signal);
    if (!result || !Array.isArray(result.content) || result.content.some((block: any) => block?.type !== 'text' || typeof block.text !== 'string')
      || result.task || result.taskId) throw new ToolError('UNSUPPORTED_MCP_RESULT', 'Only text and structured JSON tool results are supported');
    if (definition.outputSchema && !result.isError) {
      const validate = compileSchema(definition.outputSchema, '2020');
      if (result.structuredContent === undefined || !validate(result.structuredContent)) throw new ToolError('INVALID_MCP_RESULT', schemaErrors(validate));
    }
    if (result.isError) throw new ToolError('MCP_TOOL_ERROR', 'MCP tool reported an error; inspect the server before retrying');
    context.progress();
    return JSON.stringify({ content: result.content, ...(result.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}) });
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true; this.disconnected(new ToolError('MCP_CLOSED', 'MCP connection closed'));
    const child = this.child;
    if (child) await new Promise<void>(resolve => {
      const kill = (signal: NodeJS.Signals) => {
        try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, signal); else child.kill(signal); } catch { /* stopped */ }
      };
      const timer = setTimeout(() => kill('SIGKILL'), 500);
      child.once('close', () => { clearTimeout(timer); resolve(); });
      child.stdin.end(); kill('SIGTERM');
      if (child.exitCode !== null || child.signalCode !== null) { clearTimeout(timer); resolve(); }
    });
    if (this.config.kind === 'mcp-http' && this.sessionId) {
      try {
        const headers = connectionHeaders(this.config); headers.set('MCP-Session-Id', this.sessionId); headers.set('MCP-Protocol-Version', MCP_VERSION);
        const response = await fetch(endpoint(this.config), { method: 'DELETE', headers, redirect: 'manual', signal: AbortSignal.timeout(2000) }); await response.body?.cancel();
      } catch { /* session expiry is server-owned */ }
    }
  }
}
