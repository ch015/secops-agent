import { abortable } from '../../../agent-runtime/native/loop-policy.ts';
import { createSourceRegistry, fingerprint, type SourceRegistry } from './registry.ts';
import type { SourceConnector, SourceDocument } from './contract.ts';

export interface SourceSnapshot {
  version: 1; sourceId: string; binding: string; status: 'complete' | 'partial' | 'failed';
  startedAt: string; finishedAt: string; documents: SourceDocument[]; requests: number; error?: string;
}
export async function collectSource(registry: SourceRegistry, sourceId: string, connector: SourceConnector,
  options: { signal: AbortSignal; maxDocuments?: number; maxRequests?: number; maxBytes?: number; timeoutMs?: number; progress?(): void }): Promise<SourceSnapshot> {
  // Capture all configuration once; no reload/rebinding during a scan.
  registry = createSourceRegistry(registry.inspect());
  const source = registry.source(sourceId);
  if (source.connector !== connector.name) throw new Error('SOURCE_CONNECTOR_MISMATCH');
  const limits = { maxDocuments: options.maxDocuments ?? 1000, maxRequests: options.maxRequests ?? 100, maxBytes: options.maxBytes ?? 10_000_000, timeoutMs: options.timeoutMs ?? 60_000 };
  for (const [key, max] of [['maxDocuments', 10_000], ['maxRequests', 1000], ['maxBytes', 50_000_000], ['timeoutMs', 300_000]] as const) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > max) throw new Error('INVALID_SOURCE_LIMIT');
  }
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(limits.timeoutMs)]);
  const result: SourceSnapshot = { version: 1, sourceId, binding: fingerprint({ sourceId, source, connector: connector.binding }),
    status: 'failed', startedAt: new Date().toISOString(), finishedAt: '', documents: [], requests: 0 };
  let cursor: string | undefined;
  let bytes = 0;
  const seenCursors = new Set<string>(), seenResources = new Set<string>();
  try {
    while (true) {
      signal.throwIfAborted();
      if (result.requests >= limits.maxRequests || result.documents.length >= limits.maxDocuments) throw new Error('SOURCE_LIMIT');
      const limit = Math.min(25, limits.maxDocuments - result.documents.length);
      result.requests++;
      const page = await abortable(() => connector.readPage(sourceId, structuredClone(source), cursor, limit,
        { signal, progress: () => options.progress?.() }), signal);
      if (!Array.isArray(page.documents) || page.documents.length > limit
        || page.nextCursor !== undefined && (typeof page.nextCursor !== 'string' || !page.nextCursor || page.nextCursor.length > 4096)) throw new Error('INVALID_SOURCE_PAGE');
      const documents = page.documents.map(document => registry.validateDocument(sourceId, document));
      for (const document of documents) {
        bytes += Buffer.byteLength(JSON.stringify(document), 'utf8');
        if (bytes > limits.maxBytes) throw new Error('SOURCE_LIMIT');
        if (seenResources.has(document.source.resourceId)) throw new Error('DUPLICATE_SOURCE_RESOURCE');
        seenResources.add(document.source.resourceId); result.documents.push(document);
      }
      if (!page.nextCursor) { result.status = 'complete'; break; }
      if (seenCursors.has(page.nextCursor)) throw new Error('SOURCE_CURSOR_LOOP');
      seenCursors.add(page.nextCursor); cursor = page.nextCursor;
    }
  } catch (error) {
    result.status = result.documents.length ? 'partial' : 'failed';
    // Do not export connector errors, URLs, credentials, queries or response bodies.
    const message = error instanceof Error ? error.message : '';
    result.error = signal.aborted ? 'SOURCE_ABORTED_OR_TIMED_OUT'
      : ['SOURCE_LIMIT', 'SOURCE_CURSOR_LOOP', 'DUPLICATE_SOURCE_RESOURCE', 'INVALID_SOURCE_PAGE', 'INVALID_SOURCE_DOCUMENT'].includes(message) ? message : 'SOURCE_READ_FAILED';
  }
  result.finishedAt = new Date().toISOString();
  return structuredClone(result);
}

/** Only a complete scan under the same binding can replace a published index partition. */
export function reconcileSource(previous: SourceSnapshot | undefined, next: SourceSnapshot) {
  if (next.status !== 'complete') throw new Error('INCOMPLETE_SOURCE_SNAPSHOT');
  if (previous && (previous.sourceId !== next.sourceId || previous.binding !== next.binding || previous.status !== 'complete')) throw new Error('SOURCE_BINDING_CHANGED');
  const current = new Set(next.documents.map(document => document.source.resourceId));
  return { upserts: structuredClone(next.documents), withdrawnResourceIds: (previous?.documents ?? [])
    .filter(document => !current.has(document.source.resourceId)).map(document => document.source.resourceId) };
}
