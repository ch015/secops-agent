import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ID_PATTERN } from '../profiles.ts';
import { bodyHash } from '../execution.ts';
import type { InitialContext, Message } from '../session.ts';
import { nativeJournalHeader, readJournal } from './journal.ts';

function portableWire(wire: any, omitted: Set<string>): any[] {
  if (Array.isArray(wire)) return wire; // Existing Anthropic transcripts.
  if (wire?.protocol === 'openai-chat' && wire.message?.role === 'assistant') {
    const message = wire.message;
    if (Object.keys(message).some(key => !['role', 'content', 'tool_calls', 'reasoning_content'].includes(key))
      || message.content !== null && typeof message.content !== 'string'
      || message.tool_calls !== undefined && !Array.isArray(message.tool_calls)) throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider data');
    if (message.reasoning_content !== undefined) {
      if (typeof message.reasoning_content !== 'string') throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider reasoning');
      omitted.add('reasoning_content');
    }
    return [
      ...(message.content ? [{ type: 'text', text: message.content }] : []),
      ...(message.tool_calls ?? []).map((call: any) => {
        if (call.type !== 'function') throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider tool');
        return { type: 'tool_use', id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) };
      }),
    ];
  }
  if (wire?.protocol === 'openai-responses' && Array.isArray(wire.output)) {
    const text: string[] = [], tools: any[] = [];
    for (const item of wire.output) {
      if (item.type === 'reasoning') { omitted.add('reasoning'); continue; }
      if (item.status !== undefined && item.status !== 'completed') throw new Error('CONTEXT_INCOMPATIBLE: incomplete provider output');
      if (item.type === 'function_call') tools.push({ type: 'tool_use', id: item.call_id, name: item.name, input: JSON.parse(item.arguments) });
      else if (item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content)) {
        if (item.phase !== undefined) omitted.add('assistant_phase');
        for (const part of item.content) {
          if (part.type === 'output_text' && typeof part.text === 'string' && !part.annotations?.length) text.push(part.text);
          else if (part.type === 'refusal' && typeof part.refusal === 'string') text.push(part.refusal);
          else throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider block');
        }
      } else throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider block');
    }
    return [...(text.length ? [{ type: 'text', text: text.join('') }] : []), ...tools];
  }
  throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider data');
}

/** Transfer data only. Never execute an old tool call or expose provider thinking. */
export function portableMessages(source: Message[]): { messages: Message[]; omittedBlocks: string[] } {
  if (!Array.isArray(source)) throw new Error('CONTEXT_INCOMPATIBLE: messages must be an array');
  const pending = new Map<string, string>(), completed = new Set<string>(), omitted = new Set<string>();
  const messages: Message[] = [];
  for (const original of source) {
    if (!original || !['user', 'assistant', 'tool'].includes(original.role) || typeof original.content !== 'string') {
      throw new Error('CONTEXT_INCOMPATIBLE: unsupported message');
    }
    if (original.effectState === 'unknown' || original.role === 'tool' && original.isError
      && /Effects are UNKNOWN|effects may be partial/.test(original.content)) {
      throw new Error('UNRESOLVED_EFFECTS: inspect the original execution before switching models');
    }
    if (pending.size && original.role !== 'tool') throw new Error('CONTEXT_INCOMPATIBLE: incomplete tool result sequence');
    let wire: any[] | undefined;
    if (original.wire !== undefined) {
      if (original.role !== 'assistant') throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider data');
      wire = portableWire(original.wire, omitted);
      for (const block of wire) {
        if (block?.type === 'thinking' || block?.type === 'redacted_thinking') omitted.add(block.type);
        else if (!['text', 'tool_use'].includes(block?.type)) throw new Error('CONTEXT_INCOMPATIBLE: unsupported provider block');
      }
      const text = wire.filter(block => block.type === 'text');
      const tools = wire.filter(block => block.type === 'tool_use');
      if (text.some(block => typeof block.text !== 'string') || text.map(block => block.text).join('\n') !== original.content
        || tools.length !== (original.toolCalls?.length ?? 0)
        || tools.some((block, index) => {
          const call = original.toolCalls![index];
          return block.id !== call.id || block.name !== call.name || bodyHash(block.input) !== bodyHash(JSON.parse(call.arguments));
        })) throw new Error('CONTEXT_INCOMPATIBLE: provider and canonical messages disagree');
    }
    const message: Message = { role: original.role, content: original.content };
    if (original.toolCalls !== undefined) {
      if (original.role !== 'assistant' || !Array.isArray(original.toolCalls)) {
        throw new Error('CONTEXT_INCOMPATIBLE: invalid tool calls');
      }
      message.toolCalls = original.toolCalls.map(call => {
        if (!call || typeof call.id !== 'string' || !call.id || typeof call.name !== 'string' || !call.name
          || typeof call.arguments !== 'string' || pending.has(call.id) || completed.has(call.id)) {
          throw new Error('CONTEXT_INCOMPATIBLE: duplicate or malformed tool call');
        }
        const args: unknown = JSON.parse(call.arguments);
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('CONTEXT_INCOMPATIBLE: invalid tool arguments');
        pending.set(call.id, call.name);
        return { id: call.id, name: call.name, arguments: call.arguments };
      });
      // HTTP adapters preserve an empty toolCalls array on normal text turns.
      // It is valid source data, not an unfinished call or a reason to lose text.
      if (!message.toolCalls.length) delete message.toolCalls;
    }
    if (original.role === 'tool') {
      if (typeof original.toolCallId !== 'string' || !pending.has(original.toolCallId)) throw new Error('CONTEXT_INCOMPATIBLE: orphan tool result');
      pending.delete(original.toolCallId); completed.add(original.toolCallId);
      message.toolCallId = original.toolCallId;
      if (original.isError !== undefined) message.isError = !!original.isError;
    } else if (original.toolCallId !== undefined) throw new Error('CONTEXT_INCOMPATIBLE: misplaced tool result ID');
    if (message.role === 'assistant' && !message.content && !message.toolCalls && wire
      && wire.every(block => ['thinking', 'redacted_thinking'].includes(block?.type))) continue;
    messages.push(message);
  }
  if (pending.size) throw new Error('UNRESOLVED_EFFECTS: tool calls lack durable results');
  return { messages, omittedBlocks: [...omitted].sort() };
}

export function transferContext(path: string, sourceSegmentId: string): InitialContext {
  if (!ID_PATTERN.test(sourceSegmentId)) throw new Error('Invalid source segment ID');
  const entries = readJournal(path), header = entries[0];
  if (header?.sessionGuard) throw new Error('CONTEXT_INCOMPATIBLE: a validated session keeps its state and budgets in the original segment; start a new session to switch models');
  if (!nativeJournalHeader(header)) {
    throw new Error('CONTEXT_INCOMPATIBLE: unsupported source transcript');
  }
  if (entries.slice(1).some(entry => !['message', 'request_start', 'request_end', ...(header.version === 2 ? ['tool_start', 'tool_end', 'tool_connection'] : [])].includes(entry.type))) {
    throw new Error('CONTEXT_INCOMPATIBLE: unknown transcript entry');
  }
  const pendingRequests = new Set(entries.filter(entry => entry.type === 'request_start').map(entry => entry.id));
  for (const entry of entries) if (entry.type === 'request_end') pendingRequests.delete(entry.id);
  if (pendingRequests.size) throw new Error('UNRESOLVED_EFFECTS: incomplete provider requests');
  const pendingTools = new Set(entries.filter(entry => entry.type === 'tool_start').map(entry => entry.callId));
  for (const entry of entries) if (entry.type === 'tool_end') pendingTools.delete(entry.callId);
  if (pendingTools.size) throw new Error('UNRESOLVED_EFFECTS: incomplete tool attempts');
  const portable = portableMessages(entries.filter(entry => entry.type === 'message').map(entry => entry.message));
  return { messages: portable.messages, provenance: { sourceSegmentId,
    sourceDigest: createHash('sha256').update(readFileSync(path)).digest('hex'), omittedBlocks: portable.omittedBlocks } };
}
