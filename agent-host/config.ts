import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { Ajv } from 'ajv';
import { createHttpProvider, type ProviderConfig } from '../agent-runtime/native/provider.ts';
import type { ExecutionPolicy, ResolvedExecutionPolicy } from '../agent-runtime/profiles.ts';
import { toolSettingsProperties, type ToolSettings } from './tool-config.ts';

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Thinking = typeof THINKING_LEVELS[number];
export const MODEL_ALIAS = /^[a-z][a-z0-9-]{0,63}$/;
export interface SharedConfig extends ToolSettings {
  /** Bundled packages selected once at startup. */
  packages?: string[];
  plugins?: string[];
  skillDirectories?: string[];
  permissions?: { readRoots?: string[]; writeRoots?: string[]; allowShell?: boolean; shellTimeoutMs?: number };
}
export interface LegacyConfig extends SharedConfig {
  provider: ProviderConfig;
  thinking?: Thinking;
  concurrency?: number;
  maxTurns?: number;
  idleTimeoutMs?: number;
  schemaVersion?: never;
}
export type ProviderConnection = Pick<ProviderConfig, 'protocol' | 'baseUrl' | 'apiKeyEnv' | 'anonymous'>;
export interface ModelDefinition {
  provider: string;
  model: string;
  thinking?: Thinking;
  supportedThinking: Thinking[];
  supportsTools: boolean;
  maxTokens?: number;
  timeoutMs?: number;
  promptCaching?: ProviderConfig['promptCaching'];
  prices?: ProviderConfig['prices'];
}
export interface MultiModelConfig extends SharedConfig {
  schemaVersion: 2;
  providers: Record<string, ProviderConnection>;
  models: Record<string, ModelDefinition>;
  routing: { default: string; roles?: Record<string, string> };
  execution?: ExecutionPolicy & { delegateConcurrency?: number; roles?: Record<string, ExecutionPolicy> };
}
export type HostConfig = LegacyConfig | MultiModelConfig;
export interface NormalizedConfig extends SharedConfig {
  legacy: boolean;
  providers: Record<string, ProviderConnection>;
  models: Record<string, ModelDefinition>;
  routing: { default: string; roles: Record<string, string> };
  execution: ResolvedExecutionPolicy & { delegateConcurrency: number; roles: Record<string, ExecutionPolicy> };
}

export class ConfigError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(`${code}: ${message}`); this.code = code; }
}
const positive = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const milliseconds = { type: 'integer', minimum: 1, maximum: 2_147_483_647 };
const paths = { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true };
const price = { type: 'number', minimum: 0 };
const prices = { type: 'object', additionalProperties: false, required: ['input', 'output'], properties: {
  input: price, output: price, cacheRead: price, cacheWrite: price,
} };
const thinking = { enum: [...THINKING_LEVELS] };
const connection = {
  protocol: { enum: ['openai-chat', 'openai-responses', 'anthropic'] },
  baseUrl: { type: 'string', minLength: 1 },
  apiKeyEnv: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' },
  anonymous: { type: 'boolean' },
};
const modelOptions = { maxTokens: positive, timeoutMs: milliseconds, prices, promptCaching: { enum: ['ephemeral'] } };
export const executionPolicySchema = { type: 'object', additionalProperties: false, properties: {
  maxTurns: positive, idleTimeoutMs: milliseconds, executionTimeoutMs: milliseconds,
  maxToolRequests: positive, maxTotalTokens: positive, maxConcurrentTools: { type: 'integer', minimum: 1, maximum: 32 },
  maxCorrections: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, noProgressTurns: positive,
} };
const shared = {
  ...toolSettingsProperties,
  packages: paths, plugins: paths, skillDirectories: paths,
  permissions: { type: 'object', additionalProperties: false, properties: {
    readRoots: paths, writeRoots: paths, allowShell: { type: 'boolean' }, shellTimeoutMs: milliseconds,
  } },
};
const alias = { type: 'string', pattern: MODEL_ALIAS.source, not: { const: 'default' } };
const roleNames = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$' };
const legacySchema = {
  type: 'object', additionalProperties: false, required: ['provider'], properties: {
    ...shared,
    provider: { type: 'object', additionalProperties: false, required: ['protocol', 'model'], properties: {
      ...connection, model: { type: 'string', minLength: 1 }, ...modelOptions,
    } },
    thinking, concurrency: { type: 'integer', minimum: 1, maximum: 12 }, maxTurns: positive, idleTimeoutMs: milliseconds,
  },
};
const v2Schema = {
  type: 'object', additionalProperties: false, required: ['schemaVersion', 'providers', 'models', 'routing'], properties: {
    ...shared, schemaVersion: { const: 2 },
    providers: { type: 'object', minProperties: 1, propertyNames: alias, additionalProperties: {
      type: 'object', additionalProperties: false, required: ['protocol'], properties: connection,
    } },
    models: { type: 'object', minProperties: 1, propertyNames: alias, additionalProperties: {
      type: 'object', additionalProperties: false, required: ['provider', 'model', 'supportedThinking', 'supportsTools'], properties: {
        provider: alias, model: { type: 'string', minLength: 1 }, thinking,
        supportedThinking: { type: 'array', minItems: 1, uniqueItems: true, items: thinking },
        supportsTools: { type: 'boolean' }, ...modelOptions,
      },
    } },
    routing: { type: 'object', additionalProperties: false, required: ['default'], properties: {
      default: alias, roles: { type: 'object', propertyNames: roleNames, additionalProperties: alias },
    } },
    execution: { type: 'object', additionalProperties: false, properties: {
      ...executionPolicySchema.properties,
      delegateConcurrency: { type: 'integer', minimum: 1, maximum: 12 },
      roles: { type: 'object', propertyNames: roleNames, additionalProperties: executionPolicySchema },
    } },
  },
};
const ajv = new Ajv({ strict: true, allErrors: false });
const legacyValidate = ajv.compile<LegacyConfig>(legacySchema), multiValidate = ajv.compile<MultiModelConfig>(v2Schema);

export function validateThinking(protocol: ProviderConfig['protocol'], value: string): void {
  if (!THINKING_LEVELS.includes(value as Thinking) || protocol === 'anthropic' && !['off', 'low', 'medium', 'high', 'max'].includes(value)) {
    throw new ConfigError('UNSUPPORTED_THINKING', `Unsupported ${protocol} thinking level: ${value}`);
  }
}

export function validateConfig(value: unknown): HostConfig {
  const raw = value as Record<string, unknown> | null;
  const multi = !!raw && ['schemaVersion', 'providers', 'models', 'routing', 'execution'].some(key => Object.hasOwn(raw, key));
  if (multi && raw && ['provider', 'thinking', 'concurrency', 'maxTurns', 'idleTimeoutMs'].some(key => Object.hasOwn(raw, key))) {
    throw new ConfigError('CONFIG_FORMAT_CONFLICT', 'Invalid configuration: legacy and schemaVersion 2 fields cannot be mixed');
  }
  const validate = multi ? multiValidate : legacyValidate;
  if (!validate(value)) throw new ConfigError('INVALID_CONFIG', `Invalid configuration: ${ajv.errorsText(validate.errors)}`);
  const config = value as HostConfig;
  if (config.schemaVersion === 2) {
    for (const [name, model] of Object.entries(config.models)) {
      const provider = Object.hasOwn(config.providers, model.provider) ? config.providers[model.provider] : undefined;
      if (!provider) throw new ConfigError('UNKNOWN_PROVIDER', `Model ${name} references ${model.provider}`);
      if (!model.model.trim()) throw new ConfigError('INVALID_CONFIG', `Empty model ID: ${name}`);
      for (const level of model.supportedThinking) validateThinking(provider.protocol, level);
      if (!model.supportedThinking.includes(model.thinking ?? 'off')) throw new ConfigError('UNSUPPORTED_THINKING', `Default thinking is not supported by ${name}`);
      createHttpProvider(modelProviderConfig(config.providers, model));
    }
    for (const name of [config.routing.default, ...Object.values(config.routing.roles ?? {})]) {
      if (!Object.hasOwn(config.models, name)) throw new ConfigError('UNKNOWN_MODEL', `Unknown model alias: ${name}`);
    }
  } else {
    validateThinking(config.provider.protocol, config.thinking ?? 'off');
    createHttpProvider(config.provider);
  }
  const providers = config.schemaVersion === 2 ? Object.values(config.providers) : [config.provider];
  const modelCredentials = new Set(providers.filter(provider => !provider.anonymous).map(provider => provider.apiKeyEnv ?? (provider.protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY')));
  for (const connection of Object.values(config.connections ?? {})) {
    const variables = connection.kind === 'local' || connection.kind === 'mcp-stdio' ? Object.values(connection.env ?? {})
      : [...Object.values((connection as import('./tool-config.ts').HttpConnection).headersEnv ?? {}), (connection as import('./tool-config.ts').HttpConnection).bearerTokenEnv];
    if (variables.some(variable => variable && modelCredentials.has(variable))) throw new ConfigError('SHARED_CREDENTIAL_DENIED', 'Model and tool connections must use separate credential references');
  }
  return config;
}

export function modelProviderConfig(providers: Record<string, ProviderConnection>, model: ModelDefinition): ProviderConfig {
  const provider = Object.hasOwn(providers, model.provider) ? providers[model.provider] : undefined;
  if (!provider) throw new ConfigError('UNKNOWN_PROVIDER', `Unknown provider: ${model.provider}`);
  return { ...provider, model: model.model, ...Object.fromEntries(
    (['maxTokens', 'timeoutMs', 'prices', 'promptCaching'] as const).filter(key => model[key] !== undefined).map(key => [key, model[key]])),
  };
}

export function normalizeConfig(input: HostConfig): NormalizedConfig {
  const config = structuredClone(validateConfig(input));
  const sharedConfig = { packages: config.packages, plugins: config.plugins, skillDirectories: config.skillDirectories, permissions: config.permissions,
    connections: config.connections, tools: config.tools };
  if (config.schemaVersion === 2) return {
    ...sharedConfig, legacy: false, providers: config.providers, models: config.models,
    routing: { default: config.routing.default, roles: config.routing.roles ?? {} },
    execution: { ...config.execution, delegateConcurrency: config.execution?.delegateConcurrency ?? 3, maxTurns: config.execution?.maxTurns ?? 60,
      idleTimeoutMs: config.execution?.idleTimeoutMs ?? 300_000, executionTimeoutMs: config.execution?.executionTimeoutMs ?? 900_000,
      roles: config.execution?.roles ?? {} },
  };
  const { protocol, baseUrl, apiKeyEnv, anonymous, model, ...options } = config.provider;
  return {
    ...sharedConfig, legacy: true, providers: { legacy: { protocol, baseUrl, apiKeyEnv, anonymous } },
    models: { 'legacy-default': { provider: 'legacy', model, ...options, thinking: config.thinking ?? 'off', supportsTools: true,
      supportedThinking: protocol === 'anthropic' ? ['off', 'low', 'medium', 'high', 'max'] : [...THINKING_LEVELS] } },
    routing: { default: 'legacy-default', roles: {} },
    execution: { delegateConcurrency: config.concurrency ?? 3, maxTurns: config.maxTurns ?? 60,
      idleTimeoutMs: config.idleTimeoutMs ?? 300_000, executionTimeoutMs: 900_000, roles: {} },
  };
}

export function loadConfig(path: string): HostConfig {
  return structuredClone(validateConfig(JSON.parse(readFileSync(realpathSync(path), 'utf8'))));
}
export function resolvePaths(paths: string[], cwd: string): string[] { return paths.map(path => resolve(cwd, path)); }
