import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { RuntimeError } from '../../agent-runtime/execution.ts';
import { ID_PATTERN } from '../../agent-runtime/profiles.ts';

export interface TokenPrincipal { id: string; tokenEnv: string }
/** Only fixed-length digests are compared; raw tokens never enter runtime state. */
export function createAuthenticator(principals: TokenPrincipal[], env: NodeJS.ProcessEnv = process.env) {
  const digest = (token: string) => createHash('sha256').update(token).digest();
  const entries = principals.map(principal => {
    if (!ID_PATTERN.test(principal.id) || !/^[A-Z_][A-Z0-9_]*$/.test(principal.tokenEnv)) throw new RuntimeError('INVALID_AUTH_CONFIG');
    const token = env[principal.tokenEnv];
    if (!token || !/^[\x21-\x7e]{32,8192}$/.test(token)) throw new RuntimeError('AUTH_TOKEN_UNAVAILABLE');
    return { id: principal.id, digest: digest(token) };
  });
  if (!entries.length || new Set(entries.map(entry => entry.id)).size !== entries.length
    || new Set(entries.map(entry => entry.digest.toString('hex'))).size !== entries.length) throw new RuntimeError('INVALID_AUTH_CONFIG');
  return (request: IncomingMessage): string => {
    if (request.rawHeaders.filter((_, index) => index % 2 === 0 && request.rawHeaders[index].toLowerCase() === 'authorization').length !== 1) throw new RuntimeError('UNAUTHENTICATED');
    const match = /^Bearer ([\x21-\x7e]{1,8192})$/i.exec(request.headers.authorization ?? '');
    const supplied = digest(match?.[1] ?? '');
    let identity: string | undefined;
    for (const entry of entries) if (timingSafeEqual(entry.digest, supplied)) identity = entry.id;
    if (!match || !identity) throw new RuntimeError('UNAUTHENTICATED');
    return identity;
  };
}
