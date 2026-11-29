import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createDomainTransport } from '../agent-host/connectors/domain-http.ts';
import { connectionHeaders } from '../agent-host/connectors/common.ts';
import { domainRequestLog } from '../agent-host/logging.ts';

test('domain logs distinguish header/body timeout, HTTP error and success without response or request secrets', async t => {
  const logs = [], secret = 'fixture-private-response';
  const http = createServer((request, response) => {
    if (request.url.startsWith('/headers')) return;
    if (request.url.startsWith('/body')) { response.writeHead(200, { 'content-type': 'application/json' }); response.write('{'); return; }
    if (request.url.startsWith('/forbidden')) { response.writeHead(403); response.end(secret); return; }
    if (request.url.startsWith('/invalid')) { response.end(secret); return; }
    response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ value: secret }));
  });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  const transport = createDomainTransport({ connections: { fixture: { kind: 'http', url: `http://127.0.0.1:${http.address().port}` } } },
    ['fixture'], undefined, entry => logs.push(entry));
  for (const [path, expected, stage] of [['headers', 'TIMEOUT', 'response_headers'], ['body', 'TIMEOUT', 'response_body'],
    ['forbidden', 'HTTP_ERROR', 'response_headers'], ['invalid', 'INVALID_RESPONSE', 'response_body']]) {
    await assert.rejects(transport.request({ connection: 'fixture', method: 'GET', path, query: { private: secret } },
      { executionId: 'exec_fixture', signal: AbortSignal.timeout(path === 'headers' || path === 'body' ? 150 : 2000), progress() {} }), /DOMAIN_READ_FAILED/);
    assert.equal(logs.at(-1).errorType, expected); assert.equal(logs.at(-1).stage, stage);
    assert.equal(logs.at(-1).outcome, 'failed'); assert.equal(logs.at(-1).executionId, 'exec_fixture');
  }
  const value = await transport.request({ connection: 'fixture', method: 'GET', path: 'ok', query: { private: secret } },
    { executionId: 'exec_fixture', signal: AbortSignal.timeout(2000), progress() {} });
  assert.equal(value.value, secret); assert.equal(logs.at(-1).outcome, 'completed'); assert.equal(logs.at(-1).status, 200);
  assert.ok(!JSON.stringify(logs).includes(secret)); assert.ok(logs.every(entry => !Object.hasOwn(entry, 'url') && !Object.hasOwn(entry, 'body')));
});

test('domain log sink failures cannot change a successful read', async t => {
  const http = createServer((request, response) => response.end('{"ok":true}'));
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  const transport = createDomainTransport({ connections: { fixture: { kind: 'http', url: `http://127.0.0.1:${http.address().port}` } } },
    ['fixture'], undefined, () => { throw new Error('log failure'); });
  assert.deepEqual(await transport.request({ connection: 'fixture', method: 'GET', path: 'ok' },
    { signal: AbortSignal.timeout(2000), progress() {} }), { ok: true });
});

test('bearer credentials normalize surrounding whitespace and redact the actual transmitted token', async t => {
  const secret = 'sample_fixture_token_for_redaction', variable = 'AUTH_TRANSPORT_FIXTURE_TOKEN';
  const previous = process.env[variable];
  t.after(() => { if (previous === undefined) delete process.env[variable]; else process.env[variable] = previous; });
  process.env[variable] = ` \t${secret}\n`;
  let received;
  const http = createServer((request, response) => {
    received = request.headers.authorization;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ reflected: secret, configured: process.env[variable] }));
  });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  const connection = { kind: 'http', url: `http://127.0.0.1:${http.address().port}`, bearerTokenEnv: variable };
  const transport = createDomainTransport({ connections: { fixture: connection } }, ['fixture']);
  const result = await transport.request({ connection: 'fixture', method: 'GET', path: 'ok' },
    { signal: AbortSignal.timeout(2000), progress() {} });
  assert.equal(received, `Bearer ${secret}`);
  assert.deepEqual(result, { reflected: '[REDACTED]', configured: '[REDACTED]' });
  for (const value of [`Bearer ${secret}`, `Internal ${secret}`, `"${secret}"`, `'${secret}'`, `${secret}\nsecond-line`, '  ']) {
    process.env[variable] = value;
    assert.throws(() => connectionHeaders(connection), error => error.code === 'INVALID_TOOL_CREDENTIAL' && !error.message.includes(secret));
  }
});

test('known auth failures produce fixed reason codes while arbitrary response data stays private', async t => {
  const privateText = 'PRIVATE_AUTH_RESPONSE_CONTENT', logs = [];
  const cases = [
    ['missing', 401, { detail: 'Not authenticated' }, 'AUTH_HEADER_REJECTED'],
    ['token', 401, { detail: 'Invalid or expired token' }, 'AUTH_TOKEN_REJECTED'],
    ['key', 401, { detail: 'Invalid or expired API key', secret: privateText }, 'AUTH_API_KEY_VERIFICATION_FAILED'],
    ['forbidden', 403, { detail: 'Forbidden' }, 'AUTH_FORBIDDEN'],
    ['unknown', 401, { detail: privateText }, undefined],
    ['oversized', 401, { detail: 'Invalid or expired API key', secret: privateText.repeat(300) }, undefined],
    ['server', 500, { detail: 'Invalid or expired API key' }, undefined],
  ];
  const http = createServer((request, response) => {
    const [, status, body] = cases.find(([path]) => request.url === '/' + path);
    response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body));
  });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  const transport = createDomainTransport({ connections: { fixture: { kind: 'http', url: `http://127.0.0.1:${http.address().port}` } } },
    ['fixture'], undefined, entry => domainRequestLog(item => logs.push(item), 'soc', entry));
  for (const [path, status, , expected] of cases) {
    await assert.rejects(transport.request({ connection: 'fixture', method: 'GET', path },
      { signal: AbortSignal.timeout(2000), progress() {} }), error => {
      assert.ok(error.message.includes(`HTTP ${status}`));
      assert.ok(!error.message.includes(privateText));
      if (expected) assert.ok(error.message.includes(expected));
      return error.code === 'DOMAIN_READ_FAILED';
    });
    assert.equal(logs.at(-1).httpStatus, status);
    assert.equal(logs.at(-1).errorType, 'HTTP_ERROR');
    assert.equal(logs.at(-1).authReason, expected);
  }
  domainRequestLog(item => logs.push(item), 'soc', { connection: 'fixture', method: 'GET', durationMs: 1,
    stage: 'response_headers', outcome: 'failed', status: 401, authReason: privateText });
  assert.equal(logs.at(-1).authReason, undefined);
  assert.ok(!JSON.stringify(logs).includes(privateText));
});

for (const status of [401, 404, 422]) test(`stalled or malformed HTTP ${status} bodies cannot hold the tool until its full timeout`, async t => {
  const http = createServer((request, response) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.write('{');
    if (request.url === '/malformed') response.end();
  });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  const logs = [];
  const transport = createDomainTransport({ connections: { fixture: { kind: 'http', url: `http://127.0.0.1:${http.address().port}` } } },
    ['fixture'], undefined, entry => logs.push(entry));
  for (const path of ['stalled', 'malformed']) {
    const started = performance.now();
    await assert.rejects(transport.request({ connection: 'fixture', method: 'GET', path },
      { signal: AbortSignal.timeout(5000), progress() {} }), new RegExp(`HTTP ${status}`));
    assert.ok(performance.now() - started < 2000);
    assert.equal(logs.at(-1).errorType, 'HTTP_ERROR');
    assert.equal(logs.at(-1).authReason, undefined);
    assert.equal(logs.at(-1).validationReason, undefined);
  }
});

test('404 distinguishes a missing rule record from generic not-found without exposing its ID or response', async t => {
  const secret = 'PRIVATE_RULE_ID_AND_RESPONSE', logs = [], errors = [];
  const cases = [
    [404, { detail: 'Rule not found: ' + secret }, 'RULE_NOT_FOUND'],
    [404, { detail: 'Not Found' }, 'NOT_FOUND'],
    [404, { detail: secret }, undefined],
    [404, { detail: 'Rule not found: ' + secret.repeat(300) }, undefined],
    [403, { detail: 'Rule not found: ' + secret }, undefined],
  ];
  let requests = 0;
  const http = createServer((request, response) => {
    const [status, body] = cases[requests++];
    response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body));
  });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  const transport = createDomainTransport({ connections: { fixture: { kind: 'http', url: `http://127.0.0.1:${http.address().port}` } } },
    ['fixture'], undefined, entry => domainRequestLog(log => logs.push(log), 'soc', entry));
  for (const [status, , expected] of cases) {
    await assert.rejects(transport.request({ connection: 'fixture', method: 'GET', path: 'api/v1/rules/' + secret },
      { signal: AbortSignal.timeout(2000), progress() { assert.fail('A missing record is unavailable evidence'); } }), error => {
      errors.push(error.message);
      assert.equal(error.code, 'DOMAIN_READ_FAILED');
      if (expected) assert.ok(error.message.includes(expected));
      return true;
    });
    assert.equal(logs.at(-1).notFoundReason, expected); assert.equal(logs.at(-1).httpStatus, status);
  }
  for (const [status, notFoundReason] of [[404, secret], [200, 'RULE_NOT_FOUND']]) {
    domainRequestLog(log => logs.push(log), 'soc', { connection: 'fixture', method: 'GET', durationMs: 1,
      stage: 'response_headers', outcome: 'failed', status, notFoundReason });
    assert.equal(logs.at(-1).notFoundReason, undefined);
  }
  assert.equal(requests, cases.length); assert.ok(!JSON.stringify({ logs, errors }).includes(secret));
});

test('422 exposes only known validation categories, never query values, server messages or input echoes', async t => {
  const privateText = 'PRIVATE_QUERY_AND_API_KEY', logs = [], errors = [];
  const cases = [
    ...['syntax_error', 'validation_error', 'input_missing', 'input_ambiguous'].map(suffix =>
      [422, { detail: { code: `nql_${suffix}`, message: privateText, path: privateText } }, `NQL_${suffix.toUpperCase()}`]),
    [422, { detail: [{ type: 'missing', loc: [privateText], input: privateText, msg: privateText }] }, 'REQUEST_SCHEMA_INVALID'],
    [422, { detail: { code: privateText, message: privateText } }, undefined],
    [422, { detail: { code: 'nql_syntax_error', message: privateText.repeat(500) } }, undefined],
    [500, { detail: { code: 'nql_syntax_error' } }, undefined],
  ];
  let requests = 0;
  const http = createServer((request, response) => {
    const [status, body] = cases[Number(request.url.slice(1))]; requests++;
    response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body));
  });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  const transport = createDomainTransport({ connections: { fixture: { kind: 'http', url: `http://127.0.0.1:${http.address().port}` } } },
    ['fixture'], undefined, entry => domainRequestLog(log => logs.push(log), 'soc', entry));
  for (const [i, [status, , expected]] of cases.entries()) {
    await assert.rejects(transport.request({ connection: 'fixture', method: 'POST', path: String(i), body: { query: privateText } },
      { signal: AbortSignal.timeout(2000), progress() { assert.fail('A rejection is not successful progress'); } }), error => {
      errors.push(error.message);
      assert.equal(error.code, status === 422 ? 'DOMAIN_VALIDATION_FAILED' : 'DOMAIN_READ_FAILED');
      if (status === 422) assert.match(error.message, /no search result was produced/);
      if (expected) assert.ok(error.message.includes(expected));
      return true;
    });
    assert.equal(logs.at(-1).validationReason, expected); assert.equal(logs.at(-1).httpStatus, status);
  }
  assert.equal(requests, cases.length); // No automatic query replay.
  domainRequestLog(log => logs.push(log), 'soc', { connection: 'fixture', method: 'POST', durationMs: 1,
    stage: 'response_headers', outcome: 'failed', status: 422, validationReason: privateText });
  assert.equal(logs.at(-1).validationReason, undefined);
  assert.ok(!JSON.stringify({ logs, errors }).includes(privateText));
});
