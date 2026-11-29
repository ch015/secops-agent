import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { RuntimeError } from '../../agent-runtime/execution.ts';
import { createAuthenticator, type TokenPrincipal } from './auth.ts';
import { credential, createDelegationVerifier, digestBody, IDENTITY_HEADER, type DelegationTrust } from '../../packages/agent-protocol/identity/delegation.ts';

function one(request: IncomingMessage, name: string): string {
  const values = request.rawHeaders.filter((_, i) => i % 2 === 0 && request.rawHeaders[i].toLowerCase() === name);
  if (values.length > 1 || Array.isArray(request.headers[name])) throw new RuntimeError('UNAUTHENTICATED');
  return request.headers[name] as string ?? '';
}
export function createRequestAuthenticator(options: {
  principals: TokenPrincipal[]; principalIds: string[]; delegation?: DelegationTrust; env?: NodeJS.ProcessEnv;
}) {
  const env = options.env ?? process.env, trust = options.delegation;
  const direct = !trust || trust.allowDirect ? createAuthenticator(options.principals, env) : undefined;
  const verify = trust ? createDelegationVerifier(trust, env) : undefined;
  const serviceToken = trust ? createHash('sha256').update(credential(trust.tokenEnv, env)).digest() : undefined;
  // Keep independently managed direct credentials distinct, even while direct access is disabled.
  if (serviceToken && options.principals.some(principal => {
    const token = env[principal.tokenEnv];
    return token !== undefined && timingSafeEqual(serviceToken, createHash('sha256').update(token).digest());
  })) throw new RuntimeError('SHARED_CREDENTIAL_DENIED');
  const principalIds = new Set(options.principalIds), bodies = new WeakMap<IncomingMessage, string>();
  return {
    async authenticate(request: IncomingMessage): Promise<string> {
      const identity = one(request, IDENTITY_HEADER);
      if (!identity) {
        if (!direct) throw new RuntimeError('UNAUTHENTICATED');
        return direct(request);
      }
      if (!verify || !serviceToken) throw new RuntimeError('UNAUTHENTICATED');
      const match = /^Bearer ([\x21-\x7e]{1,8192})$/i.exec(one(request, 'authorization'));
      if (!match || !timingSafeEqual(serviceToken, createHash('sha256').update(match[1]).digest())) throw new RuntimeError('UNAUTHENTICATED');
      const result = await verify(identity, { method: request.method ?? '', target: request.url ?? '',
        key: one(request, 'idempotency-key'), cursor: one(request, 'last-event-id') });
      if (!principalIds.has(result.principal)) throw new RuntimeError('UNAUTHENTICATED');
      bodies.set(request, result.bodyHash);
      return result.principal;
    },
    verifyBody(request: IncomingMessage, bytes: Uint8Array): void {
      const expected = bodies.get(request);
      if (expected !== undefined && expected !== digestBody(bytes)) throw new RuntimeError('UNAUTHENTICATED');
    },
  };
}
