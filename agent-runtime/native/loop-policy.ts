import type { Message } from '../session.ts';

/** Resource policy is independent of domain validation. Token/progress limits are opt-in. */
export interface SessionLimits {
  maxTurns?: number;
  maxToolRequests?: number;
  maxTotalTokens?: number;
  timeoutMs?: number;
  maxConcurrentTools?: number;
  maxCorrections?: number;
  noProgressTurns?: number;
}
export type BudgetScope = 'execution' | 'conversation';
export function sessionLimits(input: SessionLimits = {}) {
  const limits = { maxTurns: 60, maxToolRequests: 1000, timeoutMs: 900000,
    maxConcurrentTools: 1, maxCorrections: 0, ...input };
  for (const [name, value] of Object.entries(limits)) {
    if (!['maxTurns', 'maxToolRequests', 'maxTotalTokens', 'timeoutMs', 'maxConcurrentTools', 'maxCorrections', 'noProgressTurns'].includes(name)
      || !Number.isSafeInteger(value) || value < (name === 'maxCorrections' ? 0 : 1)
      || name === 'timeoutMs' && value > 2_147_483_647 || name === 'maxConcurrentTools' && value > 32) {
      throw new Error(`Invalid session limit: ${name}`);
    }
  }
  // Keep the established base-field order; append optional caps deterministically
  // so equivalent policies keep the same journal binding when reassembled.
  const { maxTotalTokens, noProgressTurns, ...base } = limits;
  return Object.freeze({ ...base,
    ...(maxTotalTokens !== undefined ? { maxTotalTokens } : {}),
    ...(noProgressTurns !== undefined ? { noProgressTurns } : {}) });
}
export class SessionLimitError extends Error {
  readonly diagnostic;
  constructor(code: 'EXECUTION_TIMEOUT' | 'TURN_LIMIT' | 'TOKEN_LIMIT' | 'TOOL_REQUEST_LIMIT' | 'FINALIZATION_REQUIRED' | 'USAGE_INCOMPLETE', message: string) {
    super(message); this.diagnostic = { stage: 'budget' as const, errorCode: code };
  }
}

/** Abandon a wait even if a custom connector ignores cancellation. Its late value
 * must not be committed to the journal or validation state after this returns. */
export function abortable<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason ?? new Error('Cancelled'));
    signal.addEventListener('abort', cancel, { once: true });
    Promise.resolve().then(() => { signal.throwIfAborted(); return operation(); }).then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', cancel));
  });
}

export function sessionStats(entries: Record<string, any>[], messages: Message[], requireTokens = false) {
  const starts = entries.filter(entry => entry.type === 'request_start');
  const ends = entries.filter(entry => entry.type === 'request_end');
  let tokens = 0, lastTurnTokens = 0, previousTurnTokens = 0;
  for (const start of starts) {
    const receipt = ends.find(entry => entry.id === start.id)?.usage;
    const total = receipt?.tokens?.total;
    if (receipt?.complete !== true || !Number.isSafeInteger(total) || total < 0) {
      if (requireTokens) throw new SessionLimitError('USAGE_INCOMPLETE', 'Session usage is incomplete; inspect the original receipts before continuing');
      continue;
    }
    tokens += total;
    if (!Number.isSafeInteger(tokens)) throw new SessionLimitError('USAGE_INCOMPLETE', 'Invalid cumulative token usage');
    previousTurnTokens = lastTurnTokens;
    lastTurnTokens = total;
  }
  let noProgress = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (!message.toolCalls?.length) continue;
    const ids = new Set(message.toolCalls.map(call => call.id));
    if (messages.slice(i + 1).some(item => item.role === 'tool' && ids.has(item.toolCallId!) && item.policyProgress)) break;
    noProgress++;
  }
  // Receipts include replayed input and cache usage. Reserve room for another
  // model turn AND a final answer, allowing for recent input growth.
  // This is a scheduling estimate, not a tokenizer or a provider-side cap.
  const estimatedTurnTokens = Math.min(Number.MAX_SAFE_INTEGER,
    lastTurnTokens + (starts.length > 1 ? Math.max(0, lastTurnTokens - previousTurnTokens) : 0));
  return { turns: starts.length, tokens, estimatedTurnTokens,
    finalizing: messages.some(message => message.role === 'user' && message.policyFinalization === true),
    toolRequests: messages.reduce((count, message) => count + (message.toolCalls?.length ?? 0), 0),
    corrections: messages.filter(message => message.role === 'user' && message.policyCorrection).length,
    // Final-output validation has its own narrower cap inside the shared total.
    // Derive both counters from host-authored messages so resume preserves them.
    finalCorrections: messages.filter(message => message.role === 'user' && message.policyCorrection && message.policyFinalization === true).length,
    noProgress };
}
