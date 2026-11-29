import { createHash, createPrivateKey, createPublicKey, randomUUID, type KeyObject } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { ApiError } from '../api/errors.ts';
import { ID_PATTERN } from '../api/types.ts';

export const IDENTITY_HEADER = 'x-agent-identity';
export interface RequestBinding { method: string; target: string; bodyHash: string; key: string; cursor: string }
export interface DelegationTrust {
  issuer: string; audience: string; tokenEnv: string; keys: Record<string, string>; allowDirect?: boolean;
}
export const digestBody = (body: string | Uint8Array = '') => createHash('sha256').update(body).digest('hex');
export function credential(name: string, env: NodeJS.ProcessEnv): string {
  const value = /^[A-Z_][A-Z0-9_]*$/.test(name) ? env[name] : undefined;
  if (!value || !/^[\x21-\x7e]{32,8192}$/.test(value)) throw new ApiError('AUTH_TOKEN_UNAVAILABLE');
  return value;
}
function signingKey(pem: string | undefined, privateKey: boolean): KeyObject {
  try {
    const key = privateKey ? createPrivateKey(pem ?? '') : createPublicKey(pem ?? '');
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error();
    return key;
  } catch { throw new ApiError('INVALID_DELEGATION_KEY'); }
}
function checkBinding(binding: RequestBinding): void {
  if (!['GET', 'POST', 'PATCH'].includes(binding.method) || !binding.target.startsWith('/v1/')
    || binding.target.length > 4096 || /[\x00-\x20\x7f#\\]/.test(binding.target)
    || !/^[a-f0-9]{64}$/.test(binding.bodyHash) || binding.key.length > 128 || binding.cursor.length > 256) throw new ApiError('INVALID_REQUEST');
}
export function createDelegationSigner(options: { issuer: string; keyId: string; privateKeyEnv: string }, env = process.env) {
  if (!ID_PATTERN.test(options.issuer) || !ID_PATTERN.test(options.keyId) || !/^[A-Z_][A-Z0-9_]*$/.test(options.privateKeyEnv)) throw new ApiError('INVALID_AUTH_CONFIG');
  const key = signingKey(env[options.privateKeyEnv], true);
  return async (subject: string, audience: string, binding: RequestBinding): Promise<string> => {
    if (!ID_PATTERN.test(subject) || !ID_PATTERN.test(audience)) throw new ApiError('INVALID_AUTH_CONFIG');
    checkBinding(binding);
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ ...binding }).setProtectedHeader({ alg: 'ES256', typ: 'agent-delegation+jwt', kid: options.keyId })
      .setIssuer(options.issuer).setAudience(audience).setSubject(subject).setJti(randomUUID())
      .setIssuedAt(now).setNotBefore(now).setExpirationTime(now + 30).sign(key);
  };
}
export function createDelegationVerifier(trust: DelegationTrust, env = process.env) {
  if (!ID_PATTERN.test(trust.issuer) || !ID_PATTERN.test(trust.audience) || !Object.keys(trust.keys).length || Object.keys(trust.keys).length > 8) throw new ApiError('INVALID_AUTH_CONFIG');
  const keys = new Map(Object.entries(trust.keys).map(([id, variable]) => {
    if (!ID_PATTERN.test(id) || !/^[A-Z_][A-Z0-9_]*$/.test(variable)) throw new ApiError('INVALID_AUTH_CONFIG');
    return [id, signingKey(env[variable], false)];
  }));
  return async (token: string, binding: Omit<RequestBinding, 'bodyHash'>): Promise<{ principal: string; bodyHash: string }> => {
    try {
      if (!/^[A-Za-z0-9_.-]{1,8192}$/.test(token)) throw new Error();
      const { payload } = await jwtVerify(token, header => {
        if (Object.keys(header).some(name => !['alg', 'typ', 'kid'].includes(name))) throw new Error();
        const key = typeof header.kid === 'string' ? keys.get(header.kid) : undefined;
        if (!key) throw new Error();
        return key;
      }, { algorithms: ['ES256'], typ: 'agent-delegation+jwt', issuer: trust.issuer, audience: trust.audience,
        requiredClaims: ['iss', 'aud', 'sub', 'jti', 'iat', 'nbf', 'exp'], maxTokenAge: 35, clockTolerance: 2 });
      if (typeof payload.sub !== 'string' || !ID_PATTERN.test(payload.sub) || typeof payload.jti !== 'string'
        || typeof payload.exp !== 'number' || typeof payload.iat !== 'number' || payload.exp - payload.iat > 30
        || payload.iat > Date.now() / 1000 + 2 || typeof payload.bodyHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.bodyHash)
        || Object.entries(binding).some(([field, value]) => payload[field] !== value)) throw new Error();
      return { principal: payload.sub, bodyHash: payload.bodyHash };
    } catch { throw new ApiError('UNAUTHENTICATED'); }
  };
}
