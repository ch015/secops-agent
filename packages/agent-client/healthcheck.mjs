import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { X509Certificate } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { internalTlsEnabled } from '../agent-protocol/transport.ts';

/** Local agent probe only: no credentials, redirects, external destinations or fallback. */
export async function probeAgentHealth({ env = process.env, port = 8080, path = '/health/live' } = {}) {
  try {
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !['/health/live', '/health/ready'].includes(path)) return false;
    const tls = internalTlsEnabled(env) && Boolean(env.AGENT_API_TLS_CERT || env.AGENT_API_TLS_KEY
      || env.AGENT_GATEWAY_CONFIG_JSON || env.AGENT_INTERNAL_TLS_ENABLED !== undefined);
    const certificate = tls ? new X509Certificate(env.AGENT_API_TLS_CERT ?? '') : undefined;
    const options = { hostname: '127.0.0.1', port, path, agent: false, signal: AbortSignal.timeout(2500),
      ...(certificate ? { ca: env.AGENT_API_TLS_CERT, allowPartialTrustChain: true, rejectUnauthorized: true,
        // The listener is loopback, so pin the pod's own certificate instead of its Service DNS.
        checkServerIdentity: (_host, peer) => peer.raw?.equals(certificate.raw) ? undefined : new Error('PROBE_CERTIFICATE_MISMATCH') } : {}) };
    return await new Promise(resolve => {
      const request = (tls ? httpsGet : httpGet)(options, response => {
        response.resume(); resolve(response.statusCode === 200);
      });
      request.on('error', () => resolve(false));
    });
  } catch { return false; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await probeAgentHealth({ path: process.argv[2] ?? '/health/live' }) ? 0 : 1;
}
