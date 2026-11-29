import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bodyHash } from '../agent-runtime/execution.ts';
import { ID_PATTERN, profileSkillSources, snapshotProfile, validateProfiles } from '../agent-runtime/profiles.ts';
import { discoverSkills, sourceForSkill } from '../agent-runtime/skills.ts';
import type { AgentPlugin } from '../agent-runtime/plugin.ts';
import { ConfigError, resolvePaths, type SharedConfig } from './config.ts';
import type { DomainRequestObservation } from './connectors/domain-http.ts';

// Assembly belongs to the host. Unselected modules are never imported or read.
const bundled = {
  'dev-agents': new URL('../packages/dev-agents/plugin.ts', import.meta.url),
  'pen-agent': new URL('../packages/pen-agent/plugin.ts', import.meta.url),
};

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const key of Reflect.ownKeys(value)) freeze((value as Record<PropertyKey, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

function snapshotPlugin(value: unknown, source: string): AgentPlugin {
  const { extensions, ...definition } = value as AgentPlugin;
  const plugin = { ...structuredClone(definition), ...(extensions ? { extensions } : {}) } as AgentPlugin;
  if (!plugin || typeof plugin.name !== 'string' || !ID_PATTERN.test(plugin.name) || !Array.isArray(plugin.agents)) throw new Error(`Invalid agent plugin: ${source}`);
  for (const key of ['skillDirectories', 'readRoots'] as const) {
    if (plugin[key] !== undefined && (!Array.isArray(plugin[key]) || plugin[key]!.some(path => typeof path !== 'string' || !path.trim()))) throw new Error(`Invalid plugin ${key}: ${source}`);
  }
  validateProfiles(plugin.agents);
  return plugin;
}

export async function loadCatalog(options: { cwd: string; trusted: boolean; config?: SharedConfig; approvedConnections?: string[];
  observeRequest?: (entry: DomainRequestObservation) => void }) {
  const cwd = realpathSync(options.cwd), config = structuredClone(options.config ?? {});
  const selected = config.packages ?? ['dev-agents', 'pen-agent'];
  if (!Array.isArray(selected) || selected.some(name => typeof name !== 'string' || !Object.hasOwn(bundled, name)) || new Set(selected).size !== selected.length) {
    throw new ConfigError('INVALID_PACKAGES', `Choose unique bundled package names: ${Object.keys(bundled).join(', ')}`);
  }
  const custom = config.plugins ?? [], extraSkills = config.skillDirectories ?? [];
  if ((custom.length || extraSkills.length) && !options.trusted) throw new Error('Project plugins/skills require --trust-project');
  const plugins: AgentPlugin[] = [];
  for (const name of selected) {
    const url = bundled[name as keyof typeof bundled];
    const module = await import(url.href);
    const definition = module.default;
    const plugin = snapshotPlugin(definition, url.href);
    if (plugin.name !== name) throw new Error(`Bundled package name mismatch: ${name}`);
    plugins.push(plugin);
  }
  for (const path of resolvePaths(custom, cwd)) plugins.push(snapshotPlugin((await import(pathToFileURL(realpathSync(path)).href)).default, path));
  if (new Set(plugins.map(plugin => plugin.name)).size !== plugins.length) throw new Error('Duplicate plugin names');
  const agents = validateProfiles(plugins.flatMap(plugin => plugin.agents)).map(snapshotProfile);
  if (agents.some(agent => agent.name === 'assistant')) throw new Error('The assistant role name is reserved for the host');
  const extensions = new Map<string, NonNullable<AgentPlugin['extensions']>[string]>();
  for (const plugin of plugins) for (const [role, extension] of Object.entries(plugin.extensions ?? {})) {
    if (!plugin.agents.some(agent => agent.name === role) || extensions.has(role)) throw new Error('Invalid role extension');
    if (extension.guard && Object.hasOwn(extension.guard, 'limits')) throw new Error('Guard limits must move to the role execution policy');
    if (extension.budgetScope !== undefined && !['execution', 'conversation'].includes(extension.budgetScope)) throw new Error('Invalid extension budget scope');
    if (new Set(extension.tools.map(tool => tool.name)).size !== extension.tools.length) throw new Error('Duplicate role tools');
    for (const connection of extension.connections ?? []) if (options.approvedConnections && !options.approvedConnections.includes(connection)) throw new Error(`Connection is not approved: ${connection}`);
    extensions.set(role, freeze(extension));
  }
  const skills = discoverSkills(resolvePaths([...plugins.flatMap(plugin => plugin.skillDirectories ?? []), ...extraSkills], cwd), true);
  const sources: Record<string, string> = Object.create(null);
  const remember = (path: string, source: string) => {
    const file = realpathSync(path);
    if (Object.hasOwn(sources, file) && sources[file] !== source) throw new Error(`Skill changed during startup: ${path}`);
    sources[file] = source;
  };
  for (const agent of agents) for (const [path, source] of Object.entries(profileSkillSources(agent))) remember(path, source);
  for (const skill of skills) remember(skill.filePath, sourceForSkill(skill));
  let instructions = '';
  const path = join(cwd, 'AGENTS.md');
  if (options.trusted && existsSync(path)) {
    if (realpathSync(path) !== path || !statSync(path).isFile() || statSync(path).size > 256_000) throw new Error('Project instructions must be a bounded, non-symlink file');
    const source = readFileSync(path, 'utf8');
    instructions = `Trusted project instructions (${path}):\n${source}`;
    remember(path, source);
  }
  const catalog = { packages: plugins.map(plugin => plugin.name), agents, skills, instructions,
    readRoots: plugins.flatMap(plugin => plugin.readRoots ?? []).map(path => resolve(cwd, path)), sources };
  const bindings = [...extensions].map(([role, extension]) => ({ role, binding: extension.guard?.binding,
    budgetScope: extension.budgetScope, connections: extension.connections,
    tools: extension.tools.map(({ name, description, parameters, binding, policy, requiresCaller, parallelSafe }) => ({ name, description, parameters, binding, policy, requiresCaller, parallelSafe })) }));
  return freeze({ ...catalog, extensions, hash: bodyHash(bindings.length ? { ...catalog, extensions: bindings } : catalog) });
}

export type Catalog = Awaited<ReturnType<typeof loadCatalog>>;
