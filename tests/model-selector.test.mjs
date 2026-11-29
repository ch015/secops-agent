import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ModelSelector, selectModel } from '../agent-host/ui/model-selector.ts';
import { fuzzyMatch } from '../agent-host/ui/fuzzy.ts';

const item = (alias, provider = 'direct', id = alias) => ({ alias, provider, id, protocol: 'openai-chat',
  thinking: 'off', supportedThinking: ['off'], supportsTools: true, credentialsPresent: true, capabilityVerified: false });

test('vendored Pi fuzzy source matches the reviewed commit and ships its MIT notice', () => {
  const source = readFileSync(new URL('../agent-host/ui/fuzzy.ts', import.meta.url), 'utf8').split('\n').slice(3).join('\n');
  const provenance = JSON.parse(readFileSync(new URL('../agent-host/ui/pi-provenance.json', import.meta.url)));
  assert.equal(createHash('sha256').update(source).digest('hex'), provenance.sources[0].sha256);
  assert.equal(provenance.commit, 'abe508e1b89912adde45528136c3221eb69acdd7');
  assert.match(readFileSync(new URL('../docs/licenses/pi-MIT.txt', import.meta.url), 'utf8'), /Copyright \(c\) 2025 Mario Zechner/);
});

test('Pi selector keeps current/default ordering, provider-aware fuzzy ranking, wraparound and filter reset', () => {
  const selector = new ModelSelector([item('alpha-1'), item('alpha-2'), item('alpha-3'), item('beta')], 'alpha-1', 'beta');
  assert.deepEqual(selector.filtered.map(item => item.alias), ['alpha-1', 'beta', 'alpha-2', 'alpha-3']);
  selector.move(-1); assert.equal(selector.selected.alias, 'alpha-3');
  selector.move(1); assert.equal(selector.selected.alias, 'alpha-1');
  selector.move(1); selector.move(1);
  // Pi regression #7209: a new query highlights the best match, not the old row.
  selector.filter('alpha'); assert.equal(selector.selected.alias, 'alpha-1'); assert.equal(selector.filtered.length, 3);
  selector.filter('def'); assert.equal(selector.selected.alias, 'beta');
  selector.filter('no-match'); assert.equal(selector.selected, undefined); selector.move(1);
  const providers = new ModelSelector([item('proxy', 'openrouter', 'openai/gpt-5'), item('native', 'openai', 'gpt-5')]);
  providers.filter('openai/gpt-5'); assert.equal(providers.selected.alias, 'native');
  assert.equal(fuzzyMatch('5gpt', 'gpt-5').matches, true);
  const hostile = new ModelSelector([item('safe', 'fixture', '\x1b[31munsafe\nname')]);
  assert.doesNotMatch(hostile.lines().join(''), /[\x1b\n]/);
});

function terminal() {
  const input = new PassThrough(), output = new PassThrough(); let text = '';
  input.isTTY = output.isTTY = true; input.isRaw = false;
  input.setRawMode = value => { input.isRaw = value; }; output.columns = 100; output.rows = 24;
  output.on('data', part => { text += part; }); input.pause();
  return { input, output, text: () => text };
}
test('TTY search/Enter/Esc and abort restore the terminal without touching stdout', async () => {
  const tty = terminal(), options = { input: tty.input, output: tty.output, current: 'alpha' };
  const choice = selectModel([item('alpha'), item('beta')], options);
  tty.input.write('beta\r'); assert.equal(await choice, 'beta');
  assert.equal(tty.input.isRaw, false); assert.equal(tty.input.isPaused(), true);
  assert.match(tty.text(), /모델 선택/); assert.ok(tty.text().endsWith('\x1b[?25h\x1b[?1049l'));
  assert.equal(tty.input.listenerCount('keypress'), 0);
  const cancelled = selectModel([item('alpha')], options); tty.input.emit('keypress', '\x1b', { name: 'escape' });
  assert.equal(await cancelled, undefined);
  const abort = new AbortController(), pending = selectModel([], { ...options, signal: abort.signal }); abort.abort();
  assert.equal(await pending, undefined); assert.equal(tty.input.isRaw, false); assert.equal(tty.output.listenerCount('resize'), 0);
  tty.output.isTTY = false;
  assert.equal(await selectModel([item('alpha')], options), undefined);
});
