#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig, normalizeConfig } from './config.ts';
import { ModelRouter } from './model-router.ts';
import { createHost, loadCatalog } from './host.ts';
import { createHttpProvider } from '../agent-runtime/native/provider.ts';
import { AgentRuntime } from '../agent-runtime/runtime.ts';
import { ID_PATTERN } from '../agent-runtime/profiles.ts';
import { serve } from './server.ts';
import { createLocalClient, createRemoteClient } from './client.ts';
import { chat } from './chat.ts';
import { ownStore } from '../agent-runtime/store.ts';
import { maskSensitiveText, maskSensitiveValue } from '../packages/agent-protocol/sensitive-data.ts';

const help = `pentest-agent — standalone agent host (Node >= 22.19)

Commands:
  serve --config PATH          Run the authenticated persistent HTTP service
  chat                         Wait for requests; no model call while idle (default)
  run --id ID --prompt TEXT     Start or retrieve a task; --agent ROLE runs one role
  continue --id ID --request-id ID --prompt TEXT
                               Explicit follow-up; same request ID reuses its result
  list                         List saved tasks and installed roles, without a model
  inspect --id ID               Read all saved calls/usage, including legacy Pi records
  skills                       List trusted bundled and selected project skills
  models                       List configured models and credential readiness
  doctor                       Validate local configuration; never calls a model

Options:
  --config PATH                JSON config (default: .pentest-agent.json in --cwd)
  --cwd PATH                   Workspace (default: current directory)
  --store PATH                 Task directory (default: ~/.pentest-agent/workspaces/<hash>/tasks)
  --trust-project              Load this workspace's AGENTS.md and configured plugins/skills
  --prompt-file PATH           Read the explicit request from a UTF-8 file
  --id ID                      Stable task ID for run/continue/inspect
  --agent ROLE                 Direct role for run (see list)
  --model ALIAS                Select a configured model for a new run
  --context ID                 Reattach a saved chat context
  --connect URL                Connect chat to an existing HTTP service
  --workspace ID               Registered remote workspace
  --token-env NAME             Environment variable containing the operator token
  --request-id ID               Unique follow-up ID for continue
  --help                       Show this help

Run/continue print one JSON result. Progress goes to stderr. Failed results exit 1;
invalid input/config exits 2; cancellation exits 130. No automatic model retries.
Writes default to the workspace's artifact directory outside the target. Configure
permissions.writeRoots explicitly for source edits. Shell is disabled by default.
API keys are read from the configured environment variable, never a credential file.
In chat use /model, /models, /roles, /role ROLE ALIAS, /thinking LEVEL,
/routing save (local), /new, /status, /cancel, /answer ID JSON, /help or /exit.
/tasks, /skills (local) and /skill:<name> arguments are also supported.
Chat --store is a service directory; run/continue --store remains a task directory.
`;

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: {
    help: { type: 'boolean', short: 'h' }, config: { type: 'string' }, cwd: { type: 'string' }, store: { type: 'string' },
    'trust-project': { type: 'boolean' }, prompt: { type: 'string' }, 'prompt-file': { type: 'string' },
    id: { type: 'string' }, agent: { type: 'string' }, model: { type: 'string' }, 'request-id': { type: 'string' },
    context: { type: 'string' }, connect: { type: 'string' }, workspace: { type: 'string' }, 'token-env': { type: 'string' },
  } });
  if (values.help) { process.stdout.write(help); return 0; }
  const command = positionals[0] ?? 'chat';
  if (positionals.length > 1 || !['chat', 'run', 'continue', 'list', 'inspect', 'skills', 'models', 'doctor', 'serve'].includes(command)) throw new Error('Unknown command; use --help');
  if (command === 'serve') {
    if (!values.config || Object.keys(values).some(key => !['config', 'store'].includes(key))) throw new Error('serve requires --config and accepts optional --store; workspaces and trust belong in the server configuration');
    return serve(resolve(values.config), values.store);
  }
  for (const name of ['connect', 'workspace', 'token-env', 'context'] as const) {
    if (values[name] !== undefined && command !== 'chat') throw new Error(`--${name} is only valid for chat`);
  }
  if (values.context && !ID_PATTERN.test(values.context)) throw new Error('Invalid context ID');
  if (values.connect) {
    if (!values.workspace || !values['token-env'] || Object.keys(values).some(key => !['connect', 'workspace', 'token-env', 'context'].includes(key))) {
      throw new Error('Remote chat requires --connect, --workspace, --token-env and accepts --context; local settings cannot be mixed');
    }
    const client = createRemoteClient({ url: values.connect, workspace: values.workspace, tokenEnv: values['token-env'] });
    try { return await chat(client, { contextId: values.context }); } finally { await client.close(); }
  }
  if (values.workspace || values['token-env']) throw new Error('--workspace and --token-env require --connect');
  if (values.prompt !== undefined && values['prompt-file'] !== undefined) throw new Error('Choose --prompt or --prompt-file');
  for (const id of [values.id, values['request-id']]) if (id !== undefined && !ID_PATTERN.test(id)) throw new Error('Invalid task/request ID');
  if (values.agent && command !== 'run') throw new Error('--agent is only valid for run');
  if (values.model && command !== 'run') throw new Error('--model is only valid for a new run');
  if (values['request-id'] && command !== 'continue') throw new Error('--request-id is only valid for continue');
  const cwd = realpathSync(values.cwd ?? process.cwd());
  const directory = resolve(values.store ?? join(homedir(), '.pentest-agent', 'workspaces', createHash('sha256').update(cwd).digest('hex').slice(0, 20), 'tasks'));
  const print = (value: unknown) => process.stdout.write(JSON.stringify(maskSensitiveValue(value)) + '\n');
  const runtime = new AgentRuntime({ cwd, directory });
  // Archived records must remain inspectable without a provider, trust or config.
  if (command === 'inspect') {
    if (!values.id) throw new Error('inspect requires --id');
    const record = runtime.inspect(values.id);
    if (!record) throw new Error('Unknown task'); print(record); return 0;
  }
  const configPath = resolve(values.config ?? join(cwd, '.pentest-agent.json'));
  if (existsSync(configPath) && !values.config && !values['trust-project']) {
    throw new Error('Project configuration can choose credentials, endpoints and permissions. Select it explicitly with --config PATH or --trust-project');
  }
  const config = existsSync(configPath) ? loadConfig(configPath) : undefined;
  if (values.config && !config) throw new Error('Explicit configuration file is missing');
  if (command === 'list' || command === 'skills') {
    const catalog = await loadCatalog({ cwd, config, trusted: !!values['trust-project'] });
    print(command === 'skills' ? catalog.skills : { directory, packages: catalog.packages, agents: catalog.agents.map(({ name, description, tools }) => ({ name, description, tools })), tasks: runtime.list() });
    return 0;
  }
  if (!config) throw new Error('Create .pentest-agent.json or pass --config; see config.example.json');
  if (command === 'chat') {
    if (values.id) throw new Error('Use --context for service chat. Read older --id chats with inspect and continue; their records are preserved');
    if (values.prompt !== undefined || values['prompt-file'] !== undefined) throw new Error('Use run for a noninteractive request');
    const serviceDirectory = resolve(values.store ?? join(homedir(), '.pentest-agent', 'workspaces', createHash('sha256').update(cwd).digest('hex').slice(0, 20), 'service'));
    const { client, skills } = await createLocalClient({ cwd, directory: serviceDirectory, configPath, config, trusted: !!values['trust-project'] });
    try { return await chat(client, { contextId: values.context, skills }); }
    finally { if (!await client.close()) { process.stderr.write('Shutdown interrupted; inspect persisted executions on restart.\n'); process.exit(1); } }
  }
  if (command === 'doctor' || command === 'models') {
    const catalog = await loadCatalog({ cwd, config, trusted: !!values['trust-project'] });
    const router = new ModelRouter(normalizeConfig(config), catalog.agents);
    if (command === 'models') { print(router.list()); return 0; }
    const selected = router.resolve('assistant');
    const provider = createHttpProvider(selected.config);
    const variable = selected.config.apiKeyEnv ?? (selected.config.protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY');
    const ready = !!selected.config.anonymous || !!process.env[variable];
    print({ configuration: 'valid', provider: provider.identity, credentialsPresent: ready, credentialVariable: variable,
      directory, shellEnabled: !!config.permissions?.allowShell, modelInvoked: false, models: router.list() });
    return ready ? 0 : 1;
  }
  if (!values.id || command === 'continue' && !values['request-id']) throw new Error('Task ID and (for continue) request ID are required');
  const release = ownStore(directory);
  let host;
  try { host = await createHost({ cwd, directory, config, trusted: !!values['trust-project'] }); }
  catch (error) { release(); throw error; }
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.on('SIGINT', abort); process.on('SIGTERM', abort);
  const options = { signal: controller.signal, onProgress: (id: string, event: string) => process.stderr.write(`${id}: ${event}\n`) };
  try {
    const prompt = values.prompt ?? (values['prompt-file'] ? readFileSync(resolve(values['prompt-file']), 'utf8') : '');
    if (!prompt.trim() || prompt.length > 100_000) throw new Error('Request must contain 1–100000 characters');
    const result = command === 'run' ? await host.run(values.id!, prompt, { ...options, modelAlias: values.model }, values.agent)
      : await host.continue(values.id!, values['request-id']!, prompt, options);
    print(result); return controller.signal.aborted ? 130 : result.status === 'completed' ? 0 : 1;
  } finally { process.off('SIGINT', abort); process.off('SIGTERM', abort); try { await host.close(); } finally { release(); } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code; }, error => {
    process.stderr.write(`${maskSensitiveText(error instanceof Error ? error.message : 'Command failed')}\n`); process.exitCode = 2;
  });
}
