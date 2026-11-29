import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Ajv } from 'ajv';
import { ID_PATTERN } from '../agent-runtime/profiles.ts';
import { RuntimeError } from '../agent-runtime/execution.ts';
import { loadConfig, normalizeConfig } from './config.ts';
import { DEFAULT_LIMITS, type Principal, type ServiceLimits, type Workspace } from './service.ts';
import type { TokenPrincipal } from './api/auth.ts';
import type { DelegationTrust } from '../packages/agent-protocol/identity/delegation.ts';
import type { TlsReferences } from './api/tls.ts';

interface ServerConfig {
  schemaVersion: 1; kind: 'server'; store?: string;
  listen?: { host?: string; port?: number; tlsTerminated?: boolean; tls?: TlsReferences };
  api?: { enabled?: boolean };
  delegation?: DelegationTrust;
  a2a?: { enabled?: boolean; defaultWorkspace?: string };
  workspaces: Record<string, { cwd: string; config: string; trustProject?: boolean; displayName?: string; approvedConnections?: string[] }>;
  principals: Record<string, Omit<Principal, 'id'> & { tokenEnv?: string }>;
  limits?: Partial<ServiceLimits>;
}
const object = (properties: object, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const path = { type: 'string', minLength: 1, maxLength: 4096 }, id = { type: 'string', pattern: ID_PATTERN.source };
const ids = { type: 'array', items: id, uniqueItems: true, maxItems: 1000 };
const map = (value: object) => ({ type: 'object', minProperties: 1, maxProperties: 1000, propertyNames: id, additionalProperties: value });
const validate = new Ajv({ strict: true, allErrors: true }).compile(object({
  schemaVersion: { const: 1 }, kind: { const: 'server' }, store: path,
  listen: object({ host: { type: 'string', minLength: 1, maxLength: 253 }, port: { type: 'integer', minimum: 0, maximum: 65535 }, tlsTerminated: { type: 'boolean' },
    tls: object({ certEnv: { type: 'string', pattern: '^[A-Z_][A-Z0-9_]*$' }, keyEnv: { type: 'string', pattern: '^[A-Z_][A-Z0-9_]*$' } }, ['certEnv', 'keyEnv']) }),
  api: object({ enabled: { type: 'boolean' } }), a2a: object({ enabled: { type: 'boolean' }, defaultWorkspace: id }),
  delegation: object({ issuer: id, audience: id, tokenEnv: { type: 'string', pattern: '^[A-Z_][A-Z0-9_]*$' },
    keys: map({ type: 'string', pattern: '^[A-Z_][A-Z0-9_]*$' }), allowDirect: { type: 'boolean' } }, ['issuer', 'audience', 'tokenEnv', 'keys']),
  workspaces: map(object({ cwd: path, config: path, trustProject: { type: 'boolean' }, displayName: { type: 'string', minLength: 1, maxLength: 200 }, approvedConnections: ids }, ['cwd', 'config'])),
  principals: map(object({ tokenEnv: { type: 'string', pattern: '^[A-Z_][A-Z0-9_]*$' }, workspaces: { ...ids, minItems: 1 }, roles: { ...ids, minItems: 1 },
    models: { ...ids, minItems: 1 }, tools: ids, allowModelOverride: { type: 'boolean' } }, ['workspaces', 'roles', 'models', 'allowModelOverride'])),
  limits: object(Object.fromEntries(Object.keys(DEFAULT_LIMITS).map(name => [name, { type: 'integer', minimum: 1, maximum: name.endsWith('Ms') ? 2_147_483_647 : 65536 }]))),
}, ['schemaVersion', 'kind', 'workspaces', 'principals']));

export function loadServerConfig(file: string, storeOverride?: string) {
  const configPath = realpathSync(file), directory = dirname(configPath), text = readFileSync(configPath, 'utf8');
  if (Buffer.byteLength(text) > 1024 * 1024) throw new RuntimeError('INVALID_SERVER_CONFIG');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new RuntimeError('INVALID_SERVER_CONFIG'); }
  if (!validate(raw)) throw new RuntimeError('INVALID_SERVER_CONFIG', `Invalid server configuration: ${validate.errors?.map(error => `${error.instancePath} ${error.keyword}`).join(', ')}`);
  const config = raw as unknown as ServerConfig, host = config.listen?.host ?? '127.0.0.1';
  if (!['localhost', '::1'].includes(host) && !/^127(?:\.\d{1,3}){3}$/.test(host) && config.listen?.tlsTerminated !== true && !config.listen?.tls) throw new RuntimeError('TLS_TERMINATION_REQUIRED');
  const workspaces: Workspace[] = Object.entries(config.workspaces).map(([id, value]) => ({ id, cwd: realpathSync(resolve(directory, value.cwd)),
    config: loadConfig(resolve(directory, value.config)), trusted: value.trustProject ?? false, displayName: value.displayName, approvedConnections: value.approvedConnections }));
  const tokenPrincipals: TokenPrincipal[] = [], principals: Principal[] = [];
  const credentialRefs = new Set(workspaces.flatMap(workspace => {
    const normalized = normalizeConfig(workspace.config);
    return [...Object.values(normalized.providers).map(provider => provider.apiKeyEnv ?? (provider.protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY')),
      ...Object.values(normalized.connections ?? {}).flatMap(connection => Object.entries(connection).flatMap(([key, value]) => key === 'bearerTokenEnv' ? [value as string]
        : ['headersEnv', 'env'].includes(key) ? Object.values(value as Record<string, string>) : []))];
  }));
  for (const [id, value] of Object.entries(config.principals)) {
    if (value.workspaces.some(workspace => !Object.hasOwn(config.workspaces, workspace))) throw new RuntimeError('INVALID_PRINCIPAL');
    if (!value.tokenEnv && !config.delegation) throw new RuntimeError('INVALID_PRINCIPAL');
    if (value.tokenEnv && credentialRefs.has(value.tokenEnv)) throw new RuntimeError('SHARED_CREDENTIAL_DENIED');
    const { tokenEnv, ...principal } = value;
    if (tokenEnv) tokenPrincipals.push({ id, tokenEnv });
    principals.push({ id, ...principal });
  }
  if (config.delegation && (credentialRefs.has(config.delegation.tokenEnv) || tokenPrincipals.some(p => p.tokenEnv === config.delegation!.tokenEnv))) throw new RuntimeError('SHARED_CREDENTIAL_DENIED');
  if (config.a2a?.defaultWorkspace && !Object.hasOwn(config.workspaces, config.a2a.defaultWorkspace)) throw new RuntimeError('INVALID_WORKSPACE');
  return { configPath, workspaces, principals, tokenPrincipals, limits: config.limits,
    directory: storeOverride ? resolve(storeOverride) : config.store ? resolve(directory, config.store)
      : join(homedir(), '.pentest-agent', 'services', createHash('sha256').update(configPath).digest('hex').slice(0, 20)),
    listen: { host, port: config.listen?.port ?? 8080 }, tls: config.listen?.tls, apiEnabled: config.api?.enabled !== false, a2a: config.a2a, delegation: config.delegation,
  };
}
