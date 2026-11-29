import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SessionBackend, SessionEvent, SessionOutcome } from '../session.ts';
import { validateInputRequest, type InputRequest } from '../execution.ts';
import { append, createJournal, digest, readJournal, JOURNAL_FORMAT, nativeJournalHeader } from './journal.ts';
import { ProviderError, ToolError, type Message, type Provider, type Tool, type Turn } from './types.ts';
import { portableMessages } from './context.ts';
import { compileSchema } from './schema.ts';
import type { GuardedResult, SessionGuard, SessionGuardFactory } from './guard.ts';
import { abortable, sessionStats, sessionLimits, SessionLimitError, type SessionLimits, type BudgetScope } from './loop-policy.ts';
import { failureDiagnostic, safeDiagnostic, type FailureStage } from '../diagnostics.ts';
import { SensitiveDataView, maskSensitiveText, maskSensitiveValue } from '../../packages/agent-protocol/sensitive-data.ts';
import { modelMessageView } from './model-view.ts';

export interface NativeOptions {
  provider: Provider;
  tools: Tool[];
  /** Scope, trust and policy are pinned with each conversation, without secrets. */
  policy: object;
  version?: 2;
  guard?: SessionGuardFactory;
  limits?: SessionLimits;
  budgetScope?: BudgetScope;
}

export function createNativeBackend(options: NativeOptions): SessionBackend {
  if (options.guard && Object.hasOwn(options.guard, 'limits')) throw new Error('Guard limits are no longer supported; move limits to the common execution policy');
  const caps = sessionLimits(options.limits);
  const budgetScope = options.budgetScope ?? 'execution';
  if (!['execution', 'conversation'].includes(budgetScope)) throw new Error('Invalid budget scope');
  const version = options.version ?? 2;
  if (version !== 2) throw new Error('Legacy journals are read-only; start a new native-v2 session');
  const diagnose = (error: unknown, stage: FailureStage) => {
    const common = failureDiagnostic(error, stage);
    if (common.stage === 'budget' || !['tool_policy', 'tool_execution', 'output_validation'].includes(stage)) return common;
    return safeDiagnostic(options.guard?.diagnostic?.(error, stage)) ?? common;
  };
  const toolFeedback = (error: unknown, stage: FailureStage) => {
    if (error instanceof ToolError && error.modelMessage) return error.modelMessage;
    const diagnostic = diagnose(error, stage);
    if (diagnostic.stage === 'budget') return `${diagnostic.errorCode}: Execution limit reached. Return the supported final response without more tool calls.`;
    return `${diagnostic.errorCode}: ${stage === 'tool_arguments'
      ? 'Invalid tool arguments. Match the supplied tool schema.'
      : stage === 'tool_policy' ? 'Tool request rejected by policy. Review the tool requirements.'
        : 'Tool execution failed. Exception details are withheld.'}`;
  };
  const tools = new Map(options.tools.map(tool => [tool.name, { tool, validate: compileSchema(tool.parameters, tool.schemaDialect) }]));
  if (tools.size !== options.tools.length) throw new Error('Duplicate tool names');
  return {
    id: `native-v${version}`, model: options.provider.identity,
    async prepare(request) {
      if (options.guard && request.initialContext) throw new Error('Validated sessions require their original state segment');
      if (request.initialContext && request.sessionFile) throw new Error('Initial context requires a new native-v2 segment');
      const initial = request.initialContext ? portableMessages(request.initialContext.messages) : undefined;
      const allowed = request.allowedTools.filter(name => tools.has(name));
      const selected = allowed.map(name => tools.get(name)!.tool);
      const caller = request.caller ? Object.freeze({ principalId: request.caller.principalId, workspaceId: request.caller.workspaceId }) : undefined;
      if (caller && ![caller.principalId, caller.workspaceId].every(id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(id))) throw new Error('Invalid authenticated caller scope');
      if (!caller && selected.some(tool => tool.requiresCaller)) throw new Error('Authenticated caller is required for selected tools');
      const binding = digest({ provider: options.provider.binding, policy: options.policy,
        loopPolicy: { version: 3, limits: caps, budgetScope }, caller: caller ?? null,
        ...(options.guard ? { guard: { binding: options.guard.binding } } : {}),
        cwd: request.cwd, system: request.systemPrompt, thinking: request.thinking,
        tools: selected.map(({ name, description, parameters, binding, policy, schemaDialect, requiresCaller, parallelSafe }) => ({ name, description, parameters, binding, policy, schemaDialect, requiresCaller, parallelSafe })) });
      const sessionFile = request.sessionFile ?? join(request.directory, 'conversation.jsonl');
      if (request.sessionFile && !existsSync(sessionFile)) throw new Error('Saved conversation is missing');
      const initialEntries = (initial?.messages ?? []).map(message => ({ type: 'message', message }));
      const initialProvenance = request.initialContext ? { initialContext: structuredClone(request.initialContext.provenance), initialMessageCount: initial!.messages.length } : {};
      if (!request.sessionFile && !existsSync(sessionFile)) {
        createJournal(sessionFile, [{ type: 'header', format: JOURNAL_FORMAT, version,
          binding, model: options.provider.identity, createdAt: new Date().toISOString(),
          ...(options.guard ? { sessionGuard: options.guard.binding } : {}),
          ...initialProvenance }, ...initialEntries]);
      }
      const entries = readJournal(sessionFile);
      const header = entries[0];
      if (!nativeJournalHeader(header) || header.version !== version || header.binding !== binding) {
        throw new Error('Conversation settings, tools or permissions changed; use the original configuration or a new task ID');
      }
      if (!request.sessionFile && (digest(entries.slice(1)) !== digest(initialEntries)
        || digest({ initialContext: header.initialContext, initialMessageCount: header.initialMessageCount }) !== digest(initialProvenance))) {
        throw new Error('Unreferenced conversation exists; refusing to overwrite or replay it');
      }
      const allowedEntries = new Set(['message', 'request_start', 'request_end', 'tool_start', 'tool_end', 'tool_connection']);
      for (const entry of entries.slice(1)) {
        if (!allowedEntries.has(entry.type)) throw new Error('Unknown journal entry; refusing to reinterpret history');
        if (entry.type === 'message' && (!entry.message || !['user', 'assistant', 'tool'].includes(entry.message.role)
          || typeof entry.message.content !== 'string')) throw new Error('Invalid conversation message');
      }
      return { sessionFile, async open() {
        const listeners = new Set<(event: SessionEvent) => void>();
        const controller = new AbortController();
        let prompting = false;
        const emit = (event: SessionEvent) => { for (const listener of listeners) listener(event); };
        let executionId = request.executionId ?? randomUUID();
        const save = (entry: object) => { const stored = { ...entry, executionId }; append(sessionFile, stored); entries.push(stored); };
        const budgetEntries = () => budgetScope === 'conversation' ? entries : entries.filter(entry => entry.executionId === executionId);
        const statsNow = () => { const scoped = budgetEntries(); return sessionStats(scoped,
          scoped.filter(entry => entry.type === 'message').map(entry => entry.message), caps.maxTotalTokens !== undefined); };
        const messages = entries.filter(entry => entry.type === 'message').map(entry => entry.message as Message);
        const sensitiveView = new SensitiveDataView();
        const message = (value: Message) => { save({ type: 'message', message: value }); messages.push(value); };
        const getUsage = () => {
          const starts = entries.filter(entry => entry.type === 'request_start');
          const receipts = entries.filter(entry => entry.type === 'request_end');
          const complete = starts.every(start => receipts.some(end => end.id === start.id && end.usage !== undefined && end.usage.complete !== false));
          return { requests: starts.length, receipts: structuredClone(receipts), complete };
        };
        return {
          subscribe(listener: (event: SessionEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
          abort() { controller.abort(); },
          getUsage,
          dispose() { controller.abort(); listeners.clear(); },
          async prompt(input: string) {
            if (prompting) throw new Error('Session already running');
            prompting = true;
            executionId = request.executionId ?? randomUUID();
            let output = '';
            let pendingInput: InputRequest | undefined;
            let guard: SessionGuard | undefined;
            let deadline: ReturnType<typeof setTimeout> | undefined;
            let failureStage: FailureStage = 'session';
            let validationMs: number | undefined;
            let outputFinishReason: string | undefined;
            const startIndex = entries.length;
            const outcome = (value: SessionOutcome): SessionOutcome => ({ ...value,
              ...(value.output !== undefined ? { output: maskSensitiveText(value.output) } : {}),
              ...(value.error !== undefined ? { error: maskSensitiveText(value.error) } : {}),
              ...(value.inputRequest ? { inputRequest: maskSensitiveValue(value.inputRequest) } : {}),
              usageDelta: { receipts: structuredClone(entries.slice(startIndex).filter(entry => entry.type === 'request_end')),
                requests: entries.slice(startIndex).filter(entry => entry.type === 'request_start').length } });
            try {
              controller.signal.throwIfAborted();
              // A crash may leave committed calls without results. Record uncertainty;
              // never rerun those calls or infer that an external effect did not happen.
              const resolved = new Set(messages.filter(m => m.role === 'tool').map(m => m.toolCallId));
              for (const call of messages.flatMap(m => m.toolCalls ?? [])) {
                if (!resolved.has(call.id)) {
                  message({ role: 'tool', toolCallId: call.id, isError: true, effectState: 'unknown',
                    content: 'Interrupted before a durable result was recorded. Effects are UNKNOWN. Inspect existing artifacts; this call was NOT replayed.' });
                  resolved.add(call.id);
                }
              }
              if (options.guard) {
                guard = options.guard.create({ messages: structuredClone(messages), input, allowedTools: allowed });
                if (messages.some(message => message.effectState === 'unknown')) throw new Error('Interrupted effects remain unresolved; preserve the original session and reconcile before starting another');
              }
              const first = budgetEntries().find(entry => entry.type === 'request_start')?.at;
              // The execution ledger excludes time spent waiting for user input.
              // Standalone sessions without a ledger conservatively use elapsed wall time.
              const elapsed = budgetScope === 'execution' && request.activeMs !== undefined
                ? request.activeMs : first ? Date.now() - Date.parse(first) : 0;
              if (!Number.isFinite(elapsed) || elapsed < 0) throw new Error('Invalid elapsed execution time');
              const remaining = caps.timeoutMs - elapsed;
              if (!Number.isFinite(remaining) || remaining <= 0) throw new SessionLimitError('EXECUTION_TIMEOUT', 'Session deadline reached');
              deadline = setTimeout(() => controller.abort(new SessionLimitError('EXECUTION_TIMEOUT', 'Session deadline reached')), remaining);
              message({ role: 'user', content: input });
              while (!controller.signal.aborted) {
                failureStage = 'budget';
                const stats = statsNow();
                if (stats.turns >= caps.maxTurns) throw new SessionLimitError('TURN_LIMIT', 'Session turn limit reached');
                if (caps.maxTotalTokens !== undefined && stats.tokens >= caps.maxTotalTokens) throw new SessionLimitError('TOKEN_LIMIT', 'Session token limit reached');
                // Reserve the final response and its remaining correction allowance
                // inside the existing turn cap; never add a second validation loop.
                const finalTurns = 1 + (guard ? Math.max(0, caps.maxCorrections - stats.corrections) : 0);
                const finishOnly = !!(stats.finalizing || stats.toolRequests >= caps.maxToolRequests
                  || caps.noProgressTurns !== undefined && stats.noProgress >= caps.noProgressTurns || stats.turns >= Math.max(0, caps.maxTurns - finalTurns)
                  || caps.maxTotalTokens !== undefined && stats.estimatedTurnTokens > 0 && caps.maxTotalTokens - stats.tokens <= 2 * stats.estimatedTurnTokens);
                const budget = () => {
                  if (caps.maxTotalTokens === undefined) return {};
                  const usedTokens = statsNow().tokens;
                  return { budget: { usedTokens, tokenLimit: caps.maxTotalTokens,
                    remainingTokens: Math.max(0, caps.maxTotalTokens - usedTokens), finalizing: finishOnly } };
                };
                if (finishOnly && !stats.finalizing && selected.length > 0) message({ role: 'user', policyFinalization: true,
                  content: 'Complete the task within the remaining execution budget. Make no more tool calls. Return the required final response using the information already available.'
                    + (guard?.finalizationInstructions ? `\n${guard.finalizationInstructions().slice(0, 8_000)}` : '') });
                emit({ type: 'turn_start', ...budget() });
                controller.signal.throwIfAborted();
                const id = randomUUID();
                save({ type: 'request_start', id, at: new Date().toISOString() });
                let turn: Turn;
                failureStage = 'model';
                try {
                  // Keep trusted evidence and provider-signed replay blocks intact. Only
                  // presentation copies cross to the model; query IDs resolve locally.
                  const projected = messages.map(item => modelMessageView(item, sensitiveView));
                  const complete = () => options.provider.complete({ system: sensitiveView.text(request.systemPrompt), messages: projected,
                    tools: selected, thinking: request.thinking, signal: controller.signal,
                    allowTools: !finishOnly,
                    progress: () => { if (!controller.signal.aborted) emit({ type: 'message_update' }); } });
                  turn = await abortable(complete, controller.signal);
                } catch (error) {
                  const partial = error instanceof ProviderError ? error.partial : undefined;
                  if (partial) { output = partial.message.content; message(partial.message); }
                  const diagnostic = diagnose(error, 'model');
                  save({ type: 'request_end', id, error: error instanceof Error ? error.message : 'Provider failed',
                    ...(diagnostic ? { diagnostic } : {}),
                    ...(partial?.usage ? { usage: partial.usage } : {}) });
                  // Only the adapter can identify a fully received, rejected tool
                  // batch. Never repair JSON, replay tools, or retry transport errors.
                  if (caps.maxCorrections > 0 && error instanceof ProviderError && error.correction === 'tool_input_json'
                    && partial?.finish === 'incomplete' && !partial.message.toolCalls?.length && partial.message.wire === undefined) {
                    controller.signal.throwIfAborted();
                    const scoped = budgetEntries();
                    const current = sessionStats(scoped, scoped.filter(entry => entry.type === 'message').map(entry => entry.message), true);
                    if (current.corrections < caps.maxCorrections && current.turns < caps.maxTurns
                      && (caps.maxTotalTokens === undefined || current.tokens < caps.maxTotalTokens)) {
                      message({ role: 'user', policyCorrection: true,
                        content: 'The previous model response contained invalid JSON in a tool input. No tool call from that response was executed. '
                          + (finishOnly ? 'Make no more tool calls. Return the required final response using information already available.'
                            : 'Submit a new tool call with a complete JSON object matching the supplied schema, or return the required final response using information already available.')
                          + ' Do not assume any result from the rejected response.' });
                      emit({ type: 'turn_end', needsFollowup: true, diagnostic, ...budget() });
                      continue;
                    }
                  }
                  throw error;
                }
                save({ type: 'request_end', id, reason: turn.reason, ...(turn.usage ? { usage: turn.usage } : {}) });
                delete turn.message.policyCorrection; delete turn.message.policyProgress; delete turn.message.policyFinalization;
                // Persist the effective arguments for guard replay/provenance. The
                // provider's private wire retains its original signed conversation.
                for (const call of turn.message.toolCalls ?? []) {
                  try { call.arguments = JSON.stringify(sensitiveView.restoreValue(JSON.parse(call.arguments))); }
                  catch { /* Record the rejected call; argument validation below refuses it. */ }
                }
                message(turn.message);
                output = turn.message.content;
                controller.signal.throwIfAborted();
                failureStage = 'budget';
                statsNow();
                failureStage = 'model';
                if (turn.finish === 'incomplete') throw new Error(`Incomplete response: ${turn.reason}`);
                if (turn.finish === 'stop') {
                  if (guard) {
                    failureStage = 'output_validation';
                    outputFinishReason = turn.reason;
                    const validationStarted = performance.now();
                    try { output = guard.finalize(sensitiveView.restoreValue(output)); validationMs = Math.max(0, Math.round(performance.now() - validationStarted)); }
                    catch (error) {
                      validationMs = Math.max(0, Math.round(performance.now() - validationStarted));
                      const current = statsNow(), limits = caps;
                      const correction = guard.correction?.(error);
                      const maxAttempts = correction && Number.isSafeInteger(correction.maxAttempts) && correction.maxAttempts >= 0
                        ? Math.min(correction.maxAttempts, limits.maxCorrections) : limits.maxCorrections;
                      if (current.corrections >= limits.maxCorrections || current.finalCorrections >= maxAttempts
                        || limits.maxTotalTokens !== undefined && current.tokens >= limits.maxTotalTokens
                        || current.turns >= limits.maxTurns) throw error;
                      message({ role: 'user', policyCorrection: true, policyFinalization: true,
                        content: `The final response did not pass validation: ${correction ? correction.instructions.slice(0, 8_000) : 'The response does not match the required output contract'}. Correct the response in the required format. Make no more tool calls. Do not claim work that was not performed.` });
                      emit({ type: 'turn_end', needsFollowup: true, validationMs,
                        diagnostic: safeDiagnostic({ ...diagnose(error, 'output_validation'), finishReason: outputFinishReason }), ...budget() });
                      continue;
                    }
                  }
                  emit({ type: 'turn_end', ...(guard ? { validationMs } : {}), ...budget() });
                  return outcome({ status: 'completed', output, usageComplete: getUsage().complete });
                }
                const calls = turn.message.toolCalls ?? [];
                if (!calls.length) throw new Error('Provider requested tools without tool calls');
                const priorIds = new Set(messages.slice(0, -1).flatMap(m => m.toolCalls ?? []).map(c => c.id));
                for (const call of calls) {
                  if (!call.id || priorIds.has(call.id)) throw new Error('Duplicate or missing tool call ID; no replay permitted');
                  priorIds.add(call.id);
                }
                // Prepare the entire batch before executing any call: a call cannot
                // depend on results that have not yet been seen by the model.
                const plans = calls.map((call, index) => {
                  let stage: FailureStage = 'tool_policy';
                  try {
                    if (caps.maxTotalTokens !== undefined && statsNow().tokens >= caps.maxTotalTokens) throw new SessionLimitError('TOKEN_LIMIT', 'Session token limit reached');
                    if (stats.toolRequests + index >= caps.maxToolRequests) throw new SessionLimitError('TOOL_REQUEST_LIMIT', 'Session tool request limit reached');
                    if (finishOnly) throw new SessionLimitError('FINALIZATION_REQUIRED', 'Session is finalizing; no more tool calls are allowed');
                    stage = 'tool_arguments';
                    const registered = tools.get(call.name);
                    if (!allowed.includes(call.name) || !registered) throw new ToolError('TOOL_NOT_PERMITTED', 'Tool not permitted',
                      'none', 'Tool not permitted. Use only the supplied tool definitions. Do not invent tools or tool aliases.');
                    const parsed: unknown = JSON.parse(call.arguments);
                    let raw: unknown;
                    try { raw = sensitiveView.restoreValue(parsed); }
                    catch { throw new ToolError('INVALID_TOOL_ARGUMENTS', 'Masked identifier cannot be resolved', 'none',
                      'The masked identifier is ambiguous or was not observed in this session. Use an observed event reference or gather evidence first. Do not use the mask as a wildcard.'); }
                    const args = registered.tool.parseInput ? registered.tool.parseInput(raw) : raw;
                    if (!registered.validate(args)) throw new Error('Invalid tool arguments');
                    stage = 'tool_policy';
                    return { call, registered, args: args as Record<string, unknown>,
                      wrap: guard?.prepareTool(call, args as Record<string, unknown>, stats.toolRequests + index + 1) };
                  } catch (error) {
                    const feedback = toolFeedback(error, stage);
                    guard?.rejectTool?.(call, feedback);
                    return { call, error, feedback, diagnostic: diagnose(error, stage) };
                  }
                });
                failureStage = 'tool_execution';
                const execute = async (plan: typeof plans[number]) => {
                  const { call } = plan;
                  controller.signal.throwIfAborted();
                  if (pendingInput) {
                    message({ role: 'tool', toolCallId: call.id, content: 'Not executed: this request is waiting for user input.', isError: true });
                    return;
                  }
                  emit({ type: 'tool_execution_start', toolCallId: call.id, toolName: call.name });
                  let invoked = false, progressed = false;
                  const invoke = async (): Promise<GuardedResult> => {
                    try {
                      controller.signal.throwIfAborted();
                      if (plan.error) throw plan.error;
                      const registered = plan.registered!, args = plan.args!;
                      const beforeAttempt = () => {
                        controller.signal.throwIfAborted();
                        const count = entries.filter(entry => entry.type === 'tool_start' && entry.executionId === executionId && entry.name === call.name).length;
                        if (count >= (registered.tool.policy?.maxCallsPerExecution ?? 1000)) throw new ToolError('TOOL_CALL_LIMIT', `Call limit reached: ${call.name}`, invoked ? 'unknown' : 'none');
                        save({ type: 'tool_start', callId: call.id, name: call.name, executionId,
                          attemptId: request.attemptId, at: new Date().toISOString() });
                        invoked = true;
                      };
                      beforeAttempt();
                      const perform = () => registered.tool.execute(args, {
                        signal: controller.signal, progress: () => { if (!controller.signal.aborted) emit({ type: 'tool_execution_update' }); },
                        executionId, caller,
                        markProgress() { controller.signal.throwIfAborted(); progressed = true; },
                        ...(guard?.toolContext ? { task: guard.toolContext } : {}),
                        requestInput(value) {
                          controller.signal.throwIfAborted();
                          if (call.name !== 'request_input' || pendingInput) throw new Error('Input can only be requested once by request_input');
                          validateInputRequest(value);
                          pendingInput = structuredClone(value);
                        },
                        retryAttempt: beforeAttempt,
                        connectionInfo(value) {
                          controller.signal.throwIfAborted();
                          save({ ...value, type: 'tool_connection', callId: call.id });
                        },
                      });
                      const content = await abortable(perform, controller.signal);
                      controller.signal.throwIfAborted();
                      return { content, progress: progressed };
                    } catch (error) {
                      const unknown = invoked && (!(error instanceof ToolError) || error.effects === 'unknown');
                      return { content: (plan.feedback ?? toolFeedback(error, 'tool_execution'))
                        + (unknown ? '\nTool execution failed; effects may be partial. Inspect artifacts before retrying.' : ''),
                        isError: true, diagnostic: plan.diagnostic ?? diagnose(error, 'tool_execution'),
                        ...(unknown ? { effectState: 'unknown' as const } : {}) };
                    }
                  };
                  const response = await abortable(() => plan.wrap ? plan.wrap(invoke) : invoke(), controller.signal);
                  controller.signal.throwIfAborted();
                  message({ role: 'tool', toolCallId: call.id, content: response.content, isError: !!response.isError,
                    ...(response.effectState ? { effectState: response.effectState } : {}),
                    policyProgress: response.progress === true });
                  if (invoked) save({ type: 'tool_end', callId: call.id, isError: !!response.isError, effects: response.effectState ?? 'recorded', at: new Date().toISOString() });
                  emit({ type: 'tool_execution_end', toolCallId: call.id, toolName: call.name, isError: !!response.isError,
                    ...(response.isError ? { diagnostic: response.diagnostic } : {}) });
                };
                // Non-parallel-safe calls are barriers, including user-input and write tools.
                for (let start = 0; start < plans.length;) {
                  if (!plans[start]!.registered?.tool.parallelSafe) { await execute(plans[start++]!); continue; }
                  let end = start;
                  while (end < plans.length && plans[end]!.registered?.tool.parallelSafe) end++;
                  let next = start;
                  const results = await Promise.allSettled(Array.from({ length: Math.min(caps.maxConcurrentTools, end - start) }, async () => {
                    while (next < end) { controller.signal.throwIfAborted(); await execute(plans[next++]!); }
                  }));
                  const failed = results.find(result => result.status === 'rejected');
                  if (failed?.status === 'rejected') throw failed.reason;
                  start = end;
                }
                emit({ type: 'turn_end', needsFollowup: !pendingInput, ...budget() });
                if (pendingInput) return outcome({ status: 'input_required', output, inputRequest: pendingInput, usageComplete: getUsage().complete });
              }
              return outcome({ status: 'aborted', output: guard ? guard.incomplete('Session cancelled') : output,
                usageComplete: getUsage().complete });
            } catch (error) {
              const reason = error instanceof Error ? error.message : 'Execution failed';
              if (guard) output = guard.incomplete(reason);
              return outcome({ status: controller.signal.aborted ? 'aborted' : 'failed',
                output, error: reason, diagnostic: safeDiagnostic({ ...diagnose(error, failureStage),
                  ...(failureStage === 'output_validation' ? { validationMs, finishReason: outputFinishReason } : {}) }), usageComplete: getUsage().complete });
            } finally { if (deadline) clearTimeout(deadline); prompting = false; }
          },
        };
      } };
    },
  };
}
