import type { Message } from '../session.ts';
import { safeDiagnostic, type FailureDiagnostic } from '../diagnostics.ts';
export type { ToolCall, Message } from '../session.ts';
export interface CallPolicy {
  enabled?: boolean;
  timeoutMs?: number;
  maxConcurrentCalls?: number;
  maxCallsPerExecution?: number;
  maxResultBytes?: number;
  retry?: { maxRetries: number; delayMs: number; errorCodes: string[]; reviewedIdempotent: true };
}
export interface ToolContext {
  signal: AbortSignal;
  /** Authenticated host identity; a model/tool argument can never set this. */
  caller?: import('../session.ts').SessionCaller;
  executionId?: string;
  /** Trusted, session-bound task data; never taken from a tool's arguments. */
  task?: Readonly<Record<string, unknown>>;
  progress(): void;
  /** Trusted semantic progress for no-progress limits; independent of activity heartbeats. */
  markProgress?(): void;
  requestInput?(request: import('../execution.ts').InputRequest): void;
  /** Each explicitly authorized retry commits another invocation before effects. */
  retryAttempt?(): void;
  /** Private transport provenance, excluded from model messages and public events. */
  connectionInfo?(value: Record<string, unknown>): void;
}
export interface Tool {
  name: string;
  /** Require authenticated caller identity before this tool can be selected. */
  requiresCaller?: boolean;
  /** Explicitly reviewed as safe to overlap with other parallel-safe calls. */
  parallelSafe?: boolean;
  description: string;
  parameters: Record<string, unknown>;
  schemaDialect?: 'draft7' | '2020';
  policy?: CallPolicy;
  /** Public connector/definition fingerprint; contains environment names, no values. */
  binding?: object;
  /** Trusted input normalization, applied before JSON Schema validation. */
  parseInput?(value: unknown): Record<string, unknown>;
  execute(args: Record<string, unknown>, context: ToolContext): Promise<string>;
}
export interface ReadRequest {
  connection: string;
  method: 'GET' | 'POST';
  path: string;
  query?: Record<string, string | number>;
  body?: unknown;
}
export interface DomainTransport {
  binding: object;
  request(operation: ReadRequest, context: ToolContext): Promise<unknown>;
}
export interface Turn {
  message: Message;
  finish: 'stop' | 'tools' | 'incomplete';
  reason: string;
  usage?: Record<string, unknown>;
}
export interface Provider {
  readonly identity: { provider: string; id: string };
  /** Public connection/settings fingerprint. Must never contain credentials. */
  readonly binding: object;
  complete(input: { system: string; messages: Message[]; tools: Tool[]; thinking: string;
    signal: AbortSignal; progress(): void; allowTools?: boolean }): Promise<Turn>;
}
export class ProviderError extends Error {
  readonly partial?: Turn;
  readonly diagnostic?: FailureDiagnostic;
  /** A terminal response whose entire tool batch was discarded before execution.
   * The session may request new output within its existing correction budget. */
  readonly correction?: 'tool_input_json';
  constructor(message: string, partial?: Turn, diagnostic?: FailureDiagnostic, correction?: 'tool_input_json') {
    super(message); this.partial = partial; this.diagnostic = safeDiagnostic(diagnostic);
    this.correction = correction;
  }
}
export class ToolError extends Error {
  readonly code: string;
  readonly effects: 'none' | 'unknown';
  /** Explicitly reviewed model-facing guidance, never an automatic copy of message/cause. */
  readonly modelMessage?: string;
  constructor(code: string, message: string, effects: 'none' | 'unknown' = 'unknown', modelMessage?: string) {
    super(`${code}: ${message}`); this.code = code; this.effects = effects;
    if (typeof modelMessage === 'string' && modelMessage.trim()) this.modelMessage = modelMessage.slice(0, 2000);
  }
}
