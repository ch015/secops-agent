import { createInterface, type Interface } from 'node:readline';
import { ACTIVE, RuntimeError } from '../agent-runtime/execution.ts';
import type { ContextView } from './service.ts';
import { THINKING_LEVELS, type Thinking } from './config.ts';
import { operationKey, type AgentClient, type ExecutionView } from './client.ts';
import { selectModel, terminalText } from './ui/model-selector.ts';
import { maskSensitiveText, maskSensitiveValue } from '../packages/agent-protocol/sensitive-data.ts';

const commands = '/model [별칭], /models, /roles, /role <역할> <별칭|default>, /thinking <수준>, /routing save, /new, /status, /cancel, /answer <입력ID> <JSON>, /tasks, /skills, /exit';

export async function chat(client: AgentClient, options: { contextId?: string; skills?: unknown } = {}): Promise<number> {
  let context: ContextView | undefined = options.contextId ? await client.getContext(options.contextId) : undefined;
  let active: ExecutionView | undefined, readline: Interface | undefined, menuOpen = false, stopping = false, cancelling = false;
  let queued: Promise<void> = Promise.resolve(), exitCode = 0;
  let uncertainRequest = false;
  const controller = new AbortController(), watches = new Set<Promise<void>>(), watchControllers = new Map<string, AbortController>();
  const print = (value: unknown) => process.stdout.write(JSON.stringify(maskSensitiveValue(value)) + '\n');
  const tell = (text: string): void => { process.stderr.write(terminalText(maskSensitiveText(text)) + '\n'); };
  const report = (error: unknown) => tell(error instanceof Error ? error.message : '요청을 처리하지 못했습니다.');
  let end!: () => void;
  const ended = new Promise<void>(resolve => { end = resolve; });
  function stop() { if (stopping) return; stopping = true; controller.abort(); readline?.close(); end(); }
  async function mutate<T>(action: () => Promise<T>): Promise<T> {
    if (uncertainRequest) throw new RuntimeError('RECONNECT_REQUIRED', '접수 결과가 불명확합니다. /tasks로 기록을 확인한 뒤 --context로 재접속하세요.');
    try { return await action(); }
    catch (error) {
      if (error instanceof RuntimeError && ['CONNECTION_LOST', 'INVALID_SERVER_RESPONSE', 'RESPONSE_TOO_LARGE'].includes(error.code)) uncertainRequest = true;
      throw error;
    }
  }
  async function currentExecution() {
    if (active) active = await client.getExecution(active.executionId);
    return active;
  }
  async function idle() {
    const execution = await currentExecution();
    if (execution && ACTIVE.has(execution.status)) throw new RuntimeError('CONTEXT_BUSY', '/status 또는 /cancel을 사용하세요.');
  }
  async function ensureContext(request: { modelAlias?: string; thinking?: Thinking } = {}) {
    if (!context) { context = await mutate(() => client.createContext(request, operationKey())); tell(`Context: ${context.contextId}`); }
    else context = await client.getContext(context.contextId);
    return context;
  }
  function watch(execution: ExecutionView) {
    active = execution;
    if (watchControllers.has(execution.executionId) || !ACTIVE.has(execution.status)) return;
    const watcher = new AbortController(); watchControllers.set(execution.executionId, watcher);
    let updates: Promise<void> = Promise.resolve();
    const promise = client.watch(execution.executionId, event => {
      if (controller.signal.aborted) return;
      tell(`${execution.executionId}: ${event.type}`);
      if (['input.required', 'completed', 'failed', 'cancelled', 'interrupted', 'rejected'].includes(event.type)) {
        updates = updates.then(async () => {
          const result = await client.getExecution(execution.executionId);
          if (active?.executionId === result.executionId) active = result;
          if (!controller.signal.aborted) print(result);
          if (!ACTIVE.has(result.status)) cancelling = false;
        }).catch(report);
      }
    }, AbortSignal.any([controller.signal, watcher.signal])).catch(error => { if (!controller.signal.aborted) report(error); })
      .finally(async () => { await updates; watches.delete(promise); watchControllers.delete(execution.executionId); });
    watches.add(promise);
  }
  async function cancel() {
    const execution = await currentExecution();
    if (!execution || !ACTIVE.has(execution.status)) { tell('취소할 실행이 없습니다.'); return; }
    cancelling = true;
    try { active = await client.cancel(execution.executionId, operationKey()); print(active); }
    catch (error) { cancelling = false; throw error; }
  }
  async function interrupt() {
    if (menuOpen) return; // The selector handles Ctrl-C as Esc.
    if (client.mode === 'remote') { stop(); return; }
    if (cancelling) { process.exit(130); }
    if (active && ACTIVE.has(active.status)) await cancel();
    else { exitCode = 130; stop(); }
  }
  const sigint = () => { void interrupt().catch(report); };
  const sigterm = () => { exitCode = 130; stop(); };

  async function command(line: string) {
    const text = line.trim(); if (!text || stopping) return;
    if (line.length > 100_000) throw new RuntimeError('INVALID_INPUT', '요청은 100000자 이하여야 합니다.');
    const [name, ...args] = text.split(/\s+/);
    if (name === '/exit') { stop(); return; }
    if (name === '/help') { tell(commands); return; }
    if (name === '/models') { print(await client.models()); return; }
    if (name === '/roles') { print(await client.roles(context?.contextId)); return; }
    if (name === '/tasks') { print(await client.executions(context?.contextId)); return; }
    if (name === '/skills') {
      if (!options.skills) throw new RuntimeError('REMOTE_SKILL_LIST_UNAVAILABLE', '원격 스킬은 서버 설정을 확인하세요. /skill:<이름> 호출은 지원합니다.');
      print(options.skills); return;
    }
    if (name === '/status') {
      if (client.mode === 'remote') await client.models();
      if (context) context = await client.getContext(context.contextId);
      print({ mode: client.mode, workspace: client.workspace, connection: 'ready', context: context ?? null, execution: await currentExecution() ?? null }); return;
    }
    if (name === '/cancel') { await cancel(); return; }
    if (name === '/answer') {
      const match = /^\/answer\s+(\S+)\s+([\s\S]+)$/.exec(text);
      if (!match) throw new RuntimeError('INVALID_INPUT', '/answer <입력ID> <JSON>');
      const execution = await currentExecution();
      if (!execution?.inputRequest || execution.status !== 'input_required') throw new RuntimeError('INPUT_NOT_PENDING');
      let answers: unknown;
      try { answers = JSON.parse(match[2]); } catch { throw new RuntimeError('INVALID_INPUT_ANSWER', '응답은 JSON 객체여야 합니다.'); }
      if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new RuntimeError('INVALID_INPUT_ANSWER');
      const result = await mutate(() => client.input(execution.executionId, { inputRequestId: match[1], answers: answers as Record<string, unknown> }, operationKey()));
      print(result); watch(result); return;
    }
    if (name === '/model') {
      if (args.length > 1) throw new RuntimeError('INVALID_INPUT', '/model [별칭]');
      await idle(); let alias: string | undefined = args[0];
      if (!alias) {
        const models = await client.models(), roles = await client.roles();
        const defaultAlias = roles.find(role => role.role === 'assistant')?.model?.alias;
        const current = context?.model.alias ?? defaultAlias;
        if (context) {
          const item = models.find(model => model.alias === context!.model.alias);
          if (item) item.thinking = context.model.thinking;
        }
        if (!process.stdin.isTTY || !process.stderr.isTTY) {
          print({ current: current ?? null, default: defaultAlias ?? null, models }); tell('모델 변경: /model <별칭>'); return;
        }
        menuOpen = true; readline?.close();
        try { alias = await selectModel(models, { current, defaultAlias, signal: controller.signal }); }
        finally { menuOpen = false; if (!stopping) openReadline(); }
        if (!alias) return;
      }
      const target = (await client.models()).find(model => model.alias === alias);
      if (!target) throw new RuntimeError('UNKNOWN_MODEL');
      if (!context) context = await mutate(() => client.createContext({ modelAlias: alias, thinking: target.thinking }, operationKey()));
      else {
        context = await client.getContext(context.contextId);
        // Explicit selection may resolve an updated configuration under the same
        // alias. Only the service may decide the new segment's pinned snapshot.
        context = await mutate(() => client.switchModel(context!.contextId, { modelAlias: alias, thinking: target.thinking, expectedRevision: context!.revision }, operationKey()));
      }
      print(context); return;
    }
    if (name === '/thinking') {
      if (args.length !== 1 || !THINKING_LEVELS.includes(args[0] as Thinking)) throw new RuntimeError('UNSUPPORTED_THINKING');
      await idle(); const current = await ensureContext();
      context = await mutate(() => client.switchModel(current.contextId, { thinking: args[0] as Thinking, expectedRevision: current.revision }, operationKey()));
      print(context); return;
    }
    if (name === '/role') {
      if (args.length !== 2) throw new RuntimeError('INVALID_INPUT', '/role <역할> <별칭|default>');
      await idle(); const current = await ensureContext();
      context = await mutate(() => client.route(current.contextId, { roles: { [args[0]]: args[1] === 'default' ? null : args[1] }, expectedRevision: current.revision }, operationKey()));
      print(context); return;
    }
    if (name === '/routing') {
      if (args.join(' ') !== 'save') throw new RuntimeError('INVALID_INPUT', '/routing save');
      if (!client.saveRouting) throw new RuntimeError('LOCAL_ONLY');
      await idle(); print(await client.saveRouting(await ensureContext())); return;
    }
    if (name === '/new') {
      await idle(); context = await mutate(() => client.createContext({}, operationKey())); active = undefined; print(context); return;
    }
    if (text.startsWith('/') && !text.startsWith('/skill:')) throw new RuntimeError('UNKNOWN_COMMAND', '/help');
    await idle();
    if (!context && active) context = await client.getContext(active.contextId);
    if (context) context = await client.getContext(context.contextId);
    // A crash continuation is explicit in the persisted request; never replay it.
    const result = await mutate(() => client.submit({ message: line, ...(context ? { contextId: context.contextId, contextRevision: context.revision } : {}),
      ...(active?.status === 'interrupted' ? { continuesExecutionId: active.executionId } : {}) }, operationKey()));
    print(result); watch(result); context = await client.getContext(result.contextId);
  }
  function openReadline() {
    readline = createInterface({ input: process.stdin, output: process.stderr, terminal: !!process.stdin.isTTY && !!process.stderr.isTTY });
    readline.on('line', line => { queued = queued.then(() => command(line)).catch(report); });
    readline.on('SIGINT', sigint);
    readline.once('close', () => { if (!menuOpen && !stopping) void queued.finally(stop); });
  }
  process.on('SIGINT', sigint); process.on('SIGTERM', sigterm);
  try {
    if (context) {
      const history = await client.executions(context.contextId);
      active = history.sort((a, b) => b.contextRevision - a.contextRevision)[0];
      if (active) watch(active);
    }
    tell(`Waiting for requests. ${client.mode} · ${client.workspace}${context ? ` · ${context.contextId}` : ''}`);
    tell(commands); openReadline(); await ended; await queued;
    return exitCode;
  } finally {
    controller.abort(); readline?.close(); process.off('SIGINT', sigint); process.off('SIGTERM', sigterm);
    await Promise.allSettled(watches);
  }
}
