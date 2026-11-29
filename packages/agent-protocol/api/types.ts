/** Public HTTP values only. No provider configuration, filesystem paths or runtime imports. */
export const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
export const MODEL_ALIAS = /^[a-z][a-z0-9-]{0,63}$/;
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Thinking = typeof THINKING_LEVELS[number];
export type Status = 'queued' | 'running' | 'input_required' | 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'rejected';
export const TERMINAL_EVENTS = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'rejected']);
export interface PublicEvent { seq: number; type: string; at: string; data: Record<string, unknown> }
export type RoutingSource = 'request' | 'context-role' | 'workspace-role' | 'workspace-default';
export interface PublicModel { alias: string; provider: string; id: string; thinking: Thinking }
export interface ModelView extends PublicModel {
  protocol: 'openai-chat' | 'openai-responses' | 'anthropic'; supportedThinking: Thinking[];
  supportsTools: boolean; credentialsPresent: boolean; capabilityVerified: boolean;
}
export interface RoleView {
  role: string; description: string; tools: string[]; model: PublicModel | null;
  routingSource: RoutingSource | null; available: boolean; error: string | null;
}
export interface SkillView {
  name: string; sourceHash: string; hash: string;
  policy: { version: 1; requiredTools?: string[]; allowedTools?: string[];
    execution?: { maxTurns?: number; idleTimeoutMs?: number; executionTimeoutMs?: number };
    review?: { producerRole: string; reviewerRole: string; maxRejections: number; maxInitialTasks: number } };
}
export interface ContextView {
  contextId: string; workspaceId: string; role: string; revision: number; createdAt: string;
  segmentId: string; segments: string[]; model: PublicModel; routingSource: RoutingSource;
  routing: Record<string, string>; skill: SkillView | null;
}
export interface CreateContext { role?: string; modelAlias?: string; thinking?: Thinking; skill?: string }
export interface SubmitRequest extends CreateContext {
  contextId?: string; contextRevision?: number; message: string; continuesExecutionId?: string; artifactIds?: string[];
}
export interface ArtifactReference {
  id: string; name: string; mediaType: string; size: number; sha256: string;
  executionId: string; createdAt: string; evidenceRefs: string[];
}
/** Allowlisted terminal metadata projected by the host, never raw exception details.
 * String categories allow clients to read newer hosts without importing runtime code. */
export interface ExecutionDiagnostic {
  stage: string; errorCode: string; httpStatus?: number; finishReason?: string;
  providerProtocol?: string; providerErrorType?: string; providerErrorCode?: string; providerErrorReason?: string;
  responseReason?: string; transportCode?: string; validationMs?: number;
  evidenceReason?: string; schemaIssueCount?: number; schemaIssueCode?: string;
  jsonReason?: string; outputChars?: number; jsonOffset?: number; jsonLine?: number; jsonColumn?: number;
}
export interface ExecutionView {
  executionId: string; contextId: string; contextRevision: number; workspaceId: string; segmentId: string;
  status: Status; role: string; model: PublicModel; routingSource: RoutingSource; acceptedAt: string;
  startedAt: string | null; endedAt: string | null;
  cancelRequested: { at: string; reason: 'cancelled' | 'interrupted' } | null;
  inputRequest: { id: string; message: string; expiresAt: string;
    fields: { name: string; label: string; type: 'string' | 'number' | 'boolean'; required?: boolean; choices?: string[] }[] } | null;
  output: string; error: string | null; usageComplete?: boolean;
  /** Older hosts may omit this; historical executions without metadata return null. */
  diagnostic?: ExecutionDiagnostic | null;
  usage: { attemptId: string; turns: number; activeMs: number; receipt: object | null }[];
  artifacts: ArtifactReference[]; reused: boolean; links: { self: string; events: string };
}
export interface AgentClient {
  mode: 'local' | 'remote'; workspace: string;
  models(): Promise<ModelView[]>;
  roles(contextId?: string): Promise<RoleView[]>;
  createContext(request: CreateContext, key: string): Promise<ContextView>;
  getContext(id: string): Promise<ContextView>;
  switchModel(id: string, request: { modelAlias?: string; thinking?: Thinking; expectedRevision: number }, key: string): Promise<ContextView>;
  route(id: string, request: { roles: Record<string, string | null>; expectedRevision: number }, key: string): Promise<ContextView>;
  submit(request: SubmitRequest, key: string): Promise<ExecutionView>;
  getExecution(id: string): Promise<ExecutionView>;
  executions(contextId?: string): Promise<ExecutionView[]>;
  input(id: string, request: { inputRequestId: string; answers: Record<string, unknown> }, key: string): Promise<ExecutionView>;
  cancel(id: string, key: string): Promise<ExecutionView>;
  watch(id: string, listener: (event: PublicEvent) => void | Promise<void>, signal: AbortSignal, after?: number): Promise<void>;
  saveRouting?(context: ContextView): Promise<unknown>;
  close(): Promise<boolean>;
}
