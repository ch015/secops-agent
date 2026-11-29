export const answer = (content, usage = { raw: { fixture: true }, cost: { usd: null, kind: 'unknown' } }) => ({
  message: { role: 'assistant', content }, finish: 'stop', reason: 'stop', usage,
});
export const toolTurn = (name, args, id = 'call-1') => ({
  message: { role: 'assistant', content: '', toolCalls: [{ id, name, arguments: JSON.stringify(args) }] },
  finish: 'tools', reason: 'tool_calls', usage: { raw: { fixture: true } },
});
export function scriptedProvider(responses = []) {
  const calls = [];
  const provider = {
    identity: { provider: 'fixture', id: 'local' }, binding: { provider: 'fixture', id: 'local' },
    async complete(input) {
      calls.push({ ...input, messages: structuredClone(input.messages) });
      const next = responses.shift();
      if (!next) throw new Error('No fixture response remaining');
      return typeof next === 'function' ? next(input) : next;
    },
  };
  return { provider, calls, responses };
}
