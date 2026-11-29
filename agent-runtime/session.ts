import type { BudgetSnapshot, FailureDiagnostic } from './diagnostics.ts';

/** Host-independent session boundary. Implementations own model calls and transcripts;
 * AgentRuntime remains the sole owner of delegation records and their lifecycle. */
export interface ToolCall { id: string; name: string; arguments: string }
export interface Message {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  isError?: boolean;
  /** Provider-native blocks stay private and are not portable context. */
  wire?: unknown;
  effectState?: 'unknown';
  /** Native host metadata, excluded from provider wire messages. */
  policyCorrection?: boolean;
  policyProgress?: boolean;
  policyFinalization?: boolean;
}
export interface InitialContext {
  messages: Message[];
  provenance: { sourceSegmentId: string; sourceDigest: string; omittedBlocks: string[] };
}

export interface SessionOutcome {
  status: 'completed' | 'failed' | 'aborted' | 'input_required';
  output: string;
  error?: string;
  diagnostic?: FailureDiagnostic;
  /** False when a provider receipt is missing, even if the text response completed. */
  usageComplete?: boolean;
  inputRequest?: import('./execution.ts').InputRequest;
  /** Receipts produced by this prompt only, excluding prior attempts/segments. */
  usageDelta?: object;
}

export interface SessionEvent {
  type: string;
  /** Local synchronous final-output validation only; excludes provider generation. */
  validationMs?: number;
  budget?: BudgetSnapshot;
  /** A finished model turn still needs another turn after its tool calls. */
  needsFollowup?: boolean;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  diagnostic?: FailureDiagnostic;
}

export interface ExecutionSession {
  subscribe(listener: (event: SessionEvent) => void): () => void;
  prompt(input: string): Promise<SessionOutcome>;
  abort(): void;
  /** Preserve the backend's full cumulative receipt, including unknown fields. */
  getUsage(): object;
  dispose(): void;
}

export interface SessionCaller { readonly principalId: string; readonly workspaceId: string }

export interface SessionRequest {
  /** Authenticated host scope, never supplied by model arguments. */
  caller?: SessionCaller;
  /** Active time already charged by the execution ledger; excludes input waits. */
  activeMs?: number;
  cwd: string;
  directory: string;
  sessionFile?: string;
  systemPrompt: string;
  thinking: string;
  allowedTools: string[];
  initialContext?: InitialContext;
  executionId?: string;
  attemptId?: string;
}

export interface SessionBackend {
  /** Identifies compatible transcript readers. An absent legacy record ID means pi. */
  readonly id: string;
  readonly model: { provider: string; id: string };
  /** Prepare a file-backed transcript without executing a model or tool. Runtime
   * saves its reference before open() or prompt() can begin work. Never replace a
   * missing/incompatible transcript with a fresh conversation. */
  prepare(request: SessionRequest): Promise<{
    sessionFile: string;
    open(): Promise<ExecutionSession>;
  }>;
}
