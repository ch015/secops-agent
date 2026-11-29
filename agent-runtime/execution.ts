import { createHash, randomUUID } from 'node:crypto';
import { ID_PATTERN } from './profiles.ts';

export type Status = 'queued' | 'running' | 'input_required' | 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'rejected';
export const ACTIVE = new Set<Status>(['queued', 'running', 'input_required']);
export const MAX_EXECUTION_EVENTS = 20_000;
export interface InputField {
  name: string;
  label: string;
  type: 'string' | 'number' | 'boolean';
  required?: boolean;
  choices?: string[];
}
export interface InputRequest { id: string; message: string; fields: InputField[]; expiresAt: string }
export interface PublicEvent { seq: number; type: string; at: string; data: Record<string, unknown> }
export interface ArtifactReference {
  id: string; name: string; mediaType: string; size: number; sha256: string; executionId: string; createdAt: string; evidenceRefs: string[];
}
export const MAX_ARTIFACT_BYTES = 20 * 1024 * 1024;
export function validateArtifact(ref: ArtifactReference): void {
  if (!ref || !ID_PATTERN.test(ref.id) || !ID_PATTERN.test(ref.executionId) || typeof ref.name !== 'string' || !ref.name.trim()
    || ref.name.length > 200 || /[\x00-\x1f\x7f/\\]/.test(ref.name) || typeof ref.mediaType !== 'string' || !/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(ref.mediaType)
    || !Number.isSafeInteger(ref.size) || ref.size < 0 || ref.size > MAX_ARTIFACT_BYTES || !/^[a-f0-9]{64}$/.test(ref.sha256)
    || !Number.isFinite(Date.parse(ref.createdAt)) || !Array.isArray(ref.evidenceRefs) || ref.evidenceRefs.length > 64
    || ref.evidenceRefs.some(value => typeof value !== 'string' || !value.length || value.length > 1024)) throw new RuntimeError('INVALID_ARTIFACT');
}
export interface Attempt {
  id: string;
  input: string;
  queuedAt: string;
  startedAt?: string;
  endedAt?: string;
  turns: number;
  activeMs: number;
  /** New receipts for this attempt only; transcript-wide usage remains on result. */
  usage?: object;
}
export interface ExecutionIdentity {
  executionId: string;
  contextId: string;
  principalId: string;
  workspaceId: string;
  idempotencyKey: string;
  bodyHash: string;
  acceptedAt: string;
  queueDeadline: string;
  previousContextRevision: number;
  nextContextRevision: number;
  parentExecutionId?: string;
  continuesExecutionId?: string;
  /** Role routing accepted with this execution; caller policy is rechecked at dispatch. */
  routing?: Record<string, string>;
  inputArtifacts?: ArtifactReference[];
}
export interface ExecutionData extends ExecutionIdentity {
  attempts: Attempt[];
  events: PublicEvent[];
  inputRequest?: InputRequest;
  inputResponses: { key: string; bodyHash: string; inputId: string; attemptId: string }[];
  cancelRequests?: { key: string; at: string }[];
  artifacts?: ArtifactReference[];
  cancelRequested?: { at: string; reason: 'cancelled' | 'interrupted' };
}

export class RuntimeError extends Error {
  readonly code: string;
  constructor(code: string, message = code) { super(message); this.code = code; }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
export const bodyHash = (value: unknown): string => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export function checkKey(key: string): void {
  if (typeof key !== 'string' || !/^[\x21-\x7e][\x20-\x7e]{0,127}$/.test(key)) throw new RuntimeError('INVALID_IDEMPOTENCY_KEY');
}
export function validateIdentity(value: ExecutionIdentity): void {
  for (const id of [value.executionId, value.contextId, value.principalId, value.workspaceId]) {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new RuntimeError('INVALID_EXECUTION_IDENTITY');
  }
  checkKey(value.idempotencyKey);
  if (value.inputArtifacts) {
    if (!Array.isArray(value.inputArtifacts) || value.inputArtifacts.length > 32) throw new RuntimeError('INVALID_EXECUTION_IDENTITY');
    value.inputArtifacts.forEach(validateArtifact);
  }
  if (!/^[a-f0-9]{64}$/.test(value.bodyHash) || !Number.isFinite(Date.parse(value.acceptedAt)) || !Number.isFinite(Date.parse(value.queueDeadline))
    || !Number.isSafeInteger(value.previousContextRevision) || value.previousContextRevision < 0
    || value.nextContextRevision !== value.previousContextRevision + 1) throw new RuntimeError('INVALID_EXECUTION_IDENTITY');
}
export function newAttempt(input: string): Attempt {
  return { id: `attempt_${randomUUID()}`, input, queuedAt: new Date().toISOString(), turns: 0, activeMs: 0 };
}

/** Deliberately bounded, nonsecret input fields, shared by CLI, API and channels. */
export function validateInputRequest(value: InputRequest): void {
  if (!value || !ID_PATTERN.test(value.id) || typeof value.message !== 'string' || !value.message.trim() || value.message.length > 8000
    || !Array.isArray(value.fields) || !value.fields.length || value.fields.length > 16 || !Number.isFinite(Date.parse(value.expiresAt))) throw new RuntimeError('INVALID_INPUT_REQUEST');
  const names = new Set<string>();
  for (const field of value.fields) {
    if (!field || Object.keys(field).some(key => !['name', 'label', 'type', 'required', 'choices'].includes(key))
      || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(field.name) || names.has(field.name)
      || typeof field.label !== 'string' || !field.label.trim() || field.label.length > 1000
      || !['string', 'number', 'boolean'].includes(field.type) || field.required !== undefined && typeof field.required !== 'boolean'
      || field.choices !== undefined && (field.type !== 'string' || !Array.isArray(field.choices) || !field.choices.length || field.choices.length > 32
        || field.choices.some(choice => typeof choice !== 'string' || !choice.length || choice.length > 1000) || new Set(field.choices).size !== field.choices.length)) throw new RuntimeError('INVALID_INPUT_FIELD');
    names.add(field.name);
  }
}
export function validateAnswer(request: InputRequest, answer: Record<string, unknown>): void {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer) || Object.keys(answer).some(key => !request.fields.some(field => field.name === key))) throw new RuntimeError('INVALID_INPUT_ANSWER');
  for (const field of request.fields) {
    const value = answer[field.name];
    if (value === undefined && !field.required) continue;
    if (typeof value !== field.type || typeof value === 'string' && (value.length > 16000 || field.required && !value.trim())
      || typeof value === 'number' && !Number.isFinite(value) || field.choices && !field.choices.includes(value as string)) throw new RuntimeError('INVALID_INPUT_ANSWER', `Invalid field: ${field.name}`);
  }
}
