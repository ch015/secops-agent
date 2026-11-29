import { z } from 'zod';

export const sourceId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
export const timestamp = z.iso.datetime({ offset: true });
export const SourceKindSchema = z.enum(['confluence', 'jira', 'database', 'notion', 'files', 'custom']);
export const SourceReferenceSchema = z.object({
  sourceId, kind: SourceKindSchema, resourceId: z.string().min(1).max(512), revision: z.string().min(1).max(128),
}).strict();
export const SourceDocumentSchema = z.object({
  tenantId: sourceId, source: SourceReferenceSchema,
  title: z.string().min(1).max(200), text: z.string().min(1).max(100_000),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/), updatedAt: timestamp,
  sourceUri: z.url().max(1000).refine(value => {
    const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password;
  }).optional(),
  access: z.object({ policyRef: sourceId, resourceId: z.string().min(1).max(512) }).strict(),
  extraction: z.object({ complete: z.boolean(), limitations: z.array(z.string().min(1).max(300)).max(16) }).strict(),
}).strict();
export type SourceDocument = z.infer<typeof SourceDocumentSchema>;
const uniqueIds = z.array(sourceId).min(1).max(100).refine(ids => new Set(ids).size === ids.length, 'Duplicate ID');
const common = {
  tenantId: sourceId, connectionRef: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  access: z.object({ mode: z.literal('source-recheck'), policyRef: sourceId }).strict(),
};
export const SourceDefinitionSchema = z.discriminatedUnion('connector', [
  z.object({ ...common, connector: z.literal('confluence'), kind: z.literal('confluence'),
    webBaseUrl: z.url().refine(value => { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash; }).optional(),
    scope: z.object({ pageIds: uniqueIds.optional(), spaceIds: uniqueIds.optional() }).strict()
      .refine(scope => !!scope.pageIds !== !!scope.spaceIds, 'Choose pageIds or spaceIds')
      .refine(scope => [...scope.pageIds ?? [], ...scope.spaceIds ?? []].every(id => /^[1-9][0-9]*$/.test(id)), 'Confluence IDs must be positive numeric strings'),
  }).strict(),
  z.object({ ...common, connector: z.literal('document-feed'), kind: SourceKindSchema,
    scope: z.object({ dataset: sourceId }).strict(),
  }).strict(),
]);
export type SourceDefinition = z.infer<typeof SourceDefinitionSchema>;
export const RegistrySchema = z.object({
  version: z.literal(1),
  sources: z.record(sourceId, SourceDefinitionSchema),
  collections: z.record(sourceId, z.object({ tenantId: sourceId, sources: uniqueIds }).strict()),
}).strict().superRefine((value, ctx) => {
  if (!Object.keys(value.sources).length || Object.keys(value.sources).length > 100
    || !Object.keys(value.collections).length || Object.keys(value.collections).length > 100) {
    ctx.addIssue({ code: 'custom', message: 'Registry requires 1–100 sources and collections' });
  }
  for (const [collection, definition] of Object.entries(value.collections)) for (const id of definition.sources) {
    if (!Object.hasOwn(value.sources, id) || value.sources[id].tenantId !== definition.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['collections', collection, 'sources'], message: 'Source missing or belongs to another tenant' });
    }
  }
});

export interface SourceContext { signal: AbortSignal; progress(): void }
export interface SourcePage { documents: SourceDocument[]; nextCursor?: string }
/** One bounded read page. Cursor is scoped opaque state, never a URL or executable query. */
export interface SourceConnector {
  readonly name: SourceDefinition['connector'];
  readonly binding: object;
  readPage(sourceId: string, definition: SourceDefinition, cursor: string | undefined,
    limit: number, context: SourceContext): Promise<SourcePage>;
}
