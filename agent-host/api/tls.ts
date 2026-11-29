import { createPrivateKey, X509Certificate } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { RuntimeError } from '../../agent-runtime/execution.ts';
export interface TlsReferences { certEnv: string; keyEnv: string }
export function serverTls(references?: TlsReferences, env = process.env): { cert: string; key: string; minVersion: 'TLSv1.2' } | undefined {
  if (!references) return undefined;
  try {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(references.certEnv) || !/^[A-Z_][A-Z0-9_]*$/.test(references.keyEnv) || references.certEnv === references.keyEnv) throw new Error();
    const cert = env[references.certEnv], key = env[references.keyEnv];
    if (!cert || !key || cert.length > 65536 || key.length > 16384) throw new Error();
    const certificate = new X509Certificate(cert), now = Date.now();
    if (!certificate.checkPrivateKey(createPrivateKey(key)) || Date.parse(certificate.validFrom) > now || Date.parse(certificate.validTo) <= now) throw new Error();
    const options = { cert, key, minVersion: 'TLSv1.2' as const }; createSecureContext(options); return options;
  } catch { throw new RuntimeError('INVALID_SERVER_TLS'); }
}
