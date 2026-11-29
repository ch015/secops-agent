// Adapted from Pi v1.1.0 model-selector.ts and model-search.ts at
// abe508e1b89912adde45528136c3221eb69acdd7 (paths in docs/pi-decoupling.md).
// Copyright (c) 2025 Mario Zechner. MIT: ../../docs/licenses/pi-MIT.txt
import { emitKeypressEvents, type Key } from 'node:readline';
import type { ReadStream, WriteStream } from 'node:tty';
import type { ModelRouter } from '../model-router.ts';
import { fuzzyFilter } from './fuzzy.ts';

export type ModelItem = ReturnType<ModelRouter['list']>[number];
export function terminalText(value: string): string {
  return value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '');
}

/** Pi's ordering, fuzzy ranking, filter reset and wraparound, without its runtime. */
export class ModelSelector {
  readonly items: ModelItem[];
  readonly current?: string;
  readonly defaultAlias?: string;
  filtered: ModelItem[];
  query = '';
  selectedIndex = 0;
  constructor(items: ModelItem[], current?: string, defaultAlias?: string) {
    this.current = current; this.defaultAlias = defaultAlias;
    this.items = [...items].sort((a, b) => Number(b.alias === current) - Number(a.alias === current)
      || Number(b.alias === defaultAlias) - Number(a.alias === defaultAlias) || a.provider.localeCompare(b.provider));
    this.filtered = this.items;
  }
  filter(query: string): void {
    this.query = terminalText(query).slice(0, 256);
    const filtered = fuzzyFilter(this.items, this.query, item =>
      `${item.provider} ${item.provider}/${item.id} ${item.provider} ${item.id} ${item.alias}${item.alias === this.defaultAlias ? ' default' : ''}`);
    const normalized = this.query.trim().toLowerCase();
    this.filtered = normalized && 'default'.startsWith(normalized)
      ? [...this.items.filter(item => item.alias === this.defaultAlias), ...filtered.filter(item => item.alias !== this.defaultAlias)] : filtered;
    this.selectedIndex = this.query ? 0 : Math.min(this.selectedIndex, Math.max(0, this.filtered.length - 1));
  }
  move(delta: number): void {
    if (this.filtered.length) this.selectedIndex = (this.selectedIndex + delta + this.filtered.length) % this.filtered.length;
  }
  get selected(): ModelItem | undefined { return this.filtered[this.selectedIndex]; }
  lines(maxVisible = 10): string[] {
    const start = Math.max(0, Math.min(this.selectedIndex - Math.floor(maxVisible / 2), this.filtered.length - maxVisible));
    return this.filtered.slice(start, start + maxVisible).map((item, index) => terminalText(
      `${start + index === this.selectedIndex ? '→' : ' '} ${item.alias === this.current ? '✓' : ' '} ${item.alias} · ${item.id} [${item.provider}] · ${item.thinking} · ${item.credentialsPresent ? '인증 준비됨' : '인증 필요'}${item.alias === this.defaultAlias ? ' · default' : ''}`));
  }
}

// A conservative cell bound avoids wrapping wide Unicode into the next menu row.
function fit(text: string, columns: number): string {
  let result = '', width = 0;
  for (const character of terminalText(text)) {
    width += character.codePointAt(0)! > 0x7e ? 2 : 1;
    if (width > Math.max(1, columns - 1)) break;
    result += character;
  }
  return result;
}

/** The caller suspends its line editor. All terminal control stays on stderr. */
export async function selectModel(items: ModelItem[], options: {
  current?: string; defaultAlias?: string; input?: ReadStream; output?: WriteStream; signal?: AbortSignal;
} = {}): Promise<string | undefined> {
  const input = options.input ?? process.stdin, output = options.output ?? process.stderr;
  if (!input.isTTY || !output.isTTY || options.signal?.aborted) return undefined;
  const selector = new ModelSelector(items, options.current, options.defaultAlias), wasRaw = input.isRaw, wasPaused = input.isPaused();
  emitKeypressEvents(input);
  return new Promise<string | undefined>((resolve, reject) => {
    let settled = false;
    const render = () => {
      const rows = Math.max(1, Math.min(10, (output.rows || 24) - 6));
      const lines = ['모델 선택 · ↑/↓ 이동 · Enter 선택 · Esc 취소', `검색: ${selector.query}`, '',
        ...(selector.filtered.length ? selector.lines(rows) : ['일치하는 모델이 없습니다.']),
        `(${selector.filtered.length ? selector.selectedIndex + 1 : 0}/${selector.filtered.length})`];
      output.write('\x1b[H\x1b[2J' + lines.map(line => fit(line, output.columns || 80)).join('\r\n'));
    };
    const finish = (value?: string, error?: Error) => {
      if (settled) return; settled = true;
      input.off('keypress', keypress); input.off('end', cancel); input.off('error', fail); output.off('resize', render);
      options.signal?.removeEventListener('abort', cancel);
      input.setRawMode(wasRaw); if (wasPaused) input.pause();
      output.write('\x1b[?25h\x1b[?1049l');
      if (error) reject(error); else resolve(value);
    };
    const cancel = () => finish(), fail = (error: Error) => finish(undefined, error);
    const keypress = (text: string | undefined, key: Key) => {
      if (key.name === 'escape' || key.ctrl && ['c', 'd'].includes(key.name ?? '')) return cancel();
      if (key.name === 'up' || key.ctrl && key.name === 'p') selector.move(-1);
      else if (key.name === 'down' || key.ctrl && key.name === 'n') selector.move(1);
      else if (key.name === 'return') { if (selector.selected) finish(selector.selected.alias); return; }
      else if (key.ctrl && key.name === 'u') selector.filter('');
      else if (key.name === 'backspace') selector.filter(Array.from(selector.query).slice(0, -1).join(''));
      else if (!key.ctrl && !key.meta && text && !text.includes('\x1b')) selector.filter(selector.query + text);
      render();
    };
    input.on('keypress', keypress); input.once('end', cancel); input.once('error', fail); output.on('resize', render);
    options.signal?.addEventListener('abort', cancel, { once: true });
    input.setRawMode(true); input.resume(); output.write('\x1b[?1049h\x1b[?25l'); render();
  });
}
