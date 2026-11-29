import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import { createDomainTransport } from './connectors/domain-http.ts';
import { endpoint } from './connectors/common.ts';
import { RegistrySchema } from '../packages/agent-knowledge/sources/contract.ts';
import { createSourceRegistry } from '../packages/agent-knowledge/sources/registry.ts';
import { collectSource } from '../packages/agent-knowledge/sources/sync.ts';
import { createConfluenceConnector } from '../packages/agent-knowledge/sources/connectors/confluence.ts';
import { createDocumentFeedConnector } from '../packages/agent-knowledge/sources/connectors/document-feed.ts';

const env = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const connectionSchema = z.object({ kind: z.literal('http'), url: z.url(), bearerTokenEnv: env.optional(),
  headersEnv: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/), env).optional(),
}).strict();
export const SourceConfigurationSchema = RegistrySchema.safeExtend({ connections: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), connectionSchema) });
export function loadSourceConfiguration(file: string) {
  if (statSync(file).size > 1_000_000) throw new Error('SOURCE_CONFIGURATION_TOO_LARGE');
  let configuration: z.infer<typeof SourceConfigurationSchema>;
  try { configuration = SourceConfigurationSchema.parse(parse(readFileSync(file, 'utf8'), { maxAliasCount: 0 })); }
  catch { throw new Error('SOURCE_CONFIGURATION_INVALID'); }
  const { connections, ...definition } = configuration, registry = createSourceRegistry(definition);
  for (const source of Object.values(definition.sources)) {
    if (!Object.hasOwn(connections, source.connectionRef)) throw new Error('SOURCE_CONNECTION_MISSING');
    const connection = connections[source.connectionRef]; endpoint(connection);
    if (source.connector === 'confluence' && !connection.bearerTokenEnv
      && !Object.keys(connection.headersEnv ?? {}).some(key => key.toLowerCase() === 'authorization')) throw new Error('SOURCE_AUTH_REQUIRED');
  }
  return { registry, connections };
}

export async function runSourceCommand(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    config: { type: 'string' }, source: { type: 'string' }, output: { type: 'string' },
    'max-documents': { type: 'string' }, 'max-requests': { type: 'string' }, 'max-bytes': { type: 'string' }, 'timeout-ms': { type: 'string' },
  } });
  if (positionals.length !== 1 || !['validate', 'collect'].includes(positionals[0]) || !values.config) throw new Error('Use validate --config FILE or collect --config FILE --source ID --output FILE');
  const { registry, connections } = loadSourceConfiguration(resolve(values.config));
  if (positionals[0] === 'validate') {
    const definition = registry.inspect();
    return { exitCode: 0, summary: { registryHash: registry.hash, sources: Object.keys(definition.sources), collections: Object.keys(definition.collections) } };
  }
  if (!values.source || !values.output) throw new Error('SOURCE_AND_OUTPUT_REQUIRED');
  const source = registry.source(values.source), transport = createDomainTransport({ connections }, [source.connectionRef]);
  const connector = source.connector === 'confluence' ? createConfluenceConnector(transport) : createDocumentFeedConnector(transport);
  const controller = new AbortController(), cancel = () => controller.abort();
  process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
  try {
    const snapshot = await collectSource(registry, values.source, connector, { signal: controller.signal,
      ...(values['max-documents'] ? { maxDocuments: Number(values['max-documents']) } : {}),
      ...(values['max-requests'] ? { maxRequests: Number(values['max-requests']) } : {}),
      ...(values['max-bytes'] ? { maxBytes: Number(values['max-bytes']) } : {}),
      ...(values['timeout-ms'] ? { timeoutMs: Number(values['timeout-ms']) } : {}),
    });
    const output = resolve(values.output); mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
    // New snapshots only. Never overwrite a published index or follow an existing file symlink.
    writeFileSync(output, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return { exitCode: snapshot.status === 'complete' ? 0 : 2,
      summary: { sourceId: snapshot.sourceId, status: snapshot.status, documents: snapshot.documents.length, requests: snapshot.requests, output,
        ...(snapshot.error ? { error: snapshot.error } : {}) } };
  } finally { process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runSourceCommand(process.argv.slice(2)).then(result => { console.log(JSON.stringify(result.summary)); process.exitCode = result.exitCode; })
    .catch(error => { console.error(error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'SOURCE_COMMAND_FAILED'); process.exitCode = 1; });
}
