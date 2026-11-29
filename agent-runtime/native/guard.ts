import type { Message, ToolCall } from '../session.ts';
import type { FailureDiagnostic, FailureStage } from '../diagnostics.ts';

export interface GuardedResult {
  content: string;
  isError?: boolean;
  effectState?: 'unknown';
  /** Host-owned progress marker; never accepted from provider messages. */
  progress?: boolean;
  diagnostic?: FailureDiagnostic;
}

/** Trusted domain validation inside the native loop, never another model runner. */
export interface SessionGuard {
  readonly toolContext?: Readonly<Record<string, unknown>>;
  prepareTool(call: ToolCall, args: Record<string, unknown>, ordinal: number):
    (invoke: () => Promise<GuardedResult>) => Promise<GuardedResult>;
  rejectTool?(call: ToolCall, error: string): void;
  /** Trusted domain format guidance; appended only when tools are closed. */
  finalizationInstructions?(): string;
  /** Cap cumulative final-answer corrections inside the shared maxCorrections
   * budget. Provider input repairs spend that shared budget, not this subset. */
  correction?(error: unknown): { instructions: string; maxAttempts: number };
  finalize(output: string): string;
  incomplete(reason: string): string;
}

export interface SessionGuardFactory {
  binding: object;
  /** Classify domain failures; common transport/budget failures remain runtime-owned. */
  diagnostic?(error: unknown, stage: FailureStage): FailureDiagnostic;
  create(input: { messages: Message[]; input: string; allowedTools: string[] }): SessionGuard;
}
