import { PassageV2Schema } from '../contract-v2.ts';
import { SourceDocumentSchema } from './contract.ts';
import { fingerprint, textHash } from './registry.ts';

/** Extraction time is not a policy effective date: the caller must supply verified validity explicitly. */
export function sourcePassage(value: unknown, collection: string, range: { start: number; end: number },
  validity: { validFrom: string; validTo: string | null }) {
  const document = SourceDocumentSchema.parse(value);
  const { start, end } = range;
  const splitsPair = (position: number) => position > 0 && position < document.text.length
    && /[\uD800-\uDBFF]/.test(document.text[position - 1]) && /[\uDC00-\uDFFF]/.test(document.text[position]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > document.text.length
    || end - start > 1500 || splitsPair(start) || splitsPair(end) || textHash(document.text) !== document.contentHash) throw new Error('INVALID_PASSAGE_RANGE_OR_HASH');
  const text = document.text.slice(start, end);
  const passage = PassageV2Schema.parse({ collection,
    documentId: fingerprint({ tenantId: document.tenantId, sourceId: document.source.sourceId, resourceId: document.source.resourceId }),
    passageId: `text-${start}-${end}`,
    snapshotId: fingerprint({ source: document.source, contentHash: document.contentHash }),
    source: document.source, title: document.title, ...(document.sourceUri ? { sourceUri: document.sourceUri } : {}),
    location: `UTF-16 text offsets ${start}:${end}`, text, contentHash: textHash(text), sourceUpdatedAt: document.updatedAt, ...validity,
  });
  return { passage, limitations: [...document.extraction.limitations] };
}
