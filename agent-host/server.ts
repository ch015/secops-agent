import { RuntimeError } from '../agent-runtime/execution.ts';
import { createService } from './service.ts';
import { createHttpApi } from './api/server.ts';
import { createRequestAuthenticator } from './api/delegated-auth.ts';
import { loadServerConfig } from './server-config.ts';
import type { ProviderFactory } from './model-router.ts';
import { serverTls } from './api/tls.ts';
import { emitLog, stdoutLog, type LogSink } from './logging.ts';

export async function startServer(configPath: string, options: { directory?: string; providerFactory?: ProviderFactory; env?: NodeJS.ProcessEnv; log?: LogSink } = {}) {
  const config = loadServerConfig(configPath, options.directory);
  // Until the adapter is installed, never advertise the planned protocol.
  if (config.a2a?.enabled) throw new RuntimeError('A2A_NOT_IMPLEMENTED');
  const authConfig = { principals: config.tokenPrincipals, principalIds: config.principals.map(p => p.id), delegation: config.delegation, env: options.env };
  createRequestAuthenticator(authConfig);
  const tls = serverTls(config.tls, options.env);
  const service = await createService({ directory: config.directory, workspaces: config.workspaces, principals: config.principals,
    isolateArtifacts: config.delegation ? true : undefined, limits: config.limits, providerFactory: options.providerFactory, log: options.log });
  try {
    const api = createHttpApi({ service, ...authConfig, tls, apiEnabled: config.apiEnabled, logHealthChecks: false,
      log: options.log ? entry => emitLog(options.log, { timestamp: new Date().toISOString(), event: 'http.request',
        level: entry.status >= 500 ? 'error' : entry.status >= 400 ? 'warn' : 'info', ...entry }) : undefined });
    try {
      const address = await api.listen(config.listen.host, config.listen.port);
      let closing: Promise<boolean> | undefined;
      return { service, api, address, close(reason: 'SIGINT' | 'SIGTERM' | 'requested' = 'requested') {
        if (closing) return closing;
        const started = performance.now();
        emitLog(options.log, { timestamp: new Date().toISOString(), event: 'service.shutdown.started', level: 'info',
          reason, shutdownGraceMs: service.limits.shutdownGraceMs });
        return closing = Promise.all([api.close(), (async () => {
          const stopped = await service.close();
          // Give cooperative abort handlers a bounded opportunity to persist
          // their terminal record after the graceful wait sends interruption.
          return stopped || await service.close(1000);
        })()]).then(([, stopped]) => {
          emitLog(options.log, { timestamp: new Date().toISOString(), event: 'service.shutdown.finished',
            level: stopped ? 'info' : 'warn', stopped, durationMs: Math.round(performance.now() - started) });
          return stopped;
        });
      } };
    } catch (error) { await api.close(); throw error; }
  } catch (error) { await service.close(1); throw error; }
}

/** Foreground process; a supervisor owns restart, the runtime owns recovery. */
export async function serve(configPath: string, directory?: string): Promise<number> {
  const running = await startServer(configPath, { directory, log: stdoutLog });
  return new Promise<number>((resolve, reject) => {
    let stopping = false;
    const sigint = () => stop('SIGINT'), sigterm = () => stop('SIGTERM');
    const cleanup = () => { process.off('SIGINT', sigint); process.off('SIGTERM', sigterm); };
    const stop = (reason: 'SIGINT' | 'SIGTERM') => {
      if (stopping) process.exit(130);
      stopping = true;
      running.close(reason).then(stopped => {
        cleanup();
        if (!stopped) { process.stderr.write('Shutdown grace expired; unfinished work will recover as interrupted.\n'); process.exit(1); }
        resolve(0);
      }, error => { cleanup(); reject(error); });
    };
    process.on('SIGINT', sigint); process.on('SIGTERM', sigterm);
    // Supervisors may send SIGTERM immediately after observing readiness.
    process.stderr.write(`Agent service listening at ${running.address.host}:${running.address.port}\n`);
  });
}
