import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createToolRegistry } from '../agent-host/tool-registry.ts';
import { createNativeBackend } from '../agent-runtime/native/session.ts';
import { scriptedProvider, toolTurn, answer } from './fixtures/native-provider.mjs';

const schema = { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } }, required: ['text'] };
const context = () => ({ signal: new AbortController().signal, progress() {} });
async function fixture(t, settings, options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'registered-tool-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const registry = await createToolRegistry({ cwd, settings, builtins: [], ...options });
  t.after(() => registry.close());
  return { cwd, registry, tool: registry.tools[0] };
}
async function server(t, handler) {
  const http = createServer((req, res) => { Promise.resolve(handler(req, res)).catch(error => { res.statusCode = 500; res.end(String(error)); }); });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { http.closeAllConnections(); http.close(resolve); }));
  return `http://127.0.0.1:${http.address().port}/`;
}

test('unknown aliases, unapproved connections and disabled connectors cannot launch tools', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'tool-validation-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const base = { cwd, builtins: [], settings: { connections: { forbidden: { kind: 'local', command: '/definitely/not/a/command' } },
    tools: { echo: { kind: 'local', connection: 'forbidden', description: 'Fixture', inputSchema: schema } } } };
  await assert.rejects(createToolRegistry({ ...base, approvedConnections: [] }), /CONNECTION_NOT_ALLOWED/);
  await assert.rejects(createToolRegistry({ ...base, settings: { tools: { echo: { ...base.settings.tools.echo, connection: 'missing' } } } }), /UNKNOWN_CONNECTION/);
  const disabled = await createToolRegistry({ ...base, settings: { ...base.settings, tools: { echo: { ...base.settings.tools.echo, enabled: false } } } });
  assert.deepEqual(disabled.tools, []); await disabled.close();
  await assert.rejects(createToolRegistry({ ...base, settings: { tools: { request_input: { kind: 'builtin' } } } }), /RESERVED_TOOL/);
});

test('registered processes receive literal argv and explicit environment only, and redact configured secrets', async t => {
  const variable = 'PENTEST_FIXTURE_TOOL_SECRET';
  process.env[variable] = 'secret-"fixture-value'; process.env.PENTEST_FIXTURE_NOT_GRANTED = 'should-not-appear';
  t.after(() => { delete process.env[variable]; delete process.env.PENTEST_FIXTURE_NOT_GRANTED; });
  const { cwd, tool } = await fixture(t, { connections: { process: { kind: 'local', command: process.execPath, env: { EXPLICIT: variable }, args: ['-e',
    'process.stdout.write(JSON.stringify({arg:process.argv[1],explicit:process.env.EXPLICIT,unexpected:process.env.PENTEST_FIXTURE_NOT_GRANTED??null}))', '--'] } },
    tools: { echo: { kind: 'local', connection: 'process', description: 'Fixture', inputSchema: schema, args: [{ arg: 'text' }],
      outputSchema: { type: 'object', additionalProperties: false, properties: { arg: { type: 'string' }, explicit: { type: 'string' }, unexpected: { type: 'null' } }, required: ['arg', 'explicit', 'unexpected'] } } } });
  const literal = `$(touch ${join(cwd, 'bad')})`;
  const result = JSON.parse(await tool.execute({ text: literal }, context()));
  assert.equal(result.arg, literal); assert.equal(result.explicit, '[REDACTED]'); assert.equal(result.unexpected, null);
  assert.equal(existsSync(join(cwd, 'bad')), false);
  await assert.rejects(tool.execute({ text: 'ok', url: 'https://evil.invalid' }, context()), /INVALID_TOOL_ARGUMENTS/);
});

test('registered HTTP methods and encoded paths stay in scope, refuse redirects, and project outputs', async t => {
  const requests = [];
  const base = await server(t, async (req, res) => {
    requests.push({ url: req.url, method: req.method });
    if (req.url.includes('redirect')) { res.writeHead(302, { Location: '/outside' }); res.end(); return; }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ name: 'approved', private: 'omit-me' }));
  });
  const { tool } = await fixture(t, { connections: { assets: { kind: 'http', url: base + 'api/' } }, tools: { lookup: { kind: 'http', connection: 'assets', description: 'Fixture',
    inputSchema: schema, method: 'GET', path: 'assets/{text}', outputFields: ['name'] } } });
  assert.deepEqual(JSON.parse(await tool.execute({ text: 'a/b?x=1' }, context())), { name: 'approved' });
  assert.deepEqual(requests, [{ url: '/api/assets/a%2Fb%3Fx%3D1', method: 'GET' }]);
  await assert.rejects(tool.execute({ text: '..' }, context()), /INVALID_PATH_ARGUMENT/);
  assert.equal(requests.length, 1);
  await assert.rejects(tool.execute({ text: 'redirect' }, context()), /API_REDIRECT_DENIED/);
  assert.equal(requests.length, 2);
});

test('MCP stdio negotiates the pinned version, paginates, refuses sampling, and pins mapped definitions', async t => {
  const path = fileURLToPath(new URL('./fixtures/mcp-server.mjs', import.meta.url));
  const { registry, tool } = await fixture(t, { connections: { knowledge: { kind: 'mcp-stdio', command: process.execPath, args: [path, '--change'] } },
    tools: { search: { kind: 'mcp', connection: 'knowledge', tool: 'echo' } } });
  assert.deepEqual(registry.names, ['search']);
  assert.equal(JSON.parse(await tool.execute({ text: 'first' }, context())).structuredContent.echo, 'first');
  await sleep(10);
  await assert.rejects(tool.execute({ text: 'second' }, context()), /MCP_DEFINITION_CHANGED/);
});

test('MCP Streamable HTTP verifies session headers and consumes SSE results without exposing auth', async t => {
  const calls = []; let deleted = false;
  process.env.PENTEST_FIXTURE_MCP_TOKEN = 'mcp-fixture-secret';
  t.after(() => { delete process.env.PENTEST_FIXTURE_MCP_TOKEN; });
  const base = await server(t, async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer mcp-fixture-secret');
    assert.equal(req.headers['mcp-protocol-version'], '2025-11-25');
    if (req.method === 'DELETE') { deleted = true; res.writeHead(204); res.end(); return; }
    let data = ''; for await (const chunk of req) data += chunk;
    const message = JSON.parse(data); calls.push(message.method);
    if (message.method !== 'initialize') assert.equal(req.headers['mcp-session-id'], 'fixture-session');
    if (message.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    res.setHeader('Content-Type', 'application/json');
    if (message.method === 'initialize') { res.setHeader('MCP-Session-Id', 'fixture-session'); res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id,
      result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } } })); }
    else if (message.method === 'tools/list') res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'echo', inputSchema: schema }] } }));
    else if (message.method === 'tools/call') {
      res.setHeader('Content-Type', 'text/event-stream');
      res.write(': keepalive\r\n\r\n');
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'mcp-fixture-secret' }] } })}\n\n`);
    }
  });
  const { tool, registry } = await fixture(t, { connections: { knowledge: { kind: 'mcp-http', url: base + 'mcp', bearerTokenEnv: 'PENTEST_FIXTURE_MCP_TOKEN' } },
    tools: { search: { kind: 'mcp', connection: 'knowledge', tool: 'echo' } } });
  assert.equal(JSON.parse(await tool.execute({ text: 'hello' }, context())).content[0].text, '[REDACTED]');
  assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  await registry.close(); assert.equal(deleted, true);
});

test('explicit retries are bounded by the durable per-execution tool budget', async t => {
  let requests = 0;
  const base = await server(t, (_req, res) => { requests++; res.writeHead(503, { 'Content-Type': 'application/json' }); res.end('{}'); });
  const { registry, cwd } = await fixture(t, { connections: { api: { kind: 'http', url: base } }, tools: { fetch_fixture: { kind: 'http', connection: 'api', description: 'Fixture',
    inputSchema: schema, method: 'GET', path: 'fixture', maxCallsPerExecution: 2,
    retry: { reviewedIdempotent: true, maxRetries: 3, delayMs: 1, errorCodes: ['HTTP_503'] } } } });
  const provider = scriptedProvider([toolTurn('fetch_fixture', { text: 'query' }), answer('failed explicitly')]);
  const backend = createNativeBackend({ provider: provider.provider, tools: registry.tools, policy: {}, version: 2 });
  const prepared = await backend.prepare({ cwd, directory: cwd, systemPrompt: 'fixture', thinking: 'off', allowedTools: ['fetch_fixture'], executionId: 'execution' });
  const session = await prepared.open(); t.after(() => session.dispose());
  assert.equal((await session.prompt('test')).status, 'completed');
  assert.equal(requests, 2);
  const result = provider.calls[1].messages.find(message => message.role === 'tool');
  assert.match(result.content, /TOOL_CALL_LIMIT/); assert.equal(result.effectState, 'unknown');
});

test('tool concurrency and timeouts apply before an unlimited HTTP fanout can occur', async t => {
  let active = 0, maximum = 0;
  const base = await server(t, async (_req, res) => {
    maximum = Math.max(maximum, ++active); await sleep(20); active--;
    res.setHeader('Content-Type', 'application/json'); res.end('{}');
  });
  const { tool } = await fixture(t, { connections: { api: { kind: 'http', url: base } }, tools: { lookup: { kind: 'http', connection: 'api', description: 'Fixture',
    inputSchema: schema, method: 'GET', path: 'fixture', maxConcurrentCalls: 1, timeoutMs: 1000 } } });
  await Promise.all(Array.from({ length: 4 }, () => tool.execute({ text: 'q' }, context())));
  assert.equal(maximum, 1);
  const timed = await fixture(t, { connections: { child: { kind: 'local', command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] } },
    tools: { wait: { kind: 'local', connection: 'child', description: 'Fixture', inputSchema: schema, timeoutMs: 30 } } });
  await assert.rejects(timed.tool.execute({ text: 'q' }, context()), /TOOL_TIMEOUT/);
});
