import { createHash } from 'node:crypto';
import { EXECUTION_POLICY_KEYS, validateExecutionPolicy, type AgentProfile, type ResolvedExecutionPolicy, type ExecutionPolicy } from '../agent-runtime/profiles.ts';
import { createHttpProvider, type ProviderConfig } from '../agent-runtime/native/provider.ts';
import type { Provider } from '../agent-runtime/native/types.ts';
import { ConfigError, modelProviderConfig, validateConfig, validateThinking, type NormalizedConfig, type Thinking } from './config.ts';

export type RoutingSource = 'request' | 'context-role' | 'workspace-role' | 'workspace-default';
export interface ModelSnapshot {
  alias: string;
  provider: string;
  config: ProviderConfig;
  thinking: Thinking;
  supportsTools: boolean;
  supportedThinking: Thinking[];
  routingSource: RoutingSource;
  configHash: string;
}
export interface RoutingContext {
  roles?: Record<string, string>;
  allowedModels?: string[];
  allowModelOverride?: boolean;
}
export type ProviderFactory = (config: ProviderConfig, snapshot: ModelSnapshot) => Provider;

export class ModelRouter {
  readonly config: NormalizedConfig;
  private readonly roleNames: Set<string>;
  private readonly factory: ProviderFactory;
  private readonly providers = new Map<string, Provider>();

  constructor(config: NormalizedConfig, profiles: AgentProfile[], factory?: ProviderFactory) {
    this.config = structuredClone(config);
    this.roleNames = new Set(['assistant', ...profiles.map(profile => profile.name)]);
    this.factory = factory ?? (config => createHttpProvider(config));
    for (const role of [...Object.keys(config.routing.roles), ...Object.keys(config.execution.roles)]) this.assertRole(role);
  }
  assertRole(role: string): void {
    if (!this.roleNames.has(role)) throw new ConfigError('UNKNOWN_ROLE', `Unknown role: ${role}`);
  }
  resolve(role: string, options: RoutingContext & { modelAlias?: string; thinking?: Thinking } = {}): ModelSnapshot {
    this.assertRole(role);
    for (const [name, alias] of Object.entries(options.roles ?? {})) { this.assertRole(name); this.assertAlias(alias); }
    if ((options.modelAlias !== undefined || options.thinking !== undefined) && options.allowModelOverride === false) {
      throw new ConfigError('MODEL_OVERRIDE_DENIED', 'Model override is not allowed');
    }
    const contextAlias = options.roles && Object.hasOwn(options.roles, role) ? options.roles[role] : undefined;
    const configuredAlias = Object.hasOwn(this.config.routing.roles, role) ? this.config.routing.roles[role] : undefined;
    const alias = options.modelAlias ?? contextAlias ?? configuredAlias ?? this.config.routing.default;
    this.assertAlias(alias);
    if (options.allowedModels && !options.allowedModels.includes(alias)) throw new ConfigError('MODEL_NOT_ALLOWED', `Model is not allowed: ${alias}`);
    const definition = this.config.models[alias], config = modelProviderConfig(this.config.providers, definition);
    const thinking = options.thinking ?? definition.thinking ?? 'off';
    validateThinking(config.protocol, thinking);
    if (!definition.supportedThinking.includes(thinking)) throw new ConfigError('UNSUPPORTED_THINKING', `Unsupported thinking for ${alias}: ${thinking}`);
    const routingSource: RoutingSource = options.modelAlias !== undefined ? 'request' : contextAlias !== undefined ? 'context-role'
      : configuredAlias !== undefined ? 'workspace-role' : 'workspace-default';
    const snapshot = { alias, provider: definition.provider, config, thinking, supportsTools: definition.supportsTools,
      supportedThinking: [...definition.supportedThinking], routingSource };
    const configHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    return structuredClone({ ...snapshot, configHash });
  }
  private assertAlias(alias: string): void {
    if (!Object.hasOwn(this.config.models, alias)) throw new ConfigError('UNKNOWN_MODEL', `Unknown model alias: ${alias}`);
  }
  restore(value: object, options: RoutingContext = {}): ModelSnapshot {
    const snapshot = structuredClone(value) as ModelSnapshot;
    const { configHash, ...binding } = snapshot;
    if (typeof snapshot.alias !== 'string' || typeof snapshot.provider !== 'string'
      || typeof snapshot.supportsTools !== 'boolean' || !Array.isArray(snapshot.supportedThinking)
      || !['request', 'context-role', 'workspace-role', 'workspace-default'].includes(snapshot.routingSource)
      || typeof configHash !== 'string' || createHash('sha256').update(JSON.stringify(binding)).digest('hex') !== configHash) {
      throw new ConfigError('INVALID_SNAPSHOT', 'Saved model snapshot is invalid');
    }
    validateConfig({ provider: snapshot.config, thinking: snapshot.thinking });
    if (!snapshot.supportedThinking.includes(snapshot.thinking)) throw new ConfigError('INVALID_SNAPSHOT', 'Saved thinking is unsupported');
    if (options.allowedModels && !options.allowedModels.includes(snapshot.alias)) throw new ConfigError('MODEL_NOT_ALLOWED', `Model is not allowed: ${snapshot.alias}`);
    return snapshot;
  }
  getProvider(snapshot: ModelSnapshot): Provider {
    const key = JSON.stringify(snapshot.config);
    let provider = this.providers.get(key);
    if (!provider) { provider = this.factory(structuredClone(snapshot.config), structuredClone(snapshot)); this.providers.set(key, provider); }
    return provider;
  }
  list(options: { allowedModels?: string[]; env?: NodeJS.ProcessEnv } = {}) {
    return Object.entries(this.config.models).filter(([alias]) => !options.allowedModels || options.allowedModels.includes(alias)).map(([alias, definition]) => {
      const connection = this.config.providers[definition.provider];
      const variable = connection.apiKeyEnv ?? (connection.protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY');
      return { alias, provider: definition.provider, id: definition.model, protocol: connection.protocol,
        thinking: definition.thinking ?? 'off', supportedThinking: [...definition.supportedThinking], supportsTools: definition.supportsTools,
        credentialsPresent: !!connection.anonymous || !!(options.env ?? process.env)[variable], capabilityVerified: false };
    });
  }
  policy(profile: Pick<AgentProfile, 'name' | 'execution'>, skill: ExecutionPolicy = {}): ResolvedExecutionPolicy {
    this.assertRole(profile.name);
    validateExecutionPolicy(skill);
    if (profile.execution !== undefined) validateExecutionPolicy(profile.execution);
    const configured = Object.hasOwn(this.config.execution.roles, profile.name) ? this.config.execution.roles[profile.name] : {};
    const result = {} as ResolvedExecutionPolicy;
    for (const key of EXECUTION_POLICY_KEYS) {
      const value = configured[key] ?? profile.execution?.[key] ?? this.config.execution[key];
      const bounded = Math.min(value ?? Infinity, this.config.execution[key] ?? Infinity, skill[key] ?? Infinity);
      if (Number.isFinite(bounded)) result[key] = bounded;
    }
    return result;
  }
}
