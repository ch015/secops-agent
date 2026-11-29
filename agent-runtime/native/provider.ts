import { ProviderError, type Message, type Provider, type Turn } from './types.ts';
import { failureDiagnostic, safeDiagnostic, type FailureDiagnostic } from '../diagnostics.ts';

function invalidResponse(responseReason: FailureDiagnostic['responseReason']): ProviderError {
  return new ProviderError('Invalid provider response', undefined, { stage: 'model', errorCode: 'MODEL_RESPONSE_INVALID', responseReason });
}

export interface ProviderConfig {
  protocol: 'openai-chat' | 'openai-responses' | 'anthropic';
  model: string;
  baseUrl?: string;
  apiKeyEnv?: string;
  anonymous?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
  /** Anthropic automatic prompt caching, with the default five-minute lifetime. */
  promptCaching?: 'ephemeral';
  /** Explicit prices only; no stale embedded catalog or invented zero cost. USD / 1M tokens. */
  prices?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
}

/** Inspect a small error envelope, projecting only known constants. Never retain its text. */
async function httpDiagnostic(response: Response, protocol: ProviderConfig['protocol'], signal: AbortSignal): Promise<FailureDiagnostic> {
  const base: FailureDiagnostic = { stage: 'model', errorCode: 'MODEL_HTTP_ERROR', httpStatus: response.status, providerProtocol: protocol };
  const reader = response.body?.getReader();
  if (!reader) return base;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let interrupt!: () => void;
  const interrupted = new Promise<undefined>(resolve => { interrupt = () => { stopped = true; resolve(undefined); }; });
  const read = async () => {
    const decoder = new TextDecoder();
    let text = '', size = 0;
    while (!stopped) {
      const { value, done } = await reader.read();
      if (stopped) return;
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > 16 * 1024) return;
      text += decoder.decode(value, { stream: true });
    }
  };
  try {
    timer = setTimeout(interrupt, 1000);
    signal.addEventListener('abort', interrupt, { once: true });
    if (signal.aborted) interrupt();
    const envelope = await Promise.race([read(), interrupted]);
    const error = envelope?.error;
    if (!error || typeof error !== 'object' || Array.isArray(error)) return base;
    const diagnostic = safeDiagnostic({ ...base, providerErrorType: error.type,
      providerErrorCode: error.details?.error_code ?? error.code })!;
    const codeReasons: Partial<Record<NonNullable<FailureDiagnostic['providerErrorCode']>, FailureDiagnostic['providerErrorReason']>> = {
      enforced_spend_limit_reached: 'spend_limit_reached', insufficient_quota: 'quota_exhausted',
      context_length_exceeded: 'context_length_exceeded', model_not_found: 'model_not_found',
    };
    if (diagnostic.providerErrorCode) diagnostic.providerErrorReason = codeReasons[diagnostic.providerErrorCode];
    // Older Anthropic errors expose these reasons only as fixed message prefixes.
    if (!diagnostic.providerErrorReason && protocol === 'anthropic' && error.type === 'invalid_request_error' && typeof error.message === 'string') {
      if (error.message.startsWith('Your credit balance is too low to access the Anthropic API.')) diagnostic.providerErrorReason = 'credit_balance_low';
      else if (/^You have reached your specified (?:workspace )?API usage limits\b/.test(error.message)) diagnostic.providerErrorReason = 'spend_limit_reached';
      else if (error.message.startsWith('prompt is too long:')) diagnostic.providerErrorReason = 'context_length_exceeded';
    }
    return safeDiagnostic(diagnostic)!;
  } catch {
    // A malformed, oversized, stalled or interrupted body must not hide the HTTP status.
    return base;
  } finally {
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', interrupt);
    // Cancellation itself may stall on an uncooperative stream.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function* events(response: Response, progress: () => void): AsyncGenerator<string> {
  if (!response.body) throw new Error('Provider response has no body');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      progress();
      size += value.byteLength;
      if (size > 32 * 1024 * 1024) throw new Error('Provider response exceeds 32 MiB');
      buffer += decoder.decode(value, { stream: true });
      // Normalize CRLF only once a full line has arrived (CR may cross chunks).
      let match: RegExpMatchArray | null;
      while ((match = buffer.match(/\r?\n\r?\n/))) {
        const block = buffer.slice(0, match.index), end = match.index! + match[0].length;
        buffer = buffer.slice(end);
        const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
        if (data) yield data;
      }
    }
    if (buffer.trim()) throw new Error('Truncated provider event');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function wireMessages(messages: Message[], protocol: ProviderConfig['protocol']): object[] {
  if (protocol === 'openai-responses') return messages.flatMap(message => {
    if (message.role === 'tool') return [{ type: 'function_call_output', call_id: message.toolCallId, output: message.content }];
    const wire = message.wire as { protocol?: string; output?: object[] } | undefined;
    if (message.role === 'assistant' && wire?.protocol === protocol && Array.isArray(wire.output)) return wire.output;
    return [
      ...(message.content ? [{ role: message.role, content: message.content }] : []),
      ...(message.toolCalls ?? []).map(call => ({ type: 'function_call', call_id: call.id, name: call.name, arguments: call.arguments })),
    ];
  });
  if (protocol === 'openai-chat') return messages.map(message => {
    if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    const wire = message.wire as { protocol?: string; message?: object } | undefined;
    if (message.role === 'assistant' && wire?.protocol === protocol && wire.message) return wire.message;
    return { role: message.role, content: message.content || null,
      ...(message.toolCalls?.length ? { tool_calls: message.toolCalls.map(call => ({
        id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments },
      })) } : {}) };
  });
  const result: { role: string; content: any[] }[] = [];
  for (const message of messages) {
    const role = message.role === 'tool' ? 'user' : message.role;
    const content = message.role === 'tool'
      ? [{ type: 'tool_result', tool_use_id: message.toolCallId, content: message.content, is_error: !!message.isError }]
      : message.role === 'assistant' && Array.isArray(message.wire) ? message.wire
      : [
        ...(message.content ? [{ type: 'text', text: message.content }] : []),
        ...(message.role === 'assistant' ? (message.toolCalls ?? []).map(call => ({
          type: 'tool_use', id: call.id, name: call.name, input: JSON.parse(call.arguments),
        })) : []),
      ];
    // Rejected provider responses can retain an empty assistant text message in
    // the journal. There is no valid content block to send back for that turn.
    if (!content.length) continue;
    if (result.at(-1)?.role === role) result.at(-1)!.content.push(...content);
    else result.push({ role, content });
  }
  return result;
}

function receipt(raw: Record<string, any> | undefined, config: ProviderConfig): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  const input = config.protocol === 'openai-chat' ? raw.prompt_tokens : raw.input_tokens;
  const output = config.protocol === 'openai-chat' ? raw.completion_tokens : raw.output_tokens;
  const invalid = () => ({ raw, complete: false, cost: { usd: null, kind: 'unknown' } });
  if (!Number.isFinite(input) || input < 0 || !Number.isFinite(output) || output < 0) return invalid();
  const cached = config.protocol === 'openai-chat' ? raw.prompt_tokens_details?.cached_tokens ?? 0
    : config.protocol === 'openai-responses' ? raw.input_tokens_details?.cached_tokens ?? 0 : raw.cache_read_input_tokens ?? 0;
  const created = config.protocol === 'anthropic' ? raw.cache_creation_input_tokens ?? 0 : 0;
  const uncached = config.protocol === 'anthropic' ? input : input - cached;
  if (![cached, created, uncached].every(value => Number.isFinite(value) && value >= 0)) return invalid();
  const prices = config.prices;
  const known = prices && (!cached || prices.cacheRead !== undefined) && (!created || prices.cacheWrite !== undefined);
  const estimate = known ? (uncached * prices.input + output * prices.output + cached * (prices.cacheRead ?? 0) + created * (prices.cacheWrite ?? 0)) / 1_000_000 : null;
  const cost = estimate !== null && Number.isFinite(estimate) ? estimate : null;
  const total = input + output + (config.protocol === 'anthropic' ? cached + created : 0);
  if (![input, output, cached, created, total].every(value => Number.isSafeInteger(value) && value >= 0)) return invalid();
  return { raw, complete: true, tokens: { input, output, cacheRead: cached, cacheWrite: created, total },
    cost: { usd: cost, kind: cost === null ? 'unknown' : 'configured-estimate', ...(prices ? { prices } : {}) } };
}

/** Native HTTP providers, with no credential-file discovery, redirects, fallback or retries. */
export function createHttpProvider(config: ProviderConfig, dependencies: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv } = {}): Provider {
  if (!['openai-chat', 'openai-responses', 'anthropic'].includes(config.protocol) || !config.model?.trim()) throw new Error('Explicit provider protocol and model are required');
  if (config.promptCaching !== undefined && (config.protocol !== 'anthropic' || config.promptCaching !== 'ephemeral')) {
    throw new Error('promptCaching requires the Anthropic protocol and ephemeral mode');
  }
  const base = new URL(config.baseUrl ?? (config.protocol === 'anthropic' ? 'https://api.anthropic.com/v1/' : 'https://api.openai.com/v1/'));
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.username || base.password || base.search || base.hash || (base.protocol !== 'https:' && !(base.protocol === 'http:' && local))) {
    throw new Error('Provider URL must use HTTPS (HTTP is allowed only on loopback) without credentials, query or fragment');
  }
  base.pathname = base.pathname.replace(/\/?$/, '/');
  const endpoint = new URL(config.protocol === 'openai-chat' ? 'chat/completions' : config.protocol === 'openai-responses' ? 'responses' : 'messages', base).href;
  if (config.anonymous && !local) throw new Error('Anonymous mode is restricted to loopback providers');
  const maxTokens = config.maxTokens ?? 8192, timeoutMs = config.timeoutMs ?? 180_000;
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error('Invalid provider limits');
  for (const price of Object.values(config.prices ?? {})) if (!Number.isFinite(price) || price < 0) throw new Error('Invalid token price');
  const envName = config.apiKeyEnv ?? (config.protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) throw new Error('Invalid credential environment variable name');
  return {
    identity: { provider: config.protocol, id: config.model },
    binding: { protocol: config.protocol, model: config.model, endpoint, maxTokens, prices: config.prices ?? null,
      ...(config.promptCaching ? { promptCaching: config.promptCaching } : {}) },
    async complete(input) {
      const key = config.anonymous ? undefined : (dependencies.env ?? process.env)[envName];
      if (!config.anonymous && !key) throw new ProviderError(`Set ${envName} before requesting a model`);
      const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'text/event-stream' };
      if (config.protocol === 'anthropic') { headers['anthropic-version'] = '2023-06-01'; if (key) headers['x-api-key'] = key; }
      else if (key) headers.authorization = `Bearer ${key}`;
      const body: Record<string, unknown> = { model: config.model, stream: true };
      if (config.protocol === 'openai-chat') {
        body.messages = [{ role: 'system', content: input.system }, ...wireMessages(input.messages, config.protocol)];
        body.max_completion_tokens = maxTokens; body.stream_options = { include_usage: true };
        if (input.thinking !== 'off') body.reasoning_effort = input.thinking;
        if (input.tools.length) body.tools = input.tools.map(tool => ({ type: 'function', function: {
          name: tool.name, description: tool.description, parameters: tool.parameters,
        } }));
      } else if (config.protocol === 'openai-responses') {
        body.instructions = input.system; body.input = wireMessages(input.messages, config.protocol);
        body.store = false; body.include = ['reasoning.encrypted_content']; body.max_output_tokens = maxTokens;
        body.reasoning = { effort: input.thinking === 'off' ? 'none' : input.thinking };
        if (input.tools.length) body.tools = input.tools.map(tool => ({ type: 'function', name: tool.name,
          description: tool.description, parameters: tool.parameters, strict: false }));
      } else {
        body.system = input.system; body.messages = wireMessages(input.messages, config.protocol); body.max_tokens = maxTokens;
        if (config.promptCaching) body.cache_control = { type: config.promptCaching };
        if (input.thinking !== 'off') { body.thinking = { type: 'adaptive' }; body.output_config = { effort: input.thinking }; }
        if (input.tools.length) body.tools = input.tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
      }
      if (input.allowTools === false && input.tools.length) body.tool_choice = config.protocol === 'anthropic' ? { type: 'none' } : 'none';
      const partial: Turn = { message: { role: 'assistant', content: '' }, finish: 'incomplete', reason: 'stream interrupted' };
      const calls = new Map<number, { id: string; name: string; arguments: string }>();
      const blocks: any[] = [], inputs = new Map<number, string>();
      let toolInputError: ProviderError | undefined;
      let reasoningContent: string | undefined;
      let rawUsage: Record<string, any> | undefined, finished = false, reason: string | undefined;
      try {
        const signal = AbortSignal.any([input.signal, AbortSignal.timeout(timeoutMs)]);
        const response = await (dependencies.fetch ?? fetch)(endpoint, { method: 'POST', headers, body: JSON.stringify(body),
          redirect: 'error', signal });
        if (!response.ok) throw new ProviderError(`Provider HTTP ${response.status}; request was not retried`, undefined,
          await httpDiagnostic(response, config.protocol, signal));
        if (!response.headers.get('content-type')?.includes('text/event-stream')) {
          await response.body?.cancel(); throw new Error('Provider did not return the requested event stream');
        }
        for await (const data of events(response, input.progress)) {
          if (data === '[DONE]') { if (config.protocol !== 'openai-chat') throw new Error('Unexpected terminal event'); finished = true; break; }
          let event;
          try { event = JSON.parse(data); } catch { throw invalidResponse('event_json'); }
          if (!event || typeof event !== 'object' || Array.isArray(event)) throw invalidResponse('event_shape');
          if (event.error || event.type === 'error') throw new Error('Provider stream error; request was not retried');
          if (config.protocol === 'openai-chat') {
            if (event.usage) rawUsage = event.usage;
            for (const choice of event.choices ?? []) {
              if (choice.index !== 0) throw new Error('Unexpected multiple completion choices');
              const delta = choice.delta ?? {};
              if (typeof delta.content === 'string') partial.message.content += delta.content;
              if (typeof delta.reasoning_content === 'string') reasoningContent = (reasoningContent ?? '') + delta.reasoning_content;
              if (delta.refusal) partial.message.content += delta.refusal;
              for (const fragment of delta.tool_calls ?? []) {
                if (!Number.isSafeInteger(fragment.index) || fragment.index < 0 || fragment.index > 127) throw new Error('Invalid tool call index');
                const call = calls.get(fragment.index) ?? { id: '', name: '', arguments: '' };
                call.id += fragment.id ?? ''; call.name += fragment.function?.name ?? ''; call.arguments += fragment.function?.arguments ?? '';
                calls.set(fragment.index, call);
              }
              if (choice.finish_reason) reason = choice.finish_reason;
            }
          } else if (config.protocol === 'openai-responses') {
            if (event.response?.usage) rawUsage = event.response.usage;
            if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') partial.message.content += event.delta;
            if (event.type === 'response.output_item.done') {
              if (!Number.isSafeInteger(event.output_index) || event.output_index < 0 || event.output_index > 127) throw new Error('Invalid output item index');
              blocks[event.output_index] = event.item;
              partial.message.wire = { protocol: config.protocol, output: blocks.filter(Boolean) };
            }
            if (['response.completed', 'response.incomplete', 'response.failed'].includes(event.type)) {
              const final = event.response;
              if (!final || event.type !== `response.${final.status}` || !Array.isArray(final.output) || final.output.length > 128) throw new Error('Invalid terminal response');
              partial.message.wire = { protocol: config.protocol, output: final.output };
              partial.message.content = final.output.filter((item: any) => item.type === 'message')
                .flatMap((item: any) => item.content ?? []).map((part: any) => part.type === 'output_text' ? part.text : part.type === 'refusal' ? part.refusal : '').join('');
              partial.message.toolCalls = final.output.filter((item: any) => item.type === 'function_call')
                .map((item: any) => ({ id: item.call_id, name: item.name, arguments: item.arguments }));
              const valid = final.output.every((item: any) => ['message', 'reasoning', 'function_call'].includes(item.type)
                && (item.status === undefined || item.status === 'completed'));
              reason = final.status === 'completed' && valid ? (partial.message.toolCalls?.length ? 'tool_calls' : 'stop') : final.status === 'completed' ? 'unsupported_output' : final.status;
              finished = true; break;
            }
          } else {
            if (event.type === 'message_start') rawUsage = event.message?.usage;
            if (event.type === 'content_block_start') {
              if (!Number.isSafeInteger(event.index) || event.index < 0 || event.index > 127) throw new Error('Invalid content block index');
              blocks[event.index] = event.content_block;
            }
            if (event.type === 'content_block_delta') {
              const block = blocks[event.index], delta = event.delta;
              if (!block) throw new Error('Delta without a content block');
              if (delta.type === 'text_delta') block.text = (block.text ?? '') + delta.text;
              else if (delta.type === 'input_json_delta') inputs.set(event.index, (inputs.get(event.index) ?? '') + delta.partial_json);
              else if (delta.type === 'thinking_delta') block.thinking = (block.thinking ?? '') + delta.thinking;
              else if (delta.type === 'signature_delta') block.signature = (block.signature ?? '') + delta.signature;
            }
            if (event.type === 'content_block_stop' && inputs.has(event.index)) {
              try { blocks[event.index].input = JSON.parse(inputs.get(event.index)!); }
              catch { toolInputError ??= invalidResponse('tool_input_json'); }
            }
            if (event.type === 'message_delta') { reason = event.delta?.stop_reason ?? reason; rawUsage = { ...rawUsage, ...event.usage }; }
            if (event.type === 'message_stop') { finished = true; break; }
            partial.message.content = blocks.filter(block => block?.type === 'text').map(block => block.text).join('\n');
          }
        }
        if (!finished || !reason) throw new Error('Provider stream ended without a terminal response');
        partial.usage = receipt(rawUsage, config); partial.reason = reason;
        partial.finish = ['stop', 'end_turn', 'stop_sequence'].includes(reason) ? 'stop'
          : ['tool_calls', 'tool_use'].includes(reason) ? 'tools' : 'incomplete';
        // A cut-off tool input can precede max_tokens and the final usage receipt.
        // Consume the terminal event before classifying it; never publish malformed calls.
        if (toolInputError) {
          partial.finish = 'incomplete';
          if (reason !== 'max_tokens') throw new ProviderError(toolInputError.message, undefined, toolInputError.diagnostic,
            reason === 'tool_use' ? 'tool_input_json' : undefined);
          return partial;
        }
        if (config.protocol === 'anthropic') {
          partial.message.wire = blocks;
          partial.message.toolCalls = blocks.filter(block => block?.type === 'tool_use').map(block => ({ id: block.id, name: block.name, arguments: JSON.stringify(block.input) }));
        } else if (config.protocol === 'openai-chat') {
          partial.message.toolCalls = [...calls.values()];
          if (reasoningContent !== undefined) partial.message.wire = { protocol: config.protocol, message: {
            ...wireMessages([{ ...partial.message, wire: undefined }], config.protocol)[0], reasoning_content: reasoningContent,
          } };
        }
        if (partial.finish === 'stop' && partial.message.toolCalls?.length) partial.finish = 'incomplete';
        return partial;
      } catch (error) {
        if (reasoningContent !== undefined) partial.message.wire = { protocol: config.protocol, message: {
          ...wireMessages([{ ...partial.message, toolCalls: [...calls.values()], wire: undefined }], config.protocol)[0], reasoning_content: reasoningContent,
        } };
        partial.usage = receipt(rawUsage, config);
        let detail = error instanceof Error ? error.message : 'Provider request failed';
        if (key) detail = detail.split(key).join('[redacted]');
        const diagnostic = failureDiagnostic(error, 'model');
        throw new ProviderError(detail, partial, safeDiagnostic({ ...diagnostic,
          providerProtocol: config.protocol, ...(reason ? { finishReason: reason } : {}) }),
        error instanceof ProviderError ? error.correction : undefined);
      }
    },
  };
}
