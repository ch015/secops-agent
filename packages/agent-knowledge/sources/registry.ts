import { createHash } from 'node:crypto';
import { RegistrySchema, SourceDocumentSchema, type SourceDocument } from './contract.ts';
import { KnowledgeScopeSchema } from '../contract.ts';
import { abortable } from '../../../agent-runtime/native/loop-policy.ts';

const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${JSON.stringify(key)}:${canonical(value)}`).join(',')}}` : JSON.stringify(value);
export const fingerprint = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
export const textHash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export function createSourceRegistry(input: unknown) {
  const definition = RegistrySchema.parse(input);
  const hash = fingerprint(definition);
  return {
    hash,
    inspect: () => structuredClone(definition),
    source(id: string) {
      if (!Object.hasOwn(definition.sources, id)) throw new Error('UNKNOWN_KNOWLEDGE_SOURCE');
      return structuredClone(definition.sources[id]);
    },
    /** Registry membership is only a bound. It never grants access to a document. */
    resolve(tenantId: string, collections: string[], requested?: string[]) {
      if (!collections.length || new Set(collections).size !== collections.length
        || requested && (!requested.length || new Set(requested).size !== requested.length)) throw new Error('INVALID_SOURCE_SELECTION');
      const selected = new Set<string>();
      for (const collection of collections) {
        if (!Object.hasOwn(definition.collections, collection) || definition.collections[collection].tenantId !== tenantId) throw new Error('KNOWLEDGE_SCOPE_DENIED');
        for (const id of definition.collections[collection].sources) selected.add(id);
      }
      if (requested?.some(id => !selected.has(id))) throw new Error('KNOWLEDGE_SCOPE_DENIED');
      return [...requested ?? selected].sort().map(id => ({ id, definition: structuredClone(definition.sources[id]) }));
    },
    validateDocument(id: string, value: unknown): SourceDocument {
      const source = this.source(id), document = SourceDocumentSchema.parse(value);
      if (document.tenantId !== source.tenantId || document.source.sourceId !== id || document.source.kind !== source.kind
        || document.access.policyRef !== source.access.policyRef || document.access.resourceId !== document.source.resourceId
        || textHash(document.text) !== document.contentHash
        || document.extraction.complete !== (document.extraction.limitations.length === 0)) throw new Error('INVALID_SOURCE_DOCUMENT');
      return document;
    },
  };
}
export type SourceRegistry = ReturnType<typeof createSourceRegistry>;
export interface SourceAuthorization {
  /** Must recheck the original resource with current caller identity. No service-account visibility grant. */
  canRead(input: { principalId: string; workspaceId: string; tenantId: string; sourceId: string;
    resourceId: string; revision: string; policyRef: string; signal: AbortSignal }): Promise<boolean>;
}
/** Invoke before ranking/context assembly, and again before serving a cached passage or get result. */
export async function authorizeSourceDocument(registry: SourceRegistry, scopeInput: unknown, collection: string,
  value: unknown, authorization: SourceAuthorization | undefined, signal: AbortSignal): Promise<boolean> {
  const scope = KnowledgeScopeSchema.parse(scopeInput);
  if (!scope.collections.includes(collection) || !authorization) return false;
  const document = SourceDocumentSchema.parse(value);
  registry.resolve(scope.tenantId, [collection], [document.source.sourceId]);
  registry.validateDocument(document.source.sourceId, document);
  signal.throwIfAborted();
  // Authorization failures do not disclose document existence or turn into permissive defaults.
  try {
    const allowed = await abortable(() => authorization.canRead({ principalId: scope.principalId, workspaceId: scope.workspaceId,
      tenantId: scope.tenantId, sourceId: document.source.sourceId, resourceId: document.source.resourceId,
      revision: document.source.revision, policyRef: document.access.policyRef, signal }), signal);
    signal.throwIfAborted(); return allowed === true;
  } catch { signal.throwIfAborted(); return false; }
}
