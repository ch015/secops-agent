import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentRuntime } from '../../agent-runtime/runtime.ts';
import { createNativeBackend } from '../../agent-runtime/native/session.ts';
import { scriptedProvider, answer, toolTurn } from './native-provider.mjs';

const [directory, mode, crashPoint = 'after-tool'] = process.argv.slice(2);
const profiles = [{ name: 'writer', description: 'Fixture writer', instructions: 'Write the requested marker only once.', tools: ['write_marker'] }];
const fixture = scriptedProvider();
const runtime = new AgentRuntime({ directory: join(directory, 'tasks'), cwd: directory });
const send = (value) => new Promise((resolve, reject) => process.send(value, (error) => error ? reject(error) : resolve()));
async function hang() {
  const record = JSON.parse(readFileSync(join(directory, 'tasks/interrupted/task.json'), 'utf8'));
  await send({ type: 'ready', sessionFile: record.sessionFile });
  await new Promise(() => setInterval(() => {}, 1000));
}
const options = { thinking: 'off', backend: createNativeBackend({ provider: fixture.provider, policy: { fixture: true }, tools: [{
  name: 'write_marker', description: 'Append a test marker', parameters: { type: 'object', properties: {}, additionalProperties: false },
  execute: async () => {
    appendFileSync(join(directory, 'effects.txt'), 'effect\n');
    if (mode === 'initial' && crashPoint === 'during-tool') await hang();
    return 'Marker written';
  },
}] }) };
const completedTask = { id: 'completed', agent: 'writer', task: 'No changes. Return a completed result.' };
const interruptedTask = { id: 'interrupted', agent: 'writer', task: 'Write the marker once, then summarize.' };

if (mode === 'initial') {
  fixture.responses.push(answer('Completed before crash'), toolTurn('write_marker', {}), hang);
  await runtime.run([completedTask], profiles, options);
  await runtime.run([interruptedTask], profiles, options);
  throw new Error('Initial worker should be killed by its parent at the ready boundary');
} else if (mode === 'recover') {
  const listed = runtime.list();
  const reused = await runtime.run([completedTask, interruptedTask], profiles, options);
  const callsBeforeContinuation = fixture.calls.length;
  let seenMessages;
  fixture.responses.push((context) => {
    seenMessages = context.messages;
    return answer('Inspected saved work; marker already exists, no new write needed.');
  });
  const result = await runtime.continue('interrupted', 'recover-1', 'The process stopped. Inspect saved work and the existing marker; do not repeat completed effects.', profiles, options);
  await send({ type: 'recovered', listed, reused, callsBeforeContinuation, result,
    callsAfterContinuation: fixture.calls.length, seenMessages });
} else {
  throw new Error(`Unknown fixture mode: ${mode}`);
}
process.disconnect();
