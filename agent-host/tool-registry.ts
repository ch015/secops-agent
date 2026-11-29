import { setTimeout as sleep } from 'node:timers/promises';
import { Ajv } from 'ajv';
import { Semaphore } from '../agent-runtime/scheduler.ts';
import { ToolError, type Tool, type CallPolicy } from '../agent-runtime/native/types.ts';
import { compileSchema, schemaErrors } from '../agent-runtime/native/schema.ts';
import { CONTROL_TOOLS } from '../agent-runtime/profiles.ts';
import { toolSettingsProperties, TOOL_NAME, type ToolSettings, type ToolBinding, type HttpConnection, type ProcessConnection } from './tool-config.ts';
import { httpTool } from './connectors/http.ts';
import { localTool } from './connectors/local.ts';
import { McpClient, MCP_VERSION } from './connectors/mcp.ts';
import { redact, secretValues } from './connectors/common.ts';

const validate = new Ajv({ strict: true, allErrors: true }).compile({ type: 'object', additionalProperties: false, properties: toolSettingsProperties });
const defaults: Required<Omit<CallPolicy, 'retry'>> = { enabled: true, timeoutMs: 60_000, maxConcurrentCalls: 4, maxCallsPerExecution: 1000, maxResultBytes: 64_000 };

export async function createToolRegistry(options: { cwd: string; settings: ToolSettings; builtins: Tool[];
  approvedConnections?: string[] }) {
  const settings = structuredClone(options.settings);
  if (!validate(settings)) throw new ToolError('INVALID_TOOL_CONFIG', JSON.stringify(validate.errors), 'none');
  const installed = new Map(options.builtins.map(tool => [tool.name, tool]));
  if (installed.size !== options.builtins.length) throw new ToolError('DUPLICATE_TOOL', 'Duplicate built-in tool name', 'none');
  const clients = new Map<string, McpClient>();
  const connections = settings.connections ?? {};
  const close = async () => { await Promise.all([...clients.values()].map(client => client.close())); };
  function protect(tool: Tool, binding: ToolBinding): Tool {
    const policy = { ...defaults, ...Object.fromEntries(Object.entries(binding).filter(([key]) => key in defaults || key === 'retry')) } as typeof defaults & Pick<CallPolicy, 'retry'>;
    const slots = new Semaphore(policy.maxConcurrentCalls), input = compileSchema(tool.parameters, tool.schemaDialect);
    return { ...tool, policy, binding: { source: tool.binding ?? { kind: 'builtin', name: tool.name }, policy },
      async execute(args, context) {
        if (!input(args)) throw new ToolError('INVALID_TOOL_ARGUMENTS', schemaErrors(input), 'none');
        const controller = new AbortController();
        const aborted = () => controller.abort(context.signal.reason);
        context.signal.throwIfAborted(); context.signal.addEventListener('abort', aborted, { once: true });
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('Tool timeout')); }, policy.timeoutMs);
        try {
          return await slots.use(controller.signal, async () => {
            let attempt = 0;
            while (true) {
              controller.signal.throwIfAborted();
              try {
                const output = await tool.execute(args, { ...context, signal: controller.signal });
                if (controller.signal.aborted) throw new ToolError('TOOL_CANCELLED', 'Tool stopped after cancellation; effects may be partial');
                if (Buffer.byteLength(output) > policy.maxResultBytes) throw new ToolError('RESULT_TOO_LARGE', 'Tool result exceeded its byte limit');
                return redact(output, secretValues(connections));
              } catch (error) {
                const retry = policy.retry;
                if (controller.signal.aborted || !(error instanceof ToolError) || !retry || attempt >= retry.maxRetries || !retry.errorCodes.includes(error.code)) throw error;
                await sleep(retry.delayMs, undefined, { signal: controller.signal });
                if (!context.retryAttempt) throw new ToolError('RETRY_ACCOUNTING_UNAVAILABLE', 'This session cannot durably account for retries');
                context.retryAttempt(); attempt++;
              }
            }
          });
        } catch (error) {
          if (timedOut) throw new ToolError('TOOL_TIMEOUT', 'Tool deadline reached; effects may be partial');
          const message = redact(error instanceof Error ? error.message : 'Tool failed', secretValues(connections));
          if (error instanceof ToolError) throw new ToolError(error.code, message.replace(new RegExp(`^${error.code}: `), ''), error.effects);
          throw new ToolError('TOOL_FAILED', message);
        } finally { clearTimeout(timer); context.signal.removeEventListener('abort', aborted); }
      } };
  }
  try {
    // Validate names and connection grants before starting any registered process.
    for (const [name, binding] of Object.entries(settings.tools ?? {})) {
      if (!TOOL_NAME.test(name) || CONTROL_TOOLS.has(name)) throw new ToolError('RESERVED_TOOL', `Tool name cannot be registered: ${name}`, 'none');
      if (binding.kind === 'builtin') {
        if (!installed.has(name) && binding.enabled !== false) throw new ToolError('BUILTIN_UNAVAILABLE', `Built-in tool is not permitted by file/shell policy: ${name}`, 'none');
      } else {
        if (installed.has(name)) throw new ToolError('DUPLICATE_TOOL', `Tool alias conflicts with a built-in: ${name}`, 'none');
        const connection = connections[binding.connection!];
        if (!connection) throw new ToolError('UNKNOWN_CONNECTION', `Unknown connection: ${binding.connection}`, 'none');
        if (options.approvedConnections && !options.approvedConnections.includes(binding.connection!)) throw new ToolError('CONNECTION_NOT_ALLOWED', `Connection is not approved: ${binding.connection}`, 'none');
        if (binding.kind === 'mcp' ? !['mcp-http', 'mcp-stdio'].includes(connection.kind) : binding.kind !== connection.kind) throw new ToolError('CONNECTION_KIND_MISMATCH', `Wrong connection type: ${name}`, 'none');
      }
    }
    const tools: Tool[] = [];
    for (const [name, builtin] of installed) {
      const binding = settings.tools?.[name] ?? { kind: 'builtin' as const };
      if (binding.enabled !== false) tools.push(protect(builtin, binding));
    }
    for (const [name, binding] of Object.entries(settings.tools ?? {})) {
      if (binding.kind === 'builtin' || binding.enabled === false) continue;
      const connection = connections[binding.connection!];
      let tool: Tool;
      if (binding.kind === 'local') tool = localTool(name, connection as ProcessConnection, binding, options.cwd);
      else if (binding.kind === 'http') tool = httpTool(name, connection as HttpConnection, binding);
      else {
        let client = clients.get(binding.connection!);
        if (!client) { client = new McpClient(connection, options.cwd); clients.set(binding.connection!, client); }
        await client.ready();
        const definition = client.definition(binding.tool!);
        tool = { name, description: definition.description!, parameters: definition.inputSchema, schemaDialect: '2020',
          binding: { connection, tool: definition, protocolVersion: MCP_VERSION },
          execute: (args, context) => client!.call(definition, args, context) };
      }
      tools.push(protect(tool, binding));
    }
    return { tools, close, names: tools.map(tool => tool.name) };
  } catch (error) { await close(); throw error; }
}
