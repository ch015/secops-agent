import type { Message } from './types.ts';
import { SensitiveDataView } from '../../packages/agent-protocol/sensitive-data.ts';

/** Provider-owned signed/encrypted reasoning is opaque; visible replay text is not. */
function wireView(value: unknown, view: SensitiveDataView): unknown {
  if (Array.isArray(value)) return value.map(item => wireView(item, view));
  if (!value || typeof value !== 'object') return value;
  const block = value as Record<string, unknown>;
  if (['thinking', 'redacted_thinking', 'reasoning'].includes(String(block.type))) return value;
  return Object.fromEntries(Object.entries(block).map(([key, item]) => [key,
    key === 'input' ? view.value(item)
      : ['text', 'content', 'arguments', 'reasoning_content'].includes(key) && typeof item === 'string' ? view.text(item)
        : wireView(item, view)]));
}

export function modelMessageView(message: Message, view: SensitiveDataView): Message {
  const copy = structuredClone(message);
  // Model-authored values cannot register themselves as observed query identifiers.
  const presentation = message.role === 'assistant' ? new SensitiveDataView() : view;
  copy.content = presentation.text(copy.content);
  if (copy.toolCalls) copy.toolCalls = copy.toolCalls.map(call => ({ ...call, arguments: presentation.text(call.arguments) }));
  if (copy.wire !== undefined) copy.wire = wireView(copy.wire, presentation);
  return copy;
}
