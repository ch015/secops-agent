import { ApiError } from './api/errors.ts';

/** Read an explicit boolean without treating the string "false" as truthy. */
export function internalTlsEnabled(env: NodeJS.ProcessEnv, fallback = true): boolean {
  const value = env.AGENT_INTERNAL_TLS_ENABLED;
  if (value === undefined) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new ApiError('INVALID_INTERNAL_TLS_SETTING');
}

/** Only fully qualified Kubernetes Service names are eligible for internal HTTP. */
export function isClusterServiceHostname(hostname: string): boolean {
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
  return new RegExp(`^${label}\\.${label}\\.svc\\.cluster\\.local$`).test(hostname);
}
