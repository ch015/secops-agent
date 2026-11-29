import { z } from 'zod';
import type { DomainTransport } from '../../../../agent-runtime/native/types.ts';
import { SourceDefinitionSchema, SourceDocumentSchema, type SourceConnector } from '../contract.ts';
import { fingerprint } from '../registry.ts';

const cursorSchema = z.object({ binding: z.string(), remote: z.string().min(1).max(3000) }).strict();
const responseSchema = z.object({ sourceId: z.string(), tenantId: z.string(),
  documents: z.array(SourceDocumentSchema).max(25), nextCursor: z.string().min(1).max(3000).nullable(),
}).strict();
/** A stable document export protocol for DB views and platforms with their own adapters; no SQL execution. */
export function createDocumentFeedConnector(transport: DomainTransport): SourceConnector {
  return { name: 'document-feed', binding: { connector: 'document-feed-v1', transport: transport.binding },
    async readPage(sourceId, input, cursor, limit, context) {
      const source = SourceDefinitionSchema.parse(input);
      if (source.connector !== 'document-feed' || !Number.isSafeInteger(limit) || limit < 1 || limit > 25) throw new Error('INVALID_FEED_SCOPE');
      const binding = fingerprint({ sourceId, source });
      const state = cursor ? cursorSchema.parse(JSON.parse(cursor)) : undefined;
      if (state && state.binding !== binding) throw new Error('INVALID_SOURCE_CURSOR');
      const page = responseSchema.parse(await transport.request({ connection: source.connectionRef, method: 'GET', path: 'v1/documents',
        query: { sourceId, tenantId: source.tenantId, dataset: source.scope.dataset, limit, ...(state ? { cursor: state.remote } : {}) } }, context));
      if (page.sourceId !== sourceId || page.tenantId !== source.tenantId || page.documents.length > limit) throw new Error('FEED_SCOPE_MISMATCH');
      return { documents: page.documents, ...(page.nextCursor ? { nextCursor: JSON.stringify({ binding, remote: page.nextCursor }) } : {}) };
    },
  };
}
