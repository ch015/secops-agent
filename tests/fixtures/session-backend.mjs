// Deterministic test double, not a provider or a replacement agent loop.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function fixtureBackend({ id = 'fixture', respond } = {}) {
  const calls = [], requests = [];
  const state = { opened: 0, disposed: 0, aborted: 0 };
  const backend = {
    id, model: { provider: 'fixture', id: 'local' },
    async prepare(request) {
      requests.push(request);
      const sessionFile = request.sessionFile ?? join(request.directory, 'fixture-transcript.json');
      const history = existsSync(sessionFile) ? JSON.parse(readFileSync(sessionFile, 'utf8')) : [];
      return {
        sessionFile,
        async open() {
          // The runtime must persist the reference before anything can execute.
          const record = JSON.parse(readFileSync(join(request.directory, 'task.json'), 'utf8'));
          assert.equal(record.sessionFile, sessionFile);
          assert.equal(record.calls.at(-1).result.status, 'running');
          state.opened++;
          const listeners = new Set();
          const controller = new AbortController();
          const emit = event => { for (const listener of listeners) listener(event); };
          return {
            subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
            async prompt(input) {
              calls.push({ input, history: structuredClone(history) });
              emit({ type: 'turn_start' });
              const outcome = await (respond?.({ input, history, signal: controller.signal, emit, request })
                ?? { status: 'completed', output: `answer ${history.length + 1}` });
              history.push({ input, ...outcome });
              writeFileSync(sessionFile, JSON.stringify(history));
              return outcome;
            },
            abort() { state.aborted++; controller.abort(); },
            getUsage: () => ({ assistantMessages: history.length, cost: history.length / 10,
              tokens: { input: history.length * 11 }, backendDetail: { preserve: true } }),
            dispose() { state.disposed++; listeners.clear(); },
          };
        },
      };
    },
  };
  return { backend, calls, requests, state };
}
