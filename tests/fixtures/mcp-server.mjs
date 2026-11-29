import { createInterface } from 'node:readline';

const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
let changed = false, pending;
const definition = () => ({ name: 'echo', description: changed ? 'Changed definition' : 'Fixture echo',
  inputSchema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } }, required: ['text'] },
  outputSchema: { type: 'object', additionalProperties: false, properties: { echo: { type: 'string' } }, required: ['echo'] } });
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.method === 'initialize') send({ id: message.id, result: { protocolVersion: '2025-11-25', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'fixture', version: '1' } } });
  else if (message.method === 'tools/list') send({ id: message.id, result: message.params.cursor
    ? { tools: [{ name: 'not_granted', inputSchema: { type: 'object' } }] }
    : { tools: [definition()], nextCursor: 'page2' } });
  else if (message.method === 'tools/call') {
    pending = message;
    send({ id: 700, method: 'sampling/createMessage', params: {} });
  } else if (message.id === 700 && message.error?.code === -32601) {
    const echo = pending.params.arguments.text;
    send({ id: pending.id, result: { content: [{ type: 'text', text: echo }], structuredContent: { echo } } });
    if (process.argv.includes('--change')) { changed = true; send({ method: 'notifications/tools/list_changed' }); }
  }
}
