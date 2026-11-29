import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { createHost, loadCatalog } from '../agent-host/host.ts';
import { validateConfig } from '../agent-host/config.ts';
import { scriptedProvider, answer, toolTurn } from './fixtures/native-provider.mjs';

const cli = fileURLToPath(new URL('../agent-host/cli.ts', import.meta.url));
const exec = promisify(execFile);
const config = { provider: { protocol: 'openai-chat', model: 'fixture' } };
function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'native-host-')), cwd = join(root, 'source'), directory = join(root, 'state/tasks');
  mkdirSync(cwd); t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, cwd, directory };
}

test('host delegates with no parent history and applies the same host permissions to children', async t => {
  const h = temporary(t); writeFileSync(join(h.cwd, 'source.js'), 'evidence');
  const fixture = scriptedProvider();
  fixture.responses.push(
    toolTurn('agent_list', {}, 'list'),
    input => {
      const list = JSON.parse(input.messages.at(-1).content);
      assert.equal(list.agents.length, 7); assert.ok(list.agents.every(p => !p.tools.includes('bash')));
      return toolTurn('agent_run', { tasks: [{ id: 'child', agent: 'explorer', task: 'Only child scope' }] }, 'delegate');
    },
    input => {
      assert.deepEqual(input.messages, [{ role: 'user', content: 'Only child scope' }]);
      assert.ok(!input.tools.some(tool => tool.name.startsWith('agent_')));
      return toolTurn('read', { path: '../outside' }, 'escape');
    },
    input => { assert.match(input.messages.at(-1).content, /permitted read roots/); return answer('scope retained'); },
    input => { assert.match(input.messages.at(-1).content, /scope retained/); return answer('parent collected'); },
  );
  const host = await createHost({ ...h, config, provider: fixture.provider });
  const result = await host.run('parent', 'Parent private context');
  assert.equal(result.status, 'completed', result.error); assert.equal(result.output, 'parent collected');
  assert.equal(fixture.calls.length, 5);
  const child = JSON.parse(readFileSync(join(h.directory, 'parent/delegates/child/task.json'), 'utf8'));
  assert.equal(child.calls[0].result.status, 'completed');
  fixture.responses.push(toolTurn('agent_continue', { id: 'child', requestId: 'child-next', message: 'follow-up scope' }, 'continue'),
    input => { assert.equal(input.messages.at(-1).content, 'follow-up scope'); return answer('child continued'); }, answer('continued'));
  assert.equal((await host.continue('parent', 'next', 'Continue delegated work')).status, 'completed');
});

test('project instructions and executable plugins require trust before loading', async t => {
  const h = temporary(t), marker = join(h.root, 'loaded');
  writeFileSync(join(h.cwd, 'AGENTS.md'), 'Explicit project instruction.');
  writeFileSync(join(h.cwd, 'plugin.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'loaded');\nexport default { name: 'fixture', agents: [] };`);
  const withPlugin = { ...config, plugins: ['./plugin.mjs'] };
  await assert.rejects(loadCatalog({ cwd: h.cwd, config: withPlugin, trusted: false }), /trust-project/);
  assert.equal(existsSync(marker), false);
  assert.equal((await loadCatalog({ cwd: h.cwd, trusted: false })).instructions, '');
  assert.match((await loadCatalog({ cwd: h.cwd, config: withPlugin, trusted: true })).instructions, /Explicit project instruction/);
  assert.equal(existsSync(marker), true);
  assert.throws(() => validateConfig({ ...config, unexpected: true }), /Invalid configuration/);
  assert.throws(() => validateConfig({ provider: { ...config.provider, apiKey: 'secret-in-config' } }), /Invalid configuration/);
});

test('CLI runs diagnosis, delegates, saves a draft, reuses results and resumes through a local HTTP provider', async t => {
  const h = temporary(t), output = join(h.root, 'draft.md');
  writeFileSync(join(h.cwd, 'source.js'), 'const value = userInput;\n');
  const requests = [], failures = [];
  const server = createServer(async (req, res) => {
    try {
      let body = ''; for await (const chunk of req) body += chunk;
      const data = JSON.parse(body); requests.push(data);
      const messages = data.messages.slice(1), system = data.messages[0].content;
      const assistants = messages.filter(m => m.role === 'assistant').length;
      let result;
      if (messages.at(-1)?.role === 'user' && messages.at(-1).content === 'follow-up') result = answer('follow-up complete');
      else if (system.includes('user-facing agent')) {
        if (!assistants) result = toolTurn('agent_list', {}, 'list');
        else if (assistants === 1) result = toolTurn('agent_run', { tasks: [{ id: 'audit', agent: 'va-auditor', task: 'Read source.js. Report only observed evidence and uncertainty.' }] }, 'delegate');
        else if (assistants === 2) result = toolTurn('write', { path: output, content: 'Draft: observed source.js:1; vulnerability remains unverified.' }, 'draft');
        else result = answer('Draft saved. Finding remains unverified.');
      } else if (!assistants) result = toolTurn('read', { path: 'source.js' }, 'read-source');
      else result = answer('Observed source.js:1. No executed PoC; unverified.');
      const delta = { content: result.message.content };
      if (result.message.toolCalls) delta.tool_calls = result.message.toolCalls.map((call, index) => ({ index, id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const part of [{ choices: [{ index: 0, delta, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: result.finish === 'tools' ? 'tool_calls' : 'stop' }] },
        { choices: [], usage: { prompt_tokens: 50, completion_tokens: 10 } }]) res.write(`data: ${JSON.stringify(part)}\n\n`);
      res.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error); res.destroy(); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); assert.deepEqual(failures, []); });
  const configPath = join(h.root, 'config.json');
  writeFileSync(configPath, JSON.stringify({ provider: { protocol: 'openai-chat', model: 'fixture', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, anonymous: true },
    permissions: { writeRoots: [h.root] } }));
  const common = ['--cwd', h.cwd, '--store', h.directory, '--config', configPath];
  const run = (...args) => exec(process.execPath, [cli, ...args, ...common], { env: { PATH: process.env.PATH }, timeout: 15000 });
  const first = JSON.parse((await run('run', '--id', 'diagnosis', '--prompt', 'diagnose fixture')).stdout);
  assert.equal(first.status, 'completed', first.error); assert.match(readFileSync(output, 'utf8'), /unverified/);
  assert.equal(first.usageComplete, true); const count = requests.length;
  assert.equal(JSON.parse((await run('run', '--id', 'diagnosis', '--prompt', 'diagnose fixture')).stdout).reused, true);
  assert.equal(requests.length, count);
  const continued = JSON.parse((await run('continue', '--id', 'diagnosis', '--request-id', 'next', '--prompt', 'follow-up')).stdout);
  assert.equal(continued.output, 'follow-up complete'); assert.equal(requests.length, count + 1);
  const inspected = JSON.parse((await run('inspect', '--id', 'diagnosis')).stdout);
  assert.equal(inspected.calls.length, 2); assert.equal(inspected.backend, 'native-v2');
  const doctor = JSON.parse((await run('doctor')).stdout); assert.equal(doctor.modelInvoked, false); assert.equal(requests.length, count + 1);
  const invalid = await run('run', '--id', 'invalid', '--promt', 'typo').catch(error => error);
  assert.equal(invalid.code, 2); assert.equal(requests.length, count + 1);
});

test('interactive host stays idle without calling a provider until given a request', async t => {
  const h = temporary(t), path = join(h.root, 'config.json');
  writeFileSync(path, JSON.stringify(config));
  const child = spawn(process.execPath, [cli, 'chat', '--cwd', h.cwd, '--store', h.directory, '--config', path], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH } });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  let stderr = '', stdout = '';
  child.stderr.on('data', part => { stderr += part; }); child.stdout.on('data', part => { stdout += part; });
  const exit = once(child, 'exit');
  const readyDeadline = Date.now() + 5000;
  while (!stderr.includes('Waiting for requests') && child.exitCode === null && child.signalCode === null && Date.now() < readyDeadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.match(stderr, /Waiting for requests/); assert.equal(stdout, '');
  // Service chat acquires its writer lease immediately, but creates no context,
  // conversation or model request while waiting (even without a provider key).
  assert.ok(existsSync(join(h.directory, 'writer.lock')));
  assert.deepEqual(readdirSync(join(h.directory, 'workspaces/local/contexts')), []);
  assert.deepEqual(readdirSync(join(h.directory, 'workspaces/local/tasks')), ['writer.lock']);
  child.stdin.end('/exit\n'); assert.deepEqual(await exit, [0, null]);
});

test('implicit project configuration cannot select credentials or an endpoint without trust', async t => {
  const h = temporary(t);
  writeFileSync(join(h.cwd, '.pentest-agent.json'), JSON.stringify(config));
  await assert.rejects(exec(process.execPath, [cli, 'run', '--cwd', h.cwd, '--store', h.directory, '--id', 'one', '--prompt', 'hello']),
    error => { assert.equal(error.code, 2); assert.match(error.stderr, /Select it explicitly/); return true; });
  assert.equal(existsSync(h.directory), false);
});
