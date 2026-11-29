import type { RuntimeObservation } from '../agent-runtime/runtime.ts';
import { AUTH_FAILURE_REASONS, VALIDATION_FAILURE_REASONS, NOT_FOUND_REASONS, type DomainRequestObservation } from './connectors/domain-http.ts';
import { safeBudget, safeDiagnostic } from '../agent-runtime/diagnostics.ts';
import { maskSensitiveValue } from '../packages/agent-protocol/sensitive-data.ts';

export type LogEntry = Record<string, string | number | boolean>;
export type LogSink = (entry: LogEntry) => void;
const label = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(value);
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const states = new Set(['queued', 'running', 'input_required', 'completed', 'failed', 'cancelled', 'interrupted', 'rejected']);

export function emitLog(sink: LogSink | undefined, entry: LogEntry): void {
  try { sink?.(maskSensitiveValue(entry)); } catch { /* Logging is independent of request/execution success. */ }
}
export const stdoutLog: LogSink = entry => { process.stdout.write(JSON.stringify(maskSensitiveValue(entry)) + '\n'); };

/** Project fields explicitly: errors, prompts, tool inputs/results and receipts never pass through. */
export function executionLog(sink: LogSink, workspace: string, item: RuntimeObservation): void {
  const entry: LogEntry = { timestamp: item.at, event: item.type.startsWith('turn.') || item.type.startsWith('tool.') ? item.type : 'execution.' + item.type,
    level: item.status === 'failed' || item.status === 'rejected' || item.data.status === 'failed' ? 'error' : 'info' };
  for (const [key, value] of Object.entries({ workspace, executionId: item.executionId, contextId: item.contextId, role: item.agent,
    model: item.model.id, tool: item.data.toolName })) if (label(value)) entry[key] = value;
  const status = item.data.status ?? item.status;
  if (typeof status === 'string' && states.has(status)) entry.status = status;
  if (number(item.data.turn)) entry.turn = item.data.turn;
  if (typeof item.data.needsFollowup === 'boolean') entry.needsFollowup = item.data.needsFollowup;
  if (item.type === 'cancel.requested' && ['cancelled', 'interrupted'].includes(String(item.data.reason))) entry.cancelReason = String(item.data.reason);
  if (number(item.data.durationMs)) entry.durationMs = item.data.durationMs;
  else if (!['queued', 'running'].includes(item.status)) entry.durationMs = item.durationMs;
  if (item.type === 'tool.finished' && status === 'failed') entry.errorType = 'TOOL_FAILED';
  if (item.type === 'failed' || item.type === 'rejected') {
    const error = typeof item.data.error === 'string' ? item.data.error : '';
    entry.errorType = /timeout|timed out/i.test(error) ? 'TIMEOUT' : 'EXECUTION_FAILED';
  }
  Object.assign(entry, safeDiagnostic(item.data));
  if (item.type === 'turn.finished' && Number.isSafeInteger(item.data.validationMs) && number(item.data.validationMs)) entry.validationMs = item.data.validationMs;
  if (item.type === 'turn.started' || item.type === 'turn.finished') Object.assign(entry, safeBudget(item.data));
  emitLog(sink, entry);
}

export function domainRequestLog(sink: LogSink, workspace: string, item: DomainRequestObservation): void {
  const entry: LogEntry = { timestamp: new Date().toISOString(), event: 'domain.request', level: item.outcome === 'failed' ? 'error' : 'info',
    outcome: item.outcome, stage: item.stage, durationMs: item.durationMs };
  for (const [key, value] of Object.entries({ workspace, executionId: item.executionId, connection: item.connection,
    method: item.method, errorType: item.errorType })) if (label(value)) entry[key] = value;
  if (number(item.status)) entry.httpStatus = item.status;
  if (item.authReason && AUTH_FAILURE_REASONS.includes(item.authReason)) entry.authReason = item.authReason;
  if (item.validationReason && VALIDATION_FAILURE_REASONS.includes(item.validationReason)) entry.validationReason = item.validationReason;
  if (item.status === 404 && item.notFoundReason && NOT_FOUND_REASONS.includes(item.notFoundReason)) entry.notFoundReason = item.notFoundReason;
  emitLog(sink, entry);
}
