import { legacyCodes, legacyStages, legacyDiagnosticDetails, type LegacyDiagnosticFields } from './compat/diagnostics-v1.ts';
/** Bounded operational metadata. Never copy exception text, inputs or provider bodies. */
const stages = ['session', 'model', 'budget', 'tool_arguments', 'tool_policy', 'tool_execution', 'output_validation', ...legacyStages] as const;
const waitingFailureCodes = ['QUEUE_TIMEOUT', 'INPUT_EXPIRED', 'INPUT_WAIT_LIMIT', 'EVENT_LIMIT'] as const;
const codes = [
  'EXECUTION_FAILED', 'EXECUTION_TIMEOUT', 'IDLE_TIMEOUT', 'TURN_LIMIT', 'TOKEN_LIMIT', 'USAGE_INCOMPLETE',
  ...waitingFailureCodes,
  'TOOL_REQUEST_LIMIT', 'FINALIZATION_REQUIRED',
  'MODEL_REQUEST_FAILED', 'MODEL_HTTP_ERROR', 'MODEL_TIMEOUT', 'MODEL_TRANSPORT_ERROR', 'MODEL_RESPONSE_INVALID', 'MODEL_TOOL_CALL_INVALID',
  'MODEL_STREAM_ERROR', 'MODEL_OUTPUT_LIMIT', 'MODEL_INCOMPLETE',
  'TOOL_INPUT_INVALID', 'TOOL_POLICY_REJECTED', 'TOOL_EXECUTION_FAILED', 'TOOL_NOT_PERMITTED', 'TOOL_CALL_LIMIT',
  'OUTPUT_INVALID', ...legacyCodes,
  'DOMAIN_READ_FAILED', 'DOMAIN_VALIDATION_FAILED',
] as const;
const finishes = ['length', 'max_tokens', 'max_output_tokens', 'content_filter', 'refusal', 'pause_turn', 'stop', 'end_turn', 'stop_sequence', 'tool_use', 'tool_calls'] as const;
const providerProtocols = ['openai-chat', 'openai-responses', 'anthropic'] as const;
const providerErrorTypes = ['invalid_request_error', 'authentication_error', 'permission_error', 'not_found_error',
  'request_too_large', 'rate_limit_error', 'api_error', 'overloaded_error', 'insufficient_quota'] as const;
const providerErrorCodes = ['enforced_spend_limit_reached', 'insufficient_quota', 'context_length_exceeded',
  'model_not_found', 'invalid_api_key'] as const;
const providerErrorReasons = ['credit_balance_low', 'spend_limit_reached', 'quota_exhausted', 'context_length_exceeded', 'model_not_found'] as const;
const responseReasons = ['event_json', 'event_shape', 'tool_input_json', 'completion_choice', 'tool_call_index',
  'output_item_index', 'terminal_response', 'content_block_index', 'missing_content_block'] as const;
const transportCodes = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE',
  'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID'] as const;
export type FailureStage = typeof stages[number];
export interface FailureDiagnostic extends LegacyDiagnosticFields {
  stage: FailureStage;
  errorCode: typeof codes[number];
  httpStatus?: number;
  finishReason?: typeof finishes[number];
  providerProtocol?: typeof providerProtocols[number];
  providerErrorType?: typeof providerErrorTypes[number];
  providerErrorCode?: typeof providerErrorCodes[number];
  providerErrorReason?: typeof providerErrorReasons[number];
  responseReason?: typeof responseReasons[number];
  transportCode?: typeof transportCodes[number];
  validationMs?: number;
}
export interface BudgetSnapshot { usedTokens: number; tokenLimit: number; remainingTokens: number; finalizing: boolean }
/** Project numeric budget metadata only; raw receipts and model content stay private. */
export function safeBudget(value: unknown): BudgetSnapshot | undefined {
  if (!value || typeof value !== 'object') return;
  const item = value as BudgetSnapshot;
  if (![item.usedTokens, item.tokenLimit, item.remainingTokens].every(n => Number.isSafeInteger(n) && n >= 0)
    || item.tokenLimit < 1 || item.remainingTokens !== Math.max(0, item.tokenLimit - item.usedTokens)
    || typeof item.finalizing !== 'boolean') return;
  return { usedTokens: item.usedTokens, tokenLimit: item.tokenLimit, remainingTokens: item.remainingTokens, finalizing: item.finalizing };
}
/** Also sanitize custom backends at the runtime and log boundaries. */
export function safeDiagnostic(value: unknown): FailureDiagnostic | undefined {
  if (!value || typeof value !== 'object') return;
  const item = value as Record<string, unknown>;
  if (!(stages as readonly unknown[]).includes(item.stage) || !(codes as readonly unknown[]).includes(item.errorCode)) return;
  return { stage: item.stage as FailureStage, errorCode: item.errorCode as FailureDiagnostic['errorCode'],
    ...(item.stage === 'model' && ['MODEL_RESPONSE_INVALID', 'MODEL_HTTP_ERROR'].includes(item.errorCode as string) ? {
      ...((providerProtocols as readonly unknown[]).includes(item.providerProtocol)
        ? { providerProtocol: item.providerProtocol as FailureDiagnostic['providerProtocol'] } : {}),
    } : {}),
    ...(item.stage === 'model' && item.errorCode === 'MODEL_HTTP_ERROR' ? {
      ...((providerErrorTypes as readonly unknown[]).includes(item.providerErrorType)
        ? { providerErrorType: item.providerErrorType as FailureDiagnostic['providerErrorType'] } : {}),
      ...((providerErrorCodes as readonly unknown[]).includes(item.providerErrorCode)
        ? { providerErrorCode: item.providerErrorCode as FailureDiagnostic['providerErrorCode'] } : {}),
      ...((providerErrorReasons as readonly unknown[]).includes(item.providerErrorReason)
        ? { providerErrorReason: item.providerErrorReason as FailureDiagnostic['providerErrorReason'] } : {}),
    } : {}),
    ...(item.stage === 'model' && item.errorCode === 'MODEL_RESPONSE_INVALID' ? {
      ...((responseReasons as readonly unknown[]).includes(item.responseReason)
        ? { responseReason: item.responseReason as FailureDiagnostic['responseReason'] } : {}),
    } : {}),
    ...((item.stage === 'output_validation' || (legacyStages as readonly unknown[]).includes(item.stage)) && Number.isSafeInteger(item.validationMs) && (item.validationMs as number) >= 0
      ? { validationMs: item.validationMs as number } : {}),
    ...legacyDiagnosticDetails(item),
    ...(item.stage === 'model' && ['MODEL_TRANSPORT_ERROR', 'MODEL_TIMEOUT'].includes(item.errorCode as string)
      && (transportCodes as readonly unknown[]).includes(item.transportCode)
      ? { transportCode: item.transportCode as FailureDiagnostic['transportCode'] } : {}),
    ...(Number.isInteger(item.httpStatus) && (item.httpStatus as number) >= 100 && (item.httpStatus as number) <= 599
      ? { httpStatus: item.httpStatus as number } : {}),
    ...((finishes as readonly unknown[]).includes(item.finishReason) ? { finishReason: item.finishReason as FailureDiagnostic['finishReason'] } : {}) };
}
/** Fetch/stream errors can wrap socket/TLS failures. Bound traversal and never copy messages. */
function transportCode(error: unknown): FailureDiagnostic['transportCode'] {
  const pending: unknown[] = [error], seen = new Set<unknown>();
  for (let visited = 0; pending.length && visited < 8; visited++) {
    const next = pending.shift();
    if (!(next instanceof Error) || seen.has(next)) continue;
    seen.add(next);
    const code = (next as Error & { code?: unknown }).code;
    if ((transportCodes as readonly unknown[]).includes(code)) return code as FailureDiagnostic['transportCode'];
    pending.push(next.cause);
    if (next instanceof AggregateError) pending.push(...next.errors.slice(0, 8));
  }
}
export function failureDiagnostic(error: unknown, stage: FailureStage): FailureDiagnostic {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const defaults: Partial<Record<FailureStage, FailureDiagnostic['errorCode']>> = {
    session: 'EXECUTION_FAILED', model: 'MODEL_REQUEST_FAILED', budget: 'EXECUTION_FAILED',
    tool_arguments: 'TOOL_INPUT_INVALID', tool_policy: 'TOOL_POLICY_REJECTED',
    tool_execution: 'TOOL_EXECUTION_FAILED', output_validation: 'OUTPUT_INVALID', ...Object.fromEntries(legacyStages.map(stage => [stage, 'OUTPUT_INVALID' as const])),
  };
  const result: FailureDiagnostic = { stage, errorCode: defaults[stage] ?? 'EXECUTION_FAILED' };
  const preserved = error instanceof Error ? safeDiagnostic((error as Error & { diagnostic?: unknown }).diagnostic) : undefined;
  if (preserved) return preserved;
  const code = error instanceof Error ? (error as Error & { code?: unknown }).code : message;
  if (stage === 'session' && (waitingFailureCodes as readonly unknown[]).includes(code)) {
    return { stage, errorCode: code as typeof waitingFailureCodes[number] };
  }
  if (message === 'execution timeout') return { stage: 'budget', errorCode: 'EXECUTION_TIMEOUT' };
  if (message === 'idle timeout') return { stage: 'budget', errorCode: 'IDLE_TIMEOUT' };
  if (message === 'turn limit') return { stage: 'budget', errorCode: 'TURN_LIMIT' };
  if (stage === 'model') {
    const http = /^Provider HTTP ([1-5][0-9]{2}); request was not retried$/.exec(message);
    if (http) return { stage, errorCode: 'MODEL_HTTP_ERROR', httpStatus: Number(http[1]) };
    const transport = transportCode(error);
    if (transport) return { stage, errorCode: transport === 'ETIMEDOUT' || transport.endsWith('_TIMEOUT')
      ? 'MODEL_TIMEOUT' : 'MODEL_TRANSPORT_ERROR', transportCode: transport };
    if (error instanceof Error && error.name === 'TimeoutError'
      || message === 'The operation was aborted due to timeout') return { stage, errorCode: 'MODEL_TIMEOUT' };
    const responseReason: Record<string, FailureDiagnostic['responseReason']> = {
      'Unexpected multiple completion choices': 'completion_choice', 'Invalid tool call index': 'tool_call_index',
      'Invalid output item index': 'output_item_index', 'Invalid terminal response': 'terminal_response',
      'Invalid content block index': 'content_block_index', 'Delta without a content block': 'missing_content_block',
    };
    if (Object.hasOwn(responseReason, message)) return { stage, errorCode: 'MODEL_RESPONSE_INVALID', responseReason: responseReason[message] };
    if (error instanceof SyntaxError) return { stage, errorCode: 'MODEL_RESPONSE_INVALID' };
    if (['Provider requested tools without tool calls', 'Duplicate or missing tool call ID; no replay permitted'].includes(message)) {
      return { stage, errorCode: 'MODEL_TOOL_CALL_INVALID' };
    }
    if (['Provider stream error; request was not retried', 'Provider stream ended without a terminal response',
      'Provider did not return the requested event stream', 'Truncated provider event', 'Provider response has no body',
      'Provider response exceeds 32 MiB', 'Unexpected terminal event'].includes(message)) return { stage, errorCode: 'MODEL_STREAM_ERROR' };
    if (message.startsWith('Incomplete response: ')) {
      const reason = message.slice('Incomplete response: '.length);
      return safeDiagnostic({ stage, errorCode: ['length', 'max_tokens', 'max_output_tokens'].includes(reason)
        ? 'MODEL_OUTPUT_LIMIT' : 'MODEL_INCOMPLETE', finishReason: reason })!;
    }
  }
  if (stage === 'tool_arguments' && (code === 'TOOL_NOT_PERMITTED' || message.startsWith('Tool not permitted: '))) result.errorCode = 'TOOL_NOT_PERMITTED';
  if (stage === 'tool_execution' && error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code;
    if (['TOOL_CALL_LIMIT', 'DOMAIN_READ_FAILED', 'DOMAIN_VALIDATION_FAILED'].includes(code as string)) {
      result.errorCode = code as FailureDiagnostic['errorCode'];
      if (code === 'DOMAIN_VALIDATION_FAILED') result.httpStatus = 422;
    }
  }
  return result;
}
