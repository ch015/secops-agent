import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { ProcessConnection, ToolBinding } from '../tool-config.ts';
import { ToolError, type Tool } from '../../agent-runtime/native/types.ts';
import { compileSchema, schemaErrors } from '../../agent-runtime/native/schema.ts';
import { processEnvironment } from './common.ts';

export function localTool(name: string, connection: ProcessConnection, binding: ToolBinding, workspace: string): Tool {
  processEnvironment(connection);
  const cwd = realpathSync(resolve(workspace, connection.cwd ?? '.'));
  const validate = binding.outputSchema ? compileSchema(binding.outputSchema) : undefined;
  return { name, description: binding.description!, parameters: binding.inputSchema!, binding: { connection: { ...connection, cwd }, operation: binding }, policy: binding,
    async execute(args, context) {
      const argv = [...connection.args ?? [], ...(binding.args ?? []).map(value => {
        if (typeof value === 'string') return value;
        const parameter = args[value.arg];
        if (!['string', 'boolean', 'number'].includes(typeof parameter)) throw new ToolError('INVALID_LOCAL_ARGUMENT', `Invalid argument: ${value.arg}`, 'none');
        return String(parameter);
      })];
      context.signal.throwIfAborted();
      return new Promise<string>((accept, reject) => {
        const child = spawn(connection.command, argv, { cwd, env: processEnvironment(connection), shell: false,
          detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
        let size = 0, exceeded = false, stderr = '', stdout = '';
        const outDecoder = new StringDecoder('utf8'), errorDecoder = new StringDecoder('utf8');
        let escalation: ReturnType<typeof setTimeout> | undefined;
        const kill = (signal: NodeJS.Signals) => {
          try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, signal); else child.kill(signal); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill(signal); }
        };
        const abort = () => { kill('SIGTERM'); escalation ??= setTimeout(() => kill('SIGKILL'), 500); };
        context.signal.addEventListener('abort', abort, { once: true });
        const collect = (chunk: Buffer, error: boolean) => {
          size += chunk.byteLength;
          if (size > (binding.maxResultBytes ?? 64_000)) { exceeded = true; abort(); return; }
          if (error) stderr += errorDecoder.write(chunk); else stdout += outDecoder.write(chunk);
          context.progress();
        };
        child.stdout.on('data', chunk => collect(chunk, false)); child.stderr.on('data', chunk => collect(chunk, true));
        const cleanup = () => { clearTimeout(escalation); context.signal.removeEventListener('abort', abort); kill('SIGKILL'); };
        child.once('error', () => { cleanup(); reject(new ToolError('LOCAL_SPAWN_FAILED', 'Registered process could not start', 'none')); });
        child.stdin.on('error', () => {});
        child.once('exit', () => kill('SIGKILL'));
        child.once('close', (code, signal) => {
          cleanup();
          stdout += outDecoder.end(); stderr += errorDecoder.end();
          if (exceeded) return reject(new ToolError('RESULT_TOO_LARGE', 'Registered process output exceeded its byte limit'));
          if (context.signal.aborted) return reject(new ToolError('LOCAL_CANCELLED', 'Registered process stopped; effects may be partial'));
          if (code !== 0) return reject(new ToolError('LOCAL_EXIT_FAILED', `Registered process exited with ${code ?? signal}; effects may be partial`));
          try {
            if (validate) {
              const result = JSON.parse(stdout);
              if (!validate(result)) throw new ToolError('INVALID_LOCAL_RESULT', schemaErrors(validate));
              accept(JSON.stringify(result));
            } else accept(JSON.stringify({ code, stdout, stderr }));
          } catch (error) { reject(error instanceof ToolError ? error : new ToolError('INVALID_LOCAL_RESULT', 'Registered process output is not valid JSON')); }
        });
        child.stdin.end(binding.stdinJson ? JSON.stringify(args) + '\n' : undefined);
      });
    } };
}
