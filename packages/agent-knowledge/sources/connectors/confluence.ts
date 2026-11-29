import { z } from 'zod';
import type { DomainTransport } from '../../../../agent-runtime/native/types.ts';
import { SourceDefinitionSchema, type SourceConnector, type SourceDocument } from '../contract.ts';
import { fingerprint, textHash } from '../registry.ts';

const cursorSchema = z.object({ binding: z.string(), index: z.number().int().nonnegative(), remote: z.string().max(3000).optional() }).strict();
const pageSchema = z.object({ id: z.string(), spaceId: z.string(), status: z.literal('current'), title: z.string().min(1),
  version: z.object({ number: z.number().int().positive(), createdAt: z.iso.datetime({ offset: true }) }),
  body: z.object({ atlas_doc_format: z.object({ value: z.string().max(1_000_000) }) }),
  _links: z.object({ webui: z.string().optional() }).optional(),
});

/** Extract text only. Unsupported rich content stays explicitly incomplete; never render/execute it. */
export function extractConfluenceText(value: string) {
  const document = JSON.parse(value);
  if (document?.type !== 'doc' || document.version !== 1) throw new Error('INVALID_CONFLUENCE_DOCUMENT');
  const limitations = new Set<string>(), parts: string[] = [];
  const known = new Set(['doc', 'paragraph', 'heading', 'text', 'hardBreak', 'bulletList', 'orderedList', 'listItem',
    'blockquote', 'codeBlock', 'rule', 'table', 'tableRow', 'tableCell', 'tableHeader', 'panel', 'expand', 'nestedExpand']);
  let nodes = 0, length = 0;
  const add = (text: string) => { length += text.length; if (length > 100_000) throw new Error('SOURCE_DOCUMENT_TOO_LARGE'); parts.push(text); };
  function visit(node: any, depth: number) {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string' || depth > 64 || ++nodes > 20_000) throw new Error('INVALID_CONFLUENCE_DOCUMENT');
    if (!known.has(node.type)) limitations.add('Unsupported rich content is omitted; consult the original page.');
    if (node.type === 'text') { if (typeof node.text !== 'string') throw new Error('INVALID_CONFLUENCE_DOCUMENT'); add(node.text); }
    if (node.type === 'hardBreak') add('\n');
    if (node.content !== undefined) {
      if (!Array.isArray(node.content)) throw new Error('INVALID_CONFLUENCE_DOCUMENT');
      for (const child of node.content) visit(child, depth + 1);
    }
    if (['paragraph', 'heading', 'listItem', 'tableRow', 'codeBlock', 'blockquote', 'rule'].includes(node.type)) add('\n');
    if (['tableCell', 'tableHeader'].includes(node.type)) add('\t');
  }
  visit(document, 0);
  const text = parts.join('').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) throw new Error('EMPTY_CONFLUENCE_DOCUMENT');
  return { text, complete: limitations.size === 0, limitations: [...limitations] };
}

export function createConfluenceConnector(transport: DomainTransport): SourceConnector {
  return { name: 'confluence', binding: { connector: 'confluence-cloud-pages-v2-adf1', transport: transport.binding },
    async readPage(sourceId, input, cursor, limit, context) {
      const source = SourceDefinitionSchema.parse(input);
      if (source.connector !== 'confluence' || !Number.isSafeInteger(limit) || limit < 1 || limit > 25) throw new Error('INVALID_CONFLUENCE_SCOPE');
      const binding = fingerprint({ sourceId, source }), state = cursor ? cursorSchema.parse(JSON.parse(cursor)) : { binding, index: 0 };
      const ids = source.scope.pageIds ?? source.scope.spaceIds!;
      if (state.binding !== binding || state.index >= ids.length || source.scope.pageIds && state.remote) throw new Error('INVALID_SOURCE_CURSOR');
      const path = source.scope.pageIds ? `pages/${ids[state.index]}` : `spaces/${ids[state.index]}/pages`;
      const raw: any = await transport.request({ connection: source.connectionRef, method: 'GET', path,
        query: { 'body-format': 'atlas_doc_format', ...(source.scope.pageIds ? { 'include-version': 'true' }
          : { status: 'current', limit, ...(state.remote ? { cursor: state.remote } : {}) }) } }, context);
      const values = source.scope.pageIds ? [raw] : raw?.results;
      if (!Array.isArray(values) || values.length > limit) throw new Error('INVALID_CONFLUENCE_PAGE');
      const documents: SourceDocument[] = values.map(value => {
        const page = pageSchema.parse(value);
        if (source.scope.pageIds ? page.id !== ids[state.index] : page.spaceId !== ids[state.index]) throw new Error('CONFLUENCE_SCOPE_MISMATCH');
        const extracted = extractConfluenceText(page.body.atlas_doc_format.value);
        const limitations = [...extracted.limitations, ...(page.title.length > 200 ? ['Document title was shortened.'] : [])];
        let sourceUri: string | undefined;
        if (source.webBaseUrl && page._links?.webui) {
          const base = new URL(source.webBaseUrl.replace(/\/$/, '') + '/');
          const url = new URL(page._links.webui.replace(/^\/(?!\/)/, ''), base);
          if (url.origin === base.origin && url.pathname.startsWith(base.pathname) && !url.username && !url.password && !url.search) sourceUri = url.href;
        }
        return { tenantId: source.tenantId, source: { sourceId, kind: source.kind, resourceId: page.id, revision: String(page.version.number) },
          title: page.title.slice(0, 200), text: extracted.text, contentHash: textHash(extracted.text), updatedAt: page.version.createdAt,
          ...(sourceUri ? { sourceUri } : {}), access: { policyRef: source.access.policyRef, resourceId: page.id },
          extraction: { complete: limitations.length === 0, limitations } };
      });
      let remote: string | undefined;
      if (!source.scope.pageIds && raw?._links?.next !== undefined) {
        if (typeof raw._links.next !== 'string' || !raw._links.next.startsWith('/') || raw._links.next.startsWith('//')) throw new Error('INVALID_SOURCE_CURSOR');
        // Extract only the cursor. Never follow a response-provided URL or change the configured scope.
        const next = new URL(raw._links.next, 'https://pagination.invalid');
        if (next.pathname !== `/wiki/api/v2/${path}` || next.searchParams.getAll('cursor').length !== 1) throw new Error('INVALID_SOURCE_CURSOR');
        remote = next.searchParams.get('cursor') ?? undefined;
        if (!remote || remote.length > 3000) throw new Error('INVALID_SOURCE_CURSOR');
      }
      const nextIndex = remote ? state.index : state.index + 1;
      return { documents, ...(nextIndex < ids.length ? { nextCursor: JSON.stringify({ binding, index: nextIndex, ...(remote ? { remote } : {}) }) } : {}) };
    },
  };
}
